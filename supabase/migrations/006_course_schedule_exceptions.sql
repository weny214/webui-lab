begin;

alter table public.course_schedules
  add constraint course_schedules_owner_id_key unique (user_id, id);

create table public.course_schedule_exceptions (
  user_id uuid not null,
  schedule_id uuid not null,
  original_date date not null check (isfinite(original_date)),
  cancelled boolean not null,
  moved_date date,
  start_time time(0),
  end_time time(0),
  classroom text check (char_length(btrim(classroom)) between 1 and 100),
  primary key (user_id, schedule_id, original_date),
  constraint course_schedule_exceptions_owner_schedule_fk
    foreign key (user_id, schedule_id) references public.course_schedules (user_id, id) on delete cascade,
  check (case when cancelled then
    moved_date is null and start_time is null and end_time is null and classroom is null
  else
    moved_date is not null and isfinite(moved_date) and
    start_time is not null and end_time is not null and
    start_time < end_time and end_time < time '24:00' and
    extract(second from start_time) = 0 and extract(second from end_time) = 0
  end)
);

alter table public.course_schedule_exceptions enable row level security;
revoke all on public.course_schedule_exceptions from public, anon, authenticated;
grant select, delete on public.course_schedule_exceptions to authenticated;
grant insert (user_id, schedule_id, original_date, cancelled, moved_date, start_time, end_time, classroom)
  on public.course_schedule_exceptions to authenticated;
grant update (cancelled, moved_date, start_time, end_time, classroom)
  on public.course_schedule_exceptions to authenticated;

create policy course_schedule_exceptions_read_own on public.course_schedule_exceptions
  for select to authenticated using ((select auth.uid()) = user_id);

create policy course_schedule_exceptions_active_course on public.course_schedule_exceptions
  for all to authenticated
  using ((select auth.uid()) = user_id and exists (
    select 1 from public.course_schedules s join public.courses c on c.id = s.course_id
    where s.id = schedule_id and s.user_id = course_schedule_exceptions.user_id and c.deleted_at is null
  ))
  with check ((select auth.uid()) = user_id and exists (
    select 1 from public.course_schedules s join public.courses c on c.id = s.course_id
    where s.id = schedule_id and s.user_id = course_schedule_exceptions.user_id and c.deleted_at is null
      and original_date between s.starts_on and s.ends_on
      and extract(dow from original_date) = s.weekday
  ));

notify pgrst, 'reload schema';
commit;
