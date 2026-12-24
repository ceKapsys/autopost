-- Comments: collecting, sorting, suggesting replies and sending approved ones.
--
-- A reply goes out only if a person approved it, or if private.may_auto_send says yes. That is
-- checked when the reply is approved and again when it is sent. Sending follows the same
-- at-most-once idea as posts: claim_reply records that sending has started, and a reply with no
-- clear answer becomes needs_check, which only a person or proof from the platform can settle.

alter table public.brands add column private_reply text not null
  default 'ধন্যবাদ। অনুগ্রহ করে আমাদের অফিসিয়াল পেজের ইনবক্সে মেসেজ করুন। Thank you. Please send a private message to our official page.'
  check (char_length(btrim(private_reply)) between 1 and 500);
grant insert (private_reply), update (private_reply) on public.brands to authenticated;

alter table public.reply_drafts
  add column claim_token uuid,
  add column submit_started_at timestamptz,
  add column checks int not null default 0;
create index on public.reply_drafts (next_attempt_at) where status in ('approved', 'sending', 'needs_check');
create index on public.reply_drafts (faq_rule_id);
create index on public.comments (account_id, platform_post_id, author_platform_id);
create index on public.comments (post_target_id);

-- When each account was last checked. Kept apart from accounts so it does not fill the audit log.
create table public.comment_sync (
  account_id uuid primary key references public.accounts (id) on delete cascade,
  claimed_at timestamptz,
  synced_at timestamptz,
  error text
);
alter table public.comment_sync enable row level security;
create policy dashboard_only on public.comment_sync for select to authenticated
  using ((select private.is_dashboard()));
grant select on public.comment_sync to authenticated;

-- Keywords ---------------------------------------------------------------------

-- Lower case, one form per letter, single spaces, no punctuation or emoji.
-- Letters of other scripts stay, so they still count as unknown words.
create function private.norm(p text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(
    regexp_replace(lower(normalize(coalesce(p, ''), NFKC)), '[\u200b-\u200d\ufe0f]', '', 'g'),
    '[^a-z0-9\u00c0-\u0963\u0966-\u1fff\u2c00-\ud7ff\uf900-\ufaff\ufb00-\ufdff\ufe70-\ufeff]+', ' ', 'g'));
$$;

-- Latin words must match whole. Bangla words also match with an ending: দাম finds দামটা.
-- A star does the same for Latin words: refund* finds refunded.
create function private.pattern(p_word text) returns text
language sql immutable set search_path = '' as $$
  select ' ' || w || case when w ~ '[\u0980-\u09ff]$' or btrim(p_word) like '%*' then '' else ' ' end
  from (select private.norm(p_word) as w) x where w <> '';
$$;
create function private.has_word(p_norm text, p_word text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(position(private.pattern(p_word) in ' ' || p_norm || ' ') > 0, false);
$$;

create table private.category_words (
  category public.comment_category, -- empty: a harmless filler word
  word text not null,
  -- Worked out once, because every comment is compared with every word.
  norm text generated always as (private.norm(word)) stored,
  pattern text generated always as (private.pattern(word)) stored,
  unique nulls not distinct (category, word)
);
alter table private.category_words enable row level security;

insert into private.category_words (category, word)
select c::public.comment_category, btrim(w) from (values
  -- Used only for brands in sensitive mode. Broad on purpose: a false match just waits for a person.
  -- No pain* or ache*: in Banglish, paini means "did not get" and ache means "is there".
  ('sensitive', 'pain, pains, painful, painkiller*, aches, aching, headache*, toothache*, fever*, cough*, cold, symptom*, diagnos*, medicin*, medication*, drug*, tablet*, capsule*, pill*, syrup, injection*, dose*, dosage*, prescri*, report*, result*, test*, scan*, xray, x ray, mri, ecg, ultrasound, treat*, doctor*, dr, patient*, hospital*, clinic*, surger*, operation*, blood, sugar, diabet*, pressure, cancer*, tumor*, tumour*, pregnan*, allerg*, infect*, disease*, sick*, ill, illness*, vomit*, nausea, rash, rashes, bleed*, hiv, aids, hepatit*, kidney*, liver, heart, asthma*, stroke, depress*, anxiety, mental, therap*, vaccin*, side effect*, appointment*, health*, weight, period*, sex*, skin, hair, eye*, tooth, teeth, stomach, gastric*, covid*, dengue*, my mother, my father, my son, my daughter, my wife, my husband, my baby'),
  ('sensitive', 'ব্যথা, ব্যাথা, জ্বর, কাশি, সর্দি, মাথা, লক্ষণ, উপসর্গ, রোগ, রিপোর্ট, রেজাল্ট, ফলাফল, পরীক্ষা, টেস্ট, ওষুধ, ঔষধ, অষুধ, ট্যাবলেট, ক্যাপসুল, সিরাপ, ইনজেকশন, ডোজ, প্রেসক্রিপশন, ডাক্তার, ডাঃ, চিকিৎসা, চিকিৎসক, হাসপাতাল, ক্লিনিক, অপারেশন, সার্জারি, রক্ত, সুগার, ডায়াবেটিস, প্রেসার, প্রেশার, ক্যান্সার, টিউমার, গর্ভ, প্রেগন্যা, এলার্জি, অ্যালার্জি, সংক্রমণ, ইনফেকশন, অসুস্থ, অসুখ, বমি, চুলকানি, কিডনি, লিভার, হার্ট, হৃদ, শ্বাস, স্ট্রোক, মানসিক, থেরাপি, টিকা, ভ্যাকসিন, পার্শ্বপ্রতিক্রিয়া, অ্যাপয়েন্টমেন্ট, এপয়েন্টমেন্ট, স্বাস্থ্য, ওজন, মাসিক, চর্ম, ত্বক, চুল, চোখ, দাঁত, পেট, গ্যাস্ট্রিক, ডেঙ্গু, আমার মা, আমার বাবা, আমার ছেলে, আমার মেয়ে, আমার স্ত্রী, আমার স্বামী, আমার বাচ্চা'),
  ('sensitive', 'betha, batha, bytha, jor, jhor, jwor, kashi, shordi, rog, rogi, rugi, osudh, oshudh, osud, oshud, ousudh, daktar, dactar, chikitsa, chikitsha, osustho, oshustho, oshukh, osukh, rokto, bomi, lokkhon, porikkha, pet betha, matha, chulkani, gorvo, gorbho, shasthyo, amar ma, amar baba, amar chele, amar meye, amar bou, amar bacca, amar baccha'),

  ('complaint', 'complain*, bad, worst, worse, terrible, horrible, awful, poor, fake, fraud*, scam*, cheat*, liar*, lie, lies, refund*, money back, broken, damaged, defective, wrong, disappoint*, unhappy, angry, rude, late, delay*, not received, didnt receive, didn t receive, never received, not good, not working, doesnt work, doesn t work, no response, no reply, overprice*, too expensive, lawyer*, legal*, sue, court, police, report you, consumer rights'),
  ('complaint', 'অভিযোগ, বাজে, খারাপ, প্রতারণা, প্রতারক, প্রতারিত, ঠকবাজ, ঠকা, ধোঁকা, ধোকা, বাটপার, ভুয়া, ভুয়া, নকল, ফেরত, রিফান্ড, নষ্ট, ভাঙা, ভাঙ্গা, ভুল, দেরি, দেরী, হতাশ, পাইনি, পাই নাই, পাই নি, পেলাম না, ভালো না, ভাল না, ভালো নয়, ভাল নয়, রিপ্লাই দেয় না, রিপ্লাই দেন না, দাম বেশি, মামলা, আইন, উকিল, পুলিশ, আদালত, ভোক্তা'),
  ('complaint', 'baje, kharap, kharaf, protarona, protarok, thokbaj, thokay, dhoka, batpar, vua, bhua, bhuya, nokol, ferot, nosto, vanga, bhanga, vul, bhul, deri, hotash, paini, pai nai, pai ni, pelam na, bhalo na, valo na, vhalo na, reply den na, reply dey na, dam beshi, mamla, ukil'),

  ('spam', 'earn money, make money, online income, work from home, crypto*, bitcoin, forex, betting, casino, loan offer, follow me, follow back, follow my, sub4sub, subscribe my, visit my, check my profile, check my page, click the link, click here, whatsapp me, dm me for, promote it on, hacked account, recover your account, আয় করুন, ইনকাম করুন, ফলো দিন, ফলো করুন, আমার পেজ, আমার চ্যানেল, লোন লাগবে, taka income, income korun, follow den, follow din, amar page, amar channel'),

  ('lead', 'price*, cost*, how much, rate, order*, buy, buying, purchase*, interested, want this, want to buy, need this, available, delivery, inbox*, book, booking, দাম, মূল্য, কত, প্রাইস, অর্ডার, কিনতে, কিনব, কিনবো, নিতে চাই, নেব, নেবো, নিব, নিবো, লাগবে, ডেলিভারি, ইনবক্স, স্টক, বুকিং, dam, daam, koto, mullo, kinbo, kinte, nite chai, nibo, nebo, lagbe, order korte, stock, ache ki, ase ki, pp'),

  ('question', 'how, what, when, where, which, who, why, can i, can you, do you, does it, is it, is there, are you, address, location, open, কিভাবে, কীভাবে, কি, কী, কোথায়, কখন, কবে, কোন, কেন, কে, ঠিকানা, লোকেশন, খোলা, kivabe, kibhabe, ki, kothay, kothai, kokhon, kobe, kon, konta, keno, thikana, khola'),

  ('praise', 'thank*, thanks, thx, good, great, nice, love*, best, awesome, amazing, excellent, beautiful, wonderful, perfect, well done, congrat*, helpful, wow, ধন্যবাদ, ভালো, ভাল, সুন্দর, দারুণ, দারুন, অসাধারণ, চমৎকার, সেরা, অভিনন্দন, শুভ, মাশাআল্লাহ, মাশাল্লাহ, আলহামদুলিল্লাহ, dhonnobad, donnobad, bhalo, valo, vhalo, sundor, shundor, darun, oshadharon, osadharon, chomotkar, shera, mashallah, masha allah, alhamdulillah'),

  (null, 'price, cost, how, much, is, it, this, that, the, a, of, for, to, what, whats, s, please, pls, plz, tell, me, know, i, want, hi, hello, sir, madam, bro, brother, sister, dear, admin, inbox, details, need, and, দাম, কত, কতো, টাকা, কি, কী, এটার, এটা, এর, টা, টার, ভাই, ভাইয়া, আপু, ভাইজান, প্লিজ, জানাবেন, জানতে, চাই, বলবেন, দয়া, করে, একটু, সালাম, আসসালামু, আলাইকুম, হ্যালো, ইনবক্স, প্রাইস, মূল্য, dam, daam, koto, kto, taka, tk, ki, eta, etar, ata, atar, er, vai, vaiya, bhai, bhaiya, apu, apa, janaben, jante, chai, bolben, doya, kore, ektu, salam, assalamu, alaikum, plse, pp')
) as x (c, words), lateral regexp_split_to_table(words, ',') w
on conflict do nothing;

-- The first match in this order wins, so doubt goes to the more careful side.
create function private.classify(p_text text, p_sensitive boolean) returns public.comment_category
language sql stable security definer set search_path = '' as $$
  with t as materialized (select ' ' || private.norm(p_text) || ' ' as padded)
  select coalesce((
    select m.category from (
      select w.category from private.category_words w, t
      where w.category is not null and (p_sensitive or w.category <> 'sensitive')
        and position(w.pattern in t.padded) > 0
      union all
      select 'question' where p_text ~ '[?？؟]'
    ) m
    order by array_position(array['sensitive', 'complaint', 'spam', 'lead', 'question', 'praise'], m.category::text)
    limit 1), 'unknown');
$$;

-- True when the comment holds nothing but filler words and the rule's own keywords.
create function private.only_known_words(p_text text, p_keywords text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from regexp_split_to_table(private.norm(p_text), ' ') t
    where t <> ''
      and not exists (select 1 from private.category_words w where w.category is null and w.norm = t)
      and not exists (select 1 from unnest(p_keywords) k, regexp_split_to_table(private.norm(k), ' ') part
                      where private.has_word(t, part)));
$$;

create function private.rule_matches(p_text text, p_keywords text[]) returns boolean
language sql immutable set search_path = '' as $$
  select exists (select 1 from unnest(p_keywords) k where private.has_word(private.norm(p_text), k));
$$;

create function private.check_faq_rule() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.keywords := array(select distinct btrim(k) from unnest(new.keywords) k where private.norm(k) <> '');
  if cardinality(new.keywords) = 0 then
    raise exception 'Add at least one keyword.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger check_rule before insert or update on public.faq_rules
  for each row execute function private.check_faq_rule();

-- Turning sensitive mode on also covers comments already waiting.
create function private.resort_comments() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.comments c set category = 'sensitive'
  from public.accounts a
  where a.id = c.account_id and a.brand_id = new.id and c.category <> 'sensitive'
    and c.status in ('new', 'drafted', 'flagged') and private.classify(c.text, true) = 'sensitive';
  return null;
end;
$$;
create trigger resort_comments after update of sensitive_mode on public.brands
  for each row when (new.sensitive_mode and not old.sensitive_mode) execute function private.resort_comments();

-- What may be sent ------------------------------------------------------------------

create function private.reply_problem(p_text text) returns text
language sql immutable set search_path = '' as $$
  select case when p_text ilike '%[confirm%' then 'Fill in the parts marked [CONFIRM].' end;
$$;

-- The only approval that is not a click. Every condition is here, and the trigger below asks
-- for it both when the reply is approved and when it is sent.
create or replace function private.may_auto_send(d public.reply_drafts) returns boolean
language sql stable security definer set search_path = '' as $$
  select d.source = 'rule' and private.reply_problem(d.text) is null and exists (
    select 1
    from public.comments c
    join public.accounts a on a.id = c.account_id
    join public.brands b on b.id = a.brand_id
    join public.faq_rules r on r.id = d.faq_rule_id and r.brand_id = b.id
    cross join public.app_settings s
    where c.id = d.comment_id
      and not private.is_paused(b.id)
      and r.active and r.auto_send and r.reply_text = d.text
      and private.rule_matches(c.text, r.keywords)
      -- Both the stored category, which a person may have corrected, and a fresh look.
      and c.status in ('new', 'drafted')
      and c.category not in ('complaint', 'sensitive', 'spam')
      and private.classify(c.text, b.sensitive_mode) not in ('complaint', 'sensitive', 'spam')
      -- A word list cannot recognise every health question, so here only fully known wording passes.
      and (not b.sensitive_mode or private.only_known_words(c.text, r.keywords))
      -- Connecting an account must not set off replies to old comments.
      and c.commented_at > now() - interval '24 hours'
      and c.author_platform_id is not null
      and s.auto_reply_hourly_limit > (
        select count(*) from public.reply_drafts o join public.comments oc on oc.id = o.comment_id
        where o.id <> d.id and oc.account_id = c.account_id
          and o.source = 'rule' and o.approved_by is null
          and o.status in ('approved', 'sending', 'needs_check', 'sent')
          and coalesce(o.submit_started_at, o.approved_at) > now() - interval '1 hour')
      and s.auto_reply_per_person_per_post > (
        select count(*) from public.reply_drafts o join public.comments oc on oc.id = o.comment_id
        where o.id <> d.id and oc.account_id = c.account_id
          and oc.platform_post_id = c.platform_post_id and oc.author_platform_id = c.author_platform_id
          and o.source = 'rule' and o.approved_by is null
          and o.status in ('approved', 'sending', 'needs_check', 'sent')));
$$;

create or replace function private.guard_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  actor text := private.actor_kind();
  allowed boolean;
  problem text;
begin
  -- On a sensitive comment, anything not written by the owner must be the brand's fixed invitation
  -- to write privately. So no suggestion can confirm that someone is a patient or discuss details.
  if actor in ('service', 'claude') and (tg_op = 'INSERT' or new.text is distinct from old.text)
     and exists (
       select 1 from public.comments c
       join public.accounts a on a.id = c.account_id join public.brands b on b.id = a.brand_id
       where c.id = new.comment_id and new.text <> b.private_reply
         and (c.category = 'sensitive' or (b.sensitive_mode and private.classify(c.text, true) = 'sensitive'))) then
    raise exception 'This comment is sensitive. Only the brand''s private-message invitation can be suggested.'
      using errcode = 'P0001';
  end if;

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
  elsif new.status is distinct from old.status then
    allowed := case
      when old.status = 'pending_approval' then
        (new.status in ('approved', 'rejected') and actor = 'human')
        or (new.status = 'approved' and actor = 'service' and private.may_auto_send(new))
        or (new.status = 'rejected' and actor = 'service')
      when old.status = 'approved' then
        (new.status in ('pending_approval', 'rejected') and actor in ('human', 'service'))
        or (new.status = 'sending' and actor = 'service')
      when old.status = 'sending' then
        -- Back to approved: the platform clearly refused, so the same approval covers a retry.
        new.status in ('sent', 'failed', 'needs_check', 'approved') and actor = 'service'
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

  if new.status = 'approved' and old.status = 'pending_approval' then
    problem := private.reply_problem(new.text);
    if problem is not null then raise exception '%', problem using errcode = 'P0001'; end if;
    new.approved_by := case when actor = 'human' then auth.uid() end;
    new.approved_at := now();
  elsif new.status = 'pending_approval' then
    new.approved_by := null;
    new.approved_at := null;
    new.attempts := 0;
    new.checks := 0;
    new.next_attempt_at := null;
    new.claim_token := null;
    new.submit_started_at := null;
    new.last_error := null;
  else
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- Keeps the comment's own status in step with its reply.
create function private.comment_follows_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'sent' then
    update public.comments set status = 'replied' where id = new.comment_id and status <> 'replied';
  elsif new.status = 'rejected' then
    update public.comments set status = 'new' where id = new.comment_id and status = 'drafted';
  else
    update public.comments set status = 'drafted' where id = new.comment_id and status = 'new';
  end if;
  return null;
end;
$$;
create trigger comment_follows after insert or update of status on public.reply_drafts
  for each row execute function private.comment_follows_reply();

-- Collecting ------------------------------------------------------------------------

-- Hands out one account that has not been checked for nearly 10 minutes.
create function public.claim_comment_sync() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare acc uuid;
begin
  insert into public.comment_sync as s (account_id, claimed_at)
  select a.id, now() from public.accounts a
  left join public.comment_sync o on o.account_id = a.id
  where a.status = 'active' and (a.token_expires_at is null or a.token_expires_at > now())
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

create function public.comment_sync_failed(p_account uuid, p_error text) returns void
language sql security definer set search_path = '' as $$
  update public.comment_sync set error = left(p_error, 500) where account_id = p_account;
$$;

-- A new comment gets at most one suggestion: the private invitation if it is sensitive,
-- otherwise the best matching FAQ rule. Everything else waits for Claude or the owner.
create function private.suggest_reply(p_comment uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.comments;
  b public.brands;
  r public.faq_rules;
  d public.reply_drafts;
begin
  select * into c from public.comments where id = p_comment;
  select * into b from public.brands where id = private.reply_brand(p_comment);
  if c.category = 'sensitive' then
    insert into public.reply_drafts (comment_id, text, source) values (c.id, b.private_reply, 'rule');
    return;
  end if;
  if c.category = 'spam' then return; end if;

  select f.* into r from public.faq_rules f
  where f.brand_id = b.id and f.active and private.rule_matches(c.text, f.keywords)
  order by (f.language = 'bn') = (c.text ~ '[\u0980-\u09ff]') desc,
    (select max(char_length(k)) from unnest(f.keywords) k where private.has_word(private.norm(c.text), k)) desc,
    f.created_at
  limit 1;
  if r.id is null then return; end if;

  insert into public.reply_drafts (comment_id, text, source, faq_rule_id)
  values (c.id, r.reply_text, 'rule', r.id) returning * into d;
  if private.may_auto_send(d) then
    update public.reply_drafts set status = 'approved' where id = d.id;
  end if;
end;
$$;

-- Stores what a collector found. Polling uses it now; a webhook could use it later.
-- p_comments: [{id, parent_id, post_id, author_id, author_name, text, at, own, answered}]
create function public.store_comments(p_account uuid, p_comments jsonb) returns int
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
    if f.ours then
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

-- Sending ---------------------------------------------------------------------------

create function private.can_reply(p_comment uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select a.status = 'active' and (a.token_expires_at is null or a.token_expires_at > now())
    and not private.is_paused(a.brand_id)
  from public.comments c join public.accounts a on a.id = c.account_id where c.id = p_comment;
$$;

create function private.reply_job(p_reply uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', d.id, 'token', d.claim_token, 'platform', a.platform, 'is_test', a.is_test,
    'account_id', a.id, 'platform_account_id', a.platform_id, 'text', d.text, 'started_at', d.submit_started_at,
    'comment_id', c.platform_comment_id, 'parent_comment_id', c.parent_platform_comment_id)
  from public.reply_drafts d
  join public.comments c on c.id = d.comment_id
  join public.accounts a on a.id = c.account_id
  where d.id = p_reply;
$$;

create function public.claim_reply() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  perform pg_advisory_xact_lock(720261225);

  update public.reply_drafts set status = 'needs_check', next_attempt_at = now(),
    last_error = 'The connection was lost while sending. Looking for the reply.'
  where status = 'sending' and next_attempt_at <= now();

  -- An automatic reply that no longer qualifies waits for a person instead.
  update public.reply_drafts d set status = 'pending_approval'
  where d.status = 'approved' and d.approved_by is null
    and private.can_reply(d.comment_id) and not private.may_auto_send(d);

  select d.id into r from public.reply_drafts d
  where d.status = 'approved' and (d.next_attempt_at is null or d.next_attempt_at <= now())
    and private.can_reply(d.comment_id)
  order by d.approved_at limit 1
  for update of d skip locked;
  if r is null then return null; end if;

  -- The worker sends straight after this, so from here on the outcome is unknown until reported.
  update public.reply_drafts set status = 'sending', claim_token = gen_random_uuid(),
    submit_started_at = now(), next_attempt_at = now() + interval '3 minutes'
  where id = r;
  return private.reply_job(r);
end;
$$;

create function public.finish_reply(
  p_reply uuid, p_token uuid, p_outcome text, p_reply_id text default null, p_error text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare
  d public.reply_drafts;
  delays interval[] := array['2 minutes', '10 minutes', '30 minutes'];
begin
  select * into d from public.reply_drafts where id = p_reply and claim_token = p_token for update;
  if not found or not (d.status = 'sending' or (d.status = 'needs_check' and p_outcome = 'sent')) then
    return 'stale';
  end if;
  p_error := left(p_error, 500);

  if p_outcome = 'sent' then
    update public.reply_drafts set status = 'sent', platform_reply_id = p_reply_id, sent_at = now(),
      next_attempt_at = null, last_error = null where id = d.id;
  elsif p_outcome = 'temporary' and d.attempts < 3 then
    update public.reply_drafts set status = 'approved', attempts = d.attempts + 1, submit_started_at = null,
      claim_token = null, next_attempt_at = now() + delays[d.attempts + 1], last_error = p_error where id = d.id;
  elsif p_outcome in ('temporary', 'permanent') then
    update public.reply_drafts set status = 'failed', next_attempt_at = null, last_error = p_error where id = d.id;
  else
    update public.reply_drafts set status = 'needs_check', next_attempt_at = now() + interval '1 minute',
      last_error = 'No clear answer from the platform. Looking for the reply.' where id = d.id;
  end if;
  return (select status from public.reply_drafts where id = d.id);
end;
$$;

create function public.claim_reply_check() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  select id into r from public.reply_drafts
  where status = 'needs_check' and next_attempt_at <= now()
  order by next_attempt_at limit 1 for update skip locked;
  if r is null then return null; end if;
  update public.reply_drafts set claim_token = gen_random_uuid(),
    next_attempt_at = now() + interval '3 minutes' where id = r;
  return private.reply_job(r);
end;
$$;

create function public.finish_reply_check(p_reply uuid, p_token uuid, p_reply_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  d public.reply_drafts;
  delays interval[] := array['2 minutes', '10 minutes', '30 minutes'];
begin
  select * into d from public.reply_drafts
  where id = p_reply and claim_token = p_token and status = 'needs_check' for update;
  if not found then return 'stale'; end if;
  if p_reply_id is not null then
    update public.reply_drafts set status = 'sent', platform_reply_id = p_reply_id,
      sent_at = coalesce(d.submit_started_at, now()), next_attempt_at = null, last_error = null where id = d.id;
    return 'sent';
  end if;
  update public.reply_drafts set checks = d.checks + 1, next_attempt_at = now() + delays[d.checks + 1],
    last_error = 'We could not confirm whether this was sent. Check the comment yourself.' where id = d.id;
  return 'needs_check';
end;
$$;

-- Dashboard actions ------------------------------------------------------------------

-- Writes or edits a reply and, if asked, approves exactly that text in the same step.
-- p_revision is the one on screen, so a draft changed since then is refused.
create function public.save_reply(p_comment uuid, p_text text, p_approve boolean,
  p_reply uuid default null, p_revision int default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.reply_drafts;
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(btrim(p_text), '') = '' then raise exception 'Write a reply first.' using errcode = 'P0001'; end if;
  if p_reply is null then
    insert into public.reply_drafts (comment_id, text, source) values (p_comment, p_text, 'human')
    on conflict do nothing returning * into d;
  else
    select * into d from public.reply_drafts where id = p_reply and comment_id = p_comment
      and revision = p_revision and status in ('pending_approval', 'approved', 'failed') for update;
  end if;
  if d.id is null then
    raise exception 'Something changed since you opened it. Refresh and check again.' using errcode = 'P0001';
  end if;
  update public.reply_drafts set text = p_text where id = d.id and text <> p_text;
  update public.reply_drafts set status = 'pending_approval' where id = d.id and status = 'failed';
  if p_approve then
    update public.reply_drafts set status = 'approved' where id = d.id and status = 'pending_approval';
  end if;
end;
$$;

create function public.set_comment_status(p_comment uuid, p_status public.comment_status, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard() or p_status not in ('new', 'flagged', 'ignored') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.comments set flag_reason = case when p_status = 'flagged' then nullif(btrim(p_reason), '') end,
    status = case when p_status = 'new' and exists (select 1 from public.reply_drafts d
      where d.comment_id = p_comment and d.status not in ('rejected', 'sent')) then 'drafted' else p_status end
  where id = p_comment and status <> 'replied';
  if not found then raise exception 'This comment was already answered. Refresh the page.' using errcode = 'P0001'; end if;
  -- Neither a flagged nor an ignored comment may still have a reply on its way out.
  update public.reply_drafts set status = case p_status when 'ignored' then 'rejected' else 'pending_approval' end::public.reply_status
  where comment_id = p_comment and (status = 'approved' or (p_status = 'ignored' and status in ('pending_approval', 'failed')))
    and p_status <> 'new';
end;
$$;
revoke update on public.comments from authenticated;
grant update (category) on public.comments to authenticated;

create function public.resolve_reply_check(p_reply uuid, p_was_sent boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.reply_drafts set
    status = case when p_was_sent then 'sent' else 'failed' end::public.reply_status,
    sent_at = case when p_was_sent then coalesce(submit_started_at, now()) end,
    next_attempt_at = null,
    last_error = case when p_was_sent then null else 'You confirmed this was not sent.' end
  where id = p_reply and status = 'needs_check';
  if not found then raise exception 'This was already settled. Refresh the page.' using errcode = 'P0001'; end if;
end;
$$;

-- Test accounts ------------------------------------------------------------------------

create table private.mock_comments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  post_id text not null,
  parent_id text,
  author text, -- empty: written by the account itself
  body text not null,
  created_at timestamptz not null default now()
);
create index on private.mock_comments (account_id);
alter table private.mock_comments enable row level security;

create function public.add_test_comment(p_account uuid, p_text text, p_author text default 'Test person') returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard()
     or not exists (select 1 from public.accounts where id = p_account and is_test and status = 'active') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  insert into private.mock_comments (account_id, post_id, author, body)
  values (p_account, coalesce((select platform_post_id from public.post_targets
    where account_id = p_account and status = 'published' order by published_at desc limit 1), 'test-post'),
    left(coalesce(nullif(btrim(p_author), ''), 'Test person'), 100), left(p_text, 2000));
end;
$$;

create function public.mock_comments(p_account uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'parent_id', m.parent_id, 'post_id', m.post_id,
    'author_id', coalesce('person-' || m.author, a.platform_id), 'author_name', coalesce(m.author, a.name),
    'text', m.body, 'at', m.created_at, 'own', m.author is null)), '[]')
  from (select * from private.mock_comments where account_id = p_account order by created_at desc limit 100) m
  join public.accounts a on a.id = m.account_id;
$$;

-- No unique rule on purpose: a double reply would show up as two rows.
create function public.mock_reply(p_account uuid, p_comment text, p_body text) returns uuid
language sql security definer set search_path = '' as $$
  insert into private.mock_comments (account_id, post_id, parent_id, body)
  select p_account, coalesce((select platform_post_id from public.comments
    where account_id = p_account and platform_comment_id = p_comment), 'test-post'), p_comment, p_body
  returning id;
$$;
create function public.mock_find_reply(p_account uuid, p_comment text, p_body text) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from private.mock_comments
  where account_id = p_account and parent_id = p_comment and author is null and body = p_body
  order by created_at limit 1;
$$;

-- Timer ----------------------------------------------------------------------------------

create function private.call_worker(p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare url text := (select project_url from private.worker_settings);
begin
  if url is null then return; end if;
  perform net.http_post(
    url := url || '/functions/v1/' || p_name,
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json', 'x-worker-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'worker_secret')),
    timeout_milliseconds := 5000);
end;
$$;

create function private.has_reply_work() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reply_drafts d
                 where d.status = 'approved' and (d.next_attempt_at is null or d.next_attempt_at <= now())
                   and private.can_reply(d.comment_id))
      or exists (select 1 from public.reply_drafts
                 where status in ('sending', 'needs_check') and next_attempt_at <= now());
$$;

create or replace function private.tick() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if private.has_work() then perform private.call_worker('publish-worker'); end if;
  if private.has_reply_work() then perform private.call_worker('reply-worker'); end if;
end;
$$;

create function private.tick_comments() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.accounts where status = 'active') then
    perform private.call_worker('comments-sync');
  end if;
end;
$$;

create function public.check_comments_now() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_dashboard() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if (select project_url from private.worker_settings) is null then
    raise exception 'The timer is not connected yet. Finish step 6 of docs/SETUP.md.' using errcode = 'P0001';
  end if;
  -- At most once a minute per account, to spare the platforms' limits.
  update public.comment_sync set claimed_at = null where claimed_at < now() - interval '1 minute';
  perform private.call_worker('comments-sync');
end;
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    perform cron.schedule('comments', '*/10 * * * *', 'select private.tick_comments()');
  end if;
end $$;

-- Grants ---------------------------------------------------------------------------------

revoke all on all functions in schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_dashboard() to authenticated;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

revoke all on function public.claim_comment_sync(), public.comment_sync_failed(uuid, text),
  public.store_comments(uuid, jsonb), public.claim_reply(), public.finish_reply(uuid, uuid, text, text, text),
  public.claim_reply_check(), public.finish_reply_check(uuid, uuid, text),
  public.save_reply(uuid, text, boolean, uuid, int),
  public.set_comment_status(uuid, public.comment_status, text), public.resolve_reply_check(uuid, boolean),
  public.add_test_comment(uuid, text, text), public.mock_comments(uuid), public.mock_reply(uuid, text, text),
  public.mock_find_reply(uuid, text, text), public.check_comments_now()
  from public, anon, authenticated, service_role;

grant execute on function public.save_reply(uuid, text, boolean, uuid, int),
  public.set_comment_status(uuid, public.comment_status, text), public.resolve_reply_check(uuid, boolean),
  public.add_test_comment(uuid, text, text), public.check_comments_now() to authenticated;
grant execute on function public.claim_comment_sync(), public.comment_sync_failed(uuid, text),
  public.store_comments(uuid, jsonb), public.claim_reply(), public.finish_reply(uuid, uuid, text, text, text),
  public.claim_reply_check(), public.finish_reply_check(uuid, uuid, text), public.mock_comments(uuid),
  public.mock_reply(uuid, text, text), public.mock_find_reply(uuid, text, text) to service_role;
