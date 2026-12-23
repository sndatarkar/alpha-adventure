begin;

-- Admins can define their own sharing options per trek in trip_cost.rooms:
--   [{ "id", "name", "sleeps", "selling", "discounted" }]  (paise)
-- When present, `rooms` replaces the fixed triple/double/single `rates`, and each
-- priced line also snapshots the option's name as `label` for the receipt.
-- Treks without `rooms`, and legacy single-route selections, price exactly as in 0042.
--
-- Apply this BEFORE deploying code that saves trip_cost.rooms. It is safe to run
-- while the previous code is live.
create or replace function public.price_booking(
  _trek_id uuid, _departure_id uuid, _adults int, _children int,
  _addons jsonb, _boarding_id uuid, _room_selection jsonb
) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  _priced jsonb;
  _row jsonb;
  _room jsonb;
  _cost jsonb;
  _rate_value jsonb;
  _room_rate bigint;
  _total bigint;
  _sharing text;
  _quantity int;
  _count int := 0;
  _room_subtotal bigint := 0;
  _quantities jsonb;
  _lines jsonb := '[]'::jsonb;
begin
  _priced := price_booking(_trek_id, _departure_id, _adults, _children, _addons, _boarding_id);
  if _room_selection is null then
    return _priced;
  end if;

  select trip_cost into _cost from treks where id = _trek_id;

  if jsonb_typeof(_cost->'rooms') = 'array' and _room_selection ? 'quantities' and not (_room_selection ? 'route') then
    _quantities := _room_selection->'quantities';
    if jsonb_typeof(_quantities) is distinct from 'object' then
      raise exception 'Invalid room-sharing selection' using errcode = 'check_violation';
    end if;
    for _sharing in select jsonb_object_keys(_quantities) loop
      if jsonb_typeof(_quantities->_sharing) is distinct from 'number'
        or (_quantities->>_sharing) !~ '^([0-9]|[1-3][0-9]|40)$' then
        raise exception 'Invalid room-sharing quantity' using errcode = 'check_violation';
      end if;
      if (_quantities->>_sharing)::int > 0 and not exists (
        select 1 from jsonb_array_elements(_cost->'rooms') as t(room) where room->>'id' = _sharing
      ) then
        raise exception 'Room-sharing option is no longer available' using errcode = 'check_violation';
      end if;
    end loop;

    for _room in select room from jsonb_array_elements(_cost->'rooms') with ordinality as t(room, position) order by position loop
      _quantity := coalesce((_quantities->>(_room->>'id'))::int, 0);
      if _quantity = 0 then continue; end if;
      _rate_value := coalesce(nullif(_room->'discounted', 'null'::jsonb), _room->'selling');
      if jsonb_typeof(_rate_value) is distinct from 'number' then
        raise exception 'Room-sharing option is no longer available' using errcode = 'check_violation';
      end if;
      _room_rate := (_rate_value #>> '{}')::bigint;
      if _room_rate < 0 then
        raise exception 'Invalid room-sharing price' using errcode = 'check_violation';
      end if;
      _count := _count + _quantity;
      _room_subtotal := _room_subtotal + _room_rate * _quantity;
      _lines := _lines || jsonb_build_array(jsonb_build_object(
        'sharing', _room->>'id', 'label', _room->>'name', 'quantity', _quantity, 'rate', _room_rate));
    end loop;
    if _count <> _adults + _children then
      raise exception 'Choose a room-sharing rate for every traveller' using errcode = 'check_violation';
    end if;
    _total := (_priced->>'subtotal')::bigint + _room_subtotal;
    return _priced || jsonb_build_object(
      'room_lines', _lines, 'room_total', _room_subtotal, 'room_pricing', 'add_on',
      'subtotal', _total, 'grand_total', _total
    );
  end if;

  if _room_selection ? 'route' or not (_room_selection ? 'quantities') then
    if coalesce(_room_selection->>'row', '') !~ '^([0-9]|1[0-9])$'
      or nullif(_room_selection->>'route', '') is null then
      raise exception 'Invalid room-sharing selection' using errcode = 'check_violation';
    end if;
    _row := (_cost->'rows')->((_room_selection->>'row')::int);
    if _row->>'route' is distinct from _room_selection->>'route' then
      raise exception 'Room-sharing option is no longer available' using errcode = 'check_violation';
    end if;
  end if;
  if _room_selection ? 'quantities' then
    _quantities := _room_selection->'quantities';
    if jsonb_typeof(_quantities) is distinct from 'object' then
      raise exception 'Invalid room-sharing selection' using errcode = 'check_violation';
    end if;
    foreach _sharing in array array['triple', 'double', 'single'] loop
      if jsonb_typeof(_quantities->_sharing) is distinct from 'number'
        or coalesce(_quantities->>_sharing, '') !~ '^([0-9]|[1-3][0-9]|40)$' then
        raise exception 'Invalid room-sharing quantity' using errcode = 'check_violation';
      end if;
      _quantity := (_quantities->>_sharing)::int;
      if _quantity = 0 then continue; end if;
      if _room_selection ? 'route' then
        _rate_value := _row->_sharing;
      elsif _cost ? 'rates' then
        _rate_value := coalesce(nullif(_cost->'rates'->_sharing->'discounted', 'null'::jsonb), _cost->'rates'->_sharing->'selling');
      else
        _rate_value := _cost->'rows'->0->_sharing;
      end if;
      if jsonb_typeof(_rate_value) is distinct from 'number' then
        raise exception 'Room-sharing option is no longer available' using errcode = 'check_violation';
      end if;
      _room_rate := (_rate_value #>> '{}')::bigint;
      if _room_rate < 0 then
        raise exception 'Invalid room-sharing price' using errcode = 'check_violation';
      end if;
      _count := _count + _quantity;
      _room_subtotal := _room_subtotal + _room_rate * _quantity;
      _lines := _lines || jsonb_build_array(jsonb_build_object('sharing', _sharing, 'quantity', _quantity, 'rate', _room_rate));
    end loop;
    if _count <> _adults + _children then
      raise exception 'Choose a room-sharing rate for every traveller' using errcode = 'check_violation';
    end if;
    -- _priced.subtotal already = trek price x travellers + add-ons + boarding.
    _total := (_priced->>'subtotal')::bigint + _room_subtotal;
    return _priced || jsonb_build_object(
      'room_lines', _lines, 'room_total', _room_subtotal, 'room_pricing', 'add_on',
      'subtotal', _total, 'grand_total', _total
    );
  end if;

  if coalesce(_room_selection->>'sharing', '') not in ('double', 'triple')
    or _row->>'route' is distinct from _room_selection->>'route'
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

-- Room lines without their names, so renaming an option (or first saving a trek's
-- own options) while a guest is checking out is not mistaken for a price change.
create or replace function public.room_line_prices(_lines jsonb)
returns jsonb language sql immutable set search_path = public as $$
  select jsonb_agg(line - 'label' order by position)
  from jsonb_array_elements(_lines) with ordinality as t(line, position)
$$;
revoke execute on function public.room_line_prices(jsonb) from public, anon, authenticated;
grant execute on function public.room_line_prices(jsonb) to service_role;

-- finalize_booking: identical to 0040 except it compares room prices, not names.
-- The booking keeps the names the guest saw.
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
    grand_total    = _total,
    status         = 'pending_payment',
    expires_at     = now() + interval '30 minutes'
  where id = _booking_id returning * into _b;
  return _b;
end $$;

revoke execute on function public.finalize_booking(uuid, bigint) from public, anon, authenticated;
grant execute on function public.finalize_booking(uuid, bigint) to service_role;

commit;
