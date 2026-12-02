begin;

create table public.todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid()
    references auth.users(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  due_date date not null,
  due_time time,
  completed boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index todos_user_due_idx
  on public.todos (user_id, due_date)
  where deleted_at is null;

create function public.studyhub_set_todo_timestamps()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();

  if not new.completed then
    new.completed_at := null;
  elsif tg_op = 'INSERT' then
    new.completed_at := now();
  elsif new.completed is distinct from old.completed then
    new.completed_at := now();
  end if;

  return new;
end;
$$;

create trigger todos_set_timestamps
  before insert or update on public.todos
  for each row execute function public.studyhub_set_todo_timestamps();

revoke all on public.todos from anon, authenticated;
grant select on public.todos to authenticated;
grant insert (title, due_date, due_time) on public.todos to authenticated;
grant update (completed, deleted_at) on public.todos to authenticated;

alter table public.todos enable row level security;

create policy todos_select_own
  on public.todos for select to authenticated
  using ((select auth.uid()) = user_id);

create policy todos_insert_own
  on public.todos for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy todos_update_own
  on public.todos for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;