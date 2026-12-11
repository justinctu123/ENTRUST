create sequence public.unnamed_stone_title_seq
  increment by 1
  minvalue 1
  start with 1
  cache 1;

do $$
declare
  last_number bigint;
begin
  select max(title::bigint)
  into last_number
  from public.stones
  where title ~ '^[0-9]{1,18}$';

  perform setval(
    'public.unnamed_stone_title_seq'::regclass,
    greatest(coalesce(last_number, 1), 1),
    last_number is not null and last_number > 0
  );
end;
$$;

create or replace function public.next_unnamed_stone_title()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_number bigint;
begin
  next_number := nextval('public.unnamed_stone_title_seq'::regclass);
  return lpad(next_number::text, greatest(3, length(next_number::text)), '0');
end;
$$;

revoke all on sequence public.unnamed_stone_title_seq from public, anon, authenticated;
revoke all on function public.next_unnamed_stone_title() from public, anon, authenticated;
grant execute on function public.next_unnamed_stone_title() to service_role;
