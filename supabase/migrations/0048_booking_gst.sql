begin;

-- GST per trek, set by admins in trip_cost.gst_percent (a number, e.g. 5). It is added
-- on top of the whole booking (trek + rooms + add-ons + boarding), rounded to the rupee.
-- Mirrors gstAmount() in src/lib/tripCost.ts; keep the two in lockstep.
-- Treks without gst_percent price exactly as before, and existing bookings are untouched.
--
-- Apply this BEFORE deploying the code that saves trip_cost.gst_percent. Safe to re-run,
-- and safe while the previous code is live.

-- The 0046 pricing keeps its body and grants under a new name. Change room pricing
-- there; redefining the 7-argument price_booking would drop GST.
do $$ begin
  if to_regprocedure('public.price_booking_before_tax(uuid,uuid,integer,integer,jsonb,uuid,jsonb)') is null then
    alter function public.price_booking(uuid, uuid, integer, integer, jsonb, uuid, jsonb) rename to price_booking_before_tax;
  end if;
end $$;

create or replace function public.price_booking(
  _trek_id uuid, _departure_id uuid, _adults int, _children int,
  _addons jsonb, _boarding_id uuid, _room_selection jsonb
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _priced jsonb;
  _gst jsonb;
  _percent numeric := 0;
  _subtotal bigint;
  _tax bigint;
begin
  _priced := price_booking_before_tax(_trek_id, _departure_id, _adults, _children, _addons, _boarding_id, _room_selection);
  select trip_cost->'gst_percent' into _gst from treks where id = _trek_id;
  if jsonb_typeof(_gst) = 'number' then _percent := (_gst #>> '{}')::numeric; end if;
  if _percent < 0 or _percent > 40 then
    raise exception 'Invalid GST rate' using errcode = 'check_violation';
  end if;
  _subtotal := (_priced->>'subtotal')::bigint;
  _tax := round(_subtotal * _percent / 10000)::bigint * 100;
  return _priced || jsonb_build_object('tax_amount', _tax, 'grand_total', _subtotal + _tax);
end $$;

revoke execute on function public.price_booking(uuid, uuid, integer, integer, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.price_booking(uuid, uuid, integer, integer, jsonb, uuid, jsonb) to service_role;

-- finalize_booking: identical to 0046 except it also stores the GST.
create or replace function finalize_booking(_booking_id uuid, _expected_total bigint default null)
returns bookings language plpgsql security definer set search_path = public as $$
declare _b bookings; _priced jsonb; _total bigint; _seats int;
begin
  select * into _b from bookings where id = _booking_id for update;
  if not found then raise exception 'booking not found'; end if;
  if _b.user_id is null then raise exception 'booking has no user' using errcode='check_violation'; end if;
  if _b.status <> 'pending_auth' then
    raise exception 'booking not in pending_auth (is %)', _b.status using errcode='check_violation'; end if;

  _priced := price_booking(_b.trek_id, _b.departure_id, _b.adults, _b.children,
    coalesce((select jsonb_agg(jsonb_build_object('addon_id', addon_id, 'quantity', quantity))
              from booking_addons where booking_id = _booking_id), '[]'::jsonb),
    _b.boarding_location_id, _b.room_selection);
  if (_b.room_selection ? 'quantities' and room_line_prices(_priced->'room_lines') is distinct from room_line_prices(_b.room_selection->'lines'))
    or (_b.room_selection ? 'sharing' and (_priced->>'price_adult')::bigint is distinct from _b.price_adult) then
    raise exception 'Room-sharing price changed. Start a new booking.' using errcode='check_violation';
  end if;
  _total := (_priced->>'grand_total')::bigint;
  if _expected_total is not null and _expected_total <> _total then
    raise exception 'price mismatch: expected %, got %', _expected_total, _total using errcode='check_violation'; end if;

  perform expire_stale_departure_bookings(_b.departure_id);  -- free lapsed holds first
  _seats := _b.adults + _b.children;
  perform reserve_departure_seats(_b.departure_id, _seats);  -- raises if oversold

  update bookings set
    price_adult    = (_priced->>'price_adult')::bigint,
    price_child    = (_priced->>'price_child')::bigint,
    addons_total   = (_priced->>'addons_total')::bigint,
    boarding_total = (_priced->>'boarding_total')::bigint,
    boarding_name  = _priced->>'boarding_name',
    subtotal       = (_priced->>'subtotal')::bigint,
    tax_amount     = (_priced->>'tax_amount')::bigint,
    grand_total    = _total,
    status         = 'pending_payment',
    expires_at     = now() + interval '30 minutes'
  where id = _booking_id returning * into _b;
  return _b;
end $$;

revoke execute on function public.finalize_booking(uuid, bigint) from public, anon, authenticated;
grant execute on function public.finalize_booking(uuid, bigint) to service_role;

commit;
