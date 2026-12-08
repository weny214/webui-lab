begin;

create function public.studyhub_set_course_archived_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.deleted_at is not null then
    new.deleted_at := old.deleted_at;
  elsif new.deleted_at is not null then
    new.deleted_at := clock_timestamp();
  end if;
  return new;
end;
$$;

create trigger courses_set_archived_at
  before update of deleted_at on public.courses
  for each row execute function public.studyhub_set_course_archived_at();

create table public.course_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  course_id uuid not null,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time(0) not null,
  end_time time(0) not null,
  starts_on date not null,
  ends_on date not null,
  teacher text check (char_length(btrim(teacher)) between 1 and 100),
  classroom text check (char_length(btrim(classroom)) between 1 and 100),
  constraint course_schedules_course_owner_fk
    foreign key (user_id, course_id) references public.courses (user_id, id) on delete cascade,
  check (start_time < end_time and end_time < time '24:00'
    and extract(second from start_time) = 0 and extract(second from end_time) = 0),
  check (isfinite(starts_on) and isfinite(ends_on) and starts_on <= ends_on),
  constraint course_schedules_slot_key unique (user_id, course_id, weekday, start_time, end_time, starts_on, ends_on)
);

alter table public.course_schedules enable row level security;
revoke all on public.course_schedules from public, anon, authenticated;
grant select, delete on public.course_schedules to authenticated;
grant insert (user_id, course_id, weekday, start_time, end_time, starts_on, ends_on, teacher, classroom)
  on public.course_schedules to authenticated;
grant update (weekday, start_time, end_time, starts_on, ends_on, teacher, classroom)
  on public.course_schedules to authenticated;

create policy course_schedules_read_own on public.course_schedules for select to authenticated
  using ((select auth.uid()) = user_id);

-- Keep archived rules readable and prevent edits or removal after archival.
create policy course_schedules_active_course on public.course_schedules for all to authenticated
  using ((select auth.uid()) = user_id and exists (
    select 1 from public.courses c where c.id = course_id and c.deleted_at is null
  ))
  with check ((select auth.uid()) = user_id and exists (
    select 1 from public.courses c where c.id = course_id and c.deleted_at is null
  ));

notify pgrst, 'reload schema';
commit;
