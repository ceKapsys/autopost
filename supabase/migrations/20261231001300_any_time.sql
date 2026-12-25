-- Any number of posts in a day, at any time, on every platform. The weekly schedule is only what Claude plans with by
-- itself (free_slots in list_brands). The owner still approves every post.

-- A time in the schedule is free until a post is planned for that same time. Before, posts within 30 minutes took it too.
create or replace function private.free_slots(p_account uuid, p_days int, p_except uuid default null) returns setof timestamptz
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
      where t.account_id = p_account and t.status <> 'cancelled' and t.id is distinct from p_except and t.scheduled_at = s.at)
  order by s.at;
$$;

-- Claude's functions call this for each time. It used to accept free slots only; now it only catches a time in the past,
-- with the same 5 minutes as private.version_problem.
create or replace function private.need_free_slot(p_account uuid, p_at timestamptz, p_except uuid default null) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_at < now() - interval '5 minutes' then
    raise exception 'That time has passed. Choose a later one.' using errcode = 'P0001';
  end if;
end;
$$;
