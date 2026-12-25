-- Photos and videos from Claude, approving and holding from a Claude chat, and when files are deleted.

-- Files stay until the post is out ------------------------------------------------------------
--
-- A file that a post still needs is never deleted, however long that takes: a draft, a post that waits, is held,
-- approved, late or failed. A day after the last version is published the file goes by itself. The day is a margin:
-- the platforms copy the file while publishing, and a video can take them a while.
-- Files of a rejected post, and uploads that no post uses, go after 7 days.

alter table public.media alter column delete_after drop default;
alter table public.media alter column delete_after type timestamptz using delete_after::timestamp at time zone 'UTC';
alter table public.media alter column delete_after set default now() + interval '7 days';

create or replace function private.refresh_media_expiry(p_media uuid) returns void
language sql security definer set search_path = '' as $$
  update public.media m set delete_after = u.at
  from (
    select case
      when bool_or(t.status not in ('published', 'cancelled')) then null
      when bool_or(t.status = 'published') then coalesce(max(t.published_at), now()) + interval '1 day'
      else now() + interval '7 days' end as at
    from (select 1) one
    left join public.post_media pm on pm.media_id = p_media
    left join public.post_targets t on t.post_id = pm.post_id
  ) u
  where m.id = p_media and m.removed_at is null and m.delete_after is distinct from u.at;
$$;

create or replace function public.claim_expired_media() returns setof text
language sql security definer set search_path = '' as $$
  update public.media set removed_at = now()
  where id in (
    select id from public.media
    where not file_deleted and delete_after <= now()
      and (removed_at is null or removed_at < now() - interval '1 hour')
    limit 50 for update skip locked)
  returning storage_path;
$$;

select private.refresh_media_expiry(m.id) from public.media m
where exists (select 1 from public.post_media pm join public.post_targets t on t.post_id = pm.post_id
              where pm.media_id = m.id and t.status = 'published');

-- Uploads by Claude -----------------------------------------------------------------------------
--
--   1. mcp_start_upload   Claude asks for a place to send one file, for one post
--   2. (Claude)           sends the file to that place in the private bucket "inbox"
--   3. mcp_start_media    Claude asks to add that file, or a file from a web address, to the post
--   4. (the connector)    checks the file, converts a photo, and stores the result in "media"
--   5. mcp_finish_media   looks at what was really stored, and adds it to the post
-- The connector works with Claude's own token, so these rules decide where a file can go. Claude can write only to
-- the places registered here, replace nothing, and delete nothing.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inbox', 'inbox', false, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4']);

create table private.uploads (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  inbox_path text unique,           -- where Claude sends a file; empty for a web address, and once it is cleaned up
  media_path text not null unique default gen_random_uuid() || '/' || gen_random_uuid(), -- without its ending
  source text,                      -- the web address
  media_id uuid references public.media (id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index on private.uploads (post_id);
alter table private.uploads enable row level security;

create function private.claude_may_store(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_claude() and exists (
    select 1 from private.uploads u
    where u.used_at is null and u.created_at > now() - interval '3 hours'
      and case p_bucket when 'inbox' then p_name = u.inbox_path
                        when 'media' then p_name in (u.media_path || '.jpg', u.media_path || '.mp4') else false end);
$$;
create policy claude_insert on storage.objects for insert to authenticated
  with check (bucket_id in ('inbox', 'media') and private.claude_may_store(bucket_id, name));
create policy claude_read_inbox on storage.objects for select to authenticated
  using (bucket_id = 'inbox' and private.claude_may_store(bucket_id, name));

create function private.media_link(p_path text) returns text
language sql stable security definer set search_path = '' as $$
  select project_url || '/storage/v1/object/public/media/' || p_path from private.worker_settings;
$$;

create or replace function private.mcp_post(p_post uuid, p_cut int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'post_id', p.id, 'brand_id', p.brand_id, 'title', p.title, 'base_text', left(p.base_text, p_cut),
    'link_url', p.link_url, 'drafted_by', p.created_by, 'revision', private.post_revision(p.id),
    'photos_and_videos', coalesce((
      select jsonb_agg(jsonb_build_object('media_id', m.id, 'kind', case m.mime_type when 'video/mp4' then 'video' else 'photo' end,
        'description', m.alt_text, 'width', m.width, 'height', m.height, 'deleted', m.removed_at is not null,
        'link', case when m.removed_at is null then private.media_link(m.storage_path) end) order by pm.position)
      from public.post_media pm join public.media m on m.id = pm.media_id where pm.post_id = p.id), '[]'),
    'text_shortened', char_length(p.base_text) > p_cut
      or exists (select 1 from public.post_targets t where t.post_id = p.id and char_length(t.final_text) > p_cut),
    'versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version_id', t.id, 'account_id', a.id, 'account', a.name, 'platform', a.platform,
        'text', left(t.final_text, p_cut), 'status', t.status,
        'time', t.scheduled_at, 'local_time', private.local_time(t.scheduled_at, b.timezone),
        'still_needs', case when t.status in ('draft', 'pending_approval', 'failed') then private.target_problem(t) end)
        order by a.platform, a.name)
      from public.post_targets t join public.accounts a on a.id = t.account_id
      where t.post_id = p.id and t.status <> 'cancelled'), '[]'))
  from public.posts p join public.brands b on b.id = p.brand_id
  where p.id = p_post;
$$;

-- Locks a post that Claude wants to add a file to, or take one from. An approved post is left alone: its approval
-- was for the files it had.
create function private.open_post(p_post uuid) returns public.posts
language plpgsql security definer set search_path = '' as $$
declare p public.posts;
begin
  perform private.require_claude();
  select * into p from public.posts where id = p_post for update;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
  perform 1 from public.post_targets where post_id = p.id order by id for update;
  if exists (select 1 from public.post_targets where post_id = p.id and status in ('publishing', 'published', 'needs_check'))
     or not exists (select 1 from public.post_targets where post_id = p.id and status <> 'cancelled') then
    raise exception 'This post can no longer be edited.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.post_targets where post_id = p.id and status = 'approved') then
    raise exception 'The owner approved this post as it is. If the owner wants other photos or videos, use hold_post first.'
      using errcode = 'P0001';
  end if;
  return p;
end;
$$;

create function private.need_room(p_post uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select count(*) from public.post_media where post_id = p_post) >= 10 then
    raise exception 'A post can have 10 photos and videos at most.' using errcode = 'P0001';
  end if;
  -- 80% of the free 1 GB. The rest is for the owner's own uploads.
  if (select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects) > 858993459 then
    raise exception 'File storage is nearly full. Tell the owner: files are deleted a day after their post is published.'
      using errcode = 'P0001';
  end if;
  if (select count(*) from private.uploads where used_at is null and created_at > now() - interval '3 hours') >= 30 then
    raise exception 'Too many uploads were started and not finished. Try again in a few hours.' using errcode = 'P0001';
  end if;
end;
$$;

create function public.mcp_start_upload(p_post uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u private.uploads;
begin
  perform private.open_post(p_post);
  perform private.need_room(p_post);
  insert into private.uploads (post_id, inbox_path) values (p_post, gen_random_uuid()::text) returning * into u;
  return jsonb_build_object('upload_id', u.id, 'path', u.inbox_path);
end;
$$;

-- Give p_upload or p_source. The same web address is added to a post once.
create function public.mcp_start_media(p_post uuid, p_upload uuid default null, p_source text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u private.uploads;
begin
  perform private.open_post(p_post);
  if p_upload is not null then
    select * into u from private.uploads where id = p_upload and post_id = p_post for update;
    if not found then raise exception 'That upload_id does not belong to this post.' using errcode = 'P0001'; end if;
  elsif p_source is not null then
    select x.* into u from private.uploads x join public.post_media pm on pm.media_id = x.media_id and pm.post_id = p_post
    where x.post_id = p_post and x.source = p_source limit 1;
  else
    raise exception 'Give an upload_id or a url.' using errcode = 'P0001';
  end if;
  if u.used_at is not null then
    if not exists (select 1 from public.post_media where post_id = p_post and media_id = u.media_id) then
      raise exception 'That file was added before and then removed. Ask for a new upload link.' using errcode = 'P0001';
    end if;
    return jsonb_build_object('already_added', true, 'media_id', u.media_id, 'post', private.mcp_post(p_post, 700));
  end if;
  perform private.need_room(p_post);
  if u.id is null then
    insert into private.uploads (post_id, source) values (p_post, p_source) returning * into u;
  elsif u.created_at < now() - interval '2 hours 30 minutes' then
    raise exception 'That upload link is too old. Ask for a new one.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('already_added', false, 'upload_id', u.id, 'inbox_path', u.inbox_path, 'media_path', u.media_path);
end;
$$;

create function public.mcp_finish_media(p_upload uuid, p_video boolean, p_alt_text text, p_width int, p_height int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u private.uploads;
  p public.posts;
  path text;
  size bigint;
  mime text;
  m uuid;
begin
  perform private.require_claude();
  select post_id into u.post_id from private.uploads where id = p_upload;
  if not found then raise exception 'Upload not found' using errcode = 'P0002'; end if;
  p := private.open_post(u.post_id); -- always the post first, then the upload
  select * into u from private.uploads where id = p_upload for update;
  if u.used_at is not null then raise exception 'This file was already added.' using errcode = 'P0001'; end if;
  perform private.need_room(p.id);
  path := u.media_path || case when p_video then '.mp4' else '.jpg' end;
  select (metadata ->> 'size')::bigint, metadata ->> 'mimetype' into size, mime
  from storage.objects where bucket_id = 'media' and name = path;
  if not found or mime is distinct from (case when p_video then 'video/mp4' else 'image/jpeg' end) then
    raise exception 'The file did not arrive. Try again.' using errcode = 'P0001';
  end if;
  insert into public.media (brand_id, storage_path, mime_type, size_bytes, alt_text, width, height)
  values (p.brand_id, path, mime, size, coalesce(btrim(p_alt_text), ''), p_width, p_height) returning id into m;
  insert into public.post_media (post_id, media_id, position)
  values (p.id, m, (select coalesce(max(position) + 1, 0) from public.post_media where post_id = p.id));
  update private.uploads set media_id = m, used_at = now() where id = u.id;
  return jsonb_build_object('already_added', false, 'media_id', m, 'post', private.mcp_post(p.id, 700));
end;
$$;

create function public.mcp_remove_media(p_post uuid, p_media uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.open_post(p_post);
  delete from public.post_media where post_id = p_post and media_id = p_media;
  return jsonb_build_object('removed', found, 'post', private.mcp_post(p_post, 700));
end;
$$;

-- What the worker has to delete: files Claude sent that were converted or never used. The link Claude gets works
-- for 2 hours, so nothing can arrive for a place that is 3 hours old.
create function private.old_uploads() returns setof private.uploads
language sql stable security definer set search_path = '' as $$
  select * from private.uploads
  where (used_at is not null and inbox_path is not null) or (used_at is null and created_at < now() - interval '3 hours')
  limit 50;
$$;

create function public.list_old_uploads() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ids', coalesce((select jsonb_agg(id) from private.old_uploads()), '[]'),
    'inbox', coalesce((select jsonb_agg(inbox_path) from private.old_uploads() where inbox_path is not null), '[]'),
    'media', coalesce((select jsonb_agg(o.name) from private.old_uploads() u join storage.objects o
      on o.bucket_id = 'media' and o.name in (u.media_path || '.jpg', u.media_path || '.mp4') where u.used_at is null), '[]'));
$$;

create function public.uploads_deleted(p_ids uuid[]) returns void
language sql security definer set search_path = '' as $$
  delete from private.uploads where id = any (p_ids) and used_at is null and created_at < now() - interval '3 hours';
  update private.uploads set inbox_path = null where id = any (p_ids) and used_at is not null;
$$;

create or replace function private.has_work() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.post_targets t
                 where private.is_due(t) and private.can_publish(t.account_id))
      or exists (select 1 from public.post_targets
                 where next_attempt_at <= now()
                   and (status = 'needs_check' or (status = 'publishing' and submit_started_at is not null)))
      or exists (select 1 from public.media
                 where not file_deleted and delete_after <= now()
                   and (removed_at is null or removed_at < now() - interval '1 hour'))
      or exists (select 1 from private.old_uploads());
$$;

-- Approving and holding from a Claude chat -------------------------------------------------------
--
-- Holding a post back can never put anything out, so Claude may always do it.
-- Approving needs all of this, checked here and again by the guard on post_targets:
--   1. the owner turned it on in the dashboard. It is off until then, and off again after a restore
--   2. mcp_ask_approval remembers exactly which versions were asked about, and at which revision
--   3. the connector shows the owner a form with those versions, outside of what Claude writes
--   4. mcp_approve uses that question up, once, within 15 minutes, and only for what has not changed since
-- The database cannot see the form itself. Claude's app shows it, and reports the owner's answer.

create table private.claude_rights (
  id boolean primary key default true check (id),
  may_approve boolean not null default false
);
alter table private.claude_rights enable row level security;
insert into private.claude_rights default values;
create trigger audit after update on private.claude_rights for each row execute function private.audit();

create table private.approval_questions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  items jsonb not null, -- [{id, revision}]
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index on private.approval_questions (post_id);
alter table private.approval_questions enable row level security;

-- Reads the setting, and changes it when p_on is given.
create function public.claude_approval(p_on boolean default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_on is not null then update private.claude_rights set may_approve = p_on where true; end if;
  return (select may_approve from private.claude_rights);
end;
$$;

-- True only inside the transaction that uses the owner's answer.
create function private.owner_confirmed(p_target uuid, p_revision int) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_claude() and (select may_approve from private.claude_rights) and exists (
    select 1 from private.approval_questions q where q.answered_at = now()
      and q.items @> jsonb_build_array(jsonb_build_object('id', p_target, 'revision', p_revision)));
$$;

create or replace function private.guard_post_target() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.actor_kind();
  brand uuid;
  allowed boolean;
  problem text;
begin
  if tg_op = 'DELETE' then
    if old.status in ('publishing', 'needs_check') then
      raise exception 'This post is % and cannot be deleted', old.status using errcode = 'P0001';
    end if;
    return old;
  end if;

  select brand_id into brand from public.posts where id = new.post_id;

  if tg_op = 'INSERT' then
    if brand is distinct from (select brand_id from public.accounts where id = new.account_id) then
      raise exception 'Account belongs to another brand' using errcode = 'P0001';
    end if;
    if new.status not in ('draft', 'pending_approval') then
      raise exception 'A new post must start as a draft or pending approval' using errcode = '42501';
    end if;
    new.revision := 1;
    new.approved_by := null;
    new.approved_at := null;
    return new;
  end if;

  if new.post_id is distinct from old.post_id or new.account_id is distinct from old.account_id then
    raise exception 'A post version cannot change post or account' using errcode = 'P0001';
  end if;

  -- Changing what would be published always removes the approval, even in the same statement.
  if (new.final_text, new.scheduled_at, new.revision)
     is distinct from (old.final_text, old.scheduled_at, old.revision) then
    if old.status in ('publishing', 'published', 'needs_check', 'cancelled') then
      raise exception 'This post is % and can no longer be edited', old.status using errcode = 'P0001';
    end if;
    new.revision := old.revision + 1;
    new.status := case when old.status = 'draft' and new.status = 'draft'
                       then 'draft' else 'pending_approval' end;
  elsif new.status is distinct from old.status then
    allowed := case
      when old.status = 'draft' then
        (new.status = 'pending_approval' and actor in ('human', 'claude'))
        or (new.status = 'cancelled' and actor = 'human')
      when old.status = 'pending_approval' then
        (new.status in ('approved', 'draft', 'cancelled') and actor = 'human')
        or (new.status = 'approved' and actor = 'claude' and private.owner_confirmed(old.id, old.revision))
      when old.status = 'approved' then
        (new.status = 'pending_approval' and actor in ('human', 'claude')) -- holding a post back is always safe
        or (new.status = 'cancelled' and actor = 'human')
        or (new.status = 'publishing' and actor = 'service')
      when old.status = 'publishing' then
        new.status in ('published', 'failed', 'needs_check') and actor = 'service'
      when old.status = 'needs_check' then
        new.status in ('published', 'failed') and actor in ('human', 'service')
      when old.status = 'failed' then
        new.status in ('pending_approval', 'cancelled') and actor = 'human'
      when old.status = 'cancelled' then
        new.status = 'draft' and actor = 'human'
      else false
    end;
    if not allowed then
      raise exception 'Not allowed: % to % by %', old.status, new.status, actor using errcode = '42501';
    end if;
    if new.status = 'publishing' and private.is_paused(brand) then
      raise exception 'Publishing is paused' using errcode = 'P0001';
    end if;
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    problem := private.target_problem(new);
    if problem is not null then raise exception '%', problem using errcode = 'P0001'; end if;
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif new.status in ('draft', 'pending_approval') then
    -- A fresh start: no approval and nothing left over from earlier attempts.
    new.approved_by := null;
    new.approved_at := null;
    new.attempts := 0;
    new.checks := 0;
    new.next_attempt_at := null;
    new.claim_token := null;
    new.submit_started_at := null;
    new.platform_container_id := null;
    new.container_created_at := null;
    new.last_error := null;
  else
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create function private.need_approval_right() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_claude();
  if not (select may_approve from private.claude_rights) then
    raise exception 'Approving from Claude is turned off. The owner can approve in the dashboard, or turn this on there under Settings, Claude.'
      using errcode = 'P0001';
  end if;
end;
$$;

-- p_versions: only these versions. Null means every version that waits.
create function public.mcp_ask_approval(p_post uuid, p_revision int, p_versions uuid[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.posts;
  t record;
  problem text;
  items jsonb := '[]';
  shown jsonb := '[]';
  q uuid;
begin
  perform private.need_approval_right();
  select * into p from public.posts where id = p_post for update;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
  if private.post_revision(p.id) <> p_revision then
    raise exception 'This post changed since you read it. Read it again with get_calendar.' using errcode = 'P0001';
  end if;
  for t in select x.*, a.name as account, a.platform, b.timezone from public.post_targets x
           join public.accounts a on a.id = x.account_id join public.brands b on b.id = a.brand_id
           where x.post_id = p.id and x.status = 'pending_approval' and (p_versions is null or x.id = any (p_versions))
           order by a.platform, a.name loop
    select private.target_problem(x) into problem from public.post_targets x where x.id = t.id;
    if problem is not null then
      raise exception '% cannot be approved yet: %', t.account, problem using errcode = 'P0001';
    end if;
    items := items || jsonb_build_object('id', t.id, 'revision', t.revision);
    shown := shown || jsonb_build_object('account', t.account, 'platform', t.platform, 'text', t.final_text,
      'local_time', private.local_time(t.scheduled_at, t.timezone), 'timezone', t.timezone,
      'now', t.scheduled_at <= now(), 'by_hand', t.by_hand);
  end loop;
  if jsonb_array_length(items) = 0 or (p_versions is not null and jsonb_array_length(items) <> cardinality(p_versions)) then
    raise exception 'That is not waiting for approval. Read the post again with get_calendar.' using errcode = 'P0001';
  end if;
  delete from private.approval_questions where created_at < now() - interval '1 day';
  insert into private.approval_questions (post_id, items) values (p.id, items) returning id into q;
  return jsonb_build_object('question_id', q, 'title', p.title, 'link_url', p.link_url, 'versions', shown,
    'photos_and_videos', private.mcp_post(p.id, 0) -> 'photos_and_videos');
end;
$$;

create function public.mcp_approve(p_question uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  q private.approval_questions;
  n int;
begin
  perform private.need_approval_right();
  update private.approval_questions set answered_at = now()
  where id = p_question and answered_at is null and created_at > now() - interval '15 minutes' returning * into q;
  if not found then
    raise exception 'That question was already answered or is too old. Ask again.' using errcode = 'P0001';
  end if;
  perform 1 from public.posts where id = q.post_id for update;
  update public.post_targets t set status = 'approved'
  from jsonb_to_recordset(q.items) as i (id uuid, revision int)
  where t.id = i.id and t.revision = i.revision and t.status = 'pending_approval';
  get diagnostics n = row_count;
  if n <> jsonb_array_length(q.items) then
    raise exception 'The post changed while the question was open, so nothing was approved. Read it again and ask again.'
      using errcode = 'P0001';
  end if;
  return jsonb_build_object('approved', n, 'post', private.mcp_post(q.post_id, 700));
end;
$$;

create function public.mcp_hold_post(p_post uuid, p_versions uuid[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_claude();
  perform 1 from public.posts where id = p_post for update;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
  update public.post_targets set status = 'pending_approval'
  where post_id = p_post and status = 'approved' and (p_versions is null or id = any (p_versions));
  get diagnostics n = row_count;
  return jsonb_build_object('held', n,
    'too_late', (select count(*) from public.post_targets where post_id = p_post and status in ('publishing', 'published', 'needs_check')
                 and (p_versions is null or id = any (p_versions))),
    'post', private.mcp_post(p_post, 700));
end;
$$;

-- Grants -----------------------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_dashboard(), private.claude_may_store(text, text) to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

revoke all on function public.claude_approval(boolean), public.list_old_uploads(), public.uploads_deleted(uuid[]),
  public.mcp_start_upload(uuid), public.mcp_start_media(uuid, uuid, text),
  public.mcp_finish_media(uuid, boolean, text, int, int), public.mcp_remove_media(uuid, uuid),
  public.mcp_ask_approval(uuid, int, uuid[]), public.mcp_approve(uuid), public.mcp_hold_post(uuid, uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.claude_approval(boolean), public.mcp_start_upload(uuid),
  public.mcp_start_media(uuid, uuid, text), public.mcp_finish_media(uuid, boolean, text, int, int),
  public.mcp_remove_media(uuid, uuid), public.mcp_ask_approval(uuid, int, uuid[]), public.mcp_approve(uuid),
  public.mcp_hold_post(uuid, uuid[]) to authenticated;
grant execute on function public.list_old_uploads(), public.uploads_deleted(uuid[]) to service_role;
