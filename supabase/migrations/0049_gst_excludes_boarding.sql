begin;

-- GST is charged on trek, rooms and add-ons, but never on the boarding point charge.
-- Identical to 0048 except for the taxable amount; finalize_booking picks it up from here.
-- Mirrors the GST estimate in BookingFlow.tsx; keep the two in lockstep.
-- Apply after 0048, together with the matching checkout code. Safe to re-run.
-- Bookings already reserved keep the GST they were quoted.
create or replace function public.price_booking(
  _trek_id uuid, _departure_id uuid, _adults int, _children int,
  _addons jsonb, _boarding_id uuid, _room_selection jsonb
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _priced jsonb;
  _gst jsonb;
  _percent numeric := 0;
  _subtotal bigint;
  _taxable bigint;
  _tax bigint;
begin
  _priced := price_booking_before_tax(_trek_id, _departure_id, _adults, _children, _addons, _boarding_id, _room_selection);
  select trip_cost->'gst_percent' into _gst from treks where id = _trek_id;
  if jsonb_typeof(_gst) = 'number' then _percent := (_gst #>> '{}')::numeric; end if;
  if _percent < 0 or _percent > 40 then
    raise exception 'Invalid GST rate' using errcode = 'check_violation';
  end if;
  _subtotal := (_priced->>'subtotal')::bigint;
  _taxable := _subtotal - coalesce((_priced->>'boarding_total')::bigint, 0);
  _tax := round(_taxable * _percent / 10000)::bigint * 100;
  return _priced || jsonb_build_object('tax_amount', _tax, 'grand_total', _subtotal + _tax);
end $$;

revoke execute on function public.price_booking(uuid, uuid, integer, integer, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.price_booking(uuid, uuid, integer, integer, jsonb, uuid, jsonb) to service_role;

commit;
