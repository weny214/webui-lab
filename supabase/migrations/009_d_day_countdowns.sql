begin;

create table public.d_day_countdowns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 100),
  target_date date not null check (target_date between date '0001-01-01' and date '9999-12-31'),
  course_id uuid,
  foreign key (user_id, course_id) references public.courses (user_id, id)
);

create index d_day_countdowns_owner_id on public.d_day_countdowns (user_id, id);

alter table public.d_day_countdowns enable row level security;
revoke all on public.d_day_countdowns from public, anon, authenticated;
grant select, delete on public.d_day_countdowns to authenticated;
grant insert (user_id, title, target_date, course_id) on public.d_day_countdowns to authenticated;
grant update (title, target_date, course_id) on public.d_day_countdowns to authenticated;

create policy d_day_countdowns_own on public.d_day_countdowns
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

notify pgrst, 'reload schema';
commit;
