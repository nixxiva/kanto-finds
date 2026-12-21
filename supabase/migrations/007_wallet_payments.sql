begin;

create table public.listing_wallet_payments (
  listing_id uuid not null references public.listings(id) on delete cascade,
  method text not null check (method in ('gcash', 'maya')),
  account_number text not null check (account_number ~ '^09[0-9]{9}$'),
  qr_mime text not null check (qr_mime in ('image/jpeg', 'image/png', 'image/webp')),
  qr_base64 text not null check (
    char_length(qr_base64) between 4 and 699052
    and char_length(qr_base64) % 4 = 0
    and qr_base64 ~ '^[A-Za-z0-9+/]+={0,2}$'
    and octet_length(decode(qr_base64, 'base64')) <= 524288
  ),
  primary key (listing_id, method)
);

alter table public.listing_wallet_payments enable row level security;
revoke all on table public.listing_wallet_payments from public, anon, authenticated, service_role;
grant select on table public.listing_wallet_payments to service_role;

create function public.write_listing_wallet_payment(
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
  if not found or not exists (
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

revoke all on function public.write_listing_wallet_payment(uuid, text, text, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.write_listing_wallet_payment(uuid, text, text, text, text, text) to service_role;

commit;
