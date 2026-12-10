begin;

create table public.daily_study_goals (
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_date date not null check (isfinite(goal_date)),
  target_minutes integer not null check (target_minutes between 1 and 1440),
  primary key (user_id, goal_date)
);

alter table public.daily_study_goals enable row level security;
revoke all on public.daily_study_goals from public, anon, authenticated;
grant select, insert, update on public.daily_study_goals to authenticated;

create policy daily_study_goals_select_own on public.daily_study_goals
  for select to authenticated using ((select auth.uid()) = user_id);
create policy daily_study_goals_insert_own on public.daily_study_goals
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy daily_study_goals_update_own on public.daily_study_goals
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

notify pgrst, 'reload schema';
commit;
