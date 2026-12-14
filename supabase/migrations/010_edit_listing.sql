begin;

create function public.edit_listing(
  p_listing_id uuid,
  p_session_digest text,
  p_expected_updated_at timestamptz,
  p_title text,
  p_description text,
  p_price numeric,
  p_category text,
  p_location text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  listing public.listings%rowtype;
begin
  -- Checkout, direct sales and wallet changes lock the same listing first.
  select * into listing from public.listings where id = p_listing_id for update;
  if not found or listing.payment_status <> 'available' or exists (
    select 1 from public.orders
    where listing_id = p_listing_id and status in ('pending', 'paid')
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

  p_title := btrim(p_title);
  p_description := btrim(p_description);
  p_location := nullif(btrim(p_location), '');
  if p_expected_updated_at is null
    or p_title is null or p_title !~ '[^[:space:]]' or char_length(p_title) > 255
    or p_description is null or p_description !~ '[^[:space:]]' or char_length(p_description) > 5000
    or p_price is null or p_price not between 0 and 99999999.99 or p_price <> round(p_price, 2)
    or char_length(p_location) > 255
    or p_category is null or p_category not in (
      'Vehicles', 'Property Rentals', 'Apparel', 'Classifieds', 'Electronics',
      'Entertainment', 'Family', 'Free Stuff', 'Garden & Outdoor', 'Hobbies',
      'Home Goods', 'Home Improvement', 'Home Sales', 'Musical Instruments',
      'Office Supplies', 'Pet Supplies', 'Sporting Goods', 'Toys & Games',
      'Furniture', 'Books'
    ) then
    return 'invalid';
  end if;

  -- An identical retry after a lost response must not bump the version again.
  if (listing.title, listing.description, listing.price, listing.category, listing.location)
    is not distinct from (p_title, p_description, p_price, p_category, p_location) then
    return 'saved';
  end if;
  if listing.updated_at <> p_expected_updated_at then
    return 'conflict';
  end if;
  if p_price <> listing.price and listing.payment_seller_id is not null
    and p_price not between 0.50 and 999999.99 then
    return 'sandbox_price';
  end if;
  if p_price = 0 and exists (
    select 1 from public.listing_wallet_payments where listing_id = p_listing_id
  ) then
    return 'remove_wallets';
  end if;

  update public.listings
  set title = p_title, description = p_description, price = p_price, category = p_category,
      location = p_location, updated_at = clock_timestamp()
  where id = p_listing_id;
  return 'saved';
end;
$$;

revoke all on function public.edit_listing(uuid, text, timestamptz, text, text, numeric, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.edit_listing(uuid, text, timestamptz, text, text, numeric, text, text)
  to service_role;

commit;
