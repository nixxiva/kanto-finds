begin;

create function public.revoke_seller_session(p_session_digest text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.seller_email_claims
  set session_digest = null, session_expires_at = null
  where session_digest = p_session_digest;
$$;

revoke all on function public.revoke_seller_session(text) from public, anon, authenticated, service_role;
grant execute on function public.revoke_seller_session(text) to service_role;

commit;
