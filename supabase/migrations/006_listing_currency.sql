begin;

alter table public.listings
  add column currency text not null default 'USD',
  add constraint listings_currency_check check (currency in ('PHP', 'USD')),
  add constraint listings_php_without_payment_seller check (currency = 'USD' or payment_seller_id is null);

create or replace function public.enable_listing_payments(p_listing_id uuid, p_seller_id uuid)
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
    and listing.currency = 'USD'
    and seller.id = p_seller_id
    and seller.normalized_email = lower(btrim(listing.seller_email));

  return found;
end;
$$;

drop function public.list_seller_payment_listings(text);

create function public.list_seller_payment_listings(p_normalized_email text)
returns table (id uuid, title text, payment_status text, payment_seller_id uuid, currency text)
language sql
stable
security definer
set search_path = ''
as $$
  select listing.id, listing.title::text, listing.payment_status, listing.payment_seller_id, listing.currency
  from public.listings as listing
  where lower(btrim(listing.seller_email)) = p_normalized_email
  order by listing.created_at desc, listing.id desc;
$$;

revoke all on function public.list_seller_payment_listings(text) from public, anon, authenticated, service_role;
grant execute on function public.list_seller_payment_listings(text) to service_role;

commit;
