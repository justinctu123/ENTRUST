create table public.comment_settings (
  singleton_id boolean primary key default true check (singleton_id),
  comment_max_length integer not null default 50
    check (comment_max_length between 1 and 500),
  author_name_max_length integer not null default 6
    check (author_name_max_length between 1 and 40),
  blocked_prompt text not null default '請不要壞壞，謝謝你'
    check (char_length(blocked_prompt) between 1 and 120),
  updated_at timestamptz not null default now()
);

insert into public.comment_settings (singleton_id) values (true);

create trigger comment_settings_set_updated_at
  before update on public.comment_settings
  for each row execute procedure public.set_updated_at();

create table public.comment_filter_terms (
  term text primary key
    check (char_length(btrim(term)) between 1 and 80),
  created_at timestamptz not null default now()
);

insert into public.comment_filter_terms (term) values
  ('幹你娘'), ('幹你媽'), ('他媽'), ('他媽的'), ('操你媽'), ('靠北'), ('靠腰'),
  ('雞掰'), ('機掰'), ('王八蛋'), ('白癡'), ('白痴'), ('智障'),
  ('色情'), ('色情片'), ('A片'), ('情色'), ('做愛'), ('性交'),
  ('陰莖'), ('陰道'), ('自慰'), ('強姦'), ('性侵'), ('裸聊'),
  ('露點'), ('成人影片'), ('淫穢'), ('淫亂'),
  ('干你娘'), ('干你妈'), ('他妈'), ('他妈的'), ('操你妈'), ('鸡掰'), ('机掰'),
  ('黄片'),
  ('做爱'), ('阴茎'), ('阴道'), ('强奸'), ('露点'), ('成人视频'),
  ('淫秽'), ('淫乱'),
  ('fuck'), ('fucking'), ('motherfucker'), ('shit'), ('bitch'),
  ('bastard'), ('asshole'), ('porn'), ('xxx'), ('nudes'),
  ('blowjob'), ('handjob'), ('dick'), ('pussy'), ('rape');

create table public.comment_aliases (
  alias text primary key
    check (char_length(btrim(alias)) between 1 and 40),
  created_at timestamptz not null default now()
);

insert into public.comment_aliases (alias) values
  ('微光'), ('潮汐'), ('苔痕'), ('溪聲'), ('石語'),
  ('晚風'), ('月白'), ('雨聲'), ('雲影'), ('拾光');

alter table public.comment_settings enable row level security;
alter table public.comment_filter_terms enable row level security;
alter table public.comment_aliases enable row level security;

grant select on public.comment_settings, public.comment_filter_terms to anon, authenticated;
grant update on public.comment_settings to authenticated;
grant insert, update, delete on public.comment_filter_terms to authenticated;
grant select, insert, update, delete on public.comment_aliases to authenticated;
grant all on public.comment_settings, public.comment_filter_terms, public.comment_aliases to service_role;

create policy "Public reads comment settings"
  on public.comment_settings for select to anon, authenticated
  using (true);
create policy "Creators update comment settings"
  on public.comment_settings for update to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));

create policy "Public reads comment filter terms"
  on public.comment_filter_terms for select to anon, authenticated
  using (true);
create policy "Creators manage comment filter terms"
  on public.comment_filter_terms for all to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));

create policy "Creators manage comment aliases"
  on public.comment_aliases for all to authenticated
  using ((select public.is_creator()))
  with check ((select public.is_creator()));
