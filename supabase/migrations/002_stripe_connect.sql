begin;

create table public.sellers (
  id uuid primary key default gen_random_uuid(),
  normalized_email text not null unique
    check (normalized_email = lower(btrim(normalized_email)) and char_length(normalized_email) between 1 and 255),
  stripe_account_id text unique check (stripe_account_id ~ '^acct_[[:alnum:]]+$'),
  payments_ready boolean not null default false,
  created_at timestamptz not null default now(),
  check (not payments_ready or stripe_account_id is not null)
);

create table public.seller_email_claims (
  token_digest text primary key check (token_digest ~ '^[0-9a-f]{64}$'),
  normalized_email text not null
    check (normalized_email = lower(btrim(normalized_email)) and char_length(normalized_email) between 1 and 255),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null check (expires_at > created_at),
  consumed_at timestamptz check (consumed_at >= created_at and consumed_at < expires_at)
);

alter table public.listings
  add column payment_seller_id uuid references public.sellers(id),
  add column payment_status text not null default 'available'
    check (payment_status in ('available', 'reserved', 'sold')),
  add constraint listings_payment_seller_required
    check (payment_status = 'available' or payment_seller_id is not null);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id),
  seller_id uuid not null references public.sellers(id),
  buyer_token_digest text not null check (buyer_token_digest ~ '^[0-9a-f]{64}$'),
  stripe_account_id text not null check (stripe_account_id ~ '^acct_[[:alnum:]]+$'),
  amount_cents integer not null check (amount_cents between 50 and 99999999),
  application_fee_cents integer not null
    check (application_fee_cents = (amount_cents + 5) / 10),
  currency text not null default 'usd' check (currency = 'usd'),
  stripe_checkout_session_id text unique check (char_length(btrim(stripe_checkout_session_id)) > 0),
  stripe_payment_intent_id text unique check (char_length(btrim(stripe_payment_intent_id)) > 0),
  status text not null default 'pending' check (status in ('pending', 'released', 'paid')),
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  check ((status = 'paid') = (paid_at is not null)),
  check ((status = 'paid') = (stripe_payment_intent_id is not null)),
  check (status <> 'paid' or stripe_checkout_session_id is not null)
);

create unique index orders_one_pending_or_paid_per_listing
  on public.orders (listing_id)
  where status in ('pending', 'paid');

alter table public.sellers enable row level security;
alter table public.seller_email_claims enable row level security;
alter table public.orders enable row level security;

revoke all on table public.sellers, public.seller_email_claims, public.orders
  from public, anon, authenticated, service_role;
grant select on table public.sellers, public.seller_email_claims, public.orders to service_role;
grant insert (normalized_email), update (stripe_account_id, payments_ready)
  on public.sellers to service_role;
grant insert (token_digest, normalized_email, expires_at), update (consumed_at)
  on public.seller_email_claims to service_role;
revoke update on table public.listings from service_role;

create function public.enable_listing_payments(p_listing_id uuid, p_seller_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.listings as listing
  set payment_seller_id = seller.id
  from public.sellers as seller
  where listing.id = p_listing_id
    and listing.payment_status = 'available'
    and seller.id = p_seller_id
    and seller.normalized_email = lower(btrim(listing.seller_email));

  return found;
end;
$$;

-- Serialize purchase state changes on the listing row before locking its order.
create function public.reserve_listing_checkout(p_listing_id uuid, p_buyer_token_digest text)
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
    if purchase.buyer_token_digest <> p_buyer_token_digest then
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

create function public.attach_listing_checkout(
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
  if not found or purchase.status = 'released'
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
create function public.release_listing_checkout(p_order_id uuid, p_expected_session_id text)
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
  if purchase.status <> 'pending'
    or p_expected_session_id is distinct from purchase.stripe_checkout_session_id
  then
    return false;
  end if;

  update public.orders set status = 'released' where id = purchase.id;
  update public.listings set payment_status = 'available' where id = listing.id;
  return true;
end;
$$;

create function public.settle_listing_checkout(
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
  if p_stripe_account_id is distinct from purchase.stripe_account_id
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

revoke all on function public.enable_listing_payments(uuid, uuid),
  public.reserve_listing_checkout(uuid, text),
  public.attach_listing_checkout(uuid, text, text),
  public.release_listing_checkout(uuid, text),
  public.settle_listing_checkout(uuid, text, text, text, integer, integer, text)
  from public, anon, authenticated, service_role;
grant execute on function public.enable_listing_payments(uuid, uuid),
  public.reserve_listing_checkout(uuid, text),
  public.attach_listing_checkout(uuid, text, text),
  public.release_listing_checkout(uuid, text),
  public.settle_listing_checkout(uuid, text, text, text, integer, integer, text)
  to service_role;

commit;
