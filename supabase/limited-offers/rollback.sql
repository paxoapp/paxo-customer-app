-- Undo limited-offers completely. Run it as ONE transaction.
-- It puts back the three live functions exactly as they were before the migration (definitions copied from pg_get_functiondef
-- on 2026-12-04, before anything was applied), then drops everything the migration added.
-- WARNING: dropping the four bookings columns deletes the stored offer snapshot of any booking made while offers existed.
-- The money on those bookings (package_value, tax_amount, total_amount, deposit_amount) is NOT touched.

-- 1. the partner price-edit block
drop trigger  if exists trg_enforce_package_offer_price_lock on public.venue_packages;
drop function if exists public.enforce_package_offer_price_lock();

-- 2. the previous functions, exactly as they were live
CREATE OR REPLACE FUNCTION public.booking_price_preview(p_package_id uuid, p_headcount integer)
 RETURNS TABLE(package_value numeric, tax_amount numeric, total_amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pkg record; rate record; eff_factor numeric; eff_price numeric; eff_alcohol numeric;
        gst_line numeric := 0; vat_line numeric := 0; pv numeric;
begin
  select p.price_per_head, coalesce(p.discount_percent, 0) as disc, p.gst_mode, p.includes_alcohol,
         coalesce(p.alcohol_amount_per_head, 0) as alc, v.city
    into pkg from public.venue_packages p join public.venues v on v.id = p.venue_id where p.id = p_package_id;
  if pkg.price_per_head is null then raise exception 'Invalid package selected' using errcode = 'P0001'; end if;
  eff_factor := 1 - pkg.disc / 100.0;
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
end $function$;

CREATE OR REPLACE FUNCTION public.compute_booking_total()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  pkg record; price record;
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
  end if;
  -- package value, tax and total come from the one shared pricing function
  select * into price from public.booking_price_preview(new.package_id, new.headcount);
  new.package_value := price.package_value;
  new.tax_amount    := price.tax_amount;
  new.total_amount  := price.total_amount;
  return new;
end; $function$;

CREATE OR REPLACE FUNCTION public.protect_booking_core_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  end if;
  return new;
end; $function$;

-- 3. drop what the migration added (functions first, then the bookings columns, then the tables)
drop function if exists public.admin_end_venue_offer(uuid);
drop function if exists public.admin_create_venue_offer(uuid, uuid[], integer, boolean, text, integer, timestamptz);
drop function if exists public.get_active_venue_offers();
drop function if exists public.package_effective_discount(uuid, timestamptz);
drop function if exists public.booking_price_at_percent(uuid, integer, integer);

alter table public.bookings
  drop constraint if exists bookings_offer_percent_range,
  drop constraint if exists bookings_applied_percent_range,
  drop column if exists quoted_offer_id,
  drop column if exists offer_id,
  drop column if exists offer_percent,
  drop column if exists applied_discount_percent;

drop table if exists public.venue_offer_packages;
drop function if exists public.venue_offer_packages_same_venue();
drop table if exists public.venue_offers;

-- btree_gist was installed by the migration only for the exclusion constraint. If something else started using it in the meantime
-- the drop is refused (no CASCADE); the block below then just leaves it installed instead of failing the whole rollback.
do $$
begin
  drop extension if exists btree_gist;
exception when others then
  raise notice 'btree_gist left installed: %', sqlerrm;
end
$$;
