begin;

alter table public.todos
  add column legacy_source_id text check (
    legacy_source_id ~ '^(number:[0-9]{1,16}|string:[a-zA-Z0-9_-]{1,128})$'
  ),
  add constraint todos_owner_legacy_source_key unique (user_id, legacy_source_id),
  drop constraint todos_title_check,
  add constraint todos_title_check check (
    char_length(btrim(title)) >= 1
    and (legacy_source_id is not null or char_length(btrim(title)) <= 200)
  );

-- Import identities survive soft deletion and cannot be changed after insertion.
grant insert (legacy_source_id, due_time, completed) on public.todos to authenticated;

commit;
