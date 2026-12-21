-- Wallet totals stay per customer. Prefer a booking linked to a cancellation
-- credit, otherwise show the most recent paid booking for context.
begin;
create view public.travel_coin_summary with (security_invoker=true) as
select r.*, nullif(trim(concat_ws(' ',p.first_name,p.last_name)),'') as customer,
       b.trek_id,b.trek_title,b.reference,b.departure_date,b.linked,
       public.travel_available(r.id) as available
from public.travel_coin_recipients r
join public.profiles p on p.id=r.id
left join lateral (
  select x.trek_id,x.trek_title,x.reference,x.departure_date,
         c.id is not null as linked
  from public.bookings x
  left join public.points_ledger c on c.booking_id=x.id and c.user_id=r.id and c.travel_action='cancellation'
  where x.user_id=r.id and (x.amount_paid>0 or c.id is not null)
  order by c.created_at desc nulls last,x.created_at desc,x.id limit 1
) b on true;
revoke all on public.travel_coin_summary from public,anon,authenticated;
grant select on public.travel_coin_summary to service_role;
notify pgrst,'reload schema';
commit;
