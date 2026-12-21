begin;

alter table public.sellers
  add column paypal_tracking_id uuid unique,
  add column paypal_merchant_id text unique check (paypal_merchant_id ~ '^[2-9A-HJ-NP-Z]{13}$'),
  add column paypal_payments_ready boolean not null default false,
  add constraint sellers_paypal_ready_requires_account check (
    not paypal_payments_ready or (paypal_tracking_id is not null and paypal_merchant_id is not null)
  );

grant update (paypal_tracking_id, paypal_merchant_id, paypal_payments_ready) on public.sellers to service_role;

alter table public.orders
  alter column stripe_account_id drop not null,
  drop constraint orders_check2,
  drop constraint orders_check3,
  add column provider text not null default 'stripe',
  add column paypal_merchant_id text check (paypal_merchant_id ~ '^[2-9A-HJ-NP-Z]{13}$'),
  add column paypal_order_id text unique check (paypal_order_id ~ '^[A-Z0-9]{1,36}$'),
  add column paypal_capture_id text unique check (paypal_capture_id ~ '^[A-Z0-9]{1,36}$'),
  add column paypal_capture_started_at timestamptz,
  add constraint orders_provider_state check (
    (
      provider = 'stripe'
      and stripe_account_id is not null
      and (status = 'paid') = (stripe_payment_intent_id is not null)
      and (status <> 'paid' or stripe_checkout_session_id is not null)
      and paypal_merchant_id is null
      and paypal_order_id is null
      and paypal_capture_id is null
      and paypal_capture_started_at is null
    )
    or (
      provider = 'paypal'
      and paypal_merchant_id is not null
      and stripe_account_id is null
      and stripe_checkout_session_id is null
      and stripe_payment_intent_id is null
      and (status = 'paid') = (paypal_capture_id is not null)
      and (status <> 'paid' or paypal_capture_started_at is not null)
      and (
        paypal_capture_started_at is null
        or (paypal_order_id is not null and status <> 'released' and paypal_capture_started_at >= created_at)
      )
    )
  );

create or replace function public.reserve_listing_checkout(p_listing_id uuid, p_buyer_token_digest text)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing public.listings%rowtype;
  seller public.sellers%rowtype;
  purchase public.orders%rowtype;
  price_cents integer;
begin
  if p_buyer_token_digest is null or p_buyer_token_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_buyer_token';
  end if;

  select * into listing from public.listings where id = p_listing_id for update;
  if not found or listing.payment_status = 'sold' then
    raise exception 'listing_not_purchasable';
  end if;

  select * into seller
  from public.sellers
  where id = listing.payment_seller_id
    and normalized_email = lower(btrim(listing.seller_email))
    and payments_ready;
  if not found then
    raise exception 'listing_not_purchasable';
  end if;

  if listing.payment_status = 'reserved' then
    select * into strict purchase
    from public.orders
    where listing_id = listing.id and status = 'pending';
    if purchase.provider <> 'stripe' or purchase.buyer_token_digest <> p_buyer_token_digest then
      raise exception 'checkout_in_progress';
    end if;
    return purchase;
  end if;

  if listing.price * 100 not between 50 and 99999999 then
    raise exception 'invalid_checkout_amount';
  end if;
  price_cents := (listing.price * 100)::integer;

  insert into public.orders (listing_id, seller_id, buyer_token_digest, stripe_account_id, amount_cents, application_fee_cents)
  values (listing.id, seller.id, p_buyer_token_digest, seller.stripe_account_id, price_cents, (price_cents + 5) / 10)
  returning * into purchase;

  update public.listings set payment_status = 'reserved' where id = listing.id;
  return purchase;
end;
$$;

create or replace function public.attach_listing_checkout(
  p_order_id uuid,
  p_stripe_account_id text,
  p_checkout_session_id text
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  purchase public.orders%rowtype;
begin
  select * into purchase from public.orders where id = p_order_id for update;
  if not found
    or purchase.provider <> 'stripe'
    or purchase.status = 'released'
    or p_stripe_account_id is distinct from purchase.stripe_account_id
    or nullif(btrim(p_checkout_session_id), '') is null
    or (purchase.stripe_checkout_session_id is not null and purchase.stripe_checkout_session_id <> p_checkout_session_id)
  then
    raise exception 'checkout_session_mismatch';
  end if;

  if purchase.stripe_checkout_session_id is null then
    update public.orders
    set stripe_checkout_session_id = p_checkout_session_id
    where id = purchase.id returning * into purchase;
  end if;

  return purchase;
end;
$$;

-- The caller must confirm with Stripe that the matching session can no longer take payment.
create or replace function public.release_listing_checkout(p_order_id uuid, p_expected_session_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing public.listings%rowtype;
  purchase public.orders%rowtype;
begin
  select l.* into listing
  from public.listings l join public.orders o on o.listing_id = l.id
  where o.id = p_order_id
  for update of l;
  if not found or listing.payment_status <> 'reserved' then
    return false;
  end if;

  select * into purchase from public.orders where id = p_order_id for update;
  if purchase.provider <> 'stripe'
    or purchase.status <> 'pending'
    or p_expected_session_id is null
    or p_expected_session_id is distinct from purchase.stripe_checkout_session_id
  then
    return false;
  end if;

  update public.orders set status = 'released' where id = purchase.id;
  update public.listings set payment_status = 'available' where id = listing.id;
  return true;
end;
$$;

create or replace function public.settle_listing_checkout(
  p_order_id uuid,
  p_stripe_account_id text,
  p_checkout_session_id text,
  p_payment_intent_id text,
  p_amount_cents integer,
  p_application_fee_cents integer,
  p_currency text
)
returns public.orders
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
  where o.id = p_order_id
  for update of l;

  select * into strict purchase from public.orders where id = p_order_id for update;
  if purchase.provider <> 'stripe'
    or p_stripe_account_id is distinct from purchase.stripe_account_id
    or p_amount_cents is distinct from purchase.amount_cents
    or p_application_fee_cents is distinct from purchase.application_fee_cents
    or p_currency is distinct from purchase.currency
    or nullif(btrim(p_checkout_session_id), '') is null
    or nullif(btrim(p_payment_intent_id), '') is null
    or (purchase.stripe_checkout_session_id is not null and purchase.stripe_checkout_session_id <> p_checkout_session_id)
  then
    raise exception 'checkout_payment_mismatch';
  end if;

  if purchase.status = 'paid' then
    if p_payment_intent_id is distinct from purchase.stripe_payment_intent_id then
      raise exception 'checkout_payment_mismatch';
    end if;
    return purchase;
  end if;

  if purchase.status <> 'pending' or listing.payment_status <> 'reserved' then
    raise exception 'checkout_not_pending';
  end if;

  update public.orders
  set status = 'paid',
      stripe_checkout_session_id = p_checkout_session_id,
      stripe_payment_intent_id = p_payment_intent_id,
      paid_at = now()
  where id = purchase.id returning * into purchase;

  update public.listings set payment_status = 'sold' where id = listing.id;
  return purchase;
end;
$$;

-- PayPal captures and releases serialize on the same listing row as Stripe.
create function public.reserve_paypal_checkout(p_listing_id uuid, p_buyer_token_digest text)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing public.listings%rowtype;
  seller public.sellers%rowtype;
  purchase public.orders%rowtype;
  price_cents integer;
begin
  if p_buyer_token_digest is null or p_buyer_token_digest !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_buyer_token';
  end if;

  select * into listing from public.listings where id = p_listing_id for update;
  if not found or listing.payment_status = 'sold' then
    raise exception 'listing_not_purchasable';
  end if;

  if listing.payment_status = 'reserved' then
    select * into strict purchase from public.orders
    where listing_id = listing.id and status = 'pending';
    if purchase.provider <> 'paypal' or purchase.buyer_token_digest <> p_buyer_token_digest then
      raise exception 'checkout_in_progress';
    end if;
    return purchase;
  end if;

  select * into seller
  from public.sellers
  where id = listing.payment_seller_id
    and normalized_email = lower(btrim(listing.seller_email))
    and paypal_payments_ready;
  if not found then
    raise exception 'listing_not_purchasable';
  end if;

  if listing.price * 100 not between 50 and 99999999 then
    raise exception 'invalid_checkout_amount';
  end if;
  price_cents := (listing.price * 100)::integer;

  insert into public.orders (
    listing_id, seller_id, buyer_token_digest, provider, paypal_merchant_id, amount_cents, application_fee_cents, created_at
  ) values (
    listing.id, seller.id, p_buyer_token_digest, 'paypal', seller.paypal_merchant_id,
    price_cents, (price_cents + 5) / 10, clock_timestamp()
  ) returning * into purchase;

  update public.listings set payment_status = 'reserved' where id = listing.id;
  return purchase;
end;
$$;

create function public.attach_paypal_order(p_order_id uuid, p_paypal_order_id text)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing_status text;
  purchase public.orders%rowtype;
begin
  select l.payment_status into listing_status
  from public.listings l join public.orders o on o.listing_id = l.id
  where o.id = p_order_id
  for update of l;
  if not found then
    raise exception 'checkout_changed';
  end if;

  select * into strict purchase from public.orders where id = p_order_id for update;
  if purchase.provider <> 'paypal'
    or purchase.status = 'released'
    or p_paypal_order_id is null
    or p_paypal_order_id !~ '^[A-Z0-9]{1,36}$'
    or (purchase.paypal_order_id is not null and purchase.paypal_order_id <> p_paypal_order_id)
  then
    raise exception 'checkout_changed';
  end if;

  if purchase.paypal_order_id is not null then
    return purchase;
  end if;
  if listing_status <> 'reserved' then
    raise exception 'checkout_changed';
  end if;
  if purchase.created_at <= clock_timestamp() - interval '30 minutes' then
    raise exception 'checkout_expired';
  end if;

  update public.orders set paypal_order_id = p_paypal_order_id
  where id = purchase.id returning * into purchase;
  return purchase;
end;
$$;

-- Once this timestamp is set, a capture may be in flight even if the caller lost its response.
create function public.claim_paypal_capture(
  p_order_id uuid,
  p_buyer_token_digest text,
  p_paypal_order_id text
)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing_status text;
  purchase public.orders%rowtype;
  claim_time timestamptz;
begin
  select l.payment_status into listing_status
  from public.listings l join public.orders o on o.listing_id = l.id
  where o.id = p_order_id
  for update of l;
  if not found then
    raise exception 'checkout_changed';
  end if;

  select * into strict purchase from public.orders where id = p_order_id for update;
  if purchase.provider <> 'paypal'
    or purchase.buyer_token_digest is distinct from p_buyer_token_digest
    or purchase.paypal_order_id is null
    or purchase.paypal_order_id is distinct from p_paypal_order_id
  then
    raise exception 'checkout_changed';
  end if;
  if purchase.status = 'paid' then
    return purchase;
  end if;
  if purchase.status <> 'pending' or listing_status <> 'reserved' then
    raise exception 'checkout_changed';
  end if;
  if purchase.paypal_capture_started_at is not null then
    return purchase;
  end if;

  claim_time := clock_timestamp();
  if purchase.created_at <= claim_time - interval '30 minutes' then
    raise exception 'checkout_expired';
  end if;

  update public.orders set paypal_capture_started_at = claim_time
  where id = purchase.id returning * into purchase;
  return purchase;
end;
$$;

create function public.release_paypal_checkout(p_order_id uuid, p_buyer_token_digest text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing public.listings%rowtype;
  purchase public.orders%rowtype;
begin
  select l.* into listing
  from public.listings l join public.orders o on o.listing_id = l.id
  where o.id = p_order_id
  for update of l;
  if not found or listing.payment_status <> 'reserved' then
    return false;
  end if;

  select * into strict purchase from public.orders where id = p_order_id for update;
  if purchase.provider <> 'paypal'
    or purchase.status <> 'pending'
    or purchase.buyer_token_digest is distinct from p_buyer_token_digest
    or purchase.paypal_capture_started_at is not null
  then
    return false;
  end if;

  update public.orders set status = 'released' where id = purchase.id;
  update public.listings set payment_status = 'available' where id = listing.id;
  return true;
end;
$$;

create function public.release_expired_paypal_checkout(p_listing_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing_status text;
  purchase public.orders%rowtype;
begin
  select payment_status into listing_status from public.listings
  where id = p_listing_id for update;
  if not found or listing_status <> 'reserved' then
    return false;
  end if;

  select * into purchase from public.orders
  where listing_id = p_listing_id and provider = 'paypal' and status = 'pending'
  for update;
  if not found
    or purchase.paypal_capture_started_at is not null
    or purchase.created_at > clock_timestamp() - interval '30 minutes'
  then
    return false;
  end if;

  update public.orders set status = 'released' where id = purchase.id;
  update public.listings set payment_status = 'available' where id = p_listing_id;
  return true;
end;
$$;

create function public.settle_paypal_checkout(
  p_order_id uuid,
  p_paypal_order_id text,
  p_paypal_capture_id text,
  p_paypal_merchant_id text,
  p_amount_cents integer,
  p_application_fee_cents integer,
  p_currency text
)
returns public.orders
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
  where o.id = p_order_id
  for update of l;

  select * into strict purchase from public.orders where id = p_order_id for update;
  if purchase.provider <> 'paypal'
    or purchase.paypal_merchant_id is distinct from p_paypal_merchant_id
    or purchase.paypal_order_id is null
    or purchase.paypal_order_id is distinct from p_paypal_order_id
    or p_paypal_capture_id is null
    or p_paypal_capture_id !~ '^[A-Z0-9]{1,36}$'
    or purchase.amount_cents is distinct from p_amount_cents
    or purchase.application_fee_cents is distinct from p_application_fee_cents
    or purchase.currency is distinct from p_currency
  then
    raise exception 'checkout_payment_mismatch';
  end if;

  if purchase.status = 'paid' then
    if purchase.paypal_capture_id is distinct from p_paypal_capture_id then
      raise exception 'checkout_payment_mismatch';
    end if;
    return purchase;
  end if;

  if purchase.status <> 'pending' or listing.payment_status <> 'reserved'
    or purchase.paypal_capture_started_at is null
  then
    raise exception 'checkout_not_pending';
  end if;

  update public.orders
  set status = 'paid',
      paypal_capture_id = p_paypal_capture_id,
      paid_at = clock_timestamp()
  where id = purchase.id returning * into purchase;

  update public.listings set payment_status = 'sold' where id = listing.id;
  return purchase;
end;
$$;

revoke all on function public.reserve_paypal_checkout(uuid, text),
  public.attach_paypal_order(uuid, text),
  public.claim_paypal_capture(uuid, text, text),
  public.release_paypal_checkout(uuid, text),
  public.release_expired_paypal_checkout(uuid),
  public.settle_paypal_checkout(uuid, text, text, text, integer, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_paypal_checkout(uuid, text),
  public.attach_paypal_order(uuid, text),
  public.claim_paypal_capture(uuid, text, text),
  public.release_paypal_checkout(uuid, text),
  public.release_expired_paypal_checkout(uuid),
  public.settle_paypal_checkout(uuid, text, text, text, integer, integer, text)
  to service_role;

commit;
