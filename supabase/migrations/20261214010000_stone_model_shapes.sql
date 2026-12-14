alter table public.stone_models
  add column shape_key text not null default 'smooth'
  check (shape_key in ('smooth', 'angular', 'flat'));
