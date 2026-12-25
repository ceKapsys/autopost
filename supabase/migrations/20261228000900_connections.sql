-- Connecting real accounts: Facebook Pages, Instagram professional accounts and the owner's LinkedIn profile.
--
--   1. start_connect         the owner presses Connect: a one-time code (state) is made and remembered
--   2. (the platform)        the owner signs in there and allows access
--   3. finish_connect        the owner comes back: the code is used up, and must be the owner's own
--   4. store_found_accounts  the Edge Function swaps the platform's answer for tokens, kept in the Vault
--   5. connect_accounts      the owner chooses which accounts to use, and for which brand
-- No step hands a token to the browser, and Claude can take none of them.

-- LinkedIn: a person sends each post -----------------------------------------------------
--
-- LinkedIn's API terms (3.1, item 26) forbid using it "to automate posting". So an approved LinkedIn
-- post waits until the owner presses "Post now". The timer never sends one by itself.

alter table public.post_targets
  add column by_hand boolean not null default false,
  add column pressed_at timestamptz;

create or replace function private.is_due(t public.post_targets) returns boolean
language sql stable set search_path = '' as $$
  -- A press is for now. After an hour, for example because of a pause, the owner is asked again.
  select (t.status = 'approved' and case when t.by_hand then coalesce(t.pressed_at > now() - interval '1 hour', false)
                                         else t.scheduled_at <= now() end)
      or (t.status = 'publishing' and t.submit_started_at is null and t.next_attempt_at <= now());
$$;

-- Runs after the main guard (triggers fire in name order), so it sees the status that will be stored.
create function private.guard_press() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.by_hand := (select platform = 'linkedin' from public.accounts where id = new.account_id);
    new.pressed_at := null;
    return new;
  end if;
  new.by_hand := old.by_hand;
  if new.status in ('draft', 'pending_approval', 'cancelled') or (new.status = 'approved' and old.status <> 'approved') then
    new.pressed_at := null; -- a press counts for one approval only
  elsif new.pressed_at is distinct from old.pressed_at and private.actor_kind() <> 'human' then
    raise exception 'Only the owner can press Post now' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_press before insert or update on public.post_targets
  for each row execute function private.guard_press();

create function public.post_now(p_target uuid, p_revision int) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.post_targets;
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into t from public.post_targets where id = p_target for update;
  if not found or t.revision <> p_revision or t.status <> 'approved' or not t.by_hand then
    raise exception 'Something changed since you opened it. Refresh and check again.' using errcode = 'P0001';
  end if;
  if not private.can_publish(t.account_id) then
    raise exception 'Posting is paused, or this account needs reconnecting.' using errcode = 'P0001';
  end if;
  update public.post_targets set pressed_at = now() where id = t.id;
  perform private.call_worker('publish-worker'); -- at once, not at the next full minute
end;
$$;

-- What each platform accepts -----------------------------------------------------------------

create or replace function private.target_problem(t public.post_targets) returns text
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
    -- Instagram's documents say 10 in one place and 20 in another. Use the lower.
    if n > 10 then return 'An Instagram post can have 10 photos and videos at most.'; end if;
    if char_length(t.final_text) > 2200 then return 'Instagram captions can have 2,200 characters at most.'; end if;
    if regexp_count(t.final_text, '#[^\s#]') > 30 then return 'Instagram allows 30 hashtags at most.'; end if;
    if bad_shape > 0 then return 'A photo is too tall or too wide for Instagram. Crop it to between 4:5 and 1.91:1.'; end if;
  elsif p = 'linkedin' then
    if n = 0 and btrim(t.final_text) = '' then return 'Add text, a photo or a video.'; end if;
    if char_length(t.final_text) > 3000 then return 'LinkedIn posts can have 3,000 characters at most.'; end if;
    if videos > 0 and n > 1 then return 'A LinkedIn post can have one video or several photos, not both.'; end if;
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

create or replace function private.add_default_slots() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.schedule_slots (account_id, weekday, local_time)
  select new.id, d, case new.platform when 'facebook' then time '20:10' when 'linkedin' then time '10:10' else time '20:40' end
  from unnest(case new.platform
    when 'facebook' then array[0, 2, 4] -- Sunday, Tuesday, Thursday
    when 'linkedin' then array[1, 3]    -- Monday, Wednesday
    else array[1, 3, 6]                 -- Monday, Wednesday, Saturday
  end) as d;
  return new;
end;
$$;

-- One name for one thing: "Test Linkedin" would look like a mistake.
create or replace function public.add_test_account(p_brand uuid, p_platform public.platform) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a uuid;
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.accounts (brand_id, platform, platform_id, name, is_test)
  values (p_brand, p_platform, 'test-' || gen_random_uuid(),
    'Test ' || case p_platform when 'linkedin' then 'LinkedIn' else initcap(p_platform::text) end, true)
  returning id into a;
  return a;
end;
$$;

-- What the workers need for real accounts ------------------------------------------------------

-- Now also says when sending started, so a lost post can be told from an older one with the same text.
-- Uploads the platform keeps for only 24 hours are forgotten after 20, and then made again.
create or replace function private.job(p_target uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', t.id, 'token', t.claim_token, 'platform', a.platform, 'is_test', a.is_test,
    'account_id', a.id, 'platform_account_id', a.platform_id, 'started_at', t.submit_started_at,
    'text', t.final_text, 'link_url', p.link_url,
    'container_id', case when t.container_created_at > now() - interval '20 hours' then t.platform_container_id end,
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

create or replace function public.finish_publish(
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
    if t.platform_container_id = p_container_id and t.container_created_at < now() - interval '1 hour' then
      update public.post_targets set status = 'failed', next_attempt_at = null,
        last_error = 'The platform took more than an hour to process the media.' where id = t.id;
    else
      update public.post_targets set platform_container_id = p_container_id,
        -- An album is made in two steps, and a forgotten upload is made again: each has its own hour.
        container_created_at = case when t.platform_container_id = p_container_id then t.container_created_at else now() end,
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

-- The platform no longer accepts the token. Nothing more is tried until the owner connects again, and what
-- was half-way there must not go out by surprise on that day.
create function public.account_needs_reconnect(p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.accounts set status = 'needs_reconnect' where id = p_account and status = 'active' and not is_test;
  if not found then return; end if;
  update public.post_targets set status = 'failed', next_attempt_at = null,
    last_error = 'The connection stopped working before this was sent. Connect the account again, then reschedule.'
  where account_id = p_account and status = 'publishing' and submit_started_at is null;
end;
$$;

-- LinkedIn does not let this kind of app read comments, so it is never asked.
create or replace function public.claim_comment_sync() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare acc uuid;
begin
  insert into public.comment_sync as s (account_id, claimed_at)
  select a.id, now() from public.accounts a
  left join public.comment_sync o on o.account_id = a.id
  where a.status = 'active' and a.platform <> 'linkedin' and (a.token_expires_at is null or a.token_expires_at > now())
    and (o.claimed_at is null or o.claimed_at < now() - interval '9 minutes')
  order by o.claimed_at nulls first limit 1
  on conflict (account_id) do update set claimed_at = now()
    where s.claimed_at is null or s.claimed_at < now() - interval '9 minutes'
  returning account_id into acc;
  return (select jsonb_build_object('account_id', a.id, 'platform', a.platform, 'is_test', a.is_test,
                                    'platform_account_id', a.platform_id)
          from public.accounts a where a.id = acc);
end;
$$;

create or replace function private.tick_comments() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.accounts where status = 'active' and platform <> 'linkedin') then
    perform private.call_worker('comments-sync');
  end if;
end;
$$;

-- Connecting -------------------------------------------------------------------------------------

create table private.connect_states (
  state_hash text primary key,
  user_id uuid not null,
  provider text not null check (provider in ('meta', 'linkedin')),
  redirect_uri text not null,
  created_at timestamptz not null default now()
);
alter table private.connect_states enable row level security;

-- Accounts a sign-in gave access to, until the owner chooses. Tokens are in the Vault from the first moment.
create table private.found_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  platform public.platform not null,
  platform_id text not null,
  name text not null,
  vault_secret_id uuid not null,
  token_expires_at timestamptz,
  found_at timestamptz not null default now()
);
alter table private.found_accounts enable row level security;

create function private.hash(p_text text) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(p_text, 'UTF8')), 'hex'); $$;

-- Forgets found accounts and their tokens: one person's, or everything older than an hour.
create function private.forget_found(p_user uuid default null) returns void
language sql security definer set search_path = '' as $$
  with gone as (
    delete from private.found_accounts
    where user_id = p_user or found_at < now() - interval '1 hour'
    returning vault_secret_id)
  delete from vault.secrets where id in (select vault_secret_id from gone);
$$;

create function public.start_connect(p_provider text, p_redirect text) returns text
language plpgsql security definer set search_path = '' as $$
declare state text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_redirect !~ '^(https://[a-z0-9.-]+|http://localhost(:\d+)?)/connect$' then
    raise exception 'Open the dashboard at its https address and try again.' using errcode = 'P0001';
  end if;
  delete from private.connect_states where user_id = auth.uid() or created_at < now() - interval '15 minutes';
  insert into private.connect_states (state_hash, user_id, provider, redirect_uri)
  values (private.hash(state), auth.uid(), p_provider, p_redirect);
  return state;
end;
$$;

-- Works once, for the person who started it, for 15 minutes.
create function public.finish_connect(p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s private.connect_states;
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  delete from private.connect_states
  where state_hash = private.hash(p_state) and user_id = auth.uid() and created_at > now() - interval '15 minutes'
  returning * into s;
  if s.state_hash is null then
    raise exception 'This sign-in was already used or is too old. Press Connect again.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('provider', s.provider, 'redirect', s.redirect_uri, 'user', s.user_id);
end;
$$;

-- p_found: [{platform, platform_id, name, token, expires_at}]
create function public.store_found_accounts(p_user uuid, p_found jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  f record;
  n int := 0;
begin
  perform private.forget_found(p_user);
  for f in select * from jsonb_to_recordset(p_found)
           as x (platform public.platform, platform_id text, name text, token text, expires_at timestamptz) loop
    insert into private.found_accounts (user_id, platform, platform_id, name, vault_secret_id, token_expires_at)
    values (p_user, f.platform, f.platform_id, left(f.name, 200), vault.create_secret(f.token), f.expires_at);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- What the owner can choose from. brand_id is filled in for an account that is, or was, already used here.
create function public.list_found_accounts() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'platform', f.platform, 'name', f.name, 'brand_id', a.brand_id)
                            order by f.name, f.platform), '[]')
  from private.found_accounts f
  left join public.accounts a on a.platform = f.platform and a.platform_id = f.platform_id
  where private.is_dashboard() and f.user_id = auth.uid() and f.found_at > now() - interval '1 hour';
$$;

-- p_choices: [{id, brand_id}]. Everything not chosen is forgotten, with its token.
create function public.connect_accounts(p_choices jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  c record;
  f private.found_accounts;
  a public.accounts;
  old_secret uuid;
  n int := 0;
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  for c in select * from jsonb_to_recordset(p_choices) as x (id uuid, brand_id uuid) loop
    delete from private.found_accounts
    where id = c.id and user_id = auth.uid() and found_at > now() - interval '1 hour' returning * into f;
    if f.id is null then
      raise exception 'This sign-in is too old. Press Connect again.' using errcode = 'P0001';
    end if;

    select * into a from public.accounts where platform = f.platform and platform_id = f.platform_id for update;
    if a.id is null then
      insert into public.accounts (brand_id, platform, platform_id, name, token_expires_at)
      values (c.brand_id, f.platform, f.platform_id, f.name, f.token_expires_at) returning * into a;
    else
      if a.brand_id <> c.brand_id and (exists (select 1 from public.post_targets where account_id = a.id)
                                       or exists (select 1 from public.comments where account_id = a.id)) then
        raise exception '% already has posts or comments under the brand %. Choose that brand.', f.name,
          (select name from public.brands where id = a.brand_id) using errcode = 'P0001';
      end if;
      update public.accounts set brand_id = c.brand_id, name = f.name, status = 'active',
        token_expires_at = f.token_expires_at where id = a.id;
      -- What came due while the account was away must not all go out at once now.
      update public.post_targets set status = 'pending_approval'
      where account_id = a.id and status = 'approved' and not by_hand and scheduled_at < now() - interval '5 minutes';
    end if;

    select vault_secret_id into old_secret from private.account_tokens where account_id = a.id;
    insert into private.account_tokens (account_id, vault_secret_id) values (a.id, f.vault_secret_id)
    on conflict (account_id) do update set vault_secret_id = excluded.vault_secret_id;
    delete from vault.secrets where id = old_secret;
    n := n + 1;
  end loop;
  perform private.forget_found(auth.uid());
  return n;
end;
$$;

create or replace function private.tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.forget_found();
  if private.has_work() then perform private.call_worker('publish-worker'); end if;
  if private.has_reply_work() then perform private.call_worker('reply-worker'); end if;
end;
$$;

-- Claude --------------------------------------------------------------------------------------------

-- Adds the LinkedIn posts that are waiting for the owner's press, so Claude can remind them.
alter function public.mcp_get_status() set schema private;
alter function private.mcp_get_status() rename to status_report;

create function public.mcp_get_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.status_report() || jsonb_build_object('waiting_for_post_now', coalesce((
    select jsonb_agg(jsonb_build_object('post_id', t.post_id, 'title', p.title, 'account', a.name, 'platform', a.platform,
      'local_time', private.local_time(t.scheduled_at, b.timezone)) order by t.scheduled_at)
    from public.post_targets t join public.posts p on p.id = t.post_id
    join public.accounts a on a.id = t.account_id join public.brands b on b.id = p.brand_id
    where t.by_hand and t.status = 'approved' and t.pressed_at is null and t.scheduled_at <= now()), '[]'));
$$;

-- Grants ---------------------------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_dashboard() to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

revoke all on function public.post_now(uuid, int), public.account_needs_reconnect(uuid),
  public.start_connect(text, text), public.finish_connect(text), public.store_found_accounts(uuid, jsonb),
  public.list_found_accounts(), public.connect_accounts(jsonb), public.mcp_get_status()
  from public, anon, authenticated, service_role;
grant execute on function public.post_now(uuid, int), public.start_connect(text, text), public.finish_connect(text),
  public.list_found_accounts(), public.connect_accounts(jsonb), public.mcp_get_status() to authenticated;
grant execute on function public.account_needs_reconnect(uuid), public.store_found_accounts(uuid, jsonb) to service_role;
