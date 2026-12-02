begin;

-- Retain existing due dates and times. The earlier schema required due_date.
alter table public.courses add constraint courses_owner_id_key unique (user_id, id);
alter table public.todos
  alter column due_date drop not null,
  add column planned_date date,
  add column planned_time time,
  add column estimated_minutes integer check (estimated_minutes > 0),
  add column course_id uuid,
  add constraint todos_same_owner_course
    foreign key (user_id, course_id) references public.courses(user_id, id),
  add constraint todos_planned_time_requires_date
    check (planned_time is null or planned_date is not null);

create function public.studyhub_check_todo_course()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.course_id is not distinct from old.course_id then
      return new;
    end if;
  end if;
  if new.course_id is not null then
    perform 1 from public.courses
      where id = new.course_id and user_id = new.user_id and deleted_at is null
      for share;
    if not found then
      raise exception 'Choose an active course owned by the current account'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger todos_check_course
  before insert or update of course_id on public.todos
  for each row execute function public.studyhub_check_todo_course();

grant insert (user_id, planned_date, planned_time, estimated_minutes, course_id)
  on public.todos to authenticated;
grant update (title, due_date, planned_date, planned_time, estimated_minutes, course_id)
  on public.todos to authenticated;
commit;
