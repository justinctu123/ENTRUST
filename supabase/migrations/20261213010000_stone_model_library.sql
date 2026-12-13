create table public.stone_models (
  id uuid primary key default gen_random_uuid(),
  model_name text not null
    check (char_length(btrim(model_name)) between 1 and 80),
  asset_kind text not null check (asset_kind in ('static', 'storage')),
  asset_path text not null unique,
  is_active boolean not null default true,
  is_builtin boolean not null default false,
  sort_order integer not null default 1000,
  created_by uuid references public.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (asset_kind = 'static' and asset_path ~ '^/models/stone-[0-9]{2}\.glb$')
    or (asset_kind = 'storage' and asset_path ~ '^uploads/[0-9a-f-]{36}\.glb$')
  )
);

create trigger stone_models_set_updated_at
  before update on public.stone_models
  for each row execute procedure public.set_updated_at();

alter table public.stone_models enable row level security;
grant select on public.stone_models to anon, authenticated;
grant insert, update, delete on public.stone_models to authenticated;
grant all on public.stone_models to service_role;

create policy "Public reads active stone models"
  on public.stone_models for select to anon, authenticated
  using (is_active);
create policy "Creators read all stone models"
  on public.stone_models for select to authenticated
  using ((select public.is_creator()));
create policy "Creators manage stone models"
  on public.stone_models for all to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));

insert into public.stone_models (id, model_name, asset_kind, asset_path, is_builtin, sort_order)
values
  ('00000000-0000-4000-8000-000000000001', '石頭 01', 'static', '/models/stone-01.glb', true, 1),
  ('00000000-0000-4000-8000-000000000002', '石頭 02', 'static', '/models/stone-02.glb', true, 2),
  ('00000000-0000-4000-8000-000000000003', '石頭 03', 'static', '/models/stone-03.glb', true, 3),
  ('00000000-0000-4000-8000-000000000004', '石頭 04', 'static', '/models/stone-04.glb', true, 4),
  ('00000000-0000-4000-8000-000000000005', '石頭 05', 'static', '/models/stone-05.glb', true, 5),
  ('00000000-0000-4000-8000-000000000006', '石頭 06', 'static', '/models/stone-06.glb', true, 6),
  ('00000000-0000-4000-8000-000000000007', '石頭 07', 'static', '/models/stone-07.glb', true, 7),
  ('00000000-0000-4000-8000-000000000008', '石頭 08', 'static', '/models/stone-08.glb', true, 8),
  ('00000000-0000-4000-8000-000000000009', '石頭 09', 'static', '/models/stone-09.glb', true, 9),
  ('00000000-0000-4000-8000-000000000010', '石頭 10', 'static', '/models/stone-10.glb', true, 10)
on conflict (id) do nothing;

alter table public.stones
  add column model_id uuid references public.stone_models (id) on delete restrict;
create index stones_model_id_idx on public.stones (model_id) where model_id is not null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'stone-models',
  'stone-models',
  true,
  5242880,
  array['model/gltf-binary']
)
on conflict (id) do update
set
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Creators upload stone models"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'stone-models'
    and (select public.is_creator())
    and name ~ '^uploads/[0-9a-f-]{36}\.glb$'
  );
create policy "Creators update stone models"
  on storage.objects for update to authenticated
  using (bucket_id = 'stone-models' and (select public.is_creator()))
  with check (bucket_id = 'stone-models' and (select public.is_creator()));
create policy "Creators delete stone models"
  on storage.objects for delete to authenticated
  using (bucket_id = 'stone-models' and (select public.is_creator()));
