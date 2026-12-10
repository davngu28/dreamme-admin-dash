-- Overview "Creators": watching a creator's own account for DreamMe videos.
--
-- Some creators post DreamMe videos on accounts no platform tracks for us, and
-- their captions often don't say DreamMe (first case: Krystyn "Ginger" Monroe,
-- Kora, on her own TikTok @fiery_by_nature). Instead of anyone pasting links,
-- the daily /api/cron/sync-post-views job reads each watched account's newest
-- videos, keeps the ones posted on or after start_at as candidates, and reads
-- each new one's transcript once to flag the likely DreamMe ones.
--
-- Nothing is ever marked ours automatically. An admin answers "Is this ours?"
-- on the Overview: Yes adds the post to creator_manual_posts (0151), which then
-- counts toward posts and views (never pay) and is refreshed daily; No hides it.
create table if not exists public.creator_watch_accounts (
  id              uuid primary key default gen_random_uuid(),
  creator_id      text,                    -- "<source>:<id>", as creator_manual_posts.creator_id
  creator_name    text not null,
  platform        text not null default 'tiktok' check (platform in ('tiktok')),
  handle          text not null,           -- lowercase, no "@"
  start_at        timestamptz not null default now(), -- only videos posted at or after this are candidates
  active          boolean not null default true,      -- "stop watching" sets false; decisions are kept
  added_at        timestamptz not null default now(),
  last_checked_at timestamptz,
  last_error      text,
  unique (platform, handle)
);

create table if not exists public.creator_watch_videos (
  id                    uuid primary key default gen_random_uuid(),
  account_id            uuid not null references public.creator_watch_accounts(id) on delete cascade,
  platform              text not null default 'tiktok',
  video_id              text not null,     -- the platform's id (TikTok aweme_id)
  url                   text not null,     -- canonical, the same spelling creator_manual_posts uses
  caption               text,
  posted_at             timestamptz,
  thumbnail_url         text,
  views                 bigint,
  is_photo              boolean not null default false,
  likely_ours           boolean not null default false,
  likely_reason         text,              -- e.g. 'says "Dream Me" in the video'
  transcript_checked_at timestamptz,       -- null until the one transcript read
  transcript_note       text,              -- why there is no transcript, when there isn't
  status                text not null default 'pending' check (status in ('pending', 'ours', 'not_ours')),
  decided_at            timestamptz,
  manual_post_id        uuid references public.creator_manual_posts(id) on delete set null, -- set only when Yes created that row
  found_at              timestamptz not null default now(),
  unique (platform, video_id)
);

create index if not exists creator_watch_videos_account_idx on public.creator_watch_videos (account_id);
create index if not exists creator_watch_videos_status_idx on public.creator_watch_videos (status);

-- Service role only, like 0145 and 0151.
alter table public.creator_watch_accounts enable row level security;
alter table public.creator_watch_videos enable row level security;
revoke all on public.creator_watch_accounts from anon, authenticated;
revoke all on public.creator_watch_videos from anon, authenticated;

-- First watched account. Start of Dec 7, 2026 in Eastern time (Dan's day); she
-- was first contacted Dec 8.
insert into public.creator_watch_accounts (creator_id, creator_name, platform, handle, start_at)
values ('kora:cmun4b50k24nh10f31w0gp2er', 'Ginger Monroe', 'tiktok', 'fiery_by_nature', timestamptz '2026-12-07 00:00:00 America/New_York')
on conflict (platform, handle) do nothing;
