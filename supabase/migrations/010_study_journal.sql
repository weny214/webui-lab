begin;

create table public.study_journal (
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_date date not null check (entry_date between date '0001-01-01' and date '9999-12-31'),
  content text not null check (content ~ '[^[:space:]]'),
  primary key (user_id, entry_date)
);

alter table public.study_journal enable row level security;
revoke all on public.study_journal from public, anon, authenticated;
grant select, insert, update, delete on public.study_journal to authenticated;

create policy study_journal_own on public.study_journal
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

notify pgrst, 'reload schema';
commit;
