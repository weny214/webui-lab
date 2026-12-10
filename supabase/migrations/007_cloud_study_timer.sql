begin;

alter table public.todos add constraint todos_owner_id_key unique (user_id, id);

create table public.study_sessions (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  course_id uuid,
  todo_id uuid,
  course_name text,
  todo_title text,
  mode text not null check (mode in ('focus', 'free', 'break')),
  started_at timestamptz not null,
  running_since timestamptz,
  ended_at timestamptz,
  active_ms bigint not null default 0 check (active_ms >= 0),
  revision integer not null default 0,
  discarded boolean not null default false,
  focused_seconds bigint generated always as (
    case when mode = 'break' then 0 else active_ms / 1000 end
  ) stored,
  foreign key (user_id, course_id) references public.courses (user_id, id),
  foreign key (user_id, todo_id) references public.todos (user_id, id),
  check (ended_at is null or (ended_at >= started_at and running_since is null)),
  check (not discarded or ended_at is not null),
  check (mode <> 'break' or (course_id is null and todo_id is null))
);

create unique index study_sessions_one_active on public.study_sessions (user_id) where ended_at is null;
create index study_sessions_history on public.study_sessions (user_id, ended_at desc, id)
  where ended_at is not null and not discarded and mode <> 'break';

-- A concurrent start that finds an active timer is a no-op, even if its response is lost.
create table public.study_timer_ignored_starts (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  primary key (user_id, request_id)
);
alter table public.study_timer_ignored_starts enable row level security;
revoke all on public.study_timer_ignored_starts from public, anon, authenticated;

alter table public.study_sessions enable row level security;
revoke all on public.study_sessions from public, anon, authenticated;
grant select on public.study_sessions to authenticated;
create policy study_sessions_read_own on public.study_sessions
  for select to authenticated using ((select auth.uid()) = user_id);

-- A server timestamp lets clients display the same elapsed time despite different device clocks.
create function public.studyhub_read_timer()
returns jsonb
language sql
set search_path = ''
as $$
  select jsonb_build_object('server_now', clock_timestamp(), 'active', (
    select to_jsonb(s) from public.study_sessions s
    where s.user_id = (select auth.uid()) and s.ended_at is null
  ));
$$;

create function public.studyhub_start_timer(p_id uuid, p_mode text, p_course_id uuid, p_todo_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  chosen_course uuid := p_course_id;
  chosen_course_name text;
  chosen_todo_title text;
  started timestamptz;
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_id is null or p_mode is null or p_mode not in ('focus', 'break', 'free') or
      (p_mode = 'break' and (p_course_id is not null or p_todo_id is not null)) then
    raise exception 'Invalid study timer' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 7));
  -- Retain the request ID after completion or discard, so a delayed retry cannot start a new timer.
  if exists (select 1 from public.study_sessions where user_id = owner_id and id = p_id)
    or exists (select 1 from public.study_timer_ignored_starts where user_id = owner_id and request_id = p_id) then
    return public.studyhub_read_timer();
  end if;
  if exists (select 1 from public.study_sessions where user_id = owner_id and ended_at is null) then
    insert into public.study_timer_ignored_starts (user_id, request_id) values (owner_id, p_id);
    return public.studyhub_read_timer();
  end if;
  if p_todo_id is not null then
    select title, course_id into chosen_todo_title, chosen_course
    from public.todos where user_id = owner_id and id = p_todo_id and deleted_at is null
    for share;
    if not found or (p_course_id is not null and p_course_id is distinct from chosen_course) then
      raise exception 'Choose a task and its own course' using errcode = '23514';
    end if;
  end if;
  if chosen_course is not null then
    select name into chosen_course_name from public.courses
    where user_id = owner_id and id = chosen_course and (deleted_at is null or p_todo_id is not null)
    for share;
    if not found then
      raise exception 'Choose an accessible course' using errcode = '23514';
    end if;
  end if;

  started := clock_timestamp();
  insert into public.study_sessions (
    id, user_id, course_id, todo_id, course_name, todo_title, mode, started_at, running_since
  ) values (
    p_id, owner_id, chosen_course, p_todo_id, chosen_course_name, chosen_todo_title, p_mode, started, started
  ) on conflict do nothing;

  return public.studyhub_read_timer();
end;
$$;

create function public.studyhub_change_timer(p_id uuid, p_revision integer, p_action text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  current_session public.study_sessions%rowtype;
  observed_at timestamptz;
  deadline timestamptz;
  budget_ms bigint;
  elapsed_ms bigint;
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_revision is null or p_action is null or p_action not in ('pause', 'resume', 'finish', 'discard', 'expire') then
    raise exception 'Invalid study timer operation' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 7));

  select * into current_session from public.study_sessions
  where user_id = owner_id and id = p_id for update;
  if not found or current_session.ended_at is not null or current_session.revision <> p_revision then
    return public.studyhub_read_timer();
  end if;

  observed_at := greatest(clock_timestamp(), current_session.started_at, current_session.running_since);
  budget_ms := case current_session.mode when 'focus' then 1500000 when 'break' then 300000 end;
  elapsed_ms := current_session.active_ms;
  if current_session.running_since is not null then
    elapsed_ms := elapsed_ms + floor(extract(epoch from (observed_at - current_session.running_since)) * 1000)::bigint;
    deadline := current_session.running_since + (budget_ms - current_session.active_ms) * interval '1 millisecond';
    if observed_at >= deadline then
      update public.study_sessions set active_ms = budget_ms, ended_at = deadline,
        running_since = null, revision = revision + 1 where id = p_id;
      return public.studyhub_read_timer();
    end if;
  end if;

  if p_action in ('finish', 'discard') then
    update public.study_sessions set active_ms = elapsed_ms, ended_at = observed_at,
      running_since = null, discarded = (p_action = 'discard'), revision = revision + 1 where id = p_id;
  elsif p_action = 'pause' and current_session.running_since is not null then
    update public.study_sessions set active_ms = elapsed_ms, running_since = null,
      revision = revision + 1 where id = p_id;
  elsif p_action = 'resume' and current_session.running_since is null then
    update public.study_sessions set running_since = observed_at, revision = revision + 1 where id = p_id;
  end if;

  return public.studyhub_read_timer();
end;
$$;

revoke all on function public.studyhub_read_timer() from public, anon, authenticated;
revoke all on function public.studyhub_start_timer(uuid, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.studyhub_change_timer(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.studyhub_read_timer() to authenticated;
grant execute on function public.studyhub_start_timer(uuid, text, uuid, uuid) to authenticated;
grant execute on function public.studyhub_change_timer(uuid, integer, text) to authenticated;

notify pgrst, 'reload schema';
commit;
