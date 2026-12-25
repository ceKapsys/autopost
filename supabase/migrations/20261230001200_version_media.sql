-- Photos and videos for each version of a post, in private storage, and a library that Claude can fill.

-- Limits -----------------------------------------------------------------------------------------
--
-- The same numbers as MEDIA_LIMITS in supabase/functions/_shared/limits.ts, where each has its source.
-- A test fails when the two differ.
create function private.limits(
  out photo_mb int, out video_mb int, out link_hours int, out pending_hours int, out files_per_hour int, out stored_mb int,
  out facebook_text int, out instagram_text int, out linkedin_text int, out instagram_hashtags int,
  out instagram_items int, out linkedin_items int,
  out instagram_tallest numeric, out instagram_widest numeric, out instagram_video_width int
) language sql immutable set search_path = '' as $$
  select 15, 50, 2, 24, 60, 819,
         63206, 2200, 3000, 30,
         10, 20,
         0.8, 1.91, 1920;
$$;

-- Files ------------------------------------------------------------------------------------------
--
-- pending:  Claude asked for a place to send a file, or an import has started. No checked file exists yet
-- ready:    checked and stored. Everything the dashboard uploads starts here
-- rejected: the file was refused, and rejection_reason says why

alter table public.media
  alter column storage_path drop not null,
  alter column mime_type drop not null,
  alter column size_bytes drop not null,
  add column status text not null default 'ready' check (status in ('pending', 'ready', 'rejected')),
  add column rejection_reason text check (char_length(rejection_reason) <= 500),
  add column source text not null default 'dashboard' check (source in ('dashboard', 'upload', 'url')),
  add column source_url text check (char_length(source_url) <= 2000),
  add column filename text check (char_length(filename) <= 200),
  add column sha256 text check (sha256 ~ '^[0-9a-f]{64}$'), -- of the file as it was sent, before a photo is converted
  add column duration_ms int check (duration_ms > 0),
  add column cropped boolean not null default false, -- to fit Instagram
  add column created_by public.author_kind not null default 'human',
  add column idempotency_key text check (char_length(idempotency_key) between 1 and 200),
  add column deleting_since timestamptz,
  add column kind text generated always as (
    case when mime_type like 'video/%' then 'video' when mime_type like 'image/%' then 'photo' end) stored,
  add constraint media_brand_key unique (brand_id, idempotency_key),
  drop constraint media_storage_path_check,
  add constraint media_storage_path_check check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|mp4|mov)$'),
  drop constraint media_mime_type_check,
  add constraint media_mime_type_check check (mime_type in ('image/jpeg', 'video/mp4', 'video/quicktime')
    or (status <> 'ready' and mime_type in ('image/png', 'image/webp'))),
  add constraint media_ready check (status <> 'ready'
    or (storage_path is not null and mime_type is not null and size_bytes is not null));
create index on public.media (brand_id, created_at desc, id desc);

update public.media m set source = case when u.source is null then 'upload' else 'url' end, source_url = u.source,
  created_by = 'claude'
from private.uploads u where u.media_id = m.id;

create function private.guard_media() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := case private.actor_kind() when 'claude' then 'claude' else 'human' end::public.author_kind;
  return new;
end;
$$;
create trigger guard before insert on public.media for each row execute function private.guard_media();

grant insert (duration_ms) on public.media to authenticated;

-- Which files each version shows, in order ---------------------------------------------------------
--
-- Before, all versions of a post shared one list. The description belongs to the version too, so describing a file
-- for one account cannot change what was approved for another.

create table public.version_media (
  version_id uuid not null references public.post_targets (id) on delete cascade,
  media_id uuid not null references public.media (id),
  position smallint not null check (position between 0 and 19),
  alt_text text not null default '' check (char_length(alt_text) <= 1000),
  primary key (version_id, media_id),
  unique (version_id, position)
);
create index on public.version_media (media_id);

insert into public.version_media (version_id, media_id, position, alt_text)
select t.id, pm.media_id, row_number() over (partition by t.id order by pm.position, pm.media_id) - 1, m.alt_text
from public.post_media pm join public.post_targets t on t.post_id = pm.post_id join public.media m on m.id = pm.media_id;

alter table public.version_media enable row level security;
create policy dashboard_only on public.version_media for all to authenticated
  using ((select private.is_dashboard())) with check ((select private.is_dashboard()));
grant select on public.version_media to authenticated, service_role;

create or replace function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}' end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}' end;
  noise text[] := array['updated_at', 'attempts', 'checks', 'next_attempt_at', 'claim_token',
                        'submit_started_at', 'container_created_at', 'delete_after', 'deleting_since'];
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
          coalesce(n ->> 'id', o ->> 'id', n ->> 'version_id', o ->> 'version_id'), d);
  return null;
end;
$$;
create trigger audit after insert or update or delete on public.version_media
  for each row execute function private.audit();

create function private.version_name(p_version uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case a.platform when 'linkedin' then 'LinkedIn' else initcap(a.platform::text) end || ' version (' || a.name || ')'
  from public.post_targets t join public.accounts a on a.id = t.account_id where t.id = p_version;
$$;

-- The only way to change what a version shows. p_items: [{media_id, alt_text}] in order. Without an alt_text, the
-- file keeps the one it has here, or gets its own. A real change counts as an edit, so it removes the approval.
create function private.set_version_media(p_version uuid, p_items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  brand uuid;
  i record;
  wanted jsonb := '[]';
begin
  perform 1 from public.post_targets where id = p_version for update;
  select a.brand_id into brand from public.post_targets t join public.accounts a on a.id = t.account_id where t.id = p_version;
  for i in
    select x.n, x.value ->> 'alt_text' as given, vm.alt_text as current, m.*
    from jsonb_array_elements(p_items) with ordinality as x (value, n)
    left join lateral (select * from public.media m where m.id = (x.value ->> 'media_id')::uuid and m.brand_id = brand for share) m on true
    left join public.version_media vm on vm.version_id = p_version and vm.media_id = m.id
    order by x.n
  loop
    if i.id is null then
      raise exception '%: file % was not found. list_media shows the files of this brand.', private.version_name(p_version), i.n
        using errcode = 'P0002';
    elsif i.removed_at is not null then
      raise exception '%: % % was deleted. Add it again.', private.version_name(p_version), i.kind, i.n using errcode = 'P0001';
    elsif i.status = 'pending' then
      raise exception '%: % % is still being processed. Send it and call confirm_media_upload first.',
        private.version_name(p_version), coalesce(i.kind, 'file'), i.n using errcode = 'P0001';
    elsif i.status = 'rejected' then
      raise exception '%: % % was refused. %', private.version_name(p_version), coalesce(i.kind, 'file'), i.n, i.rejection_reason
        using errcode = 'P0001';
    end if;
    wanted := wanted || jsonb_build_object('media_id', i.id, 'position', i.n - 1, 'alt_text', btrim(coalesce(i.given, i.current, i.alt_text)));
  end loop;

  if wanted = (select coalesce(jsonb_agg(jsonb_build_object('media_id', media_id, 'position', position, 'alt_text', alt_text)
                                         order by position), '[]') from public.version_media where version_id = p_version) then
    return;
  end if;
  update public.post_targets set revision = revision + 1 where id = p_version; -- refused once the version is going out
  delete from public.version_media where version_id = p_version;
  insert into public.version_media (version_id, media_id, position, alt_text)
  select p_version, w.media_id, w.position, w.alt_text
  from jsonb_to_recordset(wanted) as w (media_id uuid, position smallint, alt_text text);
  -- The first description also becomes the file's own, for the next version that uses it.
  update public.media m set alt_text = w.alt_text
  from jsonb_to_recordset(wanted) as w (media_id uuid, alt_text text)
  where m.id = w.media_id and m.alt_text = '' and w.alt_text <> '';
end;
$$;

-- What stops a version from being published ----------------------------------------------------------

create function private.content_problem(t public.post_targets) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  l record;
  p public.platform;
  link text;
  n int; videos int;
  i record;
  said text[] := '{}';
begin
  select * into l from private.limits();
  select platform into p from public.accounts where id = t.account_id;
  select link_url into link from public.posts where id = t.post_id;
  select count(*), count(*) filter (where m.kind = 'video') into n, videos
  from public.version_media vm join public.media m on m.id = vm.media_id where vm.version_id = t.id;

  if t.final_text ilike '%[confirm%' then said := said || 'Fill in the parts marked [CONFIRM].'::text; end if;
  if p = 'instagram' then
    if n = 0 then said := said || format('Instagram needs 1 to %s photos or a video.', l.instagram_items); end if;
    if n > l.instagram_items then
      said := said || format('Instagram takes %s photos and videos at most. Remove %s.', l.instagram_items, n - l.instagram_items);
    end if;
    if char_length(t.final_text) > l.instagram_text then
      said := said || format('Instagram captions can have %s characters at most.', to_char(l.instagram_text, 'FM999,999'));
    end if;
    if regexp_count(t.final_text, '#[^\s#]') > l.instagram_hashtags then
      said := said || format('Instagram allows %s hashtags at most.', l.instagram_hashtags);
    end if;
  elsif p = 'linkedin' then
    if n = 0 and btrim(t.final_text) = '' then said := said || 'Add text, a photo or a video.'::text; end if;
    if char_length(t.final_text) > l.linkedin_text then
      said := said || format('LinkedIn posts can have %s characters at most.', to_char(l.linkedin_text, 'FM999,999'));
    end if;
    if videos > 0 and n > 1 then said := said || 'LinkedIn takes one video or several photos, not both.'::text; end if;
    if n > l.linkedin_items then said := said || format('LinkedIn takes %s photos at most. Remove %s.', l.linkedin_items, n - l.linkedin_items); end if;
  else
    if n = 0 and link is null and btrim(t.final_text) = '' then said := said || 'Add text, a link, a photo or a video.'::text; end if;
    if char_length(t.final_text) > l.facebook_text then
      said := said || format('Facebook posts can have %s characters at most.', to_char(l.facebook_text, 'FM999,999'));
    end if;
    if videos > 0 and n > 1 then said := said || 'Facebook takes one video or several photos, not both.'::text; end if;
    if link is not null and n > 0 then
      said := said || format('Facebook can''t have a link and %s together. Remove one of them.', case when videos > 0 then 'a video' else 'photos' end);
    end if;
  end if;

  for i in select initcap(m.kind) || ' ' || vm.position + 1 as name, m.* from public.version_media vm
           join public.media m on m.id = vm.media_id where vm.version_id = t.id order by vm.position loop
    if i.removed_at is not null then
      said := said || format('%s was deleted. Add it again.', i.name);
    elsif p = 'instagram' and i.kind = 'photo'
      -- A photo of whole pixels cannot always have the exact shape.
      and i.width::numeric / i.height not between l.instagram_tallest - 0.001 and l.instagram_widest + 0.001 then
      said := said || format('%s is %s × %s, too %s for Instagram, which takes 4:5 to 1.91:1. Use a cropped copy.',
        i.name, i.width, i.height, case when i.width < i.height then 'tall' else 'wide' end);
    elsif p = 'instagram' and i.kind = 'video' and i.width > l.instagram_video_width then
      said := said || format('%s is %s pixels wide. Instagram takes %s at most. Make it smaller.', i.name, i.width, l.instagram_video_width);
    elsif p = 'linkedin' and i.mime_type = 'video/quicktime' then
      said := said || format('%s is a MOV file. LinkedIn takes only MP4.', i.name);
    end if;
  end loop;
  return nullif(array_to_string(said, ' '), '');
end;
$$;

create function private.version_problem(t public.post_targets) returns text
language sql stable security definer set search_path = '' as $$
  select nullif(concat_ws(' ', private.content_problem(t), case
    when t.scheduled_at is null then 'Choose a time.'
    when t.scheduled_at < now() - interval '5 minutes' then 'The planned time has passed. Choose a new one.' end), '');
$$;

-- What an approval is refused with. It names the version, because several can be approved at once.
create or replace function private.target_problem(t public.post_targets) returns text
language sql stable security definer set search_path = '' as $$
  select private.version_name(t.id) || ': ' || private.version_problem(t);
$$;

create or replace function public.problem(public.post_targets) returns text
language sql stable security definer set search_path = '' as $$
  select case when private.is_dashboard() then private.version_problem($1) end;
$$;

-- Saving in the dashboard ------------------------------------------------------------------------------

-- Saves a post and its versions together, or not at all.
-- p: {id?, brand_id, title, base_text, link_url, action: draft|submit|approve,
--     targets: [{account_id, final_text, scheduled_at, media: [{media_id, alt_text}]}]}
create or replace function public.save_post(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  pid uuid := (p ->> 'id')::uuid;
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

  update public.post_targets set status = 'cancelled'
  where post_id = pid and status in ('draft', 'pending_approval', 'approved', 'failed')
    and account_id not in (select (value ->> 'account_id')::uuid from jsonb_array_elements(p -> 'targets'));

  for t in select * from jsonb_to_recordset(p -> 'targets')
           as x (account_id uuid, final_text text, scheduled_at timestamptz, media jsonb) loop
    select * into cur from public.post_targets where post_id = pid and account_id = t.account_id;
    if not found then
      insert into public.post_targets (post_id, account_id, final_text, scheduled_at)
      values (pid, t.account_id, coalesce(t.final_text, ''), t.scheduled_at) returning * into cur;
    elsif cur.status in ('publishing', 'needs_check', 'published') then
      continue;
    else
      if cur.status = 'cancelled' then
        update public.post_targets set status = 'draft' where id = cur.id;
      end if;
      update public.post_targets set final_text = coalesce(t.final_text, ''), scheduled_at = t.scheduled_at
      where id = cur.id and (final_text, scheduled_at) is distinct from (coalesce(t.final_text, ''), t.scheduled_at);
    end if;
    perform private.set_version_media(cur.id, coalesce(t.media, '[]'));
    if p ->> 'action' in ('submit', 'approve') then
      update public.post_targets set status = 'pending_approval' where id = cur.id and status in ('draft', 'failed');
    end if;
    if p ->> 'action' = 'approve' then
      update public.post_targets set status = 'approved' where id = cur.id and status = 'pending_approval';
    end if;
  end loop;
  return pid;
end;
$$;

-- Publishing ----------------------------------------------------------------------------------------------

create or replace function private.job(p_target uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'token', t.claim_token, 'platform', a.platform, 'is_test', a.is_test,
    'account_id', a.id, 'platform_account_id', a.platform_id, 'started_at', t.submit_started_at,
    'text', t.final_text, 'link_url', p.link_url,
    'container_id', case when t.container_created_at > now() - interval '20 hours' then t.platform_container_id end,
    'media', coalesce((
      select jsonb_agg(jsonb_build_object('path', m.storage_path, 'mime_type', m.mime_type,
                                          'alt_text', vm.alt_text) order by vm.position)
      from public.version_media vm join public.media m on m.id = vm.media_id
      where vm.version_id = t.id), '[]'))
  from public.post_targets t
  join public.posts p on p.id = t.post_id
  join public.accounts a on a.id = t.account_id
  where t.id = p_target;
$$;

-- p_private_files: the worker says that it can make links to files in private storage. An older worker does not ask
-- this way, so it is given nothing, instead of posts whose photos the platforms could not open.
drop function public.claim_publish();
create function public.claim_publish(p_private_files boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
  problem text;
begin
  if not p_private_files then return null; end if;
  -- One claim at a time, so the daily limit is counted correctly.
  perform pg_advisory_xact_lock(720261224);

  update public.post_targets set status = 'needs_check', next_attempt_at = now(),
    last_error = 'The connection was lost while publishing. Looking for the post.'
  where status = 'publishing' and submit_started_at is not null and next_attempt_at <= now();

  loop
    select t.id into target from public.post_targets t
    where private.is_due(t) and private.can_publish(t.account_id)
    order by t.scheduled_at limit 1
    for update of t skip locked;
    if target is null then return null; end if;

    update public.post_targets set status = 'publishing', claim_token = gen_random_uuid(),
      next_attempt_at = now() + interval '3 minutes'
    where id = target;
    -- Checked when it was approved, and once more now that it goes out.
    select private.content_problem(t) into problem from public.post_targets t where t.id = target;
    if problem is null then return private.job(target); end if;
    update public.post_targets set status = 'failed', next_attempt_at = null, last_error = left(problem, 500) where id = target;
  end loop;
end;
$$;

-- Private storage -------------------------------------------------------------------------------------------
--
-- Nobody can open a file by its address alone any more. The dashboard and Claude get links that work for an hour, and
-- the platforms get links that work for 6 hours, each for one file.

update storage.buckets set public = false, allowed_mime_types = array['image/jpeg', 'video/mp4', 'video/quicktime'] where id = 'media';
update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'] where id = 'inbox';

drop policy media_insert on storage.objects;
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (select private.is_dashboard())
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|mp4|mov)$');

-- Where a file of Claude's goes: this name in "inbox" as it was sent, and with its ending in "media" once checked.
create function private.media_name(m public.media) returns text
language sql immutable set search_path = '' as $$ select m.brand_id || '/' || m.id; $$;

create function private.is_open(m public.media) returns boolean
language sql stable set search_path = '' as $$
  select m.status = 'pending' and m.removed_at is null
    and m.created_at > now() - make_interval(hours => (select pending_hours from private.limits()));
$$;

-- Claude can write only to the places given out for a file that is still pending. It can replace and delete nothing.
create or replace function private.claude_may_store(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_claude() and exists (
    select 1 from public.media m where m.status = 'pending' and private.is_open(m) and case p_bucket
      when 'inbox' then m.source = 'upload' and p_name = private.media_name(m)
      when 'media' then p_name in (private.media_name(m) || '.jpg', private.media_name(m) || '.mp4', private.media_name(m) || '.mov')
      else false end);
$$;

create function private.claude_may_see(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_claude() and exists (select 1 from public.media m where m.storage_path = p_name and m.removed_at is null);
$$;
create policy claude_preview on storage.objects for select to authenticated
  using (bucket_id = 'media' and private.claude_may_see(name));

-- When files are deleted ----------------------------------------------------------------------------------------
--
-- As before, but for each version: never while a version still needs the file, a day after the last one is published,
-- and after 7 days when no version uses it. New: a file that never arrived goes after 24 hours, and a refused one leaves
-- only its reason, for 7 days. Files in "inbox" go as soon as they are checked or refused.

create or replace function private.refresh_media_expiry(p_media uuid) returns void
language sql security definer set search_path = '' as $$
  update public.media m set delete_after = u.at
  from (
    select case
      when bool_or(t.status not in ('published', 'cancelled')) then null
      when bool_or(t.status = 'published') then coalesce(max(t.published_at), now()) + interval '1 day'
      else now() + interval '7 days' end as at
    from (select 1) one
    left join public.version_media vm on vm.media_id = p_media
    left join public.post_targets t on t.id = vm.version_id
  ) u
  where m.id = p_media and m.removed_at is null and m.delete_after is distinct from u.at;
$$;

create or replace function private.media_expiry_on_target() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.refresh_media_expiry(media_id) from public.version_media where version_id = coalesce(new.id, old.id);
  return null;
end;
$$;
create trigger media_expiry after insert or update or delete on public.version_media
  for each row execute function private.media_expiry_on_link();

create function private.is_leaving(m public.media) returns boolean
language sql stable set search_path = '' as $$
  select not m.file_deleted and m.delete_after <= now()
    and (m.deleting_since is null or m.deleting_since < now() - interval '1 hour'); -- a failed deletion is tried again
$$;

create or replace function public.claim_expired_media() returns setof text
language sql security definer set search_path = '' as $$
  with gone as (
    update public.media set removed_at = coalesce(removed_at, now()), deleting_since = now()
    where id in (select m.id from public.media m where private.is_leaving(m) limit 50 for update skip locked)
    returning media)
  select case when (g.media).status = 'ready' then (g.media).storage_path else private.media_name(g.media) || e end
  from gone g cross join unnest(array['.jpg', '.mp4', '.mov']) e
  where (g.media).status <> 'ready' or e = '.jpg';
$$;

create or replace function public.media_files_deleted(p_paths text[]) returns void
language sql security definer set search_path = '' as $$
  update public.media set file_deleted = true where storage_path = any (p_paths) and removed_at is not null;
  -- Nothing ever pointed at a file that was not ready.
  delete from public.media m where m.status <> 'ready' and m.removed_at is not null
    and private.media_name(m) || '.jpg' = any (p_paths);
$$;

-- Everything in "inbox" that is not waiting to be checked. A link can be used again after its file was deleted, so this
-- looks at what is really there.
create function public.list_inbox_leftovers() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x.name), '{}') from (
    select o.name from storage.objects o where o.bucket_id = 'inbox' and not exists (
      select 1 from public.media m where m.status = 'pending' and m.source = 'upload' and private.is_open(m)
        and o.name = private.media_name(m))
    limit 50) x;
$$;

create or replace function private.has_work() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.post_targets t
                 where private.is_due(t) and private.can_publish(t.account_id))
      or exists (select 1 from public.post_targets
                 where next_attempt_at <= now()
                   and (status = 'needs_check' or (status = 'publishing' and submit_started_at is not null)))
      or exists (select 1 from public.media m where private.is_leaving(m))
      or cardinality(public.list_inbox_leftovers()) > 0;
$$;

-- The old shape goes ------------------------------------------------------------------------------------------------

drop trigger content_changed on public.media;
drop table public.post_media;
drop function private.guard_post_media(), private.after_post_media_change(), private.after_media_edit(),
  public.list_old_uploads(), public.uploads_deleted(uuid[]), private.old_uploads(), private.open_post(uuid),
  private.need_room(uuid), private.media_link(text), public.mcp_start_upload(uuid), public.mcp_start_media(uuid, uuid, text),
  public.mcp_finish_media(uuid, boolean, text, int, int), public.mcp_remove_media(uuid, uuid);
drop table private.uploads;

-- Claude's files ------------------------------------------------------------------------------------------------------
--
--   1. mcp_request_upload   Claude names a file, and gets a place for it in the private bucket "inbox"
--      mcp_start_import     or names a web address, which the connector downloads
--   2. mcp_open_upload      Claude says that it sent the file
--   3. (the connector)      checks the file, converts a photo, and stores the result in "media"
--   4. mcp_finish_media     looks at what was really stored, and marks the file ready
--      mcp_reject_media     or says why it was refused
-- "preview_path" never leaves the connector: it becomes a link that works for an hour.

create function private.media_json(m public.media) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'media_id', m.id, 'status', case when m.removed_at is null then m.status else 'deleted' end,
    'rejection_reason', m.rejection_reason, 'kind', m.kind, 'mime_type', m.mime_type, 'filename', m.filename,
    'size_bytes', m.size_bytes, 'width', m.width, 'height', m.height, 'duration_ms', m.duration_ms, 'alt_text', m.alt_text,
    'cropped_for_instagram', m.cropped, 'source', m.source, 'source_url', m.source_url, 'created_at', m.created_at,
    'deleted_after', m.delete_after, 'preview_path', case when m.removed_at is null then m.storage_path end));
$$;

-- What the connector needs to work on a pending file.
create function private.media_work(m public.media) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('media_id', m.id, 'name', private.media_name(m), 'mime_type', m.mime_type,
    'size_bytes', m.size_bytes, 'sha256', m.sha256, 'crop', m.cropped);
$$;

create function private.need_room(p_brand uuid, p_bytes bigint) returns void
language plpgsql stable security definer set search_path = '' as $$
declare l record;
begin
  select * into l from private.limits();
  if (select count(*) from public.media where brand_id = p_brand and source <> 'dashboard'
      and created_at > now() - interval '1 hour') >= l.files_per_hour then
    raise exception 'This brand already got % files in the last hour. Try again later.', l.files_per_hour using errcode = 'P0001';
  end if;
  -- The rest of the free 1 GB is for the owner's own uploads.
  if (select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects)
     + (select coalesce(sum(size_bytes), 0) from public.media m where m.status = 'pending' and private.is_open(m))
     + coalesce(p_bytes, 0) > l.stored_mb * 1048576::bigint then
    raise exception 'File storage is nearly full. Tell the owner: files are deleted a day after their post is published.'
      using errcode = 'P0001';
  end if;
end;
$$;

create function private.need_brand(p_brand uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_claude();
  if not exists (select 1 from public.brands where id = p_brand) then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(720261230); -- one at a time, so a repeated call finds the first one
end;
$$;

-- The same key gives the same file, and so does the same content. "work" is there while the file is still pending.
create function public.mcp_request_upload(p_brand uuid, p_key text, p_filename text, p_mime text, p_size bigint,
  p_sha256 text, p_crop boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l record;
  m public.media;
  most int;
begin
  perform private.need_brand(p_brand);
  select * into m from public.media where brand_id = p_brand and idempotency_key = p_key;
  if not found and p_sha256 is not null then
    select * into m from public.media where brand_id = p_brand and sha256 = p_sha256 and cropped = p_crop and status = 'ready'
      and removed_at is null and coalesce(delete_after, 'infinity') > now() + interval '1 hour' limit 1;
  end if;
  if m.id is not null then
    return jsonb_build_object('already_existed', true, 'media', private.media_json(m),
      'work', case when m.source = 'upload' and private.is_open(m) then private.media_work(m) end);
  end if;
  select * into l from private.limits();
  most := case when p_mime like 'video/%' then l.video_mb else l.photo_mb end;
  if p_size > most * 1048576::bigint then
    raise exception '% can be % MB at most. Make this one smaller and try again.',
      case when p_mime like 'video/%' then 'Videos' else 'Photos' end, most using errcode = 'P0001';
  end if;
  perform private.need_room(p_brand, p_size);
  insert into public.media (brand_id, idempotency_key, filename, mime_type, size_bytes, sha256, cropped, status, source, delete_after)
  values (p_brand, p_key, p_filename, p_mime, p_size, p_sha256, p_crop, 'pending', 'upload', now() + make_interval(hours => l.pending_hours))
  returning * into m;
  return jsonb_build_object('already_existed', false, 'media', private.media_json(m), 'work', private.media_work(m));
end;
$$;

create function public.mcp_start_import(p_brand uuid, p_key text, p_url text, p_filename text, p_crop boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.media;
begin
  perform private.need_brand(p_brand);
  select * into m from public.media where brand_id = p_brand and idempotency_key = p_key;
  if not found then
    perform private.need_room(p_brand, 0);
    insert into public.media (brand_id, idempotency_key, filename, source_url, cropped, status, source, delete_after)
    values (p_brand, p_key, p_filename, p_url, p_crop, 'pending', 'url', now() + make_interval(hours => (select pending_hours from private.limits())))
    returning * into m;
  elsif m.source_url is distinct from p_url then
    raise exception 'That idempotency_key was used for another file. Use a new one.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('media', private.media_json(m), 'work', case when private.is_open(m) then private.media_work(m) end);
end;
$$;

create function public.mcp_open_upload(p_media uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.media;
begin
  perform private.require_claude();
  select * into m from public.media where id = p_media;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  if m.status = 'pending' and m.source = 'url' then
    raise exception 'This file comes from a web address. Call import_media_from_url again with the same idempotency_key.' using errcode = 'P0001';
  end if;
  if m.status = 'pending' and not private.is_open(m) then
    raise exception 'This upload is too old. Ask for a new one with request_media_upload.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('media', private.media_json(m), 'work', case when private.is_open(m) then private.media_work(m) end);
end;
$$;

create function public.mcp_finish_media(p_media uuid, p_mime text, p_size bigint, p_sha256 text, p_width int, p_height int,
  p_duration_ms int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.media;
  path text;
begin
  perform private.require_claude();
  select * into m from public.media where id = p_media for update;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  if not private.is_open(m) then return private.media_json(m); end if; -- the same call twice
  path := private.media_name(m) || case p_mime when 'image/jpeg' then '.jpg' when 'video/mp4' then '.mp4' when 'video/quicktime' then '.mov' end;
  if not exists (select 1 from storage.objects where bucket_id = 'media' and name = path
                 and (metadata ->> 'size')::bigint = p_size and metadata ->> 'mimetype' = p_mime) then
    raise exception 'The file could not be stored. Try again with a new idempotency_key.' using errcode = 'P0001';
  end if;
  update public.media set status = 'ready', storage_path = path, mime_type = p_mime, size_bytes = p_size, sha256 = p_sha256,
    width = p_width, height = p_height, duration_ms = p_duration_ms, delete_after = now() + interval '7 days'
  where id = m.id returning * into m;
  return private.media_json(m);
end;
$$;

create function public.mcp_reject_media(p_media uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.media;
begin
  perform private.require_claude();
  update public.media set status = 'rejected', rejection_reason = left(p_reason, 500), delete_after = now() + interval '7 days'
  where id = p_media and status = 'pending';
  select * into m from public.media where id = p_media;
  return private.media_json(m);
end;
$$;

-- p_cursor: "next_cursor" of the page before.
create function public.mcp_list_media(p_brand uuid, p_status text, p_limit int, p_cursor text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  rows public.media[];
  most int := least(greatest(p_limit, 1), 50);
begin
  perform private.require_claude();
  if not exists (select 1 from public.brands where id = p_brand) then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  rows := array(
    select m from public.media m
    where m.brand_id = p_brand and m.removed_at is null and (p_status is null or m.status = p_status)
      and (p_cursor is null or (m.created_at, m.id) < (split_part(p_cursor, '|', 1)::timestamptz, split_part(p_cursor, '|', 2)::uuid))
    order by m.created_at desc, m.id desc limit most + 1);
  return jsonb_build_object(
    'media', coalesce((
      select jsonb_agg(private.media_json(m) || jsonb_build_object('used_by', coalesce((
        select jsonb_agg(jsonb_build_object('post_id', p.id, 'title', p.title, 'version_id', t.id, 'account', a.name,
          'platform', a.platform, 'status', t.status) order by p.created_at, a.platform, a.name)
        from public.version_media vm join public.post_targets t on t.id = vm.version_id and t.status <> 'cancelled'
        join public.posts p on p.id = t.post_id join public.accounts a on a.id = t.account_id
        where vm.media_id = m.id), '[]')) order by m.created_at desc, m.id desc)
      from unnest(rows[1:most]) m), '[]'),
    'next_cursor', case when cardinality(rows) > most then to_jsonb(rows[most].created_at) #>> '{}' || '|' || rows[most].id end);
end;
$$;

-- A file that a post counts on stays. From a draft without a time it is taken off, and the draft waits again.
create function public.mcp_delete_media(p_media uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  m public.media;
  used text;
  v uuid;
begin
  perform private.require_claude();
  perform 1 from public.post_targets where id in (select version_id from public.version_media where media_id = p_media) order by id for update;
  select * into m from public.media where id = p_media for update;
  if not found or m.removed_at is not null then raise exception 'File not found' using errcode = 'P0002'; end if;
  select string_agg(format('"%s" on %s (%s, %s, post_id %s)', coalesce(nullif(p.title, ''), left(t.final_text, 40)), a.name,
    replace(t.status::text, '_', ' '), coalesce(private.local_time(t.scheduled_at, b.timezone), 'no time'), p.id), '; ' order by t.scheduled_at, t.id) into used
  from public.version_media vm join public.post_targets t on t.id = vm.version_id join public.posts p on p.id = t.post_id
  join public.accounts a on a.id = t.account_id join public.brands b on b.id = p.brand_id
  where vm.media_id = m.id and t.status <> 'cancelled'
    and (t.scheduled_at is not null or t.status not in ('draft', 'pending_approval'));
  if used is not null then
    raise exception 'This file was not deleted, because a scheduled or published post uses it: %.', used using errcode = 'P0001';
  end if;
  for v in select version_id from public.version_media vm join public.post_targets t on t.id = vm.version_id
           where vm.media_id = m.id and t.status <> 'cancelled' loop
    perform private.set_version_media(v, (select coalesce(jsonb_agg(jsonb_build_object('media_id', media_id) order by position), '[]')
                                          from public.version_media where version_id = v and media_id <> m.id));
  end loop;
  update public.media set removed_at = now(), delete_after = now() where id = m.id;
  return jsonb_build_object('media_id', m.id, 'deleted', true);
end;
$$;

-- Posts, as Claude reads and writes them ---------------------------------------------------------------------------------

create or replace function private.mcp_post(p_post uuid, p_cut int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'post_id', p.id, 'brand_id', p.brand_id, 'title', p.title, 'base_text', left(p.base_text, p_cut),
    'link_url', p.link_url, 'drafted_by', p.created_by, 'revision', private.post_revision(p.id),
    'photos_and_videos', (select count(distinct vm.media_id) from public.version_media vm
      join public.post_targets t on t.id = vm.version_id where t.post_id = p.id and t.status <> 'cancelled'),
    'text_shortened', char_length(p.base_text) > p_cut
      or exists (select 1 from public.post_targets t where t.post_id = p.id and char_length(t.final_text) > p_cut),
    'versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version_id', t.id, 'account_id', a.id, 'account', a.name, 'platform', a.platform,
        'text', left(t.final_text, p_cut), 'status', t.status,
        'time', t.scheduled_at, 'local_time', private.local_time(t.scheduled_at, b.timezone),
        'media', coalesce((
          select jsonb_agg(jsonb_build_object('position', vm.position + 1, 'media_id', m.id, 'kind', m.kind, 'mime_type', m.mime_type,
            'width', m.width, 'height', m.height, 'duration_ms', m.duration_ms, 'alt_text', vm.alt_text,
            'deleted', m.removed_at is not null, 'preview_path', case when m.removed_at is null then m.storage_path end) order by vm.position)
          from public.version_media vm join public.media m on m.id = vm.media_id where vm.version_id = t.id), '[]'),
        'still_needs', case when t.status in ('draft', 'pending_approval', 'failed') then private.version_problem(t) end)
        order by a.platform, a.name)
      from public.post_targets t join public.accounts a on a.id = t.account_id
      where t.post_id = p.id and t.status <> 'cancelled'), '[]'))
  from public.posts p join public.brands b on b.id = p.brand_id
  where p.id = p_post;
$$;

-- p_versions: [{account_id, text, time, media: [{media_id, alt_text}]}]
create or replace function public.mcp_create_post_draft(p_brand uuid, p_key text, p_title text, p_base_text text,
  p_link_url text, p_versions jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pid uuid;
  tid uuid;
  v record;
begin
  perform private.require_claude();
  -- One at a time, so two calls cannot take the same slot.
  perform pg_advisory_xact_lock(720261226);
  if not exists (select 1 from public.brands where id = p_brand) then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  insert into public.posts (brand_id, idempotency_key, title, base_text, link_url)
  values (p_brand, p_key, coalesce(p_title, ''), coalesce(p_base_text, ''), nullif(p_link_url, ''))
  on conflict (brand_id, idempotency_key) do nothing returning id into pid;
  if pid is null then
    select id into pid from public.posts where brand_id = p_brand and idempotency_key = p_key;
    return jsonb_build_object('already_existed', true, 'post', private.mcp_post(pid, 700));
  end if;
  for v in select * from jsonb_to_recordset(p_versions) as x (account_id uuid, text text, "time" timestamptz, media jsonb) loop
    perform private.need_account(v.account_id, p_brand);
    perform private.need_free_slot(v.account_id, v.time);
    insert into public.post_targets (post_id, account_id, final_text, scheduled_at, status)
    values (pid, v.account_id, coalesce(v.text, ''), v.time, 'pending_approval') returning id into tid;
    perform private.set_version_media(tid, coalesce(v.media, '[]'));
  end loop;
  return jsonb_build_object('already_existed', false, 'post', private.mcp_post(pid, 700));
end;
$$;

-- Null, or a part of a version that is left out, stays as it is. p_versions: [{account_id, text, media: [{media_id, alt_text}]}]
create or replace function public.mcp_update_post_draft(p_post uuid, p_revision int, p_title text default null,
  p_base_text text default null, p_link_url text default null, p_versions jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.posts;
  v record;
  cur public.post_targets;
  was_approved boolean;
begin
  perform private.require_claude();
  select * into p from public.posts where id = p_post for update;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
  perform 1 from public.post_targets where post_id = p.id order by id for update;
  if private.post_revision(p.id) <> p_revision then
    raise exception 'This post changed since you read it. Read it again with get_calendar.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.post_targets where post_id = p.id
                 and status in ('draft', 'pending_approval', 'approved', 'failed')) then
    raise exception 'This post can no longer be edited.' using errcode = 'P0001';
  end if;
  was_approved := exists (select 1 from public.post_targets where post_id = p.id and status = 'approved');

  update public.posts set title = coalesce(p_title, title), base_text = coalesce(p_base_text, base_text),
    link_url = case when p_link_url is null then link_url else nullif(p_link_url, '') end
  where id = p.id and (title, base_text, link_url) is distinct from (coalesce(p_title, title),
    coalesce(p_base_text, base_text), case when p_link_url is null then link_url else nullif(p_link_url, '') end);

  for v in select * from jsonb_to_recordset(p_versions) as x (account_id uuid, text text, media jsonb) loop
    perform private.need_account(v.account_id, p.brand_id);
    select * into cur from public.post_targets where post_id = p.id and account_id = v.account_id;
    if not found then
      if v.text is null then
        raise exception 'This post has no version for that account yet. Give its text.' using errcode = 'P0001';
      end if;
      insert into public.post_targets (post_id, account_id, final_text, status)
      values (p.id, v.account_id, v.text, 'pending_approval') returning * into cur;
    elsif cur.status = 'cancelled' then
      raise exception 'The owner removed the version for this account.' using errcode = 'P0001';
    elsif v.text is not null then
      update public.post_targets set final_text = v.text where id = cur.id and final_text <> v.text;
    end if;
    if v.media is not null then perform private.set_version_media(cur.id, v.media); end if;
  end loop;
  update public.post_targets set status = 'pending_approval' where post_id = p.id and status = 'draft';

  return jsonb_build_object(
    'approval_removed', was_approved and exists (
      select 1 from public.post_targets where post_id = p.id and status = 'pending_approval'),
    'post', private.mcp_post(p.id, 700));
end;
$$;

-- As before, but the form shows the files of each version.
create or replace function public.mcp_ask_approval(p_post uuid, p_revision int, p_versions uuid[] default null) returns jsonb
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
    select private.version_problem(x) into problem from public.post_targets x where x.id = t.id;
    if problem is not null then
      raise exception '% cannot be approved yet: %', t.account, problem using errcode = 'P0001';
    end if;
    items := items || jsonb_build_object('id', t.id, 'revision', t.revision);
    shown := shown || jsonb_build_object('account', t.account, 'platform', t.platform, 'text', t.final_text,
      'local_time', private.local_time(t.scheduled_at, t.timezone), 'timezone', t.timezone,
      'now', t.scheduled_at <= now(), 'by_hand', t.by_hand,
      'media', coalesce((select jsonb_agg(jsonb_build_object('media_id', m.id, 'kind', m.kind, 'alt_text', vm.alt_text,
          'preview_path', m.storage_path) order by vm.position)
        from public.version_media vm join public.media m on m.id = vm.media_id where vm.version_id = t.id), '[]'));
  end loop;
  if jsonb_array_length(items) = 0 or (p_versions is not null and jsonb_array_length(items) <> cardinality(p_versions)) then
    raise exception 'That is not waiting for approval. Read the post again with get_calendar.' using errcode = 'P0001';
  end if;
  delete from private.approval_questions where created_at < now() - interval '1 day';
  insert into private.approval_questions (post_id, items) values (p.id, items) returning id into q;
  return jsonb_build_object('question_id', q, 'title', p.title, 'link_url', p.link_url, 'versions', shown);
end;
$$;

-- Backups --------------------------------------------------------------------------------------------------------------------

create or replace function private.backup_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['public.app_settings', 'private.category_words', 'public.brands', 'public.accounts',
    'public.schedule_slots', 'public.media', 'public.posts', 'public.post_targets', 'public.version_media',
    'public.faq_rules', 'public.comments', 'public.reply_drafts', 'public.comment_sync', 'public.audit_log'];
$$;

create or replace function public.upload_backup(p_backup jsonb) returns void
language plpgsql security definer set search_path = '' set statement_timeout = '60s' as $$
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.brands) then
    raise exception 'This project already holds brands. Restore into a new, empty project.' using errcode = 'P0001';
  end if;
  -- An older backup lists the files of each post, not of each version.
  if p_backup -> 'tables' ? 'public.post_media' and not p_backup -> 'tables' ? 'public.version_media' then
    p_backup := jsonb_set(p_backup, '{tables,public.version_media}', (
      select coalesce(jsonb_agg(jsonb_build_object('version_id', t ->> 'id', 'media_id', m ->> 'id',
        'position', pm -> 'position', 'alt_text', m ->> 'alt_text')), '[]')
      from jsonb_array_elements(p_backup #> '{tables,public.post_media}') pm
      join jsonb_array_elements(p_backup #> '{tables,public.post_targets}') t on t ->> 'post_id' = pm ->> 'post_id'
      join jsonb_array_elements(p_backup #> '{tables,public.media}') m on m ->> 'id' = pm ->> 'media_id'));
  end if;
  if p_backup -> 'format' is distinct from '1' or not coalesce(p_backup -> 'tables' ?& private.backup_tables(), false) then
    raise exception 'This is not a complete backup file.' using errcode = 'P0001';
  end if;
  insert into private.restore_file (backup) values (p_backup)
  on conflict (id) do update set backup = excluded.backup;
end;
$$;

-- Grants -----------------------------------------------------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_dashboard(), private.claude_may_store(text, text), private.claude_may_see(text) to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

revoke all on function public.claim_publish(boolean), public.list_inbox_leftovers(),
  public.mcp_request_upload(uuid, text, text, text, bigint, text, boolean), public.mcp_start_import(uuid, text, text, text, boolean),
  public.mcp_open_upload(uuid), public.mcp_finish_media(uuid, text, bigint, text, int, int, int),
  public.mcp_reject_media(uuid, text), public.mcp_list_media(uuid, text, int, text), public.mcp_delete_media(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.mcp_request_upload(uuid, text, text, text, bigint, text, boolean),
  public.mcp_start_import(uuid, text, text, text, boolean), public.mcp_open_upload(uuid),
  public.mcp_finish_media(uuid, text, bigint, text, int, int, int), public.mcp_reject_media(uuid, text),
  public.mcp_list_media(uuid, text, int, text), public.mcp_delete_media(uuid) to authenticated;
grant execute on function public.claim_publish(boolean), public.list_inbox_leftovers() to service_role;
