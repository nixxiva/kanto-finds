begin;

-- Null preserves legacy galleries discovered from the listing's storage folder.
alter table public.listings add column photo_urls text[]
  check (photo_urls is null or (
    cardinality(photo_urls) between 1 and 3
    and array_ndims(photo_urls) = 1
    and array_lower(photo_urls, 1) = 1
    and image_url is not distinct from photo_urls[1]
  ));

create function public.edit_listing_photos(
  p_listing_id uuid,
  p_session_digest text,
  p_expected_updated_at timestamptz,
  p_title text,
  p_description text,
  p_price numeric,
  p_category text,
  p_location text,
  p_photo_urls text[]
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_version timestamptz;
  previous_photos text[];
  result text;
begin
  if p_photo_urls is null or cardinality(p_photo_urls) not between 1 and 3
    or array_ndims(p_photo_urls) <> 1 or array_lower(p_photo_urls, 1) <> 1
    or (select count(distinct url) from unnest(p_photo_urls) as photos(url)
        where url ~ '[^[:space:]]' and url = btrim(url)) <> cardinality(p_photo_urls) then
    return 'invalid';
  end if;

  select updated_at, photo_urls into previous_version, previous_photos
  from public.listings where id = p_listing_id for update;
  if not found then
    return 'unavailable';
  end if;

  result := public.edit_listing(p_listing_id, p_session_digest, p_expected_updated_at,
    p_title, p_description, p_price, p_category, p_location);
  if result is distinct from 'saved' or previous_photos is not distinct from p_photo_urls then
    return result;
  end if;

  -- edit_listing accepts identical text on stale retries. A new gallery still needs a matching version.
  if previous_version is distinct from p_expected_updated_at then
    return 'conflict';
  end if;

  update public.listings
  set image_url = p_photo_urls[1], photo_urls = p_photo_urls, updated_at = clock_timestamp()
  where id = p_listing_id;
  return 'saved';
end;
$$;

revoke all on function public.edit_listing_photos(uuid, text, timestamptz, text, text, numeric, text, text, text[])
  from public, anon, authenticated, service_role;
grant execute on function public.edit_listing_photos(uuid, text, timestamptz, text, text, numeric, text, text, text[])
  to service_role;

commit;
