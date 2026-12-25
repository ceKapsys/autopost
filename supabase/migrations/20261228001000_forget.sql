-- Deleting what is stored about one person, when they ask for it (see data-deletion.html).

create table private.forgotten_comments (
  account_id uuid not null references public.accounts (id) on delete cascade,
  comment_hash text not null, -- enough to recognise the comment, but not to read it
  primary key (account_id, comment_hash)
);
alter table private.forgotten_comments enable row level security;

create or replace function public.store_comments(p_account uuid, p_comments jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  acc public.accounts;
  sensitive boolean;
  f record;
  new_id uuid;
  n int := 0;
begin
  -- One at a time, so the automatic reply limits are counted correctly.
  perform pg_advisory_xact_lock(720261225);
  select * into acc from public.accounts where id = p_account;
  select sensitive_mode into sensitive from public.brands where id = acc.brand_id;

  for f in
    select x.*, coalesce(x.own, false) or coalesce(x.author_id = acc.platform_id, false) as ours
    from jsonb_to_recordset(p_comments) as x (id text, parent_id text, post_id text, author_id text,
      author_name text, text text, at timestamptz, own boolean, answered boolean)
    where x.id is not null and x.post_id is not null
    order by ours, x.at
  loop
    -- Deleted on request: it is still on the platform, but must not come back here.
    continue when exists (select 1 from private.forgotten_comments
                          where account_id = p_account and comment_hash = private.hash(f.id));
    if f.ours then
      -- A reply sent from here already closed the right comment. The platform files an answer to a reply under
      -- the first comment, which may still be waiting.
      continue when exists (select 1 from public.reply_drafts d join public.comments c on c.id = d.comment_id
                            where d.platform_reply_id = f.id and c.account_id = p_account);
      -- We never store our own words. But if the owner already answered in the app, nothing is left to do.
      update public.comments c set status = 'replied'
      where c.account_id = p_account and c.platform_comment_id = f.parent_id
        and c.status in ('new', 'drafted', 'flagged')
        and not exists (select 1 from public.reply_drafts d
                        where d.comment_id = c.id and d.status in ('sending', 'needs_check'))
      returning c.id into new_id;
      if found then
        update public.reply_drafts set status = 'rejected'
        where comment_id = new_id and status in ('pending_approval', 'approved');
      end if;
      continue;
    end if;

    insert into public.comments (account_id, platform_comment_id, parent_platform_comment_id, post_target_id,
      platform_post_id, author_platform_id, author_name, text, commented_at, category, status)
    values (p_account, f.id, f.parent_id,
      (select t.id from public.post_targets t where t.account_id = p_account and t.platform_post_id = f.post_id limit 1),
      f.post_id, f.author_id, left(coalesce(f.author_name, ''), 200), left(coalesce(f.text, ''), 10000),
      coalesce(f.at, now()), private.classify(f.text, sensitive),
      case when f.answered then 'replied' else 'new' end::public.comment_status)
    on conflict (account_id, platform_comment_id) do nothing
    returning id into new_id;
    if found then
      n := n + 1;
      if f.answered is not true then perform private.suggest_reply(new_id); end if;
    end if;
  end loop;

  insert into public.comment_sync (account_id, claimed_at, synced_at) values (p_account, now(), now())
  on conflict (account_id) do update set synced_at = now(), error = null;
  return n;
end;
$$;

-- Removes every comment by the person who wrote this one, the replies to them, and their traces in the change log.
create function public.forget_person(p_comment uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  c public.comments;
  gone uuid[];
  replies uuid[];
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(720261225); -- not while comments are being collected or replies claimed
  select * into c from public.comments where id = p_comment;
  if not found then raise exception 'This comment was already deleted. Refresh the page.' using errcode = 'P0001'; end if;

  select array_agg(x.id) into gone from public.comments x join public.accounts a on a.id = x.account_id
  where x.id = c.id or (x.author_platform_id = c.author_platform_id
                        and a.platform = (select platform from public.accounts where id = c.account_id));
  select coalesce(array_agg(id), '{}') into replies from public.reply_drafts where comment_id = any (gone);
  if exists (select 1 from public.reply_drafts where id = any (replies) and status = 'sending') then
    raise exception 'A reply to this person is being sent right now. Try again in a few minutes.' using errcode = 'P0001';
  end if;

  insert into private.forgotten_comments (account_id, comment_hash)
  select account_id, private.hash(platform_comment_id) from public.comments where id = any (gone)
  on conflict do nothing;
  delete from public.reply_drafts where id = any (replies);
  delete from public.comments where id = any (gone);
  delete from public.audit_log where object_id = any ((gone || replies)::text[]);
  insert into public.audit_log (actor_kind, actor_id, action, object_type, details)
  values ('human', auth.uid(), 'forget', 'comments', jsonb_build_object('comments', cardinality(gone)));
  return cardinality(gone);
end;
$$;

-- Grants ---------------------------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_dashboard() to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

revoke all on function public.forget_person(uuid) from public, anon, authenticated, service_role;
grant execute on function public.forget_person(uuid) to authenticated;
