-- Read only through the admin-gated server. Never expose wallet totals to clients directly.
begin;
create view public.travel_coin_recipients with (security_invoker=true) as
select p.id,p.email,coalesce(nullif(trim(p.phone),''),contact.phone) as mobile,
       coalesce(credits.issued,0)::bigint as issued, credits.last_issued
from public.profiles p
left join (
  select user_id,sum(points) as issued,max(created_at) as last_issued
  from public.points_ledger where travel_action in ('credit','cancellation')
  group by user_id
) credits on credits.user_id=p.id
left join lateral (
  select trim(b.contact_phone) as phone from public.bookings b
  where b.user_id=p.id and nullif(trim(b.contact_phone),'') is not null
  order by b.created_at desc limit 1
) contact on true
where p.deleted_at is null;
revoke all on public.travel_coin_recipients from public, anon, authenticated;
grant select on public.travel_coin_recipients to service_role;
notify pgrst,'reload schema';
commit;
