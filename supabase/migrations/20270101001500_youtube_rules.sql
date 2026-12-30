-- The owner's own YouTube channel: one video with a title and a description.
--
-- A video goes up as private and becomes public only when the post is sent, after the owner approved it
-- (supabase/functions/_shared/youtube.ts). Comments on YouTube are not collected.

alter table private.connect_states
  drop constraint connect_states_provider_check,
  add constraint connect_states_provider_check check (provider in ('meta', 'linkedin', 'youtube'));

-- The same numbers as MEDIA_LIMITS in supabase/functions/_shared/limits.ts, where each has its source.
drop function private.limits();
create function private.limits(
  out photo_mb int, out video_mb int, out link_hours int, out pending_hours int, out files_per_hour int, out stored_mb int,
  out facebook_text int, out instagram_text int, out linkedin_text int, out instagram_hashtags int,
  out youtube_title int, out youtube_text int,
  out instagram_items int, out linkedin_items int,
  out instagram_tallest numeric, out instagram_widest numeric, out instagram_video_width int
) language sql immutable set search_path = '' as $$
  select 15, 50, 2, 24, 60, 819,
         63206, 2200, 3000, 30,
         100, 5000,
         10, 20,
         0.8, 1.91, 1920;
$$;

create or replace function private.content_problem(t public.post_targets) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  l record;
  p public.platform;
  link text;
  n int; videos int;
  i record;
  said text[] := '{}';
  body text; title text; description text;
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
  elsif p = 'youtube' then
    if n = 0 then said := said || 'YouTube needs a video.'::text;
    elsif videos <> 1 or n > 1 then said := said || 'YouTube takes one video and no photos.'::text; end if;
    -- YouTube has two fields where the others have one. youtubeParts() in _shared/youtube.ts splits the same way.
    body := regexp_replace(t.final_text, '^\s+|\s+$', '', 'g');
    title := rtrim(split_part(body, E'\n', 1), E' \t\r');
    description := btrim(substr(body, char_length(split_part(body, E'\n', 1)) + 1), E' \t\r\n');
    if title = '' then said := said || 'Add text. Its first line becomes the title on YouTube.'::text; end if;
    if char_length(title) > l.youtube_title then
      said := said || format('The first line becomes the title on YouTube, which can have %s characters at most. This one has %s.',
        l.youtube_title, char_length(title));
    end if;
    if char_length(description) > l.youtube_text then
      said := said || format('YouTube descriptions can have %s characters at most.', to_char(l.youtube_text, 'FM999,999'));
    end if;
    if t.final_text ~ '[<>]' then said := said || 'YouTube does not take the signs < and >. Remove them from the text.'::text; end if;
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

-- Names ------------------------------------------------------------------------------------------

create function private.platform_name(p public.platform) returns text
language sql immutable set search_path = '' as $$
  select case p when 'linkedin' then 'LinkedIn' when 'youtube' then 'YouTube' else initcap(p::text) end;
$$;

create or replace function private.version_name(p_version uuid) returns text
language sql stable security definer set search_path = '' as $$
  select private.platform_name(a.platform) || ' version (' || a.name || ')'
  from public.post_targets t join public.accounts a on a.id = t.account_id where t.id = p_version;
$$;

create or replace function public.add_test_account(p_brand uuid, p_platform public.platform) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a uuid;
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  insert into public.accounts (brand_id, platform, platform_id, name, is_test)
  values (p_brand, p_platform, 'test-' || gen_random_uuid(), 'Test ' || private.platform_name(p_platform), true)
  returning id into a;
  return a;
end;
$$;

-- Comments ---------------------------------------------------------------------------------------

-- LinkedIn does not let this kind of app read comments, and YouTube's are not built. Neither is asked.
create or replace function public.claim_comment_sync() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare acc uuid;
begin
  insert into public.comment_sync as s (account_id, claimed_at)
  select a.id, now() from public.accounts a
  left join public.comment_sync o on o.account_id = a.id
  where a.status = 'active' and a.platform not in ('linkedin', 'youtube') and (a.token_expires_at is null or a.token_expires_at > now())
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
  if exists (select 1 from public.accounts where status = 'active' and platform not in ('linkedin', 'youtube')) then
    perform private.call_worker('comments-sync');
  end if;
end;
$$;

-- Grants -----------------------------------------------------------------------------------------

revoke all on function private.limits(), private.platform_name(public.platform) from public, anon, authenticated, service_role;
