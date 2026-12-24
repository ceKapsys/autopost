-- Tables. All times are timestamptz (UTC); the dashboard displays them in the brand's timezone.

create schema if not exists private;
revoke all on schema private from public;

create type public.platform as enum ('facebook', 'instagram');
create type public.account_status as enum ('active', 'needs_reconnect', 'disconnected');
create type public.author_kind as enum ('human', 'claude');
create type public.target_status as enum (
  'draft', 'pending_approval', 'approved', 'publishing', 'published',
  'failed', 'needs_check', 'cancelled'
);
create type public.comment_category as enum (
  'question', 'lead', 'praise', 'complaint', 'spam', 'sensitive', 'unknown'
);
create type public.comment_status as enum ('new', 'drafted', 'replied', 'flagged', 'ignored');
create type public.reply_source as enum ('claude', 'rule', 'human');
create type public.reply_status as enum (
  'pending_approval', 'approved', 'sending', 'sent', 'failed', 'needs_check', 'rejected'
);

-- Only these addresses may sign in. Filled in by hand; never committed.
create table private.allowed_emails (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%')
);

create table public.app_settings (
  id boolean primary key default true check (id),
  paused boolean not null default false,
  auto_reply_hourly_limit int not null default 20 check (auto_reply_hourly_limit between 0 and 200),
  auto_reply_per_person_per_post int not null default 1
    check (auto_reply_per_person_per_post between 0 and 10),
  updated_at timestamptz not null default now()
);
insert into public.app_settings default values;

create table public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  voice_notes text not null default '' check (char_length(voice_notes) <= 20000),
  languages text[] not null default array['bn', 'en'],
  timezone text not null default 'Asia/Dhaka',
  sensitive_mode boolean not null default false,
  automation_paused boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id),
  platform public.platform not null,
  platform_id text not null,
  name text not null,
  status public.account_status not null default 'active',
  token_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (platform, platform_id)
);

-- The token itself is encrypted by Supabase Vault. This holds only a pointer to it, outside the API.
create table private.account_tokens (
  account_id uuid primary key references public.accounts (id) on delete cascade,
  vault_secret_id uuid not null
);

create table public.schedule_slots (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday
  local_time time not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (account_id, weekday, local_time)
);

create table public.media (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id),
  -- Public but unguessable: two random UUIDs.
  storage_path text not null unique
    check (storage_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|mp4)$'),
  mime_type text not null check (mime_type in ('image/jpeg', 'video/mp4')),
  size_bytes bigint not null check (size_bytes between 1 and 52428800),
  alt_text text not null default '' check (char_length(alt_text) <= 1000),
  delete_after date,
  created_at timestamptz not null default now()
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id),
  title text not null default '' check (char_length(title) <= 200),
  base_text text not null default '' check (char_length(base_text) <= 60000),
  link_url text check (link_url ~ '^https?://' and char_length(link_url) <= 2000),
  status public.target_status not null default 'draft', -- summary of its targets
  created_by public.author_kind not null default 'human',
  idempotency_key text check (char_length(idempotency_key) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (brand_id, idempotency_key)
);

create table public.post_media (
  post_id uuid not null references public.posts (id) on delete cascade,
  media_id uuid not null references public.media (id),
  position smallint not null default 0 check (position between 0 and 19),
  primary key (post_id, media_id)
);
create index on public.post_media (media_id);

create table public.post_targets (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  account_id uuid not null references public.accounts (id),
  final_text text not null default '' check (char_length(final_text) <= 60000),
  scheduled_at timestamptz,
  status public.target_status not null default 'draft',
  revision int not null default 1, -- goes up whenever what would be published changes
  approved_by uuid,
  approved_at timestamptz,
  attempts int not null default 0,
  next_attempt_at timestamptz,
  platform_container_id text,
  platform_post_id text,
  published_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (post_id, account_id),
  constraint approval_recorded check (
    status not in ('approved', 'publishing', 'published', 'needs_check')
    or (approved_by is not null and approved_at is not null and scheduled_at is not null)
  )
);
create index on public.post_targets (scheduled_at) where status in ('approved', 'publishing');
create index on public.post_targets (account_id);

create table public.faq_rules (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references public.brands (id),
  keywords text[] not null check (cardinality(keywords) between 1 and 50),
  reply_text text not null check (char_length(btrim(reply_text)) between 1 and 2000),
  language text not null default 'bn' check (language in ('bn', 'en', 'banglish')),
  auto_send boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts (id),
  platform_comment_id text not null,
  parent_platform_comment_id text,
  post_target_id uuid references public.post_targets (id) on delete set null,
  platform_post_id text not null,
  author_platform_id text,
  author_name text not null default '',
  text text not null default '',
  commented_at timestamptz not null,
  category public.comment_category not null default 'unknown',
  status public.comment_status not null default 'new',
  flag_reason text check (char_length(flag_reason) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, platform_comment_id)
);
create index on public.comments (status, commented_at desc);

create table public.reply_drafts (
  id uuid primary key default gen_random_uuid(),
  comment_id uuid not null references public.comments (id) on delete cascade,
  text text not null check (char_length(btrim(text)) between 1 and 2000),
  source public.reply_source not null,
  faq_rule_id uuid references public.faq_rules (id) on delete set null,
  status public.reply_status not null default 'pending_approval',
  revision int not null default 1,
  approved_by uuid, -- empty when an auto-send rule approved it
  approved_at timestamptz,
  attempts int not null default 0,
  next_attempt_at timestamptz,
  platform_reply_id text,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint approval_recorded check (
    status not in ('approved', 'sending', 'sent', 'needs_check')
    or (approved_at is not null and (approved_by is not null or source = 'rule'))
  )
);
create unique index one_live_reply_per_comment on public.reply_drafts (comment_id)
  where status not in ('rejected', 'failed');

create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_kind text not null,
  actor_id uuid,
  action text not null,
  object_type text not null,
  object_id text,
  details jsonb not null default '{}'
);
create index on public.audit_log (at desc);
create index on public.audit_log (object_type, object_id);
