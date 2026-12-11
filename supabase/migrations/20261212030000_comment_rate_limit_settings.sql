alter table public.comment_settings
  add column rate_limit_max_attempts integer not null default 5
    check (rate_limit_max_attempts between 1 and 1000),
  add column rate_limit_window_minutes integer not null default 15
    check (rate_limit_window_minutes between 1 and 1440);
