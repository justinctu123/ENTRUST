create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '訪客'
    check (char_length(display_name) between 1 and 40),
  role_key text not null default 'member'
    check (role_key in ('member', 'creator', 'display_device')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.users (id, display_name, role_key)
  values (
    new.id,
    coalesce(
      nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 40), ''),
      '訪客'
    ),
    'member'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;
grant execute on function public.handle_new_auth_user() to supabase_auth_admin;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_auth_user();

create or replace function public.is_creator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.users
    where id = (select auth.uid())
      and role_key = 'creator'
      and is_active
  );
$$;

create or replace function public.is_display_device()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.users
    where id = (select auth.uid())
      and role_key = 'display_device'
      and is_active
  );
$$;

revoke all on function public.is_creator() from public, anon;
revoke all on function public.is_display_device() from public, anon;
grant execute on function public.is_creator() to authenticated;
grant execute on function public.is_display_device() to authenticated;

create table public.stones (
  id uuid primary key default gen_random_uuid(),
  shape_key text not null check (shape_key in ('smooth', 'angular', 'flat')),
  material_key text not null check (material_key in ('river', 'sand', 'slate')),
  base_color text check (base_color is null or base_color ~ '^#[0-9A-Fa-f]{6}$'),
  title text not null default '未命名的石頭'
    check (char_length(title) between 1 and 80),
  description text not null default ''
    check (char_length(description) <= 1200),
  public_text text not null default ''
    check (char_length(public_text) <= 500),
  tags text[] not null default '{}'
    check (cardinality(tags) <= 20),
  preview_path text not null,
  drawing_path text,
  gallery_visibility text not null default 'hidden'
    check (gallery_visibility in ('public', 'hidden')),
  display_enabled boolean not null default true,
  created_by uuid references public.users (id) on delete set null,
  completed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index stones_public_completed_idx
  on public.stones (completed_at desc)
  where gallery_visibility = 'public';
create index stones_display_completed_idx
  on public.stones (completed_at desc)
  where display_enabled = true;
create index stones_tags_idx on public.stones using gin (tags);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  stone_id uuid not null references public.stones (id) on delete cascade,
  author_user_id uuid references auth.users (id) on delete set null,
  author_name text not null default '訪客'
    check (char_length(author_name) between 1 and 40),
  body text not null
    check (char_length(btrim(body)) between 1 and 500),
  moderation_status text not null default 'pending'
    check (moderation_status in ('pending', 'approved', 'hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index comments_public_by_stone_idx
  on public.comments (stone_id, created_at desc)
  where moderation_status = 'approved';

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (char_length(name) between 1 and 50),
  description text not null default ''
    check (char_length(description) <= 500),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.stone_categories (
  stone_id uuid not null references public.stones (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  primary key (stone_id, category_id)
);

create table public.favorites (
  user_id uuid not null references auth.users (id) on delete cascade,
  stone_id uuid not null references public.stones (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, stone_id)
);

create table public.display_collections (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (char_length(name) between 1 and 80),
  description text not null default ''
    check (char_length(description) <= 1000),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  updated_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.display_collection_stones (
  collection_id uuid not null
    references public.display_collections (id) on delete cascade,
  stone_id uuid not null references public.stones (id) on delete cascade,
  sort_order integer not null default 0,
  primary key (collection_id, stone_id)
);

create index display_collection_stones_order_idx
  on public.display_collection_stones (collection_id, sort_order);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger stones_set_updated_at
  before update on public.stones
  for each row execute procedure public.set_updated_at();
create trigger comments_set_updated_at
  before update on public.comments
  for each row execute procedure public.set_updated_at();
create trigger categories_set_updated_at
  before update on public.categories
  for each row execute procedure public.set_updated_at();
create trigger display_collections_set_updated_at
  before update on public.display_collections
  for each row execute procedure public.set_updated_at();

alter table public.users enable row level security;
alter table public.stones enable row level security;
alter table public.comments enable row level security;
alter table public.categories enable row level security;
alter table public.stone_categories enable row level security;
alter table public.favorites enable row level security;
alter table public.display_collections enable row level security;
alter table public.display_collection_stones enable row level security;

grant select on public.users to authenticated;
grant select, update, delete on public.stones to authenticated;
grant select, update, delete on public.comments to authenticated;
grant select, insert, update, delete on public.categories to authenticated;
grant select, insert, update, delete on public.stone_categories to authenticated;
grant select, insert, delete on public.favorites to authenticated;
grant select, insert, update, delete on public.display_collections to authenticated;
grant select, insert, update, delete on public.display_collection_stones to authenticated;
grant select on public.stones, public.comments, public.categories, public.stone_categories to anon;
grant all on public.users, public.stones, public.comments, public.categories,
  public.stone_categories, public.favorites, public.display_collections,
  public.display_collection_stones to service_role;

create policy "Users read own profile"
  on public.users for select to authenticated
  using (id = (select auth.uid()));
create policy "Creators read profiles"
  on public.users for select to authenticated
  using ((select public.is_creator()));

create policy "Public reads published stones"
  on public.stones for select to anon, authenticated
  using (gallery_visibility = 'public');
create policy "Exhibition devices read enabled stones"
  on public.stones for select to authenticated
  using ((select public.is_display_device()) and display_enabled);
create policy "Creators read all stones"
  on public.stones for select to authenticated
  using ((select public.is_creator()));
create policy "Creators update stones"
  on public.stones for update to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));
create policy "Creators delete stones"
  on public.stones for delete to authenticated
  using ((select public.is_creator()));

create policy "Public reads approved comments on published stones"
  on public.comments for select to anon, authenticated
  using (
    moderation_status = 'approved'
    and exists (
      select 1 from public.stones
      where stones.id = comments.stone_id
        and stones.gallery_visibility = 'public'
    )
  );
create policy "Creators read all comments"
  on public.comments for select to authenticated
  using ((select public.is_creator()));
create policy "Creators moderate comments"
  on public.comments for update to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));
create policy "Creators delete comments"
  on public.comments for delete to authenticated
  using ((select public.is_creator()));

create policy "Public reads active categories"
  on public.categories for select to anon, authenticated
  using (is_active);
create policy "Creators manage categories"
  on public.categories for all to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));

create policy "Public reads categories of published stones"
  on public.stone_categories for select to anon, authenticated
  using (
    exists (
      select 1 from public.stones
      where stones.id = stone_categories.stone_id
        and stones.gallery_visibility = 'public'
    )
    and exists (
      select 1 from public.categories
      where categories.id = stone_categories.category_id
        and categories.is_active
    )
  );
create policy "Creators manage stone categories"
  on public.stone_categories for all to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));

create policy "Users read own favorites"
  on public.favorites for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Users favorite published stones"
  on public.favorites for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.stones
      where stones.id = favorites.stone_id
        and stones.gallery_visibility = 'public'
    )
  );
create policy "Users remove own favorites"
  on public.favorites for delete to authenticated
  using (user_id = (select auth.uid()));

create policy "Creators read display collections"
  on public.display_collections for select to authenticated
  using ((select public.is_creator()));
create policy "Exhibition devices read active collections"
  on public.display_collections for select to authenticated
  using ((select public.is_display_device()) and is_active);
create policy "Creators manage display collections"
  on public.display_collections for all to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));

create policy "Creators read collection stones"
  on public.display_collection_stones for select to authenticated
  using ((select public.is_creator()));
create policy "Exhibition devices read displayable collection stones"
  on public.display_collection_stones for select to authenticated
  using (
    (select public.is_display_device())
    and exists (
      select 1 from public.display_collections
      where display_collections.id = display_collection_stones.collection_id
        and display_collections.is_active
    )
    and exists (
      select 1 from public.stones
      where stones.id = display_collection_stones.stone_id
        and stones.display_enabled
    )
  );
create policy "Creators manage collection stones"
  on public.display_collection_stones for all to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));

create table private.api_rate_limits (
  key_hash text not null,
  bucket text not null,
  window_started_at timestamptz not null,
  hit_count integer not null check (hit_count > 0),
  primary key (key_hash, bucket)
);
alter table private.api_rate_limits enable row level security;

create or replace function public.consume_api_rate_limit(
  p_key_hash text,
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_hits integer;
begin
  if length(p_key_hash) < 32 or length(p_key_hash) > 128
    or length(p_bucket) < 1 or length(p_bucket) > 40
    or p_limit < 1 or p_limit > 1000
    or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'Invalid rate-limit parameters';
  end if;

  insert into private.api_rate_limits as limits
    (key_hash, bucket, window_started_at, hit_count)
  values (p_key_hash, p_bucket, now(), 1)
  on conflict (key_hash, bucket) do update
  set
    window_started_at = case
      when limits.window_started_at <= now() - make_interval(secs => p_window_seconds)
        then now()
      else limits.window_started_at
    end,
    hit_count = case
      when limits.window_started_at <= now() - make_interval(secs => p_window_seconds)
        then 1
      else limits.hit_count + 1
    end
  returning hit_count into current_hits;

  return current_hits <= p_limit;
end;
$$;

revoke all on function public.consume_api_rate_limit(text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_api_rate_limit(text, text, integer, integer)
  to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'stone-art',
  'stone-art',
  false,
  5242880,
  array['image/png', 'image/webp', 'application/json']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Creators read stone artwork"
  on storage.objects for select to authenticated
  using (bucket_id = 'stone-art' and (select public.is_creator()));
create policy "Creators upload stone artwork"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'stone-art' and (select public.is_creator()));
create policy "Creators update stone artwork"
  on storage.objects for update to authenticated
  using (bucket_id = 'stone-art' and (select public.is_creator()))
  with check (bucket_id = 'stone-art' and (select public.is_creator()));
create policy "Creators delete stone artwork"
  on storage.objects for delete to authenticated
  using (bucket_id = 'stone-art' and (select public.is_creator()));
