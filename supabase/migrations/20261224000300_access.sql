-- Actions the dashboard can take --------------------------------------------

-- items: [{"id": "...", "revision": 3}]. The revision is the one on screen, so an edit made
-- after the page loaded (by Claude, say) cannot be approved unseen. All or nothing.
create function public.approve_targets(items jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.is_dashboard() then
    raise exception 'Only the dashboard can approve' using errcode = '42501';
  end if;
  update public.post_targets t set status = 'approved'
  from jsonb_to_recordset(items) as i (id uuid, revision int)
  where t.id = i.id and t.revision = i.revision and t.status = 'pending_approval';
  get diagnostics n = row_count;
  if n = 0 or n <> jsonb_array_length(items) then
    raise exception 'Something changed since you opened it. Refresh and check again.' using errcode = 'P0001';
  end if;
  return n;
end;
$$;

create function public.set_target_status(target_id uuid, new_status public.target_status) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard() or new_status not in ('draft', 'pending_approval', 'cancelled') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.post_targets set status = new_status where id = target_id;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
end;
$$;

create function public.approve_reply(reply_id uuid, expected_revision int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard() then
    raise exception 'Only the dashboard can approve' using errcode = '42501';
  end if;
  update public.reply_drafts set status = 'approved'
  where id = reply_id and revision = expected_revision and status = 'pending_approval';
  if not found then
    raise exception 'Something changed since you opened it. Refresh and check again.' using errcode = 'P0001';
  end if;
end;
$$;

create function public.set_reply_status(reply_id uuid, new_status public.reply_status) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard() or new_status not in ('pending_approval', 'rejected') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.reply_drafts set status = new_status where id = reply_id;
  if not found then raise exception 'Reply not found' using errcode = 'P0002'; end if;
end;
$$;

create function public.am_i_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_dashboard();
$$;

-- Tokens: Edge Functions only ------------------------------------------------

create function public.set_account_token(p_account uuid, p_token text, p_expires_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  select vault_secret_id into s from private.account_tokens where account_id = p_account;
  if s is null then
    s := vault.create_secret(p_token);
    insert into private.account_tokens values (p_account, s);
  else
    perform vault.update_secret(s, p_token);
  end if;
  update public.accounts set status = 'active', token_expires_at = p_expires_at where id = p_account;
end;
$$;

create function public.get_account_token(p_account uuid) returns text
language sql stable security definer set search_path = '' as $$
  select d.decrypted_secret from private.account_tokens t
  join vault.decrypted_secrets d on d.id = t.vault_secret_id
  where t.account_id = p_account;
$$;

-- Grants: start from nothing, then allow only what is used -------------------

alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges revoke execute on functions from public;

revoke all on all tables in schema public from anon, authenticated, service_role;
revoke all on all sequences in schema public from anon, authenticated, service_role;
revoke all on all functions in schema public from public, anon, authenticated, service_role;
revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;

grant usage on schema private to authenticated, supabase_auth_admin;
grant execute on function private.is_dashboard() to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

grant select on public.app_settings, public.brands, public.accounts, public.schedule_slots,
  public.media, public.posts, public.post_media, public.post_targets, public.faq_rules,
  public.comments, public.reply_drafts, public.audit_log to authenticated;

grant update (paused, auto_reply_hourly_limit, auto_reply_per_person_per_post)
  on public.app_settings to authenticated;
grant insert (name, voice_notes, languages, timezone, sensitive_mode, automation_paused),
  update (name, voice_notes, languages, timezone, sensitive_mode, automation_paused)
  on public.brands to authenticated;
grant insert (account_id, weekday, local_time, active), update (weekday, local_time, active), delete
  on public.schedule_slots to authenticated;
grant insert (brand_id, storage_path, mime_type, size_bytes, alt_text), update (alt_text), delete
  on public.media to authenticated;
grant insert (brand_id, title, base_text, link_url), update (title, base_text, link_url)
  on public.posts to authenticated;
grant insert (post_id, media_id, position), update (position), delete
  on public.post_media to authenticated;
grant insert (post_id, account_id, final_text, scheduled_at), update (final_text, scheduled_at)
  on public.post_targets to authenticated;
grant insert (brand_id, keywords, reply_text, language, auto_send, active),
  update (keywords, reply_text, language, auto_send, active), delete
  on public.faq_rules to authenticated;
grant update (category, status, flag_reason) on public.comments to authenticated;
grant insert (comment_id, text, source), update (text) on public.reply_drafts to authenticated;

grant execute on function public.approve_targets(jsonb),
  public.set_target_status(uuid, public.target_status),
  public.approve_reply(uuid, int),
  public.set_reply_status(uuid, public.reply_status),
  public.am_i_owner() to authenticated;

-- Workers. Every table except the audit log, which nobody can change or delete from.
grant select, insert, update, delete on public.app_settings, public.brands, public.accounts,
  public.schedule_slots, public.media, public.posts, public.post_media, public.post_targets,
  public.faq_rules, public.comments, public.reply_drafts to service_role;
grant select on public.audit_log to service_role;
grant execute on function public.set_account_token(uuid, text, timestamptz),
  public.get_account_token(uuid) to service_role;

-- Row-level security: dashboard sessions only. Claude's OAuth token gets nothing here.
do $$
declare t text;
begin
  foreach t in array array['app_settings', 'brands', 'accounts', 'schedule_slots', 'media', 'posts',
      'post_media', 'post_targets', 'faq_rules', 'comments', 'reply_drafts', 'audit_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy dashboard_only on public.%I for all to authenticated
      using ((select private.is_dashboard())) with check ((select private.is_dashboard()))', t);
  end loop;
end $$;
alter table private.allowed_emails enable row level security;
alter table private.account_tokens enable row level security;

-- Media bucket: public to read by exact URL (Meta must fetch it); only the dashboard can list or change it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 52428800, array['image/jpeg', 'video/mp4']);

create policy media_select on storage.objects for select to authenticated
  using (bucket_id = 'media' and (select private.is_dashboard()));
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (select private.is_dashboard())
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|mp4)$');
create policy media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (select private.is_dashboard()));
