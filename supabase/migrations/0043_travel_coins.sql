-- Lifetime Travel Coins. Store hundredths of a coin (paise) so split payments
-- reconcile exactly. Older points entries belong to a separate program.
begin;
alter table points_ledger
  add column travel_action text check (travel_action in ('credit','debit','cancellation','spent','restored')),
  add column actor_id uuid references profiles(id),
  add column request_id uuid unique,
  add column payment_id uuid references payments(id) unique,
  add constraint travel_lifetime check (travel_action is null or (expires_at is null and points <> 0));
create unique index one_travel_credit on points_ledger(booking_id,travel_action)
  where travel_action in ('cancellation','restored');
alter table payments add column coin_paise bigint not null default 0 check(coin_paise>=0),
  add column coin_hold_until timestamptz;
create index coin_holds on payments(booking_id) where coin_paise>0 and status='pending';
revoke insert,update,delete on points_ledger,payments from public,anon,authenticated;

create function travel_available(_user uuid) returns bigint
language sql stable set search_path=public as $$
  select (select coalesce(sum(points),0) from points_ledger where user_id=_user and travel_action is not null)
       - (select coalesce(sum(p.coin_paise),0) from payments p join bookings b on b.id=p.booking_id
          where b.user_id=_user and p.coin_paise>0 and p.status='pending' and p.failure_code is null
          and p.coin_hold_until>now() and ((p.kind='balance' and b.status='deposit_paid')
            or (p.kind<>'balance' and b.status='pending_payment' and b.expires_at>now())))
$$;

create function travel_adjust(_actor uuid, _user uuid, _booking uuid, _points bigint, _reason text, _request uuid)
returns bigint language plpgsql set search_path=public as $$
declare b bookings; action text; owner_id uuid := _user; cash bigint;
begin
  if not exists(select from user_roles where user_id=_actor and role='admin') then raise exception 'Admin only'; end if;
  if _request is null or _points is null or _points=0 or abs(_points)>1000000000 or
     length(trim(coalesce(_reason,''))) not between 1 and 240 then raise exception 'Invalid adjustment'; end if;
  if _booking is not null then
    select * into strict b from bookings where id=_booking for update;
    if b.status<>'cancelled' or _points<0 then raise exception 'Only cancelled bookings qualify'; end if;
    owner_id := b.user_id;
    select coalesce(sum(amount),0) into cash from payments p where p.booking_id=b.id and p.status='success'
      and not exists(select from refunds r where r.payment_id=p.id and r.status::text<>'failed');
    if _points>least(cash,b.amount_paid-coalesce((select -sum(points) from points_ledger
      where booking_id=b.id and travel_action='spent'),0)) then raise exception 'Credit exceeds cash paid'; end if;
    action := 'cancellation';
  else
    action := case when _points>0 then 'credit' else 'debit' end;
  end if;
  perform 1 from profiles where id=owner_id and deleted_at is null for update;
  if not found then raise exception 'Customer not found'; end if;
  if travel_available(owner_id)+_points<0 then raise exception 'Insufficient Travel Coins'; end if;
  insert into points_ledger(user_id,booking_id,points,type,note,actor_id,travel_action,request_id)
  values(owner_id,_booking,_points,case when _booking is null then 'adjustment' else 'refund_credit' end::points_txn_type,
    trim(_reason),_actor,action,_request);
  return travel_available(owner_id);
end $$;

-- Reserving coins and creating the gateway order share a transaction.
create function travel_reserve() returns trigger language plpgsql set search_path=public as $$
declare b bookings;
begin
  if new.coin_paise=0 then return new; end if;
  select * into strict b from bookings where id=new.booking_id for update;
  if b.user_id is null or new.amount<0 or new.status<>'pending' or
    (new.kind='balance' and (b.status<>'deposit_paid' or new.amount+new.coin_paise<>b.balance_due)) or
    (new.kind<>'balance' and (b.status<>'pending_payment' or b.expires_at<=now())) or
    (new.kind='full' and new.amount+new.coin_paise<>b.grand_total) or
    (new.kind='deposit' and new.amount+new.coin_paise>=b.grand_total)
    then raise exception 'Booking no longer payable'; end if;
  perform 1 from profiles where id=b.user_id for update;
  if exists(select from payments where booking_id=b.id and coin_paise>0 and status='pending'
    and failure_code is null and coin_hold_until>now() and kind=new.kind)
    then raise exception 'Travel Coins already reserved for this payment'; end if;
  if travel_available(b.user_id)<new.coin_paise then raise exception 'Insufficient Travel Coins'; end if;
  new.coin_hold_until := case when new.kind='balance' then now()+interval '30 minutes'
    else least(b.expires_at,now()+interval '30 minutes') end;
  return new;
end $$;
create trigger reserve_travel before insert on payments for each row execute function travel_reserve();

-- Reuse the existing verified settlement and its transition/seat guards.
alter function settle_gateway_payment(text,text,bigint,text,jsonb) rename to settle_before_travel;
revoke execute on function settle_before_travel(text,text,bigint,text,jsonb) from public,anon,authenticated,service_role;
create function settle_gateway_payment(_order_id text,_txn_id text,_amount bigint,_method text,_raw jsonb)
returns jsonb language plpgsql security definer set search_path=public as $$
declare p payments; b bookings; result jsonb;
begin
  select * into p from payments where merchant_order_id=_order_id for update;
  if not found or p.coin_paise=0 or p.status in ('success','refunded','partially_refunded') or p.failure_code='amount_mismatch' then
    return settle_before_travel(_order_id,_txn_id,_amount,_method,_raw);
  end if;
  select * into strict b from bookings where id=p.booking_id for update;
  perform 1 from profiles where id=b.user_id for update;
  if p.failure_code='coin_hold_released' and p.provider_txn_id=_txn_id then
    return jsonb_build_object('outcome','already_settled','booking_id',b.id,'payment_id',p.id);
  end if;
  if p.coin_hold_until<=now() or p.status<>'pending' or p.failure_code is not null or
     (p.kind<>'balance' and (b.status<>'pending_payment' or b.expires_at<=now())) or
     (p.kind='balance' and b.status<>'deposit_paid') then
    update payments set status='failed',failure_code='coin_hold_released',
      provider_txn_id=_txn_id,verified_at=now(),method=_method,raw_response=_raw where id=p.id;
    return jsonb_build_object('outcome','refund_required','booking_id',b.id,'payment_id',p.id);
  end if;
  result := settle_before_travel(_order_id,_txn_id,_amount,_method,_raw);
  if result->>'outcome' in ('confirmed','deposit_paid') then
    insert into points_ledger(user_id,booking_id,points,type,note,travel_action,payment_id)
      values(b.user_id,b.id,-p.coin_paise,'redeem',p.kind||' payment','spent',p.id);
    update bookings set points_redeemed=points_redeemed+p.coin_paise,
      amount_paid=case when p.kind='deposit' then p.amount+p.coin_paise else amount_paid end,
      deposit_amount=case when p.kind='deposit' then p.amount+p.coin_paise else deposit_amount end
    where id=b.id;
  end if;
  return result;
end $$;

-- No external payment is needed for all-coin charges or local simulations.
create function travel_checkout(_booking uuid,_kind text,_coins bigint,_cash bigint,_mock boolean)
returns text language plpgsql security definer set search_path=public as $$
declare ref text; oid text:='coins-'||gen_random_uuid(); result jsonb;
begin
  if _coins<=0 or (_cash<>0 and _mock is not true) then raise exception 'Invalid coin payment'; end if;
  insert into payments(booking_id,kind,coin_paise,amount,merchant_order_id,provider)
    values(_booking,_kind,_coins,_cash,oid,case when _cash=0 then 'travel_coins' else 'mock' end);
  result:=settle_gateway_payment(oid,oid,_cash,'travel_coins','{}');
  if result->>'outcome' not in ('deposit_paid','confirmed') then raise exception 'Settlement failed'; end if;
  select reference into strict ref from bookings where id=_booking;
  return ref;
end $$;

create function restore_travel() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into points_ledger(user_id,booking_id,points,type,note,travel_action)
    select user_id,booking_id,-sum(points),'refund_credit','Redeemed coins returned on cancellation','restored'
    from points_ledger where booking_id=new.id and travel_action='spent'
    group by user_id,booking_id on conflict do nothing;
  return new;
end $$;
create trigger restore_cancelled_coins after update of status on bookings for each row
  when (new.status='cancelled' and old.status is distinct from new.status) execute function restore_travel();

revoke execute on function travel_available(uuid),travel_adjust(uuid,uuid,uuid,bigint,text,uuid),
  travel_checkout(uuid,text,bigint,bigint,boolean),settle_gateway_payment(text,text,bigint,text,jsonb),
  travel_reserve(),restore_travel() from public,anon,authenticated;
grant execute on function travel_available(uuid),travel_adjust(uuid,uuid,uuid,bigint,text,uuid),
  travel_checkout(uuid,text,bigint,bigint,boolean),settle_gateway_payment(text,text,bigint,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
