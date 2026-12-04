-- limited-offers, STEP 1 (database only): admin-started, time-limited percent-off offers on a venue's packages.
-- The saved package (price_per_head, discount_percent, alcohol_amount_per_head) is never changed by an offer. The offer sits on top
-- and ends by itself: "active" is always worked out as  starts_at <= now() < ends_at  (ends_at is exclusive, time = database clock).
-- Rules built in here:
--   * only admins start / end offers (SECURITY DEFINER RPCs that check admin_users); nobody can write the tables directly
--   * one active offer per venue, enforced by an exclusion constraint (cannot be bypassed, even by a direct insert)
--   * covered packages are fixed at creation (venue_offer_packages rows); a package added later is not covered
--   * a package's effective discount is the LARGER of its saved discount_percent and the active offer percent, never both
--   * the price is locked when the booking is created and stored on the booking (offer_id, offer_percent, applied_discount_percent)
--   * if the customer saw an offer (quoted_offer_id) that has ended or been replaced, the booking goes through when the customer's
--     new effective percent is the same or higher; it is refused (P0001, message includes the new total) only if they would pay more
--   * partners cannot change price_per_head, discount_percent or alcohol_amount_per_head on a package with an active offer
--   * unpaid bookings re-priced by admin / service use the booking's stored applied_discount_percent, not the live package
--   * extra guests on a paid (confirmed) booking keep working exactly as today: the stored package_value / tax are scaled by the
--     headcount ratio, so the stored offer percent is kept
--   * deposit, commission base, coupon fee cap, refunds: no change (they already read the stored package_value / total_amount)
-- Nothing here touches platform_settings, the Razorpay / Cashfree functions, refunds, commission or Party Pool.

-- ---------------------------------------------------------------------------------------------------------------------
-- 0. btree_gist is needed for the "one active offer per venue" exclusion constraint (uuid with =  +  range with &&)
-- ---------------------------------------------------------------------------------------------------------------------
create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------------------------------------------------
create table public.venue_offers (
  id               uuid primary key default gen_random_uuid(),
  venue_id         uuid not null references public.venues(id),
  percent          integer not null,
  starts_at        timestamptz not null default now(),
  ends_at          timestamptz not null,            -- exclusive: at ends_at the offer is already over
  venue_agreed     boolean not null,
  agreement_note   text not null,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  ended_early_at   timestamptz,                     -- set when an admin ends it early (ends_at is then moved to that moment)
  ended_by         uuid references auth.users(id) on delete set null,
  constraint venue_offers_percent_range        check (percent between 5 and 50),
  constraint venue_offers_ends_after_start     check (ends_at > starts_at),
  constraint venue_offers_max_72_hours         check (ends_at - starts_at <= interval '72 hours'),
  constraint venue_offers_venue_agreed_true    check (venue_agreed),
  constraint venue_offers_note_present         check (length(btrim(agreement_note)) > 0),
  -- one active offer per venue: no two offers of a venue may overlap in time. Half-open ranges, so an offer may start at the
  -- exact moment the previous one ends.
  constraint venue_offers_one_per_venue        exclude using gist (venue_id with =, tstzrange(starts_at, ends_at, '[)') with &&)
);

create table public.venue_offer_packages (
  offer_id   uuid not null references public.venue_offers(id) on delete cascade,
  package_id uuid not null references public.venue_packages(id) on delete cascade,
  primary key (offer_id, package_id)
);
create index venue_offer_packages_package_idx on public.venue_offer_packages (package_id);

-- a package can only be covered by an offer of its own venue (also true for direct inserts, not just the admin RPC)
create or replace function public.venue_offer_packages_same_venue()
returns trigger
language plpgsql
set search_path = public
as $fn$
begin
  if not exists (
    select 1 from public.venue_offers o join public.venue_packages p on p.venue_id = o.venue_id
     where o.id = new.offer_id and p.id = new.package_id
  ) then
    raise exception 'A package can only be covered by an offer of its own venue.' using errcode = 'P0001';
  end if;
  return new;
end;
$fn$;
revoke all on function public.venue_offer_packages_same_venue() from public, anon, authenticated;
create trigger trg_venue_offer_packages_same_venue
  before insert or update on public.venue_offer_packages
  for each row execute function public.venue_offer_packages_same_venue();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. Row level security: NO direct write access for anyone (all writes go through the admin RPCs below).
--    The only direct read is for admins (so the admin screen can list offers with their note and creator).
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.venue_offers         enable row level security;
alter table public.venue_offer_packages enable row level security;
revoke all on public.venue_offers         from public, anon, authenticated;
revoke all on public.venue_offer_packages from public, anon, authenticated;
grant select on public.venue_offers         to authenticated;
grant select on public.venue_offer_packages to authenticated;
create policy venue_offers_select_admin on public.venue_offers
  for select to authenticated using (exists (select 1 from public.admin_users au where au.id = auth.uid()));
create policy venue_offer_packages_select_admin on public.venue_offer_packages
  for select to authenticated using (exists (select 1 from public.admin_users au where au.id = auth.uid()));

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. New columns on bookings: the price lock. offer_id / offer_percent / applied_discount_percent are ALWAYS set by the
--    database (compute_booking_total), never taken from the customer. quoted_offer_id is the one value the app sends: the
--    offer the customer was looking at. bookings already has table-level INSERT / UPDATE grants for authenticated, so the new
--    columns need no extra grants (a forged offer_id on insert is simply overwritten, see tests.sql).
--    Existing bookings keep NULL here (no backfill): NULL applied_discount_percent means "booked before offers existed".
-- ---------------------------------------------------------------------------------------------------------------------
alter table public.bookings
  add column offer_id                 uuid references public.venue_offers(id),
  add column offer_percent            integer,
  add column applied_discount_percent integer,
  add column quoted_offer_id          uuid references public.venue_offers(id),
  add constraint bookings_offer_percent_range   check (offer_percent is null or offer_percent between 5 and 50),
  add constraint bookings_applied_percent_range check (applied_discount_percent is null or applied_discount_percent between 0 and 80);
create index bookings_offer_idx on public.bookings (offer_id) where offer_id is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. package_effective_discount(): the ONE place that decides the percent. Internal (not callable by customers).
--    applied_percent = greatest(saved discount_percent, active offer percent). offer_applies = the offer is strictly larger.
--    Returns no row if the package does not exist.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.package_effective_discount(p_package_id uuid, p_at timestamptz default now())
returns table (saved_percent integer, offer_id uuid, offer_percent integer, offer_ends_at timestamptz,
               applied_percent integer, offer_applies boolean)
language plpgsql
stable
security definer
set search_path = public
as $fn$
#variable_conflict use_column
declare
  v_saved integer; v_oid uuid; v_opct integer; v_oend timestamptz;
begin
  select coalesce(p.discount_percent, 0) into v_saved from public.venue_packages p where p.id = p_package_id;
  if not found then return; end if;
  select o.id, o.percent, o.ends_at into v_oid, v_opct, v_oend
    from public.venue_offer_packages op
    join public.venue_offers o on o.id = op.offer_id
    join public.venue_packages p on p.id = op.package_id
   where op.package_id = p_package_id and o.venue_id = p.venue_id
     and o.starts_at <= p_at and p_at < o.ends_at
   order by o.percent desc
   limit 1;
  return query select v_saved, v_oid, v_opct, v_oend, greatest(v_saved, coalesce(v_opct, 0)), (v_opct is not null and v_opct > v_saved);
end;
$fn$;
revoke all on function public.package_effective_discount(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. booking_price_at_percent(): the previous booking_price_preview maths, unchanged, but for a GIVEN percent.
--    (Same rounding: package value rounded once; GST and alcohol VAT lines rounded separately.) Internal.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.booking_price_at_percent(p_package_id uuid, p_headcount integer, p_percent integer)
returns table (package_value numeric, tax_amount numeric, total_amount numeric)
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare pkg record; rate record; eff_factor numeric; eff_price numeric; eff_alcohol numeric;
        gst_line numeric := 0; vat_line numeric := 0; pv numeric;
begin
  select p.price_per_head, p.gst_mode, p.includes_alcohol,
         coalesce(p.alcohol_amount_per_head, 0) as alc, v.city
    into pkg from public.venue_packages p join public.venues v on v.id = p.venue_id where p.id = p_package_id;
  if pkg.price_per_head is null then raise exception 'Invalid package selected' using errcode = 'P0001'; end if;
  eff_factor := 1 - coalesce(p_percent, 0) / 100.0;
  pv := round(pkg.price_per_head * p_headcount * eff_factor, 2);
  if pkg.gst_mode = 'excluded' then
    select * into rate from public.tax_rates where lower(trim(city)) = lower(trim(pkg.city));
    if found and not (pkg.includes_alcohol and (pkg.alc <= 0 or rate.alcohol_status = 'pending')) then
      eff_price   := pkg.price_per_head * eff_factor;
      eff_alcohol := case when pkg.includes_alcohol then pkg.alc * eff_factor else 0 end;
      gst_line := round((eff_price - eff_alcohol) * rate.food_gst_percent / 100 * p_headcount, 2);
      vat_line := round(eff_alcohol * rate.alcohol_vat_percent / 100 * (1 + rate.alcohol_surcharge_percent / 100) * p_headcount, 2);
    end if;
  end if;
  return query select pv, gst_line + vat_line, pv + gst_line + vat_line;
end;
$fn$;
revoke all on function public.booking_price_at_percent(uuid, integer, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. booking_price_preview(): same signature, same grants (replace keeps them), now priced at the effective percent right now.
--    Used by compute_booking_total and coupon_preview, so both see the offer.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.booking_price_preview(p_package_id uuid, p_headcount integer)
returns table (package_value numeric, tax_amount numeric, total_amount numeric)
language plpgsql
stable
security definer
set search_path = public
as $fn$
declare eff record;
begin
  select * into eff from public.package_effective_discount(p_package_id, now());
  if not found then raise exception 'Invalid package selected' using errcode = 'P0001'; end if;
  return query select * from public.booking_price_at_percent(p_package_id, p_headcount, eff.applied_percent);
end;
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. compute_booking_total(): INSERT and UPDATE branches.
--    INSERT (and an unpaid package change): price at the effective percent now, store the snapshot, run the "seen offer" check.
--    UPDATE, legacy booking with no package_value: unchanged (old behaviour, saved discount only).
--    UPDATE, a paid payment exists: unchanged (stored values scaled by the headcount ratio, so the stored offer percent stays).
--    UPDATE, unpaid, same package: re-priced at the booking's STORED applied_discount_percent (bookings made before offers
--      existed have NULL there and are re-priced at the package's saved discount, exactly as before; an offer never leaks in).
--    Fires as before: BEFORE INSERT OR UPDATE OF headcount, package_id (trigger itself is not changed).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.compute_booking_total()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare
  pkg record; price record; eff record; seen record;
  v_pct integer; v_quoted_pct integer; v_seen_pct integer;
begin
  if TG_OP = 'UPDATE' then
    if old.package_value is null then
      select price_per_head, discount_percent into pkg from public.venue_packages where id = new.package_id;
      if pkg.price_per_head is null then raise exception 'Invalid package selected' using errcode = 'P0001'; end if;
      new.total_amount := round(pkg.price_per_head * new.headcount * (1 - coalesce(pkg.discount_percent, 0) / 100.0), 2);
      return new;
    end if;
    if exists (select 1 from public.payments where booking_id = new.id and status = 'paid') then
      if new.headcount is distinct from old.headcount and old.headcount > 0 then
        new.package_value := round(old.package_value * new.headcount / old.headcount, 2);
        new.tax_amount    := round(coalesce(old.tax_amount, 0) * new.headcount / old.headcount, 2);
        new.total_amount  := new.package_value + new.tax_amount;
      else
        new.package_value := old.package_value; new.tax_amount := old.tax_amount; new.total_amount := old.total_amount;
      end if;
      return new;
    end if;
    if new.package_id is not distinct from old.package_id then
      -- unpaid, same package: keep the locked percent
      v_pct := coalesce(old.applied_discount_percent,
                        (select coalesce(p.discount_percent, 0) from public.venue_packages p where p.id = new.package_id));
      if v_pct is null then raise exception 'Invalid package selected' using errcode = 'P0001'; end if;
      select * into price from public.booking_price_at_percent(new.package_id, new.headcount, v_pct);
      new.package_value := price.package_value;
      new.tax_amount    := price.tax_amount;
      new.total_amount  := price.total_amount;
      new.offer_id := old.offer_id; new.offer_percent := old.offer_percent; new.applied_discount_percent := old.applied_discount_percent;
      return new;
    end if;
    -- unpaid and the package was changed: price it like a new booking (below)
  end if;

  -- new booking (or unpaid package change): the effective percent right now, from the database clock
  select * into eff from public.package_effective_discount(new.package_id, now());
  if not found then raise exception 'Invalid package selected' using errcode = 'P0001'; end if;

  -- The customer saw an offer (quoted_offer_id) that covers this package. Refuse only if they would now pay MORE than they saw.
  -- "What they saw" = the larger of that offer's percent and the package's saved discount. A quoted offer that does not cover
  -- this package is ignored (pricing never depends on what the app sends).
  if TG_OP = 'INSERT' and new.quoted_offer_id is not null then
    select o.percent into v_quoted_pct
      from public.venue_offers o join public.venue_offer_packages op on op.offer_id = o.id
     where o.id = new.quoted_offer_id and op.package_id = new.package_id;
    if v_quoted_pct is not null then
      v_seen_pct := greatest(v_quoted_pct, eff.saved_percent);
      if eff.applied_percent < v_seen_pct then
        select * into price from public.booking_price_at_percent(new.package_id, new.headcount, eff.applied_percent);
        select * into seen  from public.booking_price_at_percent(new.package_id, new.headcount, v_seen_pct);
        raise exception 'The offer you saw is no longer available. The total for this booking is now Rs. % (it was Rs. % with the offer).',
          to_char(price.total_amount, 'FM999999990.00'), to_char(seen.total_amount, 'FM999999990.00')
          using errcode = 'P0001';
      end if;
    end if;
  end if;

  select * into price from public.booking_price_at_percent(new.package_id, new.headcount, eff.applied_percent);
  new.package_value := price.package_value;
  new.tax_amount    := price.tax_amount;
  new.total_amount  := price.total_amount;
  new.offer_id                 := case when eff.offer_applies then eff.offer_id      end;
  new.offer_percent            := case when eff.offer_applies then eff.offer_percent end;
  new.applied_discount_percent := eff.applied_percent;
  return new;
end;
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. protect_booking_core_fields(): identical to the live function, plus the four new columns are frozen for non-trusted callers.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.protect_booking_core_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare is_trusted_caller boolean; event_ts timestamptz;
begin
  is_trusted_caller := (auth.role() = 'service_role'
    or exists (select 1 from partner_users pu where pu.venue_id = new.venue_id and pu.id = auth.uid())
    or exists (select 1 from admin_users au where au.id = auth.uid()));
  if not is_trusted_caller then
    event_ts := public.event_start_ist(old.event_date, old.event_time);
    if new.status = 'cancelled' and old.status = 'pending' then
      new.cancelled_at := now();
    elsif old.status = 'accepted' and old.partner_disclosure_note is not null and old.disclosure_response is null
          and new.disclosure_response in ('approved','declined') then
      if new.disclosure_response = 'declined' then
        new.status := 'rejected'; new.rejection_reason := 'Customer declined due to disclosed venue conflict.';
      else
        new.status := 'accepted'; new.rejection_reason := old.rejection_reason;
      end if;
      new.cancellation_reason := old.cancellation_reason; new.cancelled_at := old.cancelled_at;
    else
      new.status := old.status; new.cancellation_reason := old.cancellation_reason; new.cancelled_at := old.cancelled_at;
      new.disclosure_response := old.disclosure_response; new.rejection_reason := old.rejection_reason;
    end if;
    if event_ts <= now() + interval '48 hours' then new.menu_finalized_at := old.menu_finalized_at; end if;
    new.event_started_at := old.event_started_at; new.partner_disclosure_note := old.partner_disclosure_note;
    new.customer_id := old.customer_id; new.venue_id := old.venue_id; new.package_id := old.package_id;
    new.total_amount := old.total_amount; new.package_value := old.package_value; new.tax_amount := old.tax_amount;
    new.deposit_amount := old.deposit_amount; new.deposit_tier := old.deposit_tier; new.booking_type := old.booking_type;
    new.partner_response_deadline := old.partner_response_deadline; new.payment_deadline := old.payment_deadline;
    new.headcount := old.headcount; new.male_count := old.male_count; new.female_count := old.female_count;
    new.event_date := old.event_date; new.event_time := old.event_time;
    -- limited-offers: the price lock is never editable by a customer
    new.offer_id := old.offer_id; new.offer_percent := old.offer_percent;
    new.applied_discount_percent := old.applied_discount_percent; new.quoted_offer_id := old.quoted_offer_id;
  end if;
  return new;
end;
$fn$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Partner price-edit block. While a package is covered by an ACTIVE offer, only an admin (or the service role / a database
--    job with no signed-in user) can change price_per_head, discount_percent or alcohol_amount_per_head. Everything else on the
--    package stays editable, and so does a package that is not covered by the offer.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.enforce_package_offer_price_lock()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
declare v_end timestamptz;
begin
  if auth.uid() is null or auth.role() = 'service_role' then return new; end if;
  if exists (select 1 from public.admin_users au where au.id = auth.uid()) then return new; end if;
  if new.price_per_head          is not distinct from old.price_per_head
     and new.discount_percent        is not distinct from old.discount_percent
     and new.alcohol_amount_per_head is not distinct from old.alcohol_amount_per_head then
    return new;
  end if;
  select max(o.ends_at) into v_end
    from public.venue_offer_packages op join public.venue_offers o on o.id = op.offer_id
   where op.package_id = old.id and o.starts_at <= now() and now() < o.ends_at;
  if v_end is not null then
    raise exception 'This package has a PAXO offer running until % IST, so its price, discount and alcohol amount can''t be changed until then. Other details can still be edited.',
      to_char(v_end at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM')
      using errcode = 'P0001';
  end if;
  return new;
end;
$fn$;
revoke all on function public.enforce_package_offer_price_lock() from public, anon, authenticated;
create trigger trg_enforce_package_offer_price_lock
  before update of price_per_head, discount_percent, alcohol_amount_per_head on public.venue_packages
  for each row execute function public.enforce_package_offer_price_lock();

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. Customer read RPC: the active offers customers may see. Returns ONLY the offer id, the package, the percent, the end time
--     and the database time (for the countdown). The note, the creator and the venue_agreed flag are not returned.
--     Only packages a customer can see today (published, not on hold, approved + active venue). Open to anon (browsing).
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.get_active_venue_offers()
returns table (offer_id uuid, package_id uuid, percent integer, ends_at timestamptz, server_now timestamptz)
language sql
stable
security definer
set search_path = public
as $fn$
  select o.id, op.package_id, o.percent, o.ends_at, now()
    from public.venue_offers o
    join public.venue_offer_packages op on op.offer_id = o.id
    join public.venue_packages p on p.id = op.package_id
    join public.venues v on v.id = p.venue_id
   where o.starts_at <= now() and now() < o.ends_at
     and p.is_published = true and p.admin_hold = false
     and v.status = 'approved' and v.venue_state = 'active'
$fn$;
revoke all on function public.get_active_venue_offers() from public, anon, authenticated;
grant execute on function public.get_active_venue_offers() to anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 11. Admin RPCs. admin_users check inside; EXECUTE only for signed-in users (the check rejects non-admins) and the service role.
-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.admin_create_venue_offer(
  p_venue_id       uuid,
  p_package_ids    uuid[],            -- NULL = every package of the venue that is published and not on hold right now
  p_percent        integer,
  p_venue_agreed   boolean,
  p_note           text,
  p_duration_hours integer     default null,   -- preset: 2, 6, 12 or 24   (give this OR p_ends_at)
  p_ends_at        timestamptz default null    -- custom end: at least 15 minutes and at most 72 hours from now
) returns uuid
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_uid uuid := auth.uid();
  v_venue record; v_ends timestamptz; v_existing_end timestamptz; v_pkgs uuid[]; v_n integer; v_id uuid;
begin
  if v_uid is null or not exists (select 1 from public.admin_users au where au.id = v_uid) then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  if p_percent is null or p_percent < 5 or p_percent > 50 then
    raise exception 'The offer must be between 5%% and 50%%.' using errcode = 'P0001';
  end if;
  if p_venue_agreed is not true then
    raise exception 'Confirm that the venue has agreed to this offer.' using errcode = 'P0001';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Add a note about how the venue agreed.' using errcode = 'P0001';
  end if;
  if (p_duration_hours is null) = (p_ends_at is null) then
    raise exception 'Choose either a preset duration or a custom end time.' using errcode = 'P0001';
  end if;
  if p_duration_hours is not null then
    if p_duration_hours not in (2, 6, 12, 24) then
      raise exception 'The duration must be 2, 6, 12 or 24 hours, or a custom end time.' using errcode = 'P0001';
    end if;
    v_ends := now() + make_interval(hours => p_duration_hours);
  else
    if p_ends_at < now() + interval '15 minutes' then
      raise exception 'The end time must be at least 15 minutes from now.' using errcode = 'P0001';
    end if;
    if p_ends_at > now() + interval '72 hours' then
      raise exception 'An offer can run for at most 72 hours.' using errcode = 'P0001';
    end if;
    v_ends := p_ends_at;
  end if;

  -- lock the venue row so two admins cannot start two offers at once (the exclusion constraint is the hard guarantee)
  select id, status, venue_state into v_venue from public.venues where id = p_venue_id for update;
  if not found then raise exception 'Venue not found.' using errcode = 'P0001'; end if;
  if v_venue.status <> 'approved' or v_venue.venue_state <> 'active' then
    raise exception 'Offers can only run on approved, active venues.' using errcode = 'P0001';
  end if;
  select max(o.ends_at) into v_existing_end from public.venue_offers o
   where o.venue_id = p_venue_id and o.starts_at <= now() and now() < o.ends_at;
  if v_existing_end is not null then
    raise exception 'This venue already has an offer running until % IST. End it first.',
      to_char(v_existing_end at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH12:MI AM') using errcode = 'P0001';
  end if;

  if p_package_ids is null then
    select array_agg(p.id) into v_pkgs from public.venue_packages p
     where p.venue_id = p_venue_id and p.is_published = true and p.admin_hold = false;
  else
    select array_agg(distinct x) into v_pkgs from unnest(p_package_ids) as x;
  end if;
  if v_pkgs is null or cardinality(v_pkgs) = 0 then
    raise exception 'Pick at least one package.' using errcode = 'P0001';
  end if;
  select count(*) into v_n from public.venue_packages p where p.venue_id = p_venue_id and p.id = any (v_pkgs);
  if v_n <> cardinality(v_pkgs) then
    raise exception 'One or more of the chosen packages do not belong to this venue.' using errcode = 'P0001';
  end if;

  begin
    insert into public.venue_offers (venue_id, percent, ends_at, venue_agreed, agreement_note, created_by)
    values (p_venue_id, p_percent, v_ends, true, btrim(p_note), v_uid)
    returning id into v_id;
  exception when exclusion_violation then
    raise exception 'This venue already has an offer running. End it first.' using errcode = 'P0001';
  end;
  insert into public.venue_offer_packages (offer_id, package_id) select v_id, unnest(v_pkgs);
  return v_id;
end;
$fn$;
revoke all on function public.admin_create_venue_offer(uuid, uuid[], integer, boolean, text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_create_venue_offer(uuid, uuid[], integer, boolean, text, integer, timestamptz) to authenticated;

create or replace function public.admin_end_venue_offer(p_offer_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_uid uuid := auth.uid();
  o record; v_end timestamptz;
begin
  if v_uid is null or not exists (select 1 from public.admin_users au where au.id = v_uid) then
    raise exception 'Admins only.' using errcode = '42501';
  end if;
  select * into o from public.venue_offers where id = p_offer_id for update;
  if not found then raise exception 'Offer not found.' using errcode = 'P0001'; end if;
  if not (o.starts_at <= now() and now() < o.ends_at) then
    raise exception 'This offer has already ended.' using errcode = 'P0001';
  end if;
  v_end := greatest(now(), o.starts_at + interval '1 microsecond');
  update public.venue_offers set ends_at = v_end, ended_early_at = now(), ended_by = v_uid where id = p_offer_id;
  return v_end;
end;
$fn$;
revoke all on function public.admin_end_venue_offer(uuid) from public, anon, authenticated;
grant execute on function public.admin_end_venue_offer(uuid) to authenticated;
