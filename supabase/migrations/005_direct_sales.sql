begin;

alter table public.listings
  add column direct_sale_at timestamptz,
  drop constraint listings_payment_seller_required,
  add constraint listings_direct_sale_requires_sold
    check (direct_sale_at is null or payment_status = 'sold'),
  add constraint listings_payment_seller_required
    check (payment_status = 'available' or payment_seller_id is not null or direct_sale_at is not null);

create function public.mark_direct_listing_sold(p_listing_id uuid, p_session_digest text)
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
  if not found or not exists (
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

revoke all on function public.mark_direct_listing_sold(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.mark_direct_listing_sold(uuid, text) to service_role;

commit;
