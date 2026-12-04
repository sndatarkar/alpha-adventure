alter table public.treks add column if not exists trip_cost jsonb;

-- Save the quote table and checkout add-ons together. Retire removed add-ons
-- so historical booking line items keep their references.
create or replace function public.save_trek_trip_cost(
  _slug text, _cost jsonb, _addons jsonb
) returns jsonb language plpgsql set search_path = public as $$
declare
  _trek_id uuid;
  _addon record;
begin
  update treks set trip_cost = _cost where slug = _slug and deleted_at is null
    returning id into strict _trek_id;

  update trek_addons set active = false
    where trek_id = _trek_id and active
      and not exists (
        select 1 from jsonb_to_recordset(_addons) as a(id uuid)
        where a.id = trek_addons.id
      );

  for _addon in
    select a.*, (a.ordinality - 1)::int as position
    from rows from (jsonb_to_recordset(_addons) as (id uuid, name text, price bigint))
      with ordinality as a
  loop
    if _addon.id is null then
      insert into trek_addons (trek_id, name, price, position)
        values (_trek_id, _addon.name, _addon.price, _addon.position);
    else
      update trek_addons set name = _addon.name, price = _addon.price, position = _addon.position
        where id = _addon.id and trek_id = _trek_id and active;
      if not found then
        raise exception 'Add-on no longer available for editing' using errcode = 'check_violation';
      end if;
    end if;
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'price', price) order by position, id)
    from trek_addons where trek_id = _trek_id and active
  ), '[]'::jsonb);
end;
$$;

revoke execute on function public.save_trek_trip_cost(text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_trek_trip_cost(text, jsonb, jsonb) to service_role;

update public.treks
set trip_cost = '{
  "rows": [
    {"route":"Shimla - Shimla","note":"","double":1699900,"triple":1549900},
    {"route":"Delhi - Delhi","note":"","double":1949900,"triple":1799900},
    {"route":"Nagpur - Nagpur","note":"3 AC Train, subject to availability","double":2249900,"triple":2099900}
  ],
  "notes":"Rail prices apply to Superfast Express trains. Premium trains such as Duronto and Rajdhani are excluded."
}'::jsonb
where slug = 'spiti-valley' and trip_cost is null and deleted_at is null;
