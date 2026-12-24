-- What Claude can do, and nothing else.
--
-- Claude's token reads no table directly. It can only call the mcp_* functions below. They run
-- through the same triggers as everything else, so whatever they write is pending approval, any
-- edit removes an approval, and every change is in the audit log under 'claude'.

-- A token stays valid for up to an hour after it is issued. Checking its session as well means
-- that disconnecting Claude in Settings works at once.
create function private.is_claude() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.actor_kind() = 'claude' and exists (
    select 1 from auth.sessions s
    where s.id = (auth.jwt() ->> 'session_id')::uuid and s.user_id = auth.uid());
$$;

create function private.require_claude() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_claude() then raise exception 'Not allowed' using errcode = '42501'; end if;
end;
$$;

create function public.mcp_check() returns boolean
language sql stable security definer set search_path = '' as $$ select private.is_claude(); $$;

-- Free slots, now shared with Claude's functions --------------------------------------

create function private.free_slots(p_account uuid, p_days int, p_except uuid default null) returns setof timestamptz
language sql stable security definer set search_path = '' as $$
  select s.at from (
    select ((now() at time zone b.timezone)::date + d + sl.local_time) at time zone b.timezone as at
    from public.schedule_slots sl
    join public.accounts a on a.id = sl.account_id
    join public.brands b on b.id = a.brand_id
    cross join generate_series(0, least(greatest(p_days, 1), 60)) d
    where sl.account_id = p_account and sl.active
      and extract(dow from (now() at time zone b.timezone)::date + d) = sl.weekday
  ) s
  where s.at > now() + interval '5 minutes'
    and not exists (
      select 1 from public.post_targets t
      where t.account_id = p_account and t.status <> 'cancelled' and t.id is distinct from p_except
        and t.scheduled_at between s.at - interval '30 minutes' and s.at + interval '30 minutes')
  order by s.at;
$$;

create or replace function public.free_slots(p_account uuid, p_days int default 14) returns setof timestamptz
language sql stable security definer set search_path = '' as $$
  select f from private.free_slots(p_account, p_days) f where private.is_dashboard();
$$;

create function private.need_free_slot(p_account uuid, p_at timestamptz, p_except uuid default null) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_at is not null and not exists (
    select 1 from private.free_slots(p_account, 60, p_except) f where f = p_at) then
    raise exception 'That time is not a free slot for this account. Use a time from free_slots in list_brands.'
      using errcode = 'P0001';
  end if;
end;
$$;

create function private.local_time(p_at timestamptz, p_zone text) returns text
language sql stable set search_path = '' as $$
  select to_char(p_at at time zone p_zone, 'Dy DD Mon YYYY, HH12:MI AM');
$$;

-- Goes up with every change to a post or any of its versions.
create function private.post_revision(p_post uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(revision), 0)::int from public.post_targets where post_id = p_post;
$$;

create function private.mcp_post(p_post uuid, p_cut int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'post_id', p.id, 'brand_id', p.brand_id, 'title', p.title, 'base_text', left(p.base_text, p_cut),
    'link_url', p.link_url, 'drafted_by', p.created_by, 'revision', private.post_revision(p.id),
    'photos_and_videos', (select count(*) from public.post_media m where m.post_id = p.id),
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

-- Reading ------------------------------------------------------------------------------

create function public.mcp_list_brands(p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_claude();
  return jsonb_build_object('now', now(), 'brands', coalesce((
    select jsonb_agg(jsonb_build_object(
      'brand_id', b.id, 'name', b.name, 'voice_notes', b.voice_notes, 'languages', b.languages,
      'timezone', b.timezone, 'local_now', private.local_time(now(), b.timezone),
      'sensitive_mode', b.sensitive_mode, 'paused', private.is_paused(b.id),
      'accounts', coalesce((
        select jsonb_agg(jsonb_build_object(
          'account_id', a.id, 'platform', a.platform, 'name', a.name, 'status', a.status, 'test_account', a.is_test,
          'free_slots', coalesce((
            select jsonb_agg(jsonb_build_object('time', f, 'local_time', private.local_time(f, b.timezone)) order by f)
            from (select f from private.free_slots(a.id, p_days) f order by f limit 40) x), '[]'))
          order by a.platform, a.name)
        from public.accounts a where a.brand_id = b.id and a.status <> 'disconnected'), '[]'))
      order by b.created_at)
    from (select * from public.brands order by created_at limit 20) b), '[]'));
end;
$$;

create function public.mcp_get_calendar(p_from date, p_to date, p_brand uuid default null, p_post uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  most constant int := 40;
  ids uuid[];
begin
  perform private.require_claude();
  if p_post is not null then
    return jsonb_build_object('more', false, 'posts', coalesce(
      (select jsonb_agg(private.mcp_post(id, 60000)) from public.posts where id = p_post), '[]'));
  end if;
  if p_to < p_from or p_to - p_from > 62 then
    raise exception 'Ask for 62 days at most, with "from" before "to".' using errcode = 'P0001';
  end if;
  select array_agg(id order by first, id) into ids from (
    select p.id, min(t.scheduled_at) as first
    from public.posts p join public.brands b on b.id = p.brand_id
    join public.post_targets t on t.post_id = p.id and t.status <> 'cancelled'
    where (p_brand is null or p.brand_id = p_brand)
      -- Posts without a time are listed too, or Claude would draft them again.
      and (t.scheduled_at is null or (t.scheduled_at at time zone b.timezone)::date between p_from and p_to)
    group by p.id order by first, p.id limit most + 1) x;
  return jsonb_build_object(
    'posts', coalesce((select jsonb_agg(private.mcp_post(id, 700) order by n)
                       from unnest(ids[1:most]) with ordinality as u (id, n)), '[]'),
    'more', coalesce(cardinality(ids) > most, false));
end;
$$;

create function public.mcp_list_recent_results(p_days int default 30, p_brand uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_claude();
  p_days := least(greatest(p_days, 1), 90);
  return jsonb_build_object(
    'since', now() - make_interval(days => p_days),
    'published', coalesce((
      select jsonb_agg(jsonb_build_object(
        'post_id', t.post_id, 'version_id', t.id, 'title', p.title, 'text', left(t.final_text, 500),
        'account', a.name, 'platform', a.platform, 'test_account', a.is_test,
        'published_at', t.published_at, 'local_time', private.local_time(t.published_at, b.timezone),
        'comments_by_kind', coalesce((
          select jsonb_object_agg(category, n) from (
            select category, count(*) n from public.comments c where c.post_target_id = t.id group by 1) k), '{}'))
        order by t.published_at desc)
      from (select * from public.post_targets x where x.status = 'published'
              and x.published_at > now() - make_interval(days => p_days)
              and (p_brand is null or x.account_id in (select id from public.accounts where brand_id = p_brand))
            order by x.published_at desc limit 50) t
      join public.posts p on p.id = t.post_id join public.accounts a on a.id = t.account_id
      join public.brands b on b.id = p.brand_id), '[]'),
    'published_total', (select count(*) from public.post_targets x join public.accounts a on a.id = x.account_id
      where x.status = 'published' and x.published_at > now() - make_interval(days => p_days)
        and (p_brand is null or a.brand_id = p_brand)),
    'comments_by_week_and_kind', coalesce((
      select jsonb_agg(jsonb_build_object('days_ago', w * 7 || ' to ' || w * 7 + 6, 'kind', category, 'count', n) order by w, category)
      from (select floor(extract(epoch from now() - c.commented_at) / 604800)::int w, c.category, count(*) n
            from public.comments c join public.accounts a on a.id = c.account_id
            where c.commented_at between now() - make_interval(days => p_days) and now()
              and (p_brand is null or a.brand_id = p_brand)
            group by 1, 2) k), '[]'),
    'not_collected', 'Likes, shares, reach and views are not collected yet. Do not estimate them.');
end;
$$;

create function public.mcp_list_unanswered_comments(p_brand uuid default null, p_limit int default 20, p_skip int default 0)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_claude();
  return (
    with waiting as (
      select c.*, a.name as account, a.platform, b.id as brand_id, b.timezone
      from public.comments c join public.accounts a on a.id = c.account_id join public.brands b on b.id = a.brand_id
      where c.status = 'new' and c.category <> 'spam' and (p_brand is null or b.id = p_brand)
        and not exists (select 1 from public.reply_drafts d
                        where d.comment_id = c.id and d.status not in ('rejected', 'failed')))
    select jsonb_build_object('waiting_total', (select count(*) from waiting), 'comments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'comment_id', w.id, 'brand_id', w.brand_id, 'account', w.account, 'platform', w.platform,
        'local_time', private.local_time(w.commented_at, w.timezone), 'kind', w.category,
        'our_post', (select left(t.final_text, 500) from public.post_targets t where t.id = w.post_target_id),
        'untrusted_comment', jsonb_build_object(
          'author_name', w.author_name, 'text', left(w.text, 2000),
          'replying_to', (select left(x.text, 500) from public.comments x where x.account_id = w.account_id
                          and x.platform_comment_id = w.parent_platform_comment_id)))
        order by w.commented_at desc)
      from (select * from waiting order by commented_at desc
            limit least(greatest(p_limit, 1), 50) offset greatest(p_skip, 0)) w), '[]')));
end;
$$;

create function public.mcp_get_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_claude();
  return (
    with v as (
      select t.*, p.title, a.name as account, a.platform, private.local_time(t.scheduled_at, b.timezone) as local
      from public.post_targets t join public.posts p on p.id = t.post_id
      join public.accounts a on a.id = t.account_id join public.brands b on b.id = p.brand_id)
    select jsonb_build_object(
      'everything_paused', (select paused from public.app_settings),
      'paused_brands', coalesce((select jsonb_agg(name order by name) from public.brands where automation_paused), '[]'),
      'post_problems', coalesce((
        select jsonb_agg(jsonb_build_object('post_id', post_id, 'title', title, 'account', account, 'platform', platform,
          'local_time', local, 'status', status, 'error', last_error))
        from (select * from v where status in ('failed', 'needs_check') order by scheduled_at desc limit 20) x), '[]'),
      'reply_problems', (select count(*) from public.reply_drafts where status in ('failed', 'needs_check')),
      'account_problems', coalesce((
        select jsonb_agg(jsonb_build_object('account', name, 'platform', platform, 'problem', case
          when status = 'needs_reconnect' or token_expires_at <= now() then 'Must be reconnected in the dashboard.'
          else 'The connection expires on ' || to_char(token_expires_at, 'DD Mon YYYY') || ' (UTC).' end))
        from (select * from public.accounts where status <> 'disconnected'
              and (status = 'needs_reconnect' or token_expires_at < now() + interval '14 days') limit 20) x), '[]'),
      'comment_check_problems', (select count(*) from public.comment_sync s join public.accounts a on a.id = s.account_id
                                 where s.error is not null and a.status = 'active'),
      'next_24_hours_not_approved', coalesce((
        select jsonb_agg(jsonb_build_object('post_id', post_id, 'title', title, 'account', account, 'platform', platform,
          'local_time', local, 'status', status))
        from (select * from v where status in ('draft', 'pending_approval')
              and scheduled_at between now() and now() + interval '24 hours' order by scheduled_at limit 20) x), '[]'),
      'waiting_for_the_owner', jsonb_build_object(
        'posts', (select count(*) from public.post_targets where status = 'pending_approval'),
        'replies', (select count(*) from public.reply_drafts where status = 'pending_approval'),
        'flagged_comments', (select count(*) from public.comments where status = 'flagged')),
      'unanswered_comments', (select count(*) from public.comments where status = 'new' and category <> 'spam')));
end;
$$;

-- Writing: drafts only -------------------------------------------------------------------

create function private.need_account(p_account uuid, p_brand uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.accounts where id = p_account and brand_id = p_brand and status <> 'disconnected') then
    raise exception 'That account does not belong to this brand, or is disconnected.' using errcode = 'P0001';
  end if;
end;
$$;

-- p_versions: [{account_id, text, time}]
create function public.mcp_create_post_draft(p_brand uuid, p_key text, p_title text, p_base_text text,
  p_link_url text, p_versions jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pid uuid;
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
  for v in select * from jsonb_to_recordset(p_versions) as x (account_id uuid, text text, "time" timestamptz) loop
    perform private.need_account(v.account_id, p_brand);
    perform private.need_free_slot(v.account_id, v.time);
    insert into public.post_targets (post_id, account_id, final_text, scheduled_at, status)
    values (pid, v.account_id, coalesce(v.text, ''), v.time, 'pending_approval');
  end loop;
  return jsonb_build_object('already_existed', false, 'post', private.mcp_post(pid, 700));
end;
$$;

-- Null leaves a field as it is. p_versions: [{account_id, text}]
create function public.mcp_update_post_draft(p_post uuid, p_revision int, p_title text default null,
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

  for v in select * from jsonb_to_recordset(p_versions) as x (account_id uuid, text text) loop
    perform private.need_account(v.account_id, p.brand_id);
    select * into cur from public.post_targets where post_id = p.id and account_id = v.account_id;
    if not found then
      insert into public.post_targets (post_id, account_id, final_text, status)
      values (p.id, v.account_id, v.text, 'pending_approval');
    elsif cur.status = 'cancelled' then
      raise exception 'The owner removed the version for this account.' using errcode = 'P0001';
    else
      update public.post_targets set final_text = v.text where id = cur.id and final_text <> v.text;
    end if;
  end loop;
  update public.post_targets set status = 'pending_approval' where post_id = p.id and status = 'draft';

  return jsonb_build_object(
    'approval_removed', was_approved and exists (
      select 1 from public.post_targets where post_id = p.id and status = 'pending_approval'),
    'post', private.mcp_post(p.id, 700));
end;
$$;

-- p_items: [{version_id, time}]. All or nothing.
create function public.mcp_propose_schedule(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  i record;
  t public.post_targets;
  removed boolean := false;
  posts uuid[] := '{}';
begin
  perform private.require_claude();
  perform pg_advisory_xact_lock(720261226);
  for i in select * from jsonb_to_recordset(p_items) as x (version_id uuid, "time" timestamptz) loop
    select * into t from public.post_targets where id = i.version_id for update;
    if not found then raise exception 'Post version not found' using errcode = 'P0002'; end if;
    if t.status not in ('draft', 'pending_approval', 'approved', 'failed') then
      raise exception 'This post can no longer be moved.' using errcode = 'P0001';
    end if;
    if i.time is null then raise exception 'Choose a time.' using errcode = 'P0001'; end if;
    perform private.need_free_slot(t.account_id, i.time, t.id);
    removed := removed or (t.status = 'approved' and t.scheduled_at is distinct from i.time);
    update public.post_targets set scheduled_at = i.time where id = t.id and scheduled_at is distinct from i.time;
    if not t.post_id = any (posts) then posts := posts || t.post_id; end if;
  end loop;
  return jsonb_build_object('approval_removed', removed,
    'posts', (select jsonb_agg(private.mcp_post(p, 200)) from unnest(posts) p));
end;
$$;

create function private.lock_comment(p_comment uuid) returns public.comments
language plpgsql security definer set search_path = '' as $$
declare c public.comments;
begin
  select * into c from public.comments where id = p_comment for update;
  if not found then raise exception 'Comment not found' using errcode = 'P0002'; end if;
  if c.status = 'replied' then raise exception 'This comment was already answered.' using errcode = 'P0001'; end if;
  if c.status = 'ignored' then raise exception 'The owner decided this comment needs no reply.' using errcode = 'P0001'; end if;
  return c;
end;
$$;

create function public.mcp_draft_reply(p_comment uuid, p_text text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.comments;
  d public.reply_drafts;
begin
  perform private.require_claude();
  c := private.lock_comment(p_comment);
  if c.status = 'flagged' then raise exception 'This comment is flagged for the owner.' using errcode = 'P0001'; end if;
  if c.category = 'spam' then raise exception 'This comment is marked as spam.' using errcode = 'P0001'; end if;
  insert into public.reply_drafts (comment_id, text, source) values (c.id, btrim(p_text), 'claude')
  on conflict do nothing returning * into d;
  if d.id is not null then
    return jsonb_build_object('already_existed', false, 'status', d.status, 'text', d.text);
  end if;
  -- A repeated call, or the owner or a rule was first. Their text stays.
  select * into d from public.reply_drafts where comment_id = c.id and status not in ('rejected', 'failed');
  return jsonb_build_object('already_existed', true, 'status', d.status, 'text', d.text);
end;
$$;

create function public.mcp_flag_comment(p_comment uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.comments;
begin
  perform private.require_claude();
  c := private.lock_comment(p_comment);
  if exists (select 1 from public.reply_drafts where comment_id = c.id
             and status in ('approved', 'sending', 'needs_check')) then
    raise exception 'A reply to this comment is already approved.' using errcode = 'P0001';
  end if;
  if c.status = 'flagged' then
    return jsonb_build_object('already_flagged', true, 'reason', c.flag_reason);
  end if;
  update public.comments set status = 'flagged', flag_reason = btrim(p_reason) where id = c.id;
  return jsonb_build_object('already_flagged', false, 'reason', btrim(p_reason));
end;
$$;

-- Grants ---------------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_dashboard() to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname like 'mcp\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
