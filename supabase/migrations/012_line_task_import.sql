begin;

alter table studyhub_line.previews add column kind text not null default 'course'
  check (kind in ('course', 'task'));

alter function public.studyhub_line_event(text,text,text,jsonb) set schema studyhub_line;
revoke execute on function studyhub_line.studyhub_line_event(text,text,text,jsonb) from service_role;

create function studyhub_line.task_preview_reply(p studyhub_line.previews, choices jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('kind','task_preview','id',p.id,'payload',p.payload,
    'choice',p.choice,'revision',p.revision,'choices',choices)
$$;

create function public.studyhub_line_event(p_event text, p_line text, p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  binding uuid;
  draft studyhub_line.previews%rowtype;
  options jsonb;
  selected_course uuid;
  task_title text;
  planned date;
  deadline date;
begin
  if p_action <> 'task_preview' and not (
    p_action in ('cancel','show','choose','confirm') and exists (
      select 1 from studyhub_line.previews
      where id = (p_data->>'id')::uuid and kind = 'task'
    )
  ) then
    return studyhub_line.studyhub_line_event(p_event,p_line,p_action,p_data);
  end if;

  insert into studyhub_line.events(id) values (p_event) on conflict do nothing;
  if not found then return '{"kind":"duplicate"}'; end if;

  select id,user_id into binding,owner from studyhub_line.bindings where line_id = p_line for update;
  if binding is null then return '{"kind":"needs_link"}'; end if;

  if p_action = 'task_preview' then
    options := studyhub_line.choices(owner,p_data->>'course_name');
    if p_data->>'course_name' is not null and jsonb_array_length(options) = 0 then
      return '{"kind":"task_course_missing"}';
    end if;
    delete from studyhub_line.previews where binding_id = binding and expires_at <= now();
    insert into studyhub_line.previews(binding_id,kind,payload,choice)
      values (binding,'task',p_data,case jsonb_array_length(options)
        when 0 then 'none' when 1 then options->0->>'id' end)
      returning * into draft;
    return studyhub_line.task_preview_reply(draft,options);
  end if;

  select * into draft from studyhub_line.previews
    where id = (p_data->>'id')::uuid and binding_id = binding and kind = 'task'
      and expires_at > now() and not done
    for update;
  if not found then return '{"kind":"expired"}'; end if;
  if p_action = 'cancel' then
    update studyhub_line.previews set done = true where id = draft.id;
    return '{"kind":"cancelled"}';
  end if;

  options := studyhub_line.choices(owner,draft.payload->>'course_name');
  if draft.payload->>'course_name' is not null and jsonb_array_length(options) = 0 then
    return '{"kind":"task_course_missing"}';
  end if;
  if p_action = 'choose' and exists (
    select 1 from jsonb_array_elements(options) c where c->>'id' = p_data->>'choice'
  ) then
    update studyhub_line.previews set choice = p_data->>'choice', revision = revision + 1
      where id = draft.id returning * into draft;
  end if;

  if draft.choice is not null and draft.choice <> 'none' and (
    (draft.revision = 0 and jsonb_array_length(options) > 1)
    or not exists (select 1 from jsonb_array_elements(options) c where c->>'id' = draft.choice)
  ) then
    update studyhub_line.previews set choice = null, revision = revision + 1
      where id = draft.id returning * into draft;
  end if;

  if p_action <> 'confirm' or draft.choice is null
    or (p_data->>'revision')::integer is distinct from draft.revision then
    return studyhub_line.task_preview_reply(draft,options);
  end if;

  begin
    if draft.choice <> 'none' then
      select id into selected_course from public.courses
        where id = draft.choice::uuid and user_id = owner
          and name = draft.payload->>'course_name' and deleted_at is null for update;
      if selected_course is null then return '{"kind":"task_course_missing"}'; end if;
    elsif draft.payload->>'course_name' is not null then
      return '{"kind":"task_course_missing"}';
    end if;

    task_title := btrim(draft.payload->>'title');
    planned := (draft.payload->>'planned_date')::date;
    deadline := (draft.payload->>'due_date')::date;
    if task_title is null or task_title !~ '[^[:space:]]'
      or (planned is not null and not isfinite(planned))
      or (deadline is not null and not isfinite(deadline)) then
      raise check_violation;
    end if;
    insert into public.todos(user_id,title,course_id,planned_date,due_date)
      values (owner,task_title,selected_course,planned,deadline);
  exception
    when check_violation or not_null_violation or data_exception then return '{"kind":"invalid"}';
  end;

  update studyhub_line.previews set done = true where id = draft.id;
  return '{"kind":"task_imported"}';
end;
$$;

revoke all on function public.studyhub_line_event(text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.studyhub_line_event(text,text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
