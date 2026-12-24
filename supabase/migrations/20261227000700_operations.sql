-- Usage figures, backups and restoring.

-- Usage ------------------------------------------------------------------------------

alter table public.app_settings add column last_backup_at timestamptz;
grant update (last_backup_at) on public.app_settings to authenticated;

-- Calls we start or answer. Supabase also counts strangers' calls that we refuse, so its own figure can be higher.
create table private.function_calls (
  month date not null,
  name text not null,
  calls int not null default 0,
  primary key (month, name)
);
alter table private.function_calls enable row level security;

create function private.count_call(p_name text) returns void
language sql security definer set search_path = '' as $$
  insert into private.function_calls as c (month, name, calls)
  values (date_trunc('month', now() at time zone 'UTC')::date, p_name, 1)
  on conflict (month, name) do update set calls = c.calls + 1;
$$;

create or replace function private.call_worker(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare url text := (select project_url from private.worker_settings);
begin
  if url is null then return; end if;
  perform private.count_call(p_name);
  perform net.http_post(
    url := url || '/functions/v1/' || p_name,
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json', 'x-worker-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'worker_secret')),
    timeout_milliseconds := 5000);
end;
$$;

-- The connector asks this once per request, so it is also where Claude's calls are counted.
create or replace function public.mcp_check() returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.is_claude() then return false; end if;
  perform private.count_call('mcp');
  return true;
end;
$$;

create function public.usage_report() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when private.is_dashboard() then jsonb_build_object(
    'database', (select sum(pg_database_size(oid)) from pg_database),
    'storage', public.storage_used(),
    'calls', (select coalesce(sum(calls), 0) from private.function_calls
              where month = date_trunc('month', now() at time zone 'UTC')::date),
    'instagram', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'published', (
        select count(*) from public.post_targets t
        where t.account_id = a.id and t.published_at > now() - interval '24 hours')) order by a.created_at), '[]')
      from public.accounts a where a.platform = 'instagram' and a.status <> 'disconnected'),
    'last_backup_at', s.last_backup_at,
    'backup_due', coalesce(coalesce(s.last_backup_at, (select min(created_at) from public.brands))
                           < now() - interval '8 days', false)
  ) end from public.app_settings s;
$$;

-- Backups --------------------------------------------------------------------------------

-- Everything worth keeping, parents before children. Left out on purpose: account tokens and other secrets,
-- the allowed address, the timer's address, call counts, and what test accounts "published".
create function private.backup_tables() returns text[]
language sql immutable set search_path = '' as $$
  select array['public.app_settings', 'private.category_words', 'public.brands', 'public.accounts',
    'public.schedule_slots', 'public.media', 'public.posts', 'public.post_media', 'public.post_targets',
    'public.faq_rules', 'public.comments', 'public.reply_drafts', 'public.comment_sync', 'public.audit_log'];
$$;

create function public.export_backup() returns jsonb
language plpgsql stable security definer set search_path = '' set statement_timeout = '60s' as $$
declare
  t text;
  rows jsonb;
  tables jsonb := '{}';
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  foreach t in array private.backup_tables() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %s x', t) into rows;
    tables := tables || jsonb_build_object(t, rows);
  end loop;
  return jsonb_build_object('format', 1, 'made_at', now(), 'tables', tables);
end;
$$;

-- Restoring takes two steps, so that no sign-in can do it alone:
--   1. npm run restore      puts the file here, where nothing reads it
--   2. the SQL Editor       select private.restore_backup();
create table private.restore_file (
  id boolean primary key default true check (id),
  backup jsonb not null
);
alter table private.restore_file enable row level security;

create function public.upload_backup(p_backup jsonb) returns void
language plpgsql security definer set search_path = '' set statement_timeout = '60s' as $$
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.brands) then
    raise exception 'This project already holds brands. Restore into a new, empty project.' using errcode = 'P0001';
  end if;
  if p_backup -> 'format' is distinct from '1' or not coalesce(p_backup -> 'tables' ?& private.backup_tables(), false) then
    raise exception 'This is not a complete backup file.' using errcode = 'P0001';
  end if;
  insert into private.restore_file (backup) values (p_backup)
  on conflict (id) do update set backup = excluded.backup;
end;
$$;

-- Nothing comes back approved. Posts and replies may have gone out after the backup was made, and sending
-- them again must be a person's decision.
create function private.restore_backup() returns text
language plpgsql set search_path = '' as $$
declare
  b jsonb := (select backup from private.restore_file);
  tables text[] := private.backup_tables();
  t text;
  cols text;
  note text;
begin
  if b is null then raise exception 'Run "npm run restore" first.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.brands) then
    raise exception 'This project already holds brands. Restore into a new, empty project.' using errcode = 'P0001';
  end if;
  note := format('Restored from a backup made on %s. It may have been sent since then: check the account before approving.',
                 to_char((b ->> 'made_at')::timestamptz, 'FMDD Mon YYYY'));

  -- The rules would refuse rows that are already published, and would log and count them again.
  foreach t in array tables loop
    execute format('alter table %s disable trigger user', t);
    execute format('delete from %s', t); -- only the starting settings and words
  end loop;
  foreach t in array tables loop
    -- Columns added after the backup was made get their defaults.
    select string_agg(quote_ident(a.attname), ', ') into cols from pg_catalog.pg_attribute a
    where a.attrelid = t::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
      and b -> 'tables' -> t -> 0 ? a.attname;
    continue when cols is null;
    execute format('insert into %1$s (%2$s) overriding system value
                    select %2$s from jsonb_populate_recordset(null::%1$s, $1)', t, cols) using b -> 'tables' -> t;
  end loop;

  update public.app_settings set paused = true, last_backup_at = (b ->> 'made_at')::timestamptz;
  update public.accounts set status = 'needs_reconnect', token_expires_at = null
  where status = 'active' and not is_test;
  update public.faq_rules set auto_send = false;
  update public.media m set removed_at = coalesce(m.removed_at, now()), file_deleted = true
  where not exists (select 1 from storage.objects o where o.bucket_id = 'media' and o.name = m.storage_path);
  update public.post_targets set status = 'pending_approval', approved_by = null, approved_at = null, claim_token = null,
    attempts = 0, next_attempt_at = null, platform_container_id = null, last_error = note
  where status in ('pending_approval', 'approved');
  update public.post_targets set status = 'needs_check', claim_token = null, next_attempt_at = null, last_error = note
  where status in ('publishing', 'needs_check');
  update public.reply_drafts set status = 'pending_approval', approved_by = null, approved_at = null, claim_token = null,
    attempts = 0, next_attempt_at = null, last_error = note
  where status in ('pending_approval', 'approved');
  update public.reply_drafts set status = 'needs_check', claim_token = null, next_attempt_at = null, last_error = note
  where status in ('sending', 'needs_check');

  -- Works out each post's summary again, before the other rules return: they would clear the note.
  alter table public.post_targets enable trigger summarise;
  update public.post_targets set status = status;
  foreach t in array tables loop
    execute format('alter table %s enable trigger user', t);
  end loop;
  perform setval(pg_get_serial_sequence('public.audit_log', 'id'), (select coalesce(max(id), 0) + 1 from public.audit_log), false);
  insert into public.audit_log (actor_kind, action, object_type, details)
  values ('system', 'restore', 'backup', jsonb_build_object('made_at', b -> 'made_at'));
  delete from private.restore_file;
  return format('Restored %s brands, %s posts and %s comments. Everything is paused and nothing is approved.',
    (select count(*) from public.brands), (select count(*) from public.posts), (select count(*) from public.comments));
end;
$$;

-- Grants ---------------------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_dashboard() to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

revoke all on function public.usage_report(), public.export_backup(), public.upload_backup(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.usage_report(), public.export_backup(), public.upload_backup(jsonb) to authenticated;
