-- Who is calling, and what each caller may do.
--
--   human   the owner signed in to the dashboard
--   claude  the owner's token issued to an OAuth client (it carries a client_id claim)
--   service our Edge Functions, using the secret key
--   system  a direct database session (migrations, cron)
--
-- Only 'human' can approve. That is enforced by the triggers below, whichever route the call takes.

create function private.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    join private.allowed_emails a on a.email = lower(u.email)
    where u.id = auth.uid() and u.email_confirmed_at is not null
  );
$$;

create function private.actor_kind() returns text
language sql stable security definer set search_path = '' as $$
  select case
    when auth.jwt() ->> 'role' is null then 'system'
    when auth.jwt() ->> 'role' = 'service_role' then 'service'
    when auth.jwt() ->> 'role' = 'authenticated' and private.is_owner() then
      case when auth.jwt() ->> 'client_id' is null then 'human' else 'claude' end
    else 'unknown'
  end;
$$;

create function private.is_dashboard() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.actor_kind() = 'human';
$$;

create function private.is_paused(p_brand uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select paused from public.app_settings)
      or coalesce((select automation_paused from public.brands where id = p_brand), true);
$$;

-- Supabase Auth calls this before creating any user.
create function private.before_user_created(event jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.allowed_emails
             where email = lower(btrim(event -> 'user' ->> 'email'))) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403, 'message', 'Sign-up is closed.'));
end;
$$;

-- Housekeeping ---------------------------------------------------------------

create function private.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create function private.check_brand() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform now() at time zone new.timezone; -- fails for an unknown timezone
  return new;
end;
$$;

-- Editable starting points, in the brand's own timezone.
create function private.add_default_slots() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.schedule_slots (account_id, weekday, local_time)
  select new.id, d, case new.platform when 'facebook' then time '20:10' else time '20:40' end
  from unnest(case new.platform
    when 'facebook' then array[0, 2, 4] -- Sunday, Tuesday, Thursday
    else array[1, 3, 6]                 -- Monday, Wednesday, Saturday
  end) as d;
  return new;
end;
$$;

-- Posts ----------------------------------------------------------------------

create function private.guard_post() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'draft';
    case private.actor_kind()
      when 'human' then new.created_by := 'human';
      when 'claude' then new.created_by := 'claude';
      else null;
    end case;
  elsif new.brand_id is distinct from old.brand_id then
    raise exception 'A post cannot move to another brand' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Marks every unpublished version as changed, which removes any approval.
create function private.post_content_changed(p_post uuid) returns void
language sql security definer set search_path = '' as $$
  update public.post_targets set revision = revision + 1
  where post_id = p_post and status not in ('published', 'cancelled');
$$;

create function private.after_post_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.post_content_changed(new.id);
  return null;
end;
$$;

create function private.guard_post_media() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select brand_id from public.posts where id = new.post_id)
     is distinct from (select brand_id from public.media where id = new.media_id) then
    raise exception 'Media belongs to another brand' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create function private.after_post_media_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then perform private.post_content_changed(old.post_id); end if;
  if tg_op <> 'DELETE' then perform private.post_content_changed(new.post_id); end if;
  return null;
end;
$$;

create function private.after_media_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.post_content_changed(pm.post_id)
  from public.post_media pm where pm.media_id = new.id;
  return null;
end;
$$;

create function private.guard_post_target() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.actor_kind();
  brand uuid;
  allowed boolean;
begin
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
    new.approved_by := null;
    new.approved_at := null;
    new.attempts := 0;
    new.next_attempt_at := null;
    new.platform_container_id := null;
    new.last_error := null;
    new.updated_at := now();
    return new;
  end if;

  if new.status is distinct from old.status then
    allowed := case
      when old.status = 'draft' then
        new.status in ('pending_approval', 'cancelled') and actor in ('human', 'claude')
        and not (new.status = 'cancelled' and actor = 'claude')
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
    if new.scheduled_at is null then
      raise exception 'Choose a time before approving' using errcode = 'P0001';
    end if;
    new.approved_by := auth.uid();
    new.approved_at := now();
  elsif new.status in ('draft', 'pending_approval') then
    new.approved_by := null;
    new.approved_at := null;
    new.attempts := 0;
    new.next_attempt_at := null;
    new.platform_container_id := null;
  else
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create function private.summarise_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  p uuid := case when tg_op = 'DELETE' then old.post_id else new.post_id end;
  s public.target_status[];
begin
  select coalesce(array_agg(distinct status), '{}') into s
  from public.post_targets where post_id = p;
  if cardinality(s) > 1 then s := array_remove(s, 'cancelled'); end if;
  update public.posts set status = case
    when 'needs_check' = any (s) then 'needs_check'
    when 'failed' = any (s) then 'failed'
    when 'publishing' = any (s) then 'publishing'
    when 'pending_approval' = any (s) then 'pending_approval'
    when 'draft' = any (s) then 'draft'
    when 'approved' = any (s) then 'approved'
    when 'published' = any (s) then 'published'
    when 'cancelled' = any (s) then 'cancelled'
    else 'draft'
  end::public.target_status
  where id = p;
  return null;
end;
$$;

-- Replies --------------------------------------------------------------------

create function private.reply_brand(p_comment uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.brand_id from public.comments c
  join public.accounts a on a.id = c.account_id where c.id = p_comment;
$$;

-- The only approval that is not a click: a fixed FAQ text whose rule the owner set to auto-send.
create function private.may_auto_send(d public.reply_drafts) returns boolean
language sql stable security definer set search_path = '' as $$
  select d.source = 'rule'
    and not private.is_paused(private.reply_brand(d.comment_id))
    and exists (
      select 1 from public.faq_rules r
      where r.id = d.faq_rule_id and r.active and r.auto_send
        and r.reply_text = d.text
        and r.brand_id = private.reply_brand(d.comment_id))
    and exists (
      select 1 from public.comments c
      where c.id = d.comment_id and c.status <> 'flagged'
        and c.category not in ('complaint', 'sensitive'));
$$;

create function private.guard_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.actor_kind();
  allowed boolean;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending_approval' then
      raise exception 'A new reply must be pending approval' using errcode = '42501';
    end if;
    case actor
      when 'human' then new.source := 'human'; new.faq_rule_id := null;
      when 'claude' then new.source := 'claude'; new.faq_rule_id := null;
      else null;
    end case;
    new.revision := 1;
    new.approved_by := null;
    new.approved_at := null;
    return new;
  end if;

  if new.comment_id is distinct from old.comment_id
     or new.source is distinct from old.source then
    raise exception 'A reply cannot change its comment or source' using errcode = 'P0001';
  end if;

  if new.text is distinct from old.text or new.revision is distinct from old.revision then
    if old.status not in ('pending_approval', 'approved', 'failed') then
      raise exception 'This reply is % and can no longer be edited', old.status using errcode = 'P0001';
    end if;
    new.revision := old.revision + 1;
    new.status := 'pending_approval';
    new.approved_by := null;
    new.approved_at := null;
    new.attempts := 0;
    new.next_attempt_at := null;
    new.last_error := null;
    new.updated_at := now();
    return new;
  end if;

  if new.status is distinct from old.status then
    allowed := case
      when old.status = 'pending_approval' then
        (new.status in ('approved', 'rejected') and actor = 'human')
        or (new.status = 'approved' and actor = 'service' and private.may_auto_send(new))
      when old.status = 'approved' then
        (new.status in ('pending_approval', 'rejected') and actor = 'human')
        or (new.status = 'sending' and actor = 'service')
      when old.status = 'sending' then
        new.status in ('sent', 'failed', 'needs_check') and actor = 'service'
      when old.status = 'needs_check' then
        new.status in ('sent', 'failed') and actor in ('human', 'service')
      when old.status = 'failed' then
        new.status in ('pending_approval', 'rejected') and actor = 'human'
      else false
    end;
    if not allowed then
      raise exception 'Not allowed: % to % by %', old.status, new.status, actor using errcode = '42501';
    end if;
    if new.status = 'sending' then
      if private.is_paused(private.reply_brand(new.comment_id)) then
        raise exception 'Replies are paused' using errcode = 'P0001';
      end if;
      -- Recheck: the rule may have been switched off, or the comment recategorised, since approval.
      if old.approved_by is null and not private.may_auto_send(new) then
        raise exception 'This automatic reply is no longer allowed' using errcode = '42501';
      end if;
    end if;
  end if;

  if new.status = 'approved' and old.status <> 'approved' then
    new.approved_by := case when actor = 'human' then auth.uid() end;
    new.approved_at := now();
  elsif new.status = 'pending_approval' then
    new.approved_by := null;
    new.approved_at := null;
  else
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- Audit ----------------------------------------------------------------------

create function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}' end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}' end;
  noise text[] := array['updated_at', 'attempts', 'next_attempt_at'];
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

-- Triggers -------------------------------------------------------------------

create trigger touch before update on public.app_settings for each row execute function private.touch();
create trigger touch before update on public.brands for each row execute function private.touch();
create trigger touch before update on public.accounts for each row execute function private.touch();
create trigger touch before update on public.posts for each row execute function private.touch();
create trigger touch before update on public.faq_rules for each row execute function private.touch();
create trigger touch before update on public.comments for each row execute function private.touch();

create trigger check_brand before insert or update of timezone on public.brands
  for each row execute function private.check_brand();
create trigger add_default_slots after insert on public.accounts
  for each row execute function private.add_default_slots();

create trigger guard before insert or update on public.posts
  for each row execute function private.guard_post();
create trigger content_changed after update on public.posts for each row
  when ((old.title, old.base_text, old.link_url) is distinct from (new.title, new.base_text, new.link_url))
  execute function private.after_post_edit();
create trigger guard before insert or update on public.post_media
  for each row execute function private.guard_post_media();
create trigger content_changed after insert or update or delete on public.post_media
  for each row execute function private.after_post_media_change();
create trigger content_changed after update on public.media for each row
  when (old.alt_text is distinct from new.alt_text or old.storage_path is distinct from new.storage_path)
  execute function private.after_media_edit();
create trigger guard before insert or update on public.post_targets
  for each row execute function private.guard_post_target();
create trigger summarise after insert or delete or update of status, final_text, scheduled_at, revision
  on public.post_targets for each row execute function private.summarise_post();
create trigger guard before insert or update on public.reply_drafts
  for each row execute function private.guard_reply();

do $$
declare t text;
begin
  foreach t in array array['app_settings', 'brands', 'accounts', 'schedule_slots', 'media', 'posts',
                           'post_media', 'post_targets', 'reply_drafts', 'faq_rules'] loop
    execute format('create trigger audit after insert or update or delete on public.%I
                    for each row execute function private.audit()', t);
  end loop;
end $$;
-- New comments are not logged: they are bulk imports, already stored in full.
create trigger audit after update or delete on public.comments
  for each row execute function private.audit();
