-- Run on a local database with an admin and a part-paid test booking.
-- Every simulated transaction rolls back, including cancellation.
begin;
do $$
declare
  a uuid := (select user_id from user_roles where role='admin' limit 1);
  b bookings;
  original bigint;
  oid text := gen_random_uuid()::text;
  key uuid := gen_random_uuid();
begin
  select * into strict b from bookings where status='deposit_paid' and balance_due>100
    and user_id is not null and amount_paid>points_redeemed order by created_at desc limit 1 for update;
  original := travel_available(b.user_id);
  assert not has_function_privilege('authenticated','travel_checkout(uuid,text,bigint,bigint,boolean)','execute');
  assert not has_table_privilege('authenticated','points_ledger','insert');
  perform travel_adjust(a,b.user_id,null,b.balance_due,'test',key);
  begin
    perform travel_adjust(a,b.user_id,null,b.balance_due,'duplicate',key);
    raise exception 'duplicate accepted';
  exception when unique_violation then null; end;
  insert into payments(booking_id,kind,coin_paise,amount,merchant_order_id,provider)
    values(b.id,'balance',b.balance_due-100,100,oid,'mock');
  assert travel_available(b.user_id)=original+100;
  begin
    perform travel_adjust(a,b.user_id,null,-original-101,'overspend',gen_random_uuid());
    raise exception 'overspend accepted';
  exception when raise_exception then assert sqlerrm='Insufficient Travel Coins'; end;
  update payments set failure_code='failed' where merchant_order_id=oid;
  assert travel_available(b.user_id)=original+b.balance_due;
  perform travel_checkout(b.id,'balance',b.balance_due,0,false);
  assert travel_available(b.user_id)=original;
  assert (select balance_due=0 and status='confirmed' from bookings where id=b.id);
  update bookings set status='cancelled' where id=b.id;
  assert travel_available(b.user_id)=original+b.balance_due+b.points_redeemed;
  begin
    perform travel_adjust(a,b.user_id,b.id,b.amount_paid+1,'over cap',gen_random_uuid());
    raise exception 'cap exceeded';
  exception when raise_exception then assert sqlerrm='Credit exceeds cash paid'; end;
  perform travel_adjust(a,b.user_id,b.id,1,'cancellation',gen_random_uuid());
  begin
    perform travel_adjust(a,b.user_id,b.id,1,'duplicate cancellation',gen_random_uuid());
    raise exception 'duplicate accepted';
  exception when unique_violation then null; end;
  assert travel_available(b.user_id)=original+b.balance_due+b.points_redeemed+1;
end $$;
rollback;
