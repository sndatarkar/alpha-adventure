begin;

alter table public.bookings add column if not exists room_selection jsonb;

-- Keep the existing six-argument pricing function for unmodified callers.
create or replace function public.price_booking(
  _trek_id uuid, _departure_id uuid, _adults int, _children int,
  _addons jsonb, _boarding_id uuid, _room_selection jsonb
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _priced jsonb;
  _row jsonb;
  _room_rate bigint;
  _total bigint;
begin
  _priced := price_booking(_trek_id, _departure_id, _adults, _children, _addons, _boarding_id);
  if _room_selection is null then
    return _priced;
  end if;

  if jsonb_typeof(_room_selection->'row') is distinct from 'number'
    or coalesce(_room_selection->>'row', '') !~ '^([0-9]|1[0-9])$'
    or coalesce(_room_selection->>'sharing', '') not in ('double', 'triple')
    or nullif(_room_selection->>'route', '') is null then
    raise exception 'Invalid room-sharing selection' using errcode = 'check_violation';
  end if;

  select (trip_cost->'rows')->((_room_selection->>'row')::int) into _row
  from treks where id = _trek_id;
  if _row->>'route' is distinct from _room_selection->>'route'
    or jsonb_typeof(_row->(_room_selection->>'sharing')) is distinct from 'number' then
    raise exception 'Room-sharing option is no longer available' using errcode = 'check_violation';
  end if;

  _room_rate := (_row->>(_room_selection->>'sharing'))::bigint;
  if _room_rate < 0 then
    raise exception 'Invalid room-sharing price' using errcode = 'check_violation';
  end if;
  _total := _room_rate * (_adults + _children) + (_priced->>'addons_total')::bigint + (_priced->>'boarding_total')::bigint;
  return _priced || jsonb_build_object(
    'price_adult', _room_rate, 'price_child', _room_rate, 'subtotal', _total, 'grand_total', _total
  );
end $$;

revoke execute on function public.price_booking(uuid, uuid, integer, integer, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.price_booking(uuid, uuid, integer, integer, jsonb, uuid, jsonb) to service_role;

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
  if _b.room_selection is not null and (_priced->>'price_adult')::bigint is distinct from _b.price_adult then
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
    grand_total    = _total,
    status         = 'pending_payment',
    expires_at     = now() + interval '30 minutes'
  where id = _booking_id returning * into _b;
  return _b;
end $$;

commit;
