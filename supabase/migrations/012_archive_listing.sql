begin;

alter table public.listings
  drop constraint listings_payment_status_check,
  drop constraint listings_payment_seller_required,
  add constraint listings_payment_status_check
    check (payment_status in ('available', 'archived', 'reserved', 'sold')),
  add constraint listings_payment_seller_required
    check (payment_status in ('available', 'archived') or payment_seller_id is not null or direct_sale_at is not null);

create function public.set_listing_archived(
  p_listing_id uuid,
  p_session_digest text,
  p_expected_updated_at timestamptz,
  p_archived boolean
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing public.listings%rowtype;
  target_status text := case when p_archived then 'archived' else 'available' end;
begin
  if p_archived is null or p_expected_updated_at is null then
    return 'unavailable';
  end if;

  -- Serialize with checkout, edits, wallet changes and direct sales on this listing.
  select * into listing from public.listings where id = p_listing_id for update;
  if not found or listing.payment_status not in ('available', 'archived') or exists (
    select 1 from public.orders where listing_id = p_listing_id and status in ('pending', 'paid')
  ) then
    return 'unavailable';
  end if;

  perform 1 from public.seller_email_claims
  where session_digest = p_session_digest
    and normalized_email = lower(btrim(listing.seller_email))
    and consumed_at is not null
    and session_expires_at > clock_timestamp()
  for share;
  if not found then
    return 'unavailable';
  end if;

  -- Replaying a successful request must not toggle the listing or bump its version.
  if listing.payment_status = target_status then
    return 'saved';
  end if;
  if listing.updated_at <> p_expected_updated_at then
    return 'conflict';
  end if;

  update public.listings
  set payment_status = target_status, updated_at = clock_timestamp()
  where id = p_listing_id;
  return 'saved';
end;
$$;

revoke all on function public.set_listing_archived(uuid, text, timestamptz, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.set_listing_archived(uuid, text, timestamptz, boolean)
  to service_role;

-- Close the gap between the app's visibility check and the message insert.
create function public.check_message_listing_visible()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.listings
  where id = new.listing_id and payment_status <> 'archived'
  for share;
  if not found then
    raise exception 'listing_not_found' using errcode = 'P0002';
  end if;
  return new;
end;
$$;

revoke all on function public.check_message_listing_visible() from public, anon, authenticated, service_role;
create trigger check_message_listing_visible
before insert on public.messages
for each row execute function public.check_message_listing_visible();

-- Existing RPCs keep their grants and check visibility under their listing locks.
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
  if not found or listing.payment_status not in ('available', 'reserved') then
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

create or replace function public.reserve_paypal_checkout(p_listing_id uuid, p_buyer_token_digest text)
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
  if not found or listing.payment_status not in ('available', 'reserved') then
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

create or replace function public.mark_direct_listing_sold(p_listing_id uuid, p_session_digest text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing_email text;
  listing_status text;
begin
  if p_session_digest is null or p_session_digest !~ '^[0-9a-f]{64}$' then
    return 'unavailable';
  end if;

  -- Checkout also locks the listing first, so a reservation and a direct sale cannot both win.
  select lower(btrim(listing.seller_email)), listing.payment_status into listing_email, listing_status
  from public.listings as listing
  where listing.id = p_listing_id
  for update;
  if not found or listing_status = 'archived' or not exists (
    select 1 from public.seller_email_claims as claim
    where claim.session_digest = p_session_digest
      and claim.normalized_email = listing_email
      and claim.consumed_at is not null
      and claim.session_expires_at > clock_timestamp()
  ) then
    return 'unavailable';
  end if;
  if listing_status = 'sold' then
    return 'already_sold';
  end if;
  if listing_status = 'reserved' or exists (
    select 1 from public.orders as purchase
    where purchase.listing_id = p_listing_id and purchase.status in ('pending', 'paid')
  ) then
    return 'reserved';
  end if;

  update public.listings
  set payment_status = 'sold', direct_sale_at = clock_timestamp()
  where id = p_listing_id;
  return 'sold';
end;
$$;

create or replace function public.write_listing_wallet_payment(
  p_listing_id uuid,
  p_session_digest text,
  p_method text,
  p_account_number text,
  p_qr_mime text,
  p_qr_base64 text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing public.listings%rowtype;
begin
  if p_session_digest is null or p_session_digest !~ '^[0-9a-f]{64}$'
    or p_method is null or p_method not in ('gcash', 'maya') then
    return false;
  end if;

  -- Share the listing lock with checkout and Mark as Sold before changing its payment details.
  select * into listing from public.listings where id = p_listing_id for update;
  if not found or listing.payment_status = 'archived' or not exists (
    select 1 from public.seller_email_claims as claim
    where claim.session_digest = p_session_digest
      and claim.normalized_email = lower(btrim(listing.seller_email))
      and claim.consumed_at is not null
      and claim.session_expires_at > clock_timestamp()
  ) then
    return false;
  end if;

  if p_account_number is null and p_qr_mime is null and p_qr_base64 is null then
    delete from public.listing_wallet_payments where listing_id = p_listing_id and method = p_method;
    return true;
  end if;

  if listing.payment_status <> 'available' or listing.currency <> 'PHP' or listing.price <= 0
    or p_account_number is null or p_qr_mime is null or p_qr_base64 is null then
    return false;
  end if;

  insert into public.listing_wallet_payments (listing_id, method, account_number, qr_mime, qr_base64)
  values (p_listing_id, p_method, p_account_number, p_qr_mime, p_qr_base64)
  on conflict (listing_id, method) do update
  set account_number = excluded.account_number, qr_mime = excluded.qr_mime, qr_base64 = excluded.qr_base64;
  return true;
end;
$$;

commit;
