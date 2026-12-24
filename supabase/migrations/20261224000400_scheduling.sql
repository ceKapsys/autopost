-- Scheduling and publishing.
--
-- How a post is published at most once:
--   1. claim_publish   one worker takes one due post, with a token and a 3-minute lease
--   2. (prepare)       nothing public yet, so it is safe to repeat
--   3. begin_submit    allowed once per attempt, records that the irreversible call is starting
--   4. (publish)       the irreversible call
--   5. finish_publish  records the outcome
-- If the worker dies between 3 and 5 nobody knows whether the post went out. It then becomes
-- needs_check, and the workers only look for it. Nothing sends it again without a person.

alter table public.accounts add column is_test boolean not null default false;

alter table public.media
  add column width int check (width > 0),
  add column height int check (height > 0),
  add column removed_at timestamptz, -- no longer usable
  add column file_deleted boolean not null default false; -- gone from storage

alter table public.post_targets
  add column claim_token uuid,
  add column submit_started_at timestamptz,
  add column container_created_at timestamptz,
  add column checks int not null default 0;
drop index public.post_targets_scheduled_at_idx;
create index on public.post_targets (scheduled_at) where status = 'approved';
create index on public.post_targets (next_attempt_at) where status in ('publishing', 'needs_check');

-- What stops a post from being published ---------------------------------------

create function private.target_problem(t public.post_targets) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  p public.platform;
  link text;
  n int; videos int; removed int; bad_shape int;
begin
  select platform into p from public.accounts where id = t.account_id;
  select link_url into link from public.posts where id = t.post_id;
  select count(*), count(*) filter (where m.mime_type = 'video/mp4'),
         count(*) filter (where m.removed_at is not null),
         count(*) filter (where m.mime_type = 'image/jpeg'
           and m.width::numeric / m.height not between 0.799 and 1.911)
    into n, videos, removed, bad_shape
  from public.post_media pm join public.media m on m.id = pm.media_id
  where pm.post_id = t.post_id;

  if t.final_text ilike '%[confirm%' then return 'Fill in the parts marked [CONFIRM].'; end if;
  if removed > 0 then return 'A photo or video was deleted. Add it again.'; end if;
  if p = 'instagram' then
    if n = 0 then return 'Instagram needs a photo or video.'; end if;
    if char_length(t.final_text) > 2200 then return 'Instagram captions can have 2,200 characters at most.'; end if;
    if regexp_count(t.final_text, '#[^\s#]') > 30 then return 'Instagram allows 30 hashtags at most.'; end if;
    if bad_shape > 0 then return 'A photo is too tall or too wide for Instagram. Crop it to between 4:5 and 1.91:1.'; end if;
  else
    if n = 0 and link is null and btrim(t.final_text) = '' then return 'Add text, a link, a photo or a video.'; end if;
    if videos > 0 and n > 1 then return 'A Facebook post can have one video or several photos, not both.'; end if;
    if link is not null and n > 0 then return 'A Facebook post can have a link or media, not both.'; end if;
  end if;
  if t.scheduled_at is null then return 'Choose a time.'; end if;
  if t.scheduled_at < now() - interval '5 minutes' then return 'The planned time has passed. Choose a new one.'; end if;
  return null;
end;
$$;

-- Readable by the dashboard as a column: select=*,problem
create function public.problem(public.post_targets) returns text
language sql stable security definer set search_path = '' as $$
  select case when private.is_dashboard() then private.target_problem($1) end;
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
        new.status in ('approved', 'draft', 'cancelled') and actor = 'human'
      when old.status = 'approved' then
        (new.status in ('pending_approval', 'cancelled') and actor = 'human')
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
drop trigger guard on public.post_targets;
create trigger guard before insert or update or delete on public.post_targets
  for each row execute function private.guard_post_target();

create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}' end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}' end;
  noise text[] := array['updated_at', 'attempts', 'checks', 'next_attempt_at', 'claim_token',
                        'submit_started_at', 'container_created_at', 'delete_after'];
  d jsonb;
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_object('from', o -> k, 'to', n -> k)) into d
    from jsonb_object_keys(n) k
    where o -> k is distinct from n -> k and k <> all (noise);
    if d is null then return null; end if;
  else
    d := (case when tg_op = 'INSERT' then n else o end) - noise;
  end if;
  insert into public.audit_log (actor_kind, actor_id, action, object_type, object_id, details)
  values (private.actor_kind(), auth.uid(), lower(tg_op), tg_table_name,
          coalesce(n ->> 'id', o ->> 'id', n ->> 'post_id', o ->> 'post_id'), d);
  return null;
end;
$$;

-- Worker steps -----------------------------------------------------------------

-- Reads only columns of t, so the row lock in claim_publish rechecks them on the newest version.
create function private.is_due(t public.post_targets) returns boolean
language sql stable set search_path = '' as $$
  select (t.status = 'approved' and t.scheduled_at <= now())
      or (t.status = 'publishing' and t.submit_started_at is null and t.next_attempt_at <= now());
$$;

create function private.can_publish(p_account uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select a.status = 'active'
    and (a.token_expires_at is null or a.token_expires_at > now())
    and not private.is_paused(a.brand_id)
    -- Instagram's documents say 50 in one place and 100 in another. Use the lower.
    and (a.platform <> 'instagram' or 50 > (
      select count(*) from public.post_targets t
      where t.account_id = a.id and t.status in ('publishing', 'needs_check', 'published')
        and coalesce(t.published_at, t.submit_started_at) > now() - interval '24 hours'))
  from public.accounts a where a.id = p_account;
$$;

create function private.job(p_target uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'token', t.claim_token, 'platform', a.platform, 'is_test', a.is_test,
    'account_id', a.id, 'platform_account_id', a.platform_id,
    'text', t.final_text, 'link_url', p.link_url, 'container_id', t.platform_container_id,
    'media', coalesce((
      select jsonb_agg(jsonb_build_object('path', m.storage_path, 'mime_type', m.mime_type,
                                          'alt_text', m.alt_text) order by pm.position)
      from public.post_media pm join public.media m on m.id = pm.media_id
      where pm.post_id = p.id), '[]'))
  from public.post_targets t
  join public.posts p on p.id = t.post_id
  join public.accounts a on a.id = t.account_id
  where t.id = p_target;
$$;

create function public.claim_publish() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  -- One claim at a time, so the daily limit is counted correctly.
  perform pg_advisory_xact_lock(720261224);

  update public.post_targets set status = 'needs_check', next_attempt_at = now(),
    last_error = 'The connection was lost while publishing. Looking for the post.'
  where status = 'publishing' and submit_started_at is not null and next_attempt_at <= now();

  select t.id into target from public.post_targets t
  where private.is_due(t) and private.can_publish(t.account_id)
  order by t.scheduled_at limit 1
  for update of t skip locked;
  if target is null then return null; end if;

  update public.post_targets set status = 'publishing', claim_token = gen_random_uuid(),
    next_attempt_at = now() + interval '3 minutes'
  where id = target;
  return private.job(target);
end;
$$;

create function public.begin_submit(p_target uuid, p_token uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.post_targets t set submit_started_at = now(),
    next_attempt_at = now() + interval '3 minutes'
  where t.id = p_target and t.claim_token = p_token and t.status = 'publishing'
    and t.submit_started_at is null and private.can_publish(t.account_id);
  return found;
end;
$$;

create function public.finish_publish(
  p_target uuid, p_token uuid, p_outcome text,
  p_post_id text default null, p_container_id text default null,
  p_error text default null, p_retry_seconds int default 60
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  t public.post_targets;
  delays interval[] := array['2 minutes', '10 minutes', '30 minutes'];
begin
  select * into t from public.post_targets where id = p_target and claim_token = p_token for update;
  if not found or not (t.status = 'publishing' or (t.status = 'needs_check' and p_outcome = 'published')) then
    return 'stale';
  end if;
  p_error := left(p_error, 500);

  if p_outcome = 'published' then
    update public.post_targets set status = 'published', platform_post_id = p_post_id,
      published_at = now(), next_attempt_at = null, last_error = null where id = t.id;
  elsif p_outcome = 'waiting' and t.submit_started_at is null then
    if t.container_created_at < now() - interval '1 hour' then
      update public.post_targets set status = 'failed', next_attempt_at = null,
        last_error = 'The platform took more than an hour to process the media.' where id = t.id;
    else
      update public.post_targets set platform_container_id = p_container_id,
        container_created_at = coalesce(t.container_created_at, now()),
        next_attempt_at = now() + make_interval(secs => p_retry_seconds) where id = t.id;
    end if;
  elsif p_outcome = 'temporary' and t.attempts < 3 then
    update public.post_targets set attempts = t.attempts + 1, submit_started_at = null,
      next_attempt_at = now() + delays[t.attempts + 1], last_error = p_error where id = t.id;
  elsif p_outcome in ('temporary', 'permanent') then
    update public.post_targets set status = 'failed', next_attempt_at = null,
      last_error = p_error where id = t.id;
  else -- 'unknown', or anything unexpected: assume it may have been published
    update public.post_targets set status = 'needs_check', next_attempt_at = now() + interval '1 minute',
      last_error = 'No clear answer from the platform. Looking for the post.' where id = t.id;
  end if;
  return (select status from public.post_targets where id = t.id);
end;
$$;

create function public.claim_check() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  select id into target from public.post_targets
  where status = 'needs_check' and next_attempt_at <= now()
  order by next_attempt_at limit 1 for update skip locked;
  if target is null then return null; end if;
  update public.post_targets set claim_token = gen_random_uuid(),
    next_attempt_at = now() + interval '3 minutes' where id = target;
  return private.job(target);
end;
$$;

create function public.finish_check(p_target uuid, p_token uuid, p_post_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  t public.post_targets;
  delays interval[] := array['2 minutes', '10 minutes', '30 minutes'];
begin
  select * into t from public.post_targets
  where id = p_target and claim_token = p_token and status = 'needs_check' for update;
  if not found then return 'stale'; end if;
  if p_post_id is not null then
    update public.post_targets set status = 'published', platform_post_id = p_post_id,
      published_at = coalesce(t.submit_started_at, now()), next_attempt_at = null, last_error = null
    where id = t.id;
    return 'published';
  end if;
  update public.post_targets set checks = t.checks + 1,
    next_attempt_at = now() + delays[t.checks + 1], -- empty after the last one: then a person decides
    last_error = 'We could not confirm whether this was published. Check the account yourself.'
  where id = t.id;
  return 'needs_check';
end;
$$;

create function public.resolve_check(target_id uuid, was_published boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.post_targets set
    status = case when was_published then 'published' else 'failed' end::public.target_status,
    published_at = case when was_published then coalesce(submit_started_at, now()) end,
    next_attempt_at = null,
    last_error = case when was_published then null else 'You confirmed this was not published.' end
  where id = target_id and status = 'needs_check';
  if not found then raise exception 'This was already settled. Refresh the page.' using errcode = 'P0001'; end if;
end;
$$;

-- Media clean-up: 7 days after the last use ------------------------------------

create function private.refresh_media_expiry(p_media uuid) returns void
language sql security definer set search_path = '' as $$
  update public.media m set delete_after = u.d
  from (
    select case when bool_or(t.status not in ('published', 'cancelled')) then null
      else (coalesce(max(t.published_at), now()) at time zone 'UTC')::date + 7 end as d
    from (select 1) one
    left join public.post_media pm on pm.media_id = p_media
    left join public.post_targets t on t.post_id = pm.post_id
  ) u
  where m.id = p_media and m.removed_at is null and m.delete_after is distinct from u.d;
$$;

create function private.media_expiry_on_target() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.refresh_media_expiry(media_id) from public.post_media
  where post_id = case when tg_op = 'DELETE' then old.post_id else new.post_id end;
  return null;
end;
$$;
create trigger media_expiry after insert or delete or update of status on public.post_targets
  for each row execute function private.media_expiry_on_target();

create function private.media_expiry_on_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then perform private.refresh_media_expiry(old.media_id); end if;
  if tg_op <> 'DELETE' then perform private.refresh_media_expiry(new.media_id); end if;
  return null;
end;
$$;
create trigger media_expiry after insert or update or delete on public.post_media
  for each row execute function private.media_expiry_on_link();

-- An upload that is never used also goes after 7 days.
alter table public.media alter column delete_after set default (now() at time zone 'UTC')::date + 7;

create or replace function private.guard_post_media() returns trigger
language plpgsql security definer set search_path = '' as $$
declare m public.media;
begin
  select * into m from public.media where id = new.media_id for share;
  if (select brand_id from public.posts where id = new.post_id) is distinct from m.brand_id then
    raise exception 'Media belongs to another brand' using errcode = 'P0001';
  end if;
  if m.removed_at is not null then
    raise exception 'That photo or video was deleted. Add it again.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Marks files as unusable first, then the worker deletes them. A failed deletion is retried.
create function public.claim_expired_media() returns setof text
language sql security definer set search_path = '' as $$
  update public.media set removed_at = now()
  where id in (
    select id from public.media
    where not file_deleted and delete_after <= (now() at time zone 'UTC')::date
      and (removed_at is null or removed_at < now() - interval '1 hour')
    limit 50 for update skip locked)
  returning storage_path;
$$;

create function public.media_files_deleted(p_paths text[]) returns void
language sql security definer set search_path = '' as $$
  update public.media set file_deleted = true where storage_path = any (p_paths) and removed_at is not null;
$$;

create function public.storage_used() returns bigint
language sql stable security definer set search_path = '' as $$
  select case when private.is_dashboard() then
    (select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects) end::bigint;
$$;

-- Dashboard actions --------------------------------------------------------------

-- Saves a post, its media and its versions together, or not at all.
-- p: {id?, brand_id, title, base_text, link_url, media_ids: [], action: draft|submit|approve,
--     targets: [{account_id, final_text, scheduled_at}]}
create function public.save_post(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  pid uuid := (p ->> 'id')::uuid;
  media uuid[] := array(select value::uuid from jsonb_array_elements_text(p -> 'media_ids') with ordinality order by ordinality);
  t record;
  cur public.post_targets;
begin
  if not private.is_dashboard() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  if pid is null then
    insert into public.posts (brand_id, title, base_text, link_url)
    values ((p ->> 'brand_id')::uuid, coalesce(p ->> 'title', ''), coalesce(p ->> 'base_text', ''), nullif(p ->> 'link_url', ''))
    returning id into pid;
  else
    perform 1 from public.posts where id = pid for update;
    if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
    update public.posts set title = coalesce(p ->> 'title', ''), base_text = coalesce(p ->> 'base_text', ''),
      link_url = nullif(p ->> 'link_url', '')
    where id = pid and (title, base_text, link_url) is distinct from
      (coalesce(p ->> 'title', ''), coalesce(p ->> 'base_text', ''), nullif(p ->> 'link_url', ''));
  end if;

  if media is distinct from array(select media_id from public.post_media where post_id = pid order by position) then
    if exists (select 1 from public.post_targets where post_id = pid and status = 'published') then
      raise exception 'Part of this post is already published, so its media cannot change. Make a new post.' using errcode = 'P0001';
    end if;
    delete from public.post_media where post_id = pid;
    insert into public.post_media (post_id, media_id, position)
    select pid, m, n - 1 from unnest(media) with ordinality as x (m, n);
  end if;

  update public.post_targets set status = 'cancelled'
  where post_id = pid and status in ('draft', 'pending_approval', 'approved', 'failed')
    and account_id not in (select (value ->> 'account_id')::uuid from jsonb_array_elements(p -> 'targets'));

  for t in select * from jsonb_to_recordset(p -> 'targets')
           as x (account_id uuid, final_text text, scheduled_at timestamptz) loop
    select * into cur from public.post_targets where post_id = pid and account_id = t.account_id;
    if not found then
      insert into public.post_targets (post_id, account_id, final_text, scheduled_at)
      values (pid, t.account_id, coalesce(t.final_text, ''), t.scheduled_at);
    elsif cur.status in ('publishing', 'needs_check', 'published') then
      continue;
    else
      if cur.status = 'cancelled' then
        update public.post_targets set status = 'draft' where id = cur.id;
      end if;
      update public.post_targets set final_text = coalesce(t.final_text, ''), scheduled_at = t.scheduled_at
      where id = cur.id and (final_text, scheduled_at) is distinct from (coalesce(t.final_text, ''), t.scheduled_at);
    end if;
    if p ->> 'action' in ('submit', 'approve') then
      update public.post_targets set status = 'pending_approval'
      where post_id = pid and account_id = t.account_id and status in ('draft', 'failed');
    end if;
    if p ->> 'action' = 'approve' then
      update public.post_targets set status = 'approved'
      where post_id = pid and account_id = t.account_id and status = 'pending_approval';
    end if;
  end loop;
  return pid;
end;
$$;

-- Upcoming schedule slots that no post is using.
create function public.free_slots(p_account uuid, p_days int default 14) returns setof timestamptz
language sql stable security definer set search_path = '' as $$
  select s.at from (
    select ((now() at time zone b.timezone)::date + d + sl.local_time) at time zone b.timezone as at
    from public.schedule_slots sl
    join public.accounts a on a.id = sl.account_id
    join public.brands b on b.id = a.brand_id
    cross join generate_series(0, least(greatest(p_days, 1), 60)) d
    where sl.account_id = p_account and sl.active and private.is_dashboard()
      and extract(dow from (now() at time zone b.timezone)::date + d) = sl.weekday
  ) s
  where s.at > now() + interval '5 minutes'
    and not exists (
      select 1 from public.post_targets t
      where t.account_id = p_account and t.status <> 'cancelled'
        and t.scheduled_at between s.at - interval '30 minutes' and s.at + interval '30 minutes')
  order by s.at;
$$;

create function public.add_test_account(p_brand uuid, p_platform public.platform) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a uuid;
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.accounts (brand_id, platform, platform_id, name, is_test)
  values (p_brand, p_platform, 'test-' || gen_random_uuid(), 'Test ' || initcap(p_platform::text), true)
  returning id into a;
  return a;
end;
$$;

create function public.disconnect_account(p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.accounts set status = 'disconnected', token_expires_at = null where id = p_account;
  delete from private.account_tokens where account_id = p_account returning vault_secret_id into s;
  delete from vault.secrets where id = s;
end;
$$;

-- Test accounts "publish" here instead of to a real platform. Deliberately has no unique rule,
-- so that a double post would show up as two rows.
create table private.mock_posts (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null,
  body text not null,
  created_at timestamptz not null default now()
);
alter table private.mock_posts enable row level security;

create function public.mock_publish(p_target uuid, p_body text) returns uuid
language sql security definer set search_path = '' as $$
  insert into private.mock_posts (target_id, body) values (p_target, p_body) returning id;
$$;
create function public.mock_find(p_target uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from private.mock_posts where target_id = p_target order by created_at limit 1;
$$;

-- Timer ----------------------------------------------------------------------------

-- The timer proves itself to the worker with a secret made here. It can do nothing except
-- start the worker, and nobody has to copy it anywhere.
select vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'worker_secret');

create table private.worker_settings (
  id boolean primary key default true check (id),
  project_url text check (project_url ~ '^https?://[^/]+$')
);
alter table private.worker_settings enable row level security;
insert into private.worker_settings default values;

create function public.check_worker_secret(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets
                 where name = 'worker_secret' and decrypted_secret = p_secret);
$$;

create function private.has_work() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.post_targets t
                 where private.is_due(t) and private.can_publish(t.account_id))
      or exists (select 1 from public.post_targets
                 where next_attempt_at <= now()
                   and (status = 'needs_check' or (status = 'publishing' and submit_started_at is not null)))
      or exists (select 1 from public.media
                 where not file_deleted and delete_after <= (now() at time zone 'UTC')::date
                   and (removed_at is null or removed_at < now() - interval '1 hour'));
$$;

create function private.tick() returns void
language plpgsql security definer set search_path = '' as $$
declare url text := (select project_url from private.worker_settings);
begin
  if url is null or not private.has_work() then return; end if;
  perform net.http_post(
    url := url || '/functions/v1/publish-worker',
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json', 'x-worker-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'worker_secret')),
    timeout_milliseconds := 5000);
end;
$$;

do $$
begin
  -- Absent only in the embedded test database.
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_net;
    create extension if not exists pg_cron;
    perform cron.schedule('publish', '* * * * *', 'select private.tick()');
    perform cron.schedule('prune-cron-history', '23 20 * * *',
      $q$delete from cron.job_run_details where end_time < now() - interval '3 days'$q$);
  end if;
end $$;

-- Grants -----------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_dashboard() to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

revoke all on function public.problem(public.post_targets), public.claim_publish(), public.begin_submit(uuid, uuid),
  public.finish_publish(uuid, uuid, text, text, text, text, int), public.claim_check(),
  public.finish_check(uuid, uuid, text), public.resolve_check(uuid, boolean), public.claim_expired_media(),
  public.media_files_deleted(text[]), public.storage_used(), public.save_post(jsonb),
  public.free_slots(uuid, int), public.add_test_account(uuid, public.platform),
  public.disconnect_account(uuid), public.mock_publish(uuid, text), public.mock_find(uuid),
  public.check_worker_secret(text)
  from public, anon, authenticated, service_role;

grant execute on function public.problem(public.post_targets), public.resolve_check(uuid, boolean),
  public.storage_used(), public.save_post(jsonb), public.free_slots(uuid, int),
  public.add_test_account(uuid, public.platform), public.disconnect_account(uuid) to authenticated;
grant execute on function public.claim_publish(), public.begin_submit(uuid, uuid),
  public.finish_publish(uuid, uuid, text, text, text, text, int), public.claim_check(),
  public.finish_check(uuid, uuid, text), public.claim_expired_media(), public.media_files_deleted(text[]),
  public.mock_publish(uuid, text), public.mock_find(uuid), public.check_worker_secret(text) to service_role;

grant insert (width, height) on public.media to authenticated;
