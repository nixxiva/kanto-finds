begin;

alter table public.seller_email_claims
  add column session_digest text unique check (session_digest ~ '^[0-9a-f]{64}$'),
  add column session_expires_at timestamptz,
  add constraint seller_email_claims_verified_session
    check (
      (session_digest is null and session_expires_at is null)
      or (
        session_digest is not null
        and session_digest <> token_digest
        and session_expires_at is not null
        and consumed_at is not null
        and session_expires_at > consumed_at
      )
    );

create index seller_email_claims_email_created_at_idx
  on public.seller_email_claims (normalized_email, created_at desc);

revoke insert (token_digest, normalized_email, expires_at), update (consumed_at)
  on public.seller_email_claims from service_role;

create function public.issue_seller_email_claim(p_normalized_email text, p_token_digest text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  issued_at timestamptz;
begin
  if p_normalized_email is null
    or char_length(p_normalized_email) not between 1 and 255
    or p_normalized_email <> lower(btrim(p_normalized_email))
    or p_token_digest is null
    or p_token_digest !~ '^[0-9a-f]{64}$'
  then
    return false;
  end if;

  if not exists (
    select 1
    from public.listings
    where lower(btrim(seller_email)) = p_normalized_email
  ) then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('seller-email-claim:' || p_normalized_email, 0));
  issued_at := clock_timestamp();

  if exists (
    select 1
    from public.seller_email_claims
    where normalized_email = p_normalized_email
      and created_at > issued_at - interval '1 minute'
  ) or (
    select count(*)
    from public.seller_email_claims
    where normalized_email = p_normalized_email
      and created_at > issued_at - interval '1 hour'
  ) >= 5 then
    return false;
  end if;

  insert into public.seller_email_claims (token_digest, normalized_email, created_at, expires_at)
  values (p_token_digest, p_normalized_email, issued_at, issued_at + interval '15 minutes');

  return true;
end;
$$;

create function public.consume_seller_email_claim(p_token_digest text, p_session_digest text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  claim public.seller_email_claims;
  verified_at timestamptz;
begin
  if p_token_digest is null
    or p_token_digest !~ '^[0-9a-f]{64}$'
    or p_session_digest is null
    or p_session_digest !~ '^[0-9a-f]{64}$'
    or p_session_digest = p_token_digest
  then
    return null;
  end if;

  select * into claim
  from public.seller_email_claims
  where token_digest = p_token_digest and consumed_at is null
  for update;

  verified_at := clock_timestamp();
  if not found or claim.expires_at <= verified_at then
    return null;
  end if;

  update public.seller_email_claims
  set consumed_at = verified_at,
      session_digest = p_session_digest,
      session_expires_at = verified_at + interval '2 hours'
  where token_digest = claim.token_digest;

  return claim.normalized_email;
end;
$$;

create function public.list_seller_payment_listings(p_normalized_email text)
returns table (id uuid, title text, payment_status text, payment_seller_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select listing.id, listing.title::text, listing.payment_status, listing.payment_seller_id
  from public.listings as listing
  where lower(btrim(listing.seller_email)) = p_normalized_email
  order by listing.created_at desc, listing.id desc;
$$;

revoke all on function public.issue_seller_email_claim(text, text),
  public.consume_seller_email_claim(text, text),
  public.list_seller_payment_listings(text)
  from public, anon, authenticated;
grant execute on function public.issue_seller_email_claim(text, text),
  public.consume_seller_email_claim(text, text),
  public.list_seller_payment_listings(text)
  to service_role;

commit;
