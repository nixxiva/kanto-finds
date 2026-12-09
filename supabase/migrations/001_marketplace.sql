begin;

create table public.listings (
  id uuid primary key default gen_random_uuid(),
  title varchar(255) not null,
  description text not null,
  price numeric(10, 2) not null check (price between 0 and 99999999.99),
  category varchar(100) not null,
  seller_email varchar(255) not null,
  image_url text not null,
  location varchar(255),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  buyer_email varchar(255) not null,
  seller_email varchar(255) not null,
  message text not null check (char_length(btrim(message)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index listings_category_idx on public.listings (category);
create index listings_created_at_idx on public.listings (created_at desc);
create index messages_listing_id_idx on public.messages (listing_id);

alter table public.listings enable row level security;
alter table public.messages enable row level security;

revoke all on table public.listings, public.messages from public, anon, authenticated;
grant select, insert on table public.listings, public.messages to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'listing-images',
  'listing-images',
  true,
  4194304,
  array['image/jpeg', 'image/png', 'image/webp']
);

commit;
