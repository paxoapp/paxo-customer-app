-- Rolled-back tests for limited-offers. NOT RUN YET (nothing has been applied to or executed against the database).
-- How it works: ONE transaction. The migration is run first (paste migration.sql in place of the single marker line inside the
-- execute $m$ ... $m$ block below), then every case runs against throwaway packages / offers / bookings, and the block finishes with
-- a deliberate RAISE EXCEPTION that carries the full result as JSON and rolls EVERYTHING back (no tables, rows, offers or
-- bookings are left). The only things that survive a rollback are sequence counters (booking_ref numbers skip a few).
-- Result: the error text 'LIMITED-OFFERS-TEST-RESULT {...}'. Every case is  {"ok": true|false, ...detail}  and "ALL_OK" is the AND of all.
-- Fixtures are looked up, not hard-coded: one admin, one approved Delhi venue that has a partner, one approved Gurugram venue, two
-- customers with no active requests. Test packages are created inside the transaction (Delhi pricing: food GST 5%, alcohol VAT 25%;
-- Gurugram: food GST 5%, alcohol VAT 18% + 5% surcharge). Roles are simulated with SET LOCAL ROLE plus request.jwt.claims.
-- Time: now() is fixed inside one transaction, so "ended" / "future" offers are created directly with start/end times relative to now().
-- The partner/customer pair of 'service role' updates (extra guests, admin re-price) set claims {"role":"service_role"} the way the
-- edge functions do, because protect_booking_core_fields only trusts service_role / partner / admin callers.
do $outer$
declare
  r jsonb := '{}'::jsonb;
  res jsonb;
  v_admin uuid; v_delhi uuid; v_partner uuid; v_gur uuid; v_cust uuid; v_cust2 uuid;
  pA uuid; pB uuid; pC uuid; pD uuid; pU uuid; pG uuid; pG2 uuid;
  eLow uuid; eSame uuid; offA uuid; offG uuid; offGend uuid;
  bU uuid; bV uuid; bF uuid;
  b record; b2 record; bP record; bL record; o record; c record; c2 record; pr record; eff record;
  msg text; st text; s text; sqls text[]; n integer; n2 integer; n3 integer; fee numeric; fee_expect numeric; fee_list numeric; pct32 numeric; pct40 numeric;
  v_row jsonb; v_keys jsonb;
begin
  execute $m$
-- MIGRATION GOES HERE
  $m$;

  ------------------------------------------------------------------------------------------------------------------
  -- fixtures
  ------------------------------------------------------------------------------------------------------------------
  select id into v_admin from public.admin_users order by id limit 1;
  select v.id, pu.id into v_delhi, v_partner
    from public.venues v join public.partner_users pu on pu.venue_id = v.id
   where v.city = 'Delhi' and v.status = 'approved' and v.venue_state = 'active' and not coalesce(v.on_hold, false)
   order by v.id, pu.id limit 1;
  select v.id into v_gur from public.venues v
   where v.city = 'Gurugram' and v.status = 'approved' and v.venue_state = 'active' and not coalesce(v.on_hold, false)
   order by v.id limit 1;
  select pr_.id into v_cust from public.profiles pr_
   where public.is_account_active(pr_.id)
     and not exists (select 1 from public.admin_users a where a.id = pr_.id)
     and not exists (select 1 from public.partner_users x where x.id = pr_.id)
     and not exists (select 1 from public.bookings bk where bk.customer_id = pr_.id and bk.status in ('pending', 'accepted'))
   order by pr_.id limit 1;
  select pr_.id into v_cust2 from public.profiles pr_
   where public.is_account_active(pr_.id) and pr_.id <> v_cust
     and not exists (select 1 from public.admin_users a where a.id = pr_.id)
     and not exists (select 1 from public.partner_users x where x.id = pr_.id)
     and not exists (select 1 from public.bookings bk where bk.customer_id = pr_.id and bk.status in ('pending', 'accepted'))
   order by pr_.id limit 1;
  if v_admin is null or v_delhi is null or v_partner is null or v_gur is null or v_cust is null or v_cust2 is null then
    raise exception 'test setup: fixture missing (admin %, delhi %, partner %, gurugram %, customers % / %)', v_admin, v_delhi, v_partner, v_gur, v_cust, v_cust2;
  end if;

  -- throwaway packages (Delhi: A included/no saved, B included/saved 10, C included/saved 30, D tax-excluded + alcohol; Gurugram: G, G2 tax-excluded + alcohol)
  insert into public.venue_packages (venue_id, name, price_per_head, gst_mode, includes_alcohol, alcohol_amount_per_head, discount_percent, min_headcount, is_published)
    values (v_delhi, 'ZZ test A', 2000, 'included', false, 0, 0, 1, true) returning id into pA;
  insert into public.venue_packages (venue_id, name, price_per_head, gst_mode, includes_alcohol, alcohol_amount_per_head, discount_percent, min_headcount, is_published)
    values (v_delhi, 'ZZ test B', 2000, 'included', false, 0, 10, 1, true) returning id into pB;
  insert into public.venue_packages (venue_id, name, price_per_head, gst_mode, includes_alcohol, alcohol_amount_per_head, discount_percent, min_headcount, is_published)
    values (v_delhi, 'ZZ test C', 2000, 'included', false, 0, 30, 1, true) returning id into pC;
  insert into public.venue_packages (venue_id, name, price_per_head, gst_mode, includes_alcohol, alcohol_amount_per_head, discount_percent, min_headcount, is_published)
    values (v_delhi, 'ZZ test D', 3000, 'excluded', true, 1000, 0, 1, true) returning id into pD;
  insert into public.venue_packages (venue_id, name, price_per_head, gst_mode, includes_alcohol, alcohol_amount_per_head, discount_percent, min_headcount, is_published)
    values (v_gur, 'ZZ test G', 3000, 'excluded', true, 1000, 0, 1, true) returning id into pG;
  insert into public.venue_packages (venue_id, name, price_per_head, gst_mode, includes_alcohol, alcohol_amount_per_head, discount_percent, min_headcount, is_published)
    values (v_gur, 'ZZ test G2', 3000, 'excluded', true, 1000, 0, 1, true) returning id into pG2;

  -- helper: a throwaway booking made as postgres (no signed-in user), 2 x p_each guests, 20 days ahead (a "standard" booking: 20% deposit)
  execute $mk$
    create function pg_temp.mkb(p_cust uuid, p_venue uuid, p_pkg uuid, p_each integer default 10, p_status text default 'confirmed')
    returns public.bookings language plpgsql as $f$
    declare nb public.bookings;
    begin
      insert into public.bookings (customer_id, venue_id, package_id, event_date, event_time, male_count, female_count,
                                   contact_name, contact_mobile, contact_email, status)
      values (p_cust, p_venue, p_pkg, current_date + 20, '20:00', p_each, p_each, 'Throwaway Test', '9876543210', 'throwaway@example.com', p_status)
      returning * into nb;
      return nb;
    end $f$;
  $mk$;

  ------------------------------------------------------------------------------------------------------------------
  -- T01 no offer at all, no saved discount: package 2000 x 20 guests
  ------------------------------------------------------------------------------------------------------------------
  b := pg_temp.mkb(v_cust, v_delhi, pA);
  r := r || jsonb_build_object('T01_no_offer_no_saved', jsonb_build_object(
    'ok', b.package_value = 40000 and b.tax_amount = 0 and b.total_amount = 40000 and b.deposit_amount = 8000
          and b.applied_discount_percent = 0 and b.offer_id is null and b.offer_percent is null,
    'package_value', b.package_value, 'total', b.total_amount, 'deposit', b.deposit_amount, 'applied', b.applied_discount_percent));

  -- T02 saved discount only (10%): 2000 x 20 x 0.9
  b := pg_temp.mkb(v_cust, v_delhi, pB);
  r := r || jsonb_build_object('T02_saved_discount_only', jsonb_build_object(
    'ok', b.package_value = 36000 and b.total_amount = 36000 and b.deposit_amount = 7200
          and b.applied_discount_percent = 10 and b.offer_id is null and b.offer_percent is null,
    'total', b.total_amount, 'applied', b.applied_discount_percent));

  ------------------------------------------------------------------------------------------------------------------
  -- two ENDED offers on the Delhi venue (direct inserts, times relative to now()), both covering package B
  ------------------------------------------------------------------------------------------------------------------
  insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note)
    values (v_delhi, 10, now() - interval '12 hours', now() - interval '10 hours', true, 'ended low') returning id into eLow;
  insert into public.venue_offer_packages (offer_id, package_id) values (eLow, pB);
  insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note)
    values (v_delhi, 20, now() - interval '9 hours', now() - interval '7 hours', true, 'ended same') returning id into eSame;
  insert into public.venue_offer_packages (offer_id, package_id) values (eSame, pB);

  -- T03 the customer saw the 20% offer (quoted_offer_id), it has ended and nothing replaced it: refused with the new total
  msg := null; st := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_cust, 'role', 'authenticated')::text, true);
    insert into public.bookings (customer_id, venue_id, package_id, event_date, event_time, male_count, female_count,
                                 contact_name, contact_mobile, contact_email, quoted_offer_id)
    values (v_cust, v_delhi, pB, current_date + 20, '20:00', 10, 10, 'Throwaway Test', '9876543210', 'throwaway@example.com', eSame);
    msg := 'NO ERROR'; st := '';
  exception when others then
    msg := sqlerrm; st := sqlstate;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T03_seen_offer_ended_refused_with_new_total', jsonb_build_object(
    'ok', st = 'P0001' and msg like '%Rs. 36000.00%' and msg like '%Rs. 32000.00%'
          and not exists (select 1 from public.bookings where customer_id = v_cust and package_id = pB and quoted_offer_id = eSame),
    'sqlstate', st, 'message', msg));

  ------------------------------------------------------------------------------------------------------------------
  -- T04 admin starts a 20% / 12 hour offer on Delhi packages A, B, C, D (through the RPC, as a signed-in admin)
  ------------------------------------------------------------------------------------------------------------------
  msg := null; offA := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    offA := public.admin_create_venue_offer(p_venue_id := v_delhi, p_package_ids := array[pA, pB, pC, pD], p_percent := 20,
                                            p_venue_agreed := true, p_note := 'throwaway test offer', p_duration_hours := 12);
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  select * into o from public.venue_offers where id = offA;
  r := r || jsonb_build_object('T04_admin_creates_offer', jsonb_build_object(
    'ok', offA is not null and o.percent = 20 and o.ends_at = o.starts_at + interval '12 hours' and o.created_by = v_admin
          and (select count(*) from public.venue_offer_packages where offer_id = offA) = 4,
    'msg', msg));

  -- a package created AFTER the offer is not covered
  insert into public.venue_packages (venue_id, name, price_per_head, gst_mode, includes_alcohol, alcohol_amount_per_head, discount_percent, min_headcount, is_published)
    values (v_delhi, 'ZZ test U (added later)', 2000, 'included', false, 0, 0, 1, true) returning id into pU;
  select * into eff from public.package_effective_discount(pU, now());
  r := r || jsonb_build_object('T04b_package_added_later_not_covered', jsonb_build_object(
    'ok', eff.applied_percent = 0 and eff.offer_id is null
          and not exists (select 1 from public.venue_offer_packages where package_id = pU)));

  -- T04c boundaries: ends_at is exclusive, starts_at is inclusive (package B: saved 10, offer 20)
  r := r || jsonb_build_object('T04c_ends_at_exclusive_starts_at_inclusive', jsonb_build_object(
    'ok', (select applied_percent from public.package_effective_discount(pB, o.starts_at)) = 20
      and (select applied_percent from public.package_effective_discount(pB, o.ends_at - interval '1 microsecond')) = 20
      and (select applied_percent from public.package_effective_discount(pB, o.ends_at)) = 10
      and (select applied_percent from public.package_effective_discount(pB, o.starts_at - interval '1 microsecond')) = 10));

  ------------------------------------------------------------------------------------------------------------------
  -- price cases at the active 20% offer (Delhi), 20 guests, standard booking = 20% deposit
  ------------------------------------------------------------------------------------------------------------------
  -- T05 offer larger than saved discount (B: saved 10, offer 20): 2000 x 20 x 0.8
  bP := pg_temp.mkb(v_cust, v_delhi, pB);
  r := r || jsonb_build_object('T05_offer_larger_than_saved', jsonb_build_object(
    'ok', bP.package_value = 32000 and bP.total_amount = 32000 and bP.deposit_amount = 6400
          and bP.applied_discount_percent = 20 and bP.offer_percent = 20 and bP.offer_id = offA,
    'total', bP.total_amount, 'applied', bP.applied_discount_percent));

  -- T06 saved discount larger than offer (C: saved 30, offer 20): the larger one only, never both; the offer is not recorded
  b := pg_temp.mkb(v_cust, v_delhi, pC);
  r := r || jsonb_build_object('T06_saved_larger_than_offer', jsonb_build_object(
    'ok', b.package_value = 28000 and b.total_amount = 28000 and b.applied_discount_percent = 30
          and b.offer_id is null and b.offer_percent is null,
    'total', b.total_amount, 'applied', b.applied_discount_percent));

  -- T07 tax-included package with an offer and no saved discount (A): no tax lines
  b := pg_temp.mkb(v_cust, v_delhi, pA);
  r := r || jsonb_build_object('T07_tax_included_with_offer', jsonb_build_object(
    'ok', b.package_value = 32000 and b.tax_amount = 0 and b.total_amount = 32000 and b.applied_discount_percent = 20 and b.offer_id = offA,
    'total', b.total_amount));

  -- T08 tax-excluded package with alcohol, DELHI: price 3000 -> 2400, alcohol 1000 -> 800, food 1600
  --     GST 5% x 1600 x 20 = 1600; alcohol VAT 25% x 800 x 20 = 4000; package value 48000, tax 5600, total 53600, deposit 10720
  b := pg_temp.mkb(v_cust, v_delhi, pD);
  r := r || jsonb_build_object('T08_tax_excluded_alcohol_delhi', jsonb_build_object(
    'ok', b.package_value = 48000 and b.tax_amount = 5600 and b.total_amount = 53600 and b.deposit_amount = 10720
          and b.applied_discount_percent = 20 and b.offer_id = offA,
    'package_value', b.package_value, 'tax', b.tax_amount, 'total', b.total_amount));

  ------------------------------------------------------------------------------------------------------------------
  -- Gurugram: G2 is covered only by an offer that ended EXACTLY now (ends_at = now()); G is covered by a new offer that starts
  -- exactly now (admin RPC, custom end time). The two offers touch but do not overlap (half-open ranges).
  ------------------------------------------------------------------------------------------------------------------
  insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note)
    values (v_gur, 20, now() - interval '1 hour', now(), true, 'ended exactly now') returning id into offGend;
  insert into public.venue_offer_packages (offer_id, package_id) values (offGend, pG2);
  msg := null; offG := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    offG := public.admin_create_venue_offer(p_venue_id := v_gur, p_package_ids := array[pG], p_percent := 20,
                                            p_venue_agreed := true, p_note := 'throwaway test offer', p_ends_at := now() + interval '10 hours');
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);

  -- T09 tax-excluded with alcohol, GURUGRAM, offer starts exactly now: GST 5% x 1600 x 20 = 1600; alcohol VAT 18% x 800 = 144, x1.05 = 151.20, x 20 = 3024
  --     package value 48000, tax 4624, total 52624
  b := pg_temp.mkb(v_cust, v_gur, pG);
  r := r || jsonb_build_object('T09_tax_excluded_alcohol_gurugram', jsonb_build_object(
    'ok', offG is not null and b.package_value = 48000 and b.tax_amount = 4624 and b.total_amount = 52624
          and b.applied_discount_percent = 20 and b.offer_id = offG,
    'package_value', b.package_value, 'tax', b.tax_amount, 'total', b.total_amount, 'msg', msg));

  -- T10 offer ended exactly at ends_at (= now()): not applied. 3000 x 20 = 60000; GST 100 x 20 = 2000; VAT 189 x 20 = 3780; tax 5780; total 65780
  b := pg_temp.mkb(v_cust, v_gur, pG2);
  r := r || jsonb_build_object('T10_offer_ended_exactly_at_ends_at', jsonb_build_object(
    'ok', b.package_value = 60000 and b.tax_amount = 5780 and b.total_amount = 65780
          and b.applied_discount_percent = 0 and b.offer_id is null and b.offer_percent is null,
    'package_value', b.package_value, 'tax', b.tax_amount, 'total', b.total_amount));

  ------------------------------------------------------------------------------------------------------------------
  -- seen-offer cases, as a signed-in customer (real RLS + triggers). Package B, active offer A = 20%.
  ------------------------------------------------------------------------------------------------------------------
  -- T11 the customer saw offer "ended same" (20%) which has been replaced by a 20% offer: same percent, goes through
  msg := null; st := null; bU := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_cust, 'role', 'authenticated')::text, true);
    insert into public.bookings (customer_id, venue_id, package_id, event_date, event_time, male_count, female_count,
                                 contact_name, contact_mobile, contact_email, quoted_offer_id)
    values (v_cust, v_delhi, pB, current_date + 20, '20:00', 10, 10, 'Throwaway Test', '9876543210', 'throwaway@example.com', eSame)
    returning id into bU;
    msg := 'ok'; st := '';
  exception when others then
    msg := sqlerrm; st := sqlstate;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  select * into b from public.bookings where id = bU;
  r := r || jsonb_build_object('T11_seen_offer_replaced_by_same_percent_allowed', jsonb_build_object(
    'ok', bU is not null and b.total_amount = 32000 and b.applied_discount_percent = 20 and b.offer_id = offA and b.quoted_offer_id = eSame
          and b.status = 'pending',
    'message', msg, 'sqlstate', st));

  -- T12 better offer started meanwhile: the customer saw the 10% offer, the 20% offer is running: allowed, priced at 20%
  msg := null; st := null; bV := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_cust, 'role', 'authenticated')::text, true);
    insert into public.bookings (customer_id, venue_id, package_id, event_date, event_time, male_count, female_count,
                                 contact_name, contact_mobile, contact_email, quoted_offer_id)
    values (v_cust, v_delhi, pB, current_date + 20, '20:00', 10, 10, 'Throwaway Test', '9876543210', 'throwaway@example.com', eLow)
    returning id into bV;
    msg := 'ok'; st := '';
  exception when others then
    msg := sqlerrm; st := sqlstate;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  select * into b from public.bookings where id = bV;
  r := r || jsonb_build_object('T12_better_offer_started_meanwhile_allowed', jsonb_build_object(
    'ok', bV is not null and b.total_amount = 32000 and b.applied_discount_percent = 20 and b.offer_id = offA and b.quoted_offer_id = eLow,
    'message', msg, 'sqlstate', st));

  -- T13 a customer cannot forge the price lock: offer_id / offer_percent / applied_discount_percent sent on insert are overwritten
  --     (package C: saved 30 beats the offer, so the correct stored values are offer_id NULL, offer_percent NULL, applied 30)
  msg := null; st := null; bF := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_cust2, 'role', 'authenticated')::text, true);
    insert into public.bookings (customer_id, venue_id, package_id, event_date, event_time, male_count, female_count,
                                 contact_name, contact_mobile, contact_email, offer_id, offer_percent, applied_discount_percent)
    values (v_cust2, v_delhi, pC, current_date + 20, '20:00', 10, 10, 'Throwaway Test', '9876543210', 'throwaway@example.com', offA, 50, 80)
    returning id into bF;
    msg := 'ok'; st := '';
  exception when others then
    msg := sqlerrm; st := sqlstate;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  select * into b from public.bookings where id = bF;
  r := r || jsonb_build_object('T13_forged_price_lock_overwritten', jsonb_build_object(
    'ok', bF is not null and b.offer_id is null and b.offer_percent is null and b.applied_discount_percent = 30 and b.total_amount = 28000
          and has_column_privilege('authenticated', 'public.bookings', 'quoted_offer_id', 'INSERT'),
    'message', msg, 'sqlstate', st));

  -- T13b a customer cannot change the lock afterwards either (update is silently ignored / refused)
  msg := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_cust, 'role', 'authenticated')::text, true);
    update public.bookings set applied_discount_percent = 50, offer_percent = 50 where id = bU;
    msg := 'NO ERROR';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  select * into b from public.bookings where id = bU;
  r := r || jsonb_build_object('T13b_customer_cannot_edit_lock', jsonb_build_object(
    'ok', b.applied_discount_percent = 20 and b.offer_percent = 20 and b.total_amount = 32000, 'message', msg));

  ------------------------------------------------------------------------------------------------------------------
  -- T14 one active offer per venue
  ------------------------------------------------------------------------------------------------------------------
  res := '[]'::jsonb;
  sqls := array[
    format($q$insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note) values (%L, 25, now() + interval '1 hour', now() + interval '2 hours', true, 'x')$q$, v_delhi)
  ];
  foreach s in array sqls loop
    begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
    exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
  end loop;
  r := r || jsonb_build_object('T14a_direct_overlapping_insert_blocked', jsonb_build_object(
    'ok', (res->>0) like '23P01:%', 'result', res));

  res := '[]'::jsonb;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    begin
      perform public.admin_create_venue_offer(p_venue_id := v_delhi, p_package_ids := array[pA], p_percent := 30, p_venue_agreed := true,
                                              p_note := 'second offer', p_duration_hours := 2);
      res := res || to_jsonb('NO ERROR'::text);
    exception when others then
      res := res || to_jsonb(sqlstate || ': ' || sqlerrm);
    end;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T14b_second_active_offer_refused_by_rpc', jsonb_build_object(
    'ok', (res->>0) like 'P0001:%already has an offer running until%', 'result', res));

  ------------------------------------------------------------------------------------------------------------------
  -- T15 table checks (direct inserts as postgres) and admin RPC input checks (as admin)
  ------------------------------------------------------------------------------------------------------------------
  res := '[]'::jsonb;
  sqls := array[
    format($q$insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note) values (%L, 4,  now() + interval '720 hours', now() + interval '721 hours', true,  'x')$q$, v_gur),
    format($q$insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note) values (%L, 51, now() + interval '720 hours', now() + interval '721 hours', true,  'x')$q$, v_gur),
    format($q$insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note) values (%L, 20, now() + interval '720 hours', now() + interval '721 hours', false, 'x')$q$, v_gur),
    format($q$insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note) values (%L, 20, now() + interval '720 hours', now() + interval '721 hours', true,  '  ')$q$, v_gur),
    format($q$insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note) values (%L, 20, now() + interval '720 hours', now() + interval '793 hours', true,  'x')$q$, v_gur),
    format($q$insert into public.venue_offers (venue_id, percent, starts_at, ends_at, venue_agreed, agreement_note) values (%L, 20, now() + interval '720 hours', now() + interval '720 hours', true,  'x')$q$, v_gur),
    format($q$insert into public.venue_offer_packages (offer_id, package_id) values (%L, %L)$q$, offA, pG)
  ];
  foreach s in array sqls loop
    begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
    exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
  end loop;
  r := r || jsonb_build_object('T15a_table_checks', jsonb_build_object(
    'ok', (res->>0) like '23514:%' and (res->>1) like '23514:%' and (res->>2) like '23514:%' and (res->>3) like '23514:%'
          and (res->>4) like '23514:%' and (res->>5) like '23514:%' and (res->>6) like 'P0001:%own venue%',
    'result', res));

  res := '[]'::jsonb;
  sqls := array[
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 51, true, 'n', 2, null)$q$, v_gur),
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 4,  true, 'n', 2, null)$q$, v_gur),
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, false, 'n', 2, null)$q$, v_gur),
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, true, '  ', 2, null)$q$, v_gur),
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, true, 'n', 3, null)$q$, v_gur),
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, true, 'n', null, null)$q$, v_gur),
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, true, 'n', null, now() + interval '73 hours')$q$, v_gur),
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, true, 'n', null, now() + interval '5 minutes')$q$, v_gur),
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, true, 'n', 2, now() + interval '5 hours')$q$, v_gur)
  ];
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    foreach s in array sqls loop
      begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
      exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
    end loop;
  exception when others then
    res := res || to_jsonb('OUTER ' || sqlstate || ': ' || sqlerrm);
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T15b_admin_rpc_input_checks', jsonb_build_object(
    'ok', jsonb_array_length(res) = 9 and (select bool_and(e like 'P0001:%') from jsonb_array_elements_text(res) e),
    'result', res));

  ------------------------------------------------------------------------------------------------------------------
  -- T16 partner price-edit block while the offer is active (partner of the Delhi venue), and admin allowed
  ------------------------------------------------------------------------------------------------------------------
  res := '[]'::jsonb;
  sqls := array[
    format($q$update public.venue_packages set price_per_head = price_per_head + 1 where id = %L$q$, pA),            -- 0 blocked
    format($q$update public.venue_packages set discount_percent = 0 where id = %L$q$, pB),                            -- 1 blocked
    format($q$update public.venue_packages set alcohol_amount_per_head = 900 where id = %L$q$, pD),                  -- 2 blocked
    format($q$update public.venue_packages set name = 'ZZ test A renamed' where id = %L$q$, pA),                     -- 3 other edits allowed
    format($q$update public.venue_packages set price_per_head = 2500 where id = %L$q$, pU),                          -- 4 package not covered: allowed
    format($q$update public.venue_packages set price_per_head = price_per_head, discount_percent = discount_percent, alcohol_amount_per_head = alcohol_amount_per_head where id = %L$q$, pA)  -- 5 unchanged values re-sent: allowed
  ];
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_partner, 'role', 'authenticated')::text, true);
    foreach s in array sqls loop
      begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
      exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
    end loop;
  exception when others then
    res := res || to_jsonb('OUTER ' || sqlstate || ': ' || sqlerrm);
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T16a_partner_price_edit_blocked_other_edits_allowed', jsonb_build_object(
    'ok', (res->>0) like 'P0001:%offer running until%IST%' and (res->>1) like 'P0001:%' and (res->>2) like 'P0001:%'
          and (res->>3) = 'ok rows=1' and (res->>4) = 'ok rows=1' and (res->>5) = 'ok rows=1'
          and (select price_per_head from public.venue_packages where id = pA) = 2000,
    'result', res));

  res := '[]'::jsonb;
  sqls := array[
    format($q$update public.venue_packages set price_per_head = 2001 where id = %L$q$, pA),
    format($q$update public.venue_packages set price_per_head = 2000 where id = %L$q$, pA)
  ];
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    foreach s in array sqls loop
      begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
      exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
    end loop;
  exception when others then
    res := res || to_jsonb('OUTER ' || sqlstate || ': ' || sqlerrm);
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T16b_admin_may_change_price_during_offer', jsonb_build_object(
    'ok', (res->>0) = 'ok rows=1' and (res->>1) = 'ok rows=1' and (select price_per_head from public.venue_packages where id = pA) = 2000,
    'result', res));

  ------------------------------------------------------------------------------------------------------------------
  -- T17 grants: anon cannot call the admin RPCs; a signed-in non-admin is refused inside; nobody writes the tables directly
  ------------------------------------------------------------------------------------------------------------------
  res := '[]'::jsonb;
  sqls := array[
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, true, 'n', 2, null)$q$, v_gur),
    format($q$select public.admin_end_venue_offer(%L::uuid)$q$, offA),
    format($q$insert into public.venue_offers (venue_id, percent, ends_at, venue_agreed, agreement_note) values (%L, 20, now() + interval '1 hour', true, 'x')$q$, v_gur)
  ];
  begin
    set local role anon;
    perform set_config('request.jwt.claims', '', true);
    foreach s in array sqls loop
      begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
      exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
    end loop;
  exception when others then
    res := res || to_jsonb('OUTER ' || sqlstate || ': ' || sqlerrm);
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T17a_anon_cannot_call_admin_rpcs', jsonb_build_object(
    'ok', (res->>0) like '42501:%' and (res->>1) like '42501:%' and (res->>2) like '42501:%'
          and exists (select 1 from public.venue_offers where id = offA and ended_early_at is null),
    'result', res));

  res := '[]'::jsonb;
  sqls := array[
    format($q$select public.admin_create_venue_offer(%L::uuid, null, 20, true, 'n', 2, null)$q$, v_gur),
    format($q$select public.admin_end_venue_offer(%L::uuid)$q$, offA),
    format($q$insert into public.venue_offers (venue_id, percent, ends_at, venue_agreed, agreement_note) values (%L, 20, now() + interval '1 hour', true, 'x')$q$, v_gur)
  ];
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_cust, 'role', 'authenticated')::text, true);
    foreach s in array sqls loop
      begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
      exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
    end loop;
  exception when others then
    res := res || to_jsonb('OUTER ' || sqlstate || ': ' || sqlerrm);
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T17b_customer_cannot_use_admin_rpcs_or_write_tables', jsonb_build_object(
    'ok', (res->>0) like '42501: Admins only.%' and (res->>1) like '42501: Admins only.%' and (res->>2) like '42501:%'
          and exists (select 1 from public.venue_offers where id = offA and ended_early_at is null),
    'result', res));

  ------------------------------------------------------------------------------------------------------------------
  -- T18 reads: a customer cannot read the offer tables (so not the note or the creator); the customer RPC returns only
  --     offer_id, package_id, percent, ends_at, server_now; anon can use it; an admin can read the tables
  ------------------------------------------------------------------------------------------------------------------
  n := null; n2 := null; n3 := null; v_row := null; msg := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_cust, 'role', 'authenticated')::text, true);
    select count(*) into n  from public.venue_offers;
    select count(*) into n2 from public.venue_offer_packages;
    select count(*) into n3 from public.get_active_venue_offers();
    select to_jsonb(x) into v_row from public.get_active_venue_offers() x limit 1;
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  select jsonb_agg(k order by k) into v_keys from jsonb_object_keys(coalesce(v_row, '{}'::jsonb)) k;
  r := r || jsonb_build_object('T18a_customer_reads', jsonb_build_object(
    'ok', msg = 'ok' and n = 0 and n2 = 0 and n3 >= 5 and v_keys = '["ends_at", "offer_id", "package_id", "percent", "server_now"]'::jsonb
          and not (v_row ? 'agreement_note') and not (v_row ? 'created_by') and not (v_row ? 'venue_agreed'),
    'tables_visible_rows', jsonb_build_array(n, n2), 'rpc_rows', n3, 'rpc_keys', v_keys, 'msg', msg));

  n := null; n2 := null; msg := null;
  begin
    set local role anon;
    perform set_config('request.jwt.claims', '', true);
    select count(*) into n from public.get_active_venue_offers();
    select count(*) into n2 from public.get_active_venue_offers() where offer_id = eSame or offer_id = offGend;   -- ended offers are not listed
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T18b_anon_can_read_active_offers_only', jsonb_build_object(
    'ok', msg = 'ok' and n >= 5 and n2 = 0, 'rows', n, 'ended_rows', n2, 'msg', msg));

  n := null; n2 := null; msg := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    select count(*) into n  from public.venue_offers;
    select count(*) into n2 from public.venue_offers where agreement_note is not null and created_by is not null;
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T18c_admin_can_read_offer_tables', jsonb_build_object(
    'ok', msg = 'ok' and n >= 5 and n2 >= 2, 'rows', n, 'with_note_and_creator', n2, 'msg', msg));

  ------------------------------------------------------------------------------------------------------------------
  -- T19 the shared pricing function agrees with the stored booking (offer active)
  ------------------------------------------------------------------------------------------------------------------
  select * into pr from public.booking_price_preview(pB, 20);
  r := r || jsonb_build_object('T19_preview_matches_booking', jsonb_build_object(
    'ok', pr.package_value = bP.package_value and pr.total_amount = bP.total_amount
          and (select total_amount from public.booking_price_preview(pD, 20)) = 53600,
    'preview_total', pr.total_amount, 'booking_total', bP.total_amount));

  ------------------------------------------------------------------------------------------------------------------
  -- T20 coupon fee cap and commission base after an offer booking (booking bP: list value 40000, offer value 32000)
  ------------------------------------------------------------------------------------------------------------------
  pct32 := public.calculate_platform_fee_percent(32000);
  pct40 := public.calculate_platform_fee_percent(40000);
  fee := public.coupon_fee_amount(bP.id);
  fee_expect := round(32000 * pct32 / 100, 2);
  fee_list := round(40000 * pct40 / 100, 2);
  r := r || jsonb_build_object('T20a_coupon_fee_cap_uses_discounted_value', jsonb_build_object(
    'ok', fee = fee_expect and fee <> fee_list, 'fee', fee, 'expected', fee_expect, 'fee_on_list_price', fee_list));

  msg := null;
  begin
    insert into public.payments (booking_id, amount, payment_type, status, provider, paid_at)
      values (bP.id, 6400, 'deposit', 'paid', 'razorpay', now());
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  select * into c from public.booking_commissions where booking_id = bP.id and kind = 'commission';
  r := r || jsonb_build_object('T20b_commission_base_is_discounted_value', jsonb_build_object(
    'ok', msg = 'ok' and c.base_amount = 32000 and c.percent = pct32 and c.amount = round(32000 * pct32 / 100, 2),
    'payment_insert', msg, 'base_amount', c.base_amount, 'percent', c.percent, 'amount', c.amount));

  ------------------------------------------------------------------------------------------------------------------
  -- T21 extra guests on a PAID booking (as the edge function does: service role, update headcount only): the stored offer percent is
  --     kept (stored values are scaled), the deposit does not move
  ------------------------------------------------------------------------------------------------------------------
  msg := null;
  begin
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update public.bookings set headcount = 25 where id = bP.id;
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  select * into b from public.bookings where id = bP.id;
  select * into c2 from public.booking_commissions where booking_id = bP.id and kind = 'commission';
  r := r || jsonb_build_object('T21_extra_guests_keep_stored_offer_percent', jsonb_build_object(
    'ok', msg = 'ok' and b.headcount = 25 and b.package_value = 40000 and b.total_amount = 40000
          and b.applied_discount_percent = 20 and b.offer_percent = 20 and b.offer_id = offA and b.deposit_amount = 6400,
    'package_value', b.package_value, 'total', b.total_amount, 'deposit', b.deposit_amount, 'msg', msg,
    'info_commission_base_after_extra_guests_unchanged_as_today', c2.base_amount));

  ------------------------------------------------------------------------------------------------------------------
  -- T22 an UNPAID booking (bU, locked at 20%) re-priced by admin/service AFTER the offer has ended keeps the stored percent.
  --     First end the offer through the admin RPC (the offer is moved back an hour so that "now" is really after it started).
  ------------------------------------------------------------------------------------------------------------------
  update public.venue_offers set starts_at = now() - interval '1 hour' where id = offA;
  msg := null;
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    perform public.admin_end_venue_offer(offA);
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  select * into o from public.venue_offers where id = offA;
  select * into eff from public.package_effective_discount(pB, now());
  r := r || jsonb_build_object('T22a_admin_ends_offer', jsonb_build_object(
    'ok', msg = 'ok' and o.ends_at = now() and o.ended_early_at is not null and o.ended_by = v_admin and eff.applied_percent = 10 and eff.offer_id is null,
    'msg', msg, 'applied_percent_now', eff.applied_percent));

  msg := null;
  begin
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update public.bookings set headcount = 25 where id = bU;
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  select * into b from public.bookings where id = bU;
  r := r || jsonb_build_object('T22b_unpaid_reprice_keeps_stored_percent', jsonb_build_object(
    'ok', msg = 'ok' and b.headcount = 25 and b.package_value = 40000 and b.total_amount = 40000
          and b.applied_discount_percent = 20 and b.offer_id = offA,
    'package_value', b.package_value, 'total', b.total_amount, 'would_have_been_at_live_10_percent', 45000, 'msg', msg));

  -- T22c a booking made BEFORE offers existed (NULL snapshot) is re-priced at the package's saved discount only, even while an offer is
  --      running on its venue (Gurugram offer G is still active): 3000 x 25 = 75000; GST 100 x 25 = 2500; VAT 189 x 25 = 4725; total 82225
  bL := pg_temp.mkb(v_cust, v_gur, pG);
  msg := null;
  begin
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    update public.bookings set applied_discount_percent = null, offer_id = null, offer_percent = null where id = bL.id;
    update public.bookings set headcount = 25 where id = bL.id;
    msg := 'ok';
  exception when others then
    msg := sqlstate || ': ' || sqlerrm;
  end;
  perform set_config('request.jwt.claims', '', true);
  select * into b2 from public.bookings where id = bL.id;
  r := r || jsonb_build_object('T22c_legacy_null_snapshot_ignores_active_offer', jsonb_build_object(
    'ok', msg = 'ok' and bL.applied_discount_percent = 20 and b2.package_value = 75000 and b2.tax_amount = 7225 and b2.total_amount = 82225
          and b2.applied_discount_percent is null and b2.offer_id is null,
    'package_value', b2.package_value, 'tax', b2.tax_amount, 'total', b2.total_amount, 'msg', msg));

  -- T22d with the Delhi offer ended, the venue is free again: a new offer may start (one active offer per venue) but a package from
  --      another venue is refused
  res := '[]'::jsonb;
  sqls := array[
    format($q$select public.admin_create_venue_offer(%L::uuid, array[%L::uuid], 20, true, 'n', 2, null)$q$, v_delhi, pG),
    format($q$select public.admin_create_venue_offer(%L::uuid, array[%L::uuid], 25, true, 'n', 2, null)$q$, v_delhi, pA)
  ];
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    foreach s in array sqls loop
      begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
      exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
    end loop;
  exception when others then
    res := res || to_jsonb('OUTER ' || sqlstate || ': ' || sqlerrm);
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T22d_new_offer_after_end_and_wrong_venue_package', jsonb_build_object(
    'ok', (res->>0) like 'P0001:%do not belong to this venue%' and (res->>1) = 'ok rows=1', 'result', res));

  -- T22e after the offer has ended the partner may change prices again on a package that is no longer in an ACTIVE offer
  --      (package C is not in the new offer that was just created for package A only)
  res := '[]'::jsonb;
  sqls := array[
    format($q$update public.venue_packages set price_per_head = 2100 where id = %L$q$, pC)
  ];
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_partner, 'role', 'authenticated')::text, true);
    foreach s in array sqls loop
      begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
      exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
    end loop;
  exception when others then
    res := res || to_jsonb('OUTER ' || sqlstate || ': ' || sqlerrm);
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T22e_partner_may_edit_price_once_not_in_active_offer', jsonb_build_object(
    'ok', (res->>0) = 'ok rows=1', 'result', res));

  ------------------------------------------------------------------------------------------------------------------
  -- T23 the partner price-edit block applies again to package A (covered by the NEW offer from T22d)
  ------------------------------------------------------------------------------------------------------------------
  res := '[]'::jsonb;
  sqls := array[
    format($q$update public.venue_packages set price_per_head = price_per_head + 1 where id = %L$q$, pA)
  ];
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', jsonb_build_object('sub', v_partner, 'role', 'authenticated')::text, true);
    foreach s in array sqls loop
      begin execute s; get diagnostics n = row_count; res := res || to_jsonb('ok rows=' || n);
      exception when others then res := res || to_jsonb(sqlstate || ': ' || sqlerrm); end;
    end loop;
  exception when others then
    res := res || to_jsonb('OUTER ' || sqlstate || ': ' || sqlerrm);
  end;
  reset role; perform set_config('request.jwt.claims', '', true);
  r := r || jsonb_build_object('T23_block_applies_to_new_offer', jsonb_build_object(
    'ok', (res->>0) like 'P0001:%offer running until%', 'result', res));

  ------------------------------------------------------------------------------------------------------------------
  -- result
  ------------------------------------------------------------------------------------------------------------------
  r := r || jsonb_build_object('ALL_OK',
    (select bool_and(coalesce((e.value->>'ok')::boolean, false)) from jsonb_each(r) e where jsonb_typeof(e.value) = 'object' and e.value ? 'ok'));
  raise exception 'LIMITED-OFFERS-TEST-RESULT %', r::text;   -- on purpose: undoes everything above
end
$outer$;
