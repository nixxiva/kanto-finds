begin;

alter table public.orders add column paypal_declined_capture_id text unique
  check (paypal_declined_capture_id is null or (
    provider = 'paypal' and status = 'released' and paypal_order_id is not null
    and paypal_declined_capture_id ~ '^[A-Z0-9]{1,36}$'
  ));

create function public.release_declined_paypal_checkout(
  p_order_id uuid, p_paypal_order_id text, p_paypal_merchant_id text, p_amount_cents integer, p_capture_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing public.listings%rowtype;
  purchase public.orders%rowtype;
begin
  select l.* into strict listing
  from public.listings l join public.orders o on o.listing_id = l.id
  where o.id = p_order_id for update of l;

  select * into strict purchase from public.orders where id = p_order_id for update;
  if purchase.provider <> 'paypal' or purchase.currency <> 'usd'
    or purchase.paypal_merchant_id is distinct from p_paypal_merchant_id
    or purchase.paypal_order_id is null or purchase.paypal_order_id is distinct from p_paypal_order_id
    or purchase.amount_cents is distinct from p_amount_cents
    or p_capture_id is null or p_capture_id !~ '^[A-Z0-9]{1,36}$'
  then
    return false;
  end if;

  if purchase.status = 'released' then
    return purchase.paypal_declined_capture_id is not distinct from p_capture_id;
  end if;
  if purchase.status <> 'pending' or purchase.paypal_capture_started_at is null
    or listing.payment_status <> 'reserved'
  then
    return false;
  end if;

  -- Released orders cannot retain an active capture claim (orders_provider_state).
  update public.orders set status = 'released', paypal_capture_started_at = null,
    paypal_declined_capture_id = p_capture_id where id = purchase.id;
  update public.listings set payment_status = 'available' where id = listing.id;
  return true;
end;
$$;

revoke all on function public.release_declined_paypal_checkout(uuid, text, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.release_declined_paypal_checkout(uuid, text, text, integer, text)
  to service_role;

commit;
