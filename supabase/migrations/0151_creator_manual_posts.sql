-- Overview "Creators" tracker: posts added by hand.
--
-- Sideshift tracks the posts it can see. Some DreamMe posts sit outside every
-- platform's tracking (first case: Krystyn "Ginger" Monroe's own TikToks,
-- which are outside her Kora terms), so an admin pastes the link on the
-- Overview and the DAD reads its views. These posts count toward posts and
-- views, and NEVER toward pay: nothing here holds money.
--
-- Written by /api/overview/creators (add/remove) and refreshed by the daily
-- /api/cron/sync-post-views job, which also writes one snapshot per post per
-- day so the Overview can draw views gained per day. social_post_views cannot
-- hold these: its post_id is a foreign key to social_posts.
create table if not exists public.creator_manual_posts (
  id               uuid primary key default gen_random_uuid(),
  creator_id       text,                    -- "<source>:<id>", as creative_creator_stats / creator_team; null when only a name is known
  creator_name     text not null,           -- always stored: ids change when a roster first loads
  platform         text not null check (platform in ('tiktok', 'instagram', 'facebook', 'youtube')),
  url              text not null unique,    -- canonical form (no query string)
  posted_at        timestamptz,
  views            bigint,                  -- null when the platform would not give a count
  views_checked_at timestamptz,
  views_note       text,                    -- why views is null, in words
  thumbnail_url    text,
  caption          text,
  account_handle   text,
  added_at         timestamptz not null default now()
);

create index if not exists creator_manual_posts_creator_idx on public.creator_manual_posts (creator_id);

create table if not exists public.creator_manual_post_views (
  post_id uuid not null references public.creator_manual_posts(id) on delete cascade,
  date    date not null,                    -- UTC day of the snapshot
  views   bigint not null,
  primary key (post_id, date)
);

-- Service role only, like 0145.
alter table public.creator_manual_posts enable row level security;
alter table public.creator_manual_post_views enable row level security;
revoke all on public.creator_manual_posts from anon, authenticated;
revoke all on public.creator_manual_post_views from anon, authenticated;
