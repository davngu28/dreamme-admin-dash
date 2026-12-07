-- Creator Performance tab: how each creator's videos are doing across
-- Sideshift, Trybe and Kora, plus the "every recent video is under 500 views"
-- alert on the Overview.
--
-- 1) Sideshift posts already land in social_posts every day (0057), but only
--    with the creator's name. These columns say whose post it is (the contract
--    is the stable id: one person shows up under two contractor ids), which
--    program it belongs to and what the caption says, so other brands' videos
--    on the same tracked account can be told apart from ours.
alter table public.social_posts
  add column if not exists contract_id    text,
  add column if not exists contractor_id  text,
  add column if not exists program_id     text,
  add column if not exists program_name   text,
  add column if not exists account_handle text,
  add column if not exists caption        text,
  add column if not exists thumbnail_url  text;

create index if not exists social_posts_contract_idx
  on public.social_posts (contract_id)
  where contract_id is not null;

-- 2) One row per creator per day: who is on a roster and what they have
--    delivered. Sideshift rows are written by /api/cron/sync-post-views from
--    the contracts API. Trybe and Kora can only be read from a Claude session,
--    so their rows come from DreamMe\Claude tools\creative-pipeline
--    (perf_snapshot.py). Per-video views stay in social_posts and
--    social_post_views; this table holds what those can't.
create table if not exists public.creative_creator_stats (
  creator_id       text not null,                 -- "<source>:<id on that platform>", same shape as creative_creators.id
  date             date not null,                 -- UTC day of the snapshot
  source           text not null,                 -- sideshift | trybe | kora
  name             text not null,
  avatar_url       text,
  handles          jsonb not null default '{}'::jsonb,  -- { instagram, tiktok, facebook }
  track            text,                          -- ugc | paid_ads | both
  programs         jsonb not null default '[]'::jsonb,  -- ["DreamMe Ad Creators"]
  status           text not null default 'active', -- active | ended
  joined_at        timestamptz,
  contract_ids     jsonb not null default '[]'::jsonb,  -- Sideshift contract ids, matched to social_posts.contract_id
  videos_submitted int,
  videos_approved  int,
  ads_live         int,
  last_video_at    timestamptz,
  spend_cents      bigint,                        -- ad spend behind their videos
  impressions      bigint,
  views            bigint,                        -- organic views when the source only gives a total (Kora UGC)
  earnings_cents   bigint,                        -- what we paid or owe them
  platforms        jsonb not null default '{}'::jsonb,  -- { meta: { ads, spend_cents, impressions }, tiktok: { videos, views } }
  loaded_at        timestamptz not null default now(),
  primary key (creator_id, date)
);

create index if not exists creative_creator_stats_date_idx
  on public.creative_creator_stats (date desc);

-- Names and money: service role only.
alter table public.creative_creator_stats enable row level security;
revoke all on public.creative_creator_stats from anon, authenticated;
