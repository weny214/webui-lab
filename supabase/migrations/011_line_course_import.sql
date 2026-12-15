begin;

create schema studyhub_line;
revoke all on schema studyhub_line from public, anon, authenticated;

create table studyhub_line.bindings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  line_id text not null unique
);
create table studyhub_line.challenges (
  id uuid primary key default gen_random_uuid(),
  line_id text not null,
  link_token text not null,
  expires_at timestamptz not null default (now() + interval '9 minutes'),
  user_id uuid references auth.users(id) on delete cascade,
  nonce text unique
);
create table studyhub_line.previews (
  id uuid primary key default gen_random_uuid(),
  binding_id uuid not null references studyhub_line.bindings(id) on delete cascade,
  payload jsonb not null,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  choice text,
  revision integer not null default 0,
  warnings jsonb not null default '[]',
  done boolean not null default false
);
create table studyhub_line.events (
  id text primary key,
  received_at timestamptz not null default now()
);

create function public.studyhub_line_status()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from studyhub_line.bindings where user_id = auth.uid())
$$;

create function public.studyhub_line_unlink()
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text, 411));
  delete from studyhub_line.challenges where user_id = auth.uid();
  delete from studyhub_line.bindings where user_id = auth.uid();
end;
$$;

create function public.studyhub_line_start(p_challenge uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  result jsonb;
begin
  if owner is null then return null; end if;
  -- Serialize bind completion and unlink operations for this Study Hub account.
  perform pg_advisory_xact_lock(hashtextextended(owner::text, 411));
  if exists(select 1 from studyhub_line.bindings where user_id = owner) then return null; end if;
  update studyhub_line.challenges c
    set user_id = owner, nonce = coalesce(c.nonce, replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
    where c.id = p_challenge and c.expires_at > now() and (c.user_id is null or c.user_id = owner)
    returning jsonb_build_object('token', c.link_token, 'nonce', c.nonce) into result;
  return result;
end;
$$;

create function public.studyhub_line_challenge(p_line text, p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare result uuid;
begin
  delete from studyhub_line.challenges where expires_at <= now();
  insert into studyhub_line.challenges(line_id,link_token) values (p_line,p_token)
    returning id into result;
  return result;
end;
$$;

create function studyhub_line.choices(owner uuid, title text)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'teacher',teacher,'classroom',classroom)
    order by created_at,id), '[]'::jsonb)
  from public.courses where user_id = owner and name = title and deleted_at is null
$$;

create function studyhub_line.slots(payload jsonb)
returns table(weekday smallint, start_time time, end_time time, classroom text)
language sql immutable set search_path = '' as $$
  select * from jsonb_to_recordset(payload->'slots')
    as x(weekday smallint, start_time time, end_time time, classroom text)
$$;

create function studyhub_line.warnings(owner uuid, payload jsonb)
returns jsonb language sql stable set search_path = '' as $$
  with conflicts as (
    select distinct s.id::text as key, c.name
    from studyhub_line.slots(payload) i
    join public.course_schedules s on s.user_id = owner and i.weekday = s.weekday
      and i.start_time < s.end_time and s.start_time < i.end_time
    join public.courses c on c.id = s.course_id and c.user_id = owner
    cross join lateral (select greatest(s.starts_on,(payload->>'starts_on')::date) as first_day) d
    cross join lateral (select d.first_day + ((i.weekday - extract(dow from d.first_day)::int + 7) % 7) as day) f
    where f.day <= least(s.ends_on,(payload->>'ends_on')::date)
      and (c.deleted_at is null or ((f.day + s.start_time) at time zone 'Asia/Taipei') <= c.deleted_at)
    union all
    select 'self', '本次匯入的時段互相重疊'
    where exists (
      select 1 from studyhub_line.slots(payload) a join studyhub_line.slots(payload) b
      on a.weekday = b.weekday and (a.start_time,a.end_time) < (b.start_time,b.end_time)
        and a.start_time < b.end_time and b.start_time < a.end_time
    )
  )
  select coalesce(jsonb_agg(jsonb_build_object('key',key,'name',name) order by key), '[]'::jsonb) from conflicts
$$;

create function studyhub_line.preview_reply(p studyhub_line.previews, choices jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('kind','preview','id',p.id,'payload',p.payload,'choice',p.choice,
    'revision',p.revision,'warnings',p.warnings,'choices',choices)
$$;

-- Shared write step for normalized course imports. Call only after preview confirmation.
create function studyhub_line.apply_course_import(owner uuid, input jsonb, selected_course text)
returns jsonb language plpgsql set search_path = '' as $$
declare target uuid;
begin
  begin
    if selected_course in ('automatic','new') then
      insert into public.courses(user_id,name,teacher,classroom)
        values (owner,input->>'name',input->>'teacher',input->>'classroom') returning id into target;
    else
      select id into target from public.courses
        where id = selected_course::uuid and user_id = owner and name = input->>'name' and deleted_at is null
        for update;
      if target is null then return '{"kind":"expired"}'; end if;
    end if;
    if (jsonb_array_length(input->'slots') between 1 and 12) is not true then
      raise check_violation;
    end if;
    insert into public.course_schedules(user_id,course_id,weekday,start_time,end_time,starts_on,ends_on,classroom)
      select owner,target,s.weekday,s.start_time,s.end_time,
        (input->>'starts_on')::date,(input->>'ends_on')::date,s.classroom
      from studyhub_line.slots(input) s;
  exception
    when unique_violation then return '{"kind":"duplicate_slot"}';
    when check_violation or not_null_violation or data_exception then return '{"kind":"invalid"}';
  end;
  return '{"kind":"imported"}';
end;
$$;

create function public.studyhub_line_event(p_event text, p_line text, p_action text, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid;
  binding uuid;
  linked studyhub_line.challenges%rowtype;
  draft studyhub_line.previews%rowtype;
  choices jsonb;
  current_warnings jsonb;
  result jsonb;
  selection text;
  import_data jsonb;
begin
  insert into studyhub_line.events(id) values (p_event) on conflict do nothing;
  if not found then return '{"kind":"duplicate"}'; end if;

  if p_action = 'link' then
    if p_data->>'result' is distinct from 'ok' then return '{"kind":"link_failed"}'; end if;
    select c.user_id into owner from studyhub_line.challenges c
      where c.nonce = (p_data->>'nonce') and c.line_id = p_line and c.expires_at > now();
    if owner is null then return '{"kind":"link_failed"}'; end if;
    perform pg_advisory_xact_lock(hashtextextended(owner::text, 411));
    delete from studyhub_line.challenges c
      where c.nonce = (p_data->>'nonce') and c.line_id = p_line and c.expires_at > now()
      returning * into linked;
    if not found then return '{"kind":"link_failed"}'; end if;
    insert into studyhub_line.bindings(user_id,line_id) values (owner,p_line) on conflict do nothing;
    if not found then return '{"kind":"link_failed"}'; end if;
    return '{"kind":"linked"}';
  end if;

  select id, user_id into binding, owner from studyhub_line.bindings where line_id = p_line for update;
  if binding is null then return '{"kind":"needs_link"}'; end if;
  if p_action = 'bind' then return '{"kind":"linked"}'; end if;
  if p_action = 'help' then return '{"kind":"help"}'; end if;

  if p_action = 'preview' then
    choices := studyhub_line.choices(owner,p_data->>'name');
    delete from studyhub_line.previews where binding_id = binding and expires_at <= now();
    insert into studyhub_line.previews(binding_id,payload,choice,warnings)
      values (binding,p_data,case when jsonb_array_length(choices) = 0 then 'automatic' end,
        studyhub_line.warnings(owner,p_data))
      returning * into draft;
    return studyhub_line.preview_reply(draft,choices);
  end if;

  select * into draft from studyhub_line.previews
    where id = (p_data->>'id')::uuid and binding_id = binding and expires_at > now() and not done
    for update;
  if not found then return '{"kind":"expired"}'; end if;
  if p_action = 'cancel' then
    update studyhub_line.previews set done = true where id = draft.id;
    return '{"kind":"cancelled"}';
  end if;

  import_data := draft.payload;
  choices := studyhub_line.choices(owner,import_data->>'name');
  current_warnings := studyhub_line.warnings(owner,import_data);
  if p_action = 'choose' then
    selection := p_data->>'choice';
    if selection <> 'new' and not exists (
      select 1 from jsonb_array_elements(choices) c where c->>'id' = selection
    ) then return studyhub_line.preview_reply(draft,choices); end if;
    update studyhub_line.previews set choice = selection, revision = revision + 1,
      warnings = current_warnings where id = draft.id returning * into draft;
    return studyhub_line.preview_reply(draft,choices);
  end if;
  if p_action = 'show' then return studyhub_line.preview_reply(draft,choices); end if;
  if p_action <> 'confirm' then return '{"kind":"help"}'; end if;
  if draft.choice is null or (p_data->>'revision')::integer is distinct from draft.revision then
    return studyhub_line.preview_reply(draft,choices);
  end if;
  if (draft.choice = 'automatic' and jsonb_array_length(choices) > 0)
    or (draft.choice not in ('automatic','new') and not exists (
      select 1 from jsonb_array_elements(choices) c where c->>'id' = draft.choice
    )) then
    update studyhub_line.previews set choice = null, revision = revision + 1,
      warnings = current_warnings where id = draft.id returning * into draft;
    return studyhub_line.preview_reply(draft,choices);
  end if;
  if current_warnings is distinct from draft.warnings then
    update studyhub_line.previews set warnings = current_warnings, revision = revision + 1
      where id = draft.id returning * into draft;
    return studyhub_line.preview_reply(draft,choices);
  end if;

  result := studyhub_line.apply_course_import(owner,import_data,draft.choice);
  if result->>'kind' = 'imported' then
    update studyhub_line.previews set done = true where id = draft.id;
  end if;
  return result;
end;
$$;

-- Browser clients can manage only their own pairing. Webhook RPCs require the server role.
revoke all on function public.studyhub_line_start(uuid), public.studyhub_line_status(),
  public.studyhub_line_unlink(), public.studyhub_line_challenge(text,text),
  public.studyhub_line_event(text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.studyhub_line_start(uuid), public.studyhub_line_status(),
  public.studyhub_line_unlink() to authenticated;
grant execute on function public.studyhub_line_challenge(text,text),
  public.studyhub_line_event(text,text,text,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
