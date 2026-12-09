create or replace function public.apply_trek_base_price(_trek_id uuid, _base_price bigint)
returns void language plpgsql set search_path = public as $$
begin
  if _base_price is null or _base_price < 0 then
    raise exception 'Invalid base price' using errcode = 'check_violation';
  end if;

  update treks set base_price = _base_price where id = _trek_id and deleted_at is null;
  if not found then raise exception 'Trek not found'; end if;

  update trek_departures set price_override = null
  where trek_id = _trek_id
    and start_date >= (now() at time zone 'Asia/Kolkata')::date
    and status not in ('cancelled', 'completed')
    and price_override is not null;
end;
$$;

revoke execute on function public.apply_trek_base_price(uuid, bigint) from public, anon, authenticated;
grant execute on function public.apply_trek_base_price(uuid, bigint) to service_role;
