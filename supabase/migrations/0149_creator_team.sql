-- Creator Pipeline tab, Team view: the creators who signed with us (or are on
-- the platform roster), one row per person per team, with how many videos they
-- sent and where each one stands. Filled by DreamMe\Claude tools\creative-pipeline\
-- team_load.py from Sideshift, Trybe and Kora. The load stores facts (counts,
-- dates); the page works out who is waiting on whom. `note` and `waiting_on`
-- are typed by hand and only sent with --notes, so a refresh never wipes them.
-- Service role only.
create table if not exists public.creator_team (
  source            text not null check (source in ('sideshift', 'trybe', 'kora')),
  member_id         text not null,                 -- the platform's own creator id
  team              text not null check (team in ('paid', 'ugc')),
  name              text not null,
  campaign          text,                          -- the platform's campaign or program name
  pipeline_id       text,                          -- creative_creators.id when there is one
  call_at           timestamptz,
  signed_at         timestamptz,                   -- null: talked, not signed
  on_team           boolean not null default true, -- false: left or never signed
  pipeline_stage    text,                          -- creative_creators.stage, for people who never signed
  -- Uploads for review (paid ads). Null means not counted, never zero.
  pending           integer,
  approved          integer,
  revisions         integer,
  rejected          integer,
  oldest_pending_at timestamptz,
  last_upload_at    timestamptz,
  -- Posts on their own accounts (UGC), last 30 days. One video posted to three apps is 1 video, 3 posts.
  videos_30d        integer,
  posts_30d         integer,
  last_post_at      timestamptz,
  review_url        text,
  note              text,
  waiting_on        text check (waiting_on in ('you', 'them')),
  loaded_at         timestamptz not null default now(),
  primary key (source, member_id, team)
);
alter table public.creator_team enable row level security;
revoke all on public.creator_team from anon, authenticated;

-- One row per platform, so "nothing new" and "nobody looked" never read the same.
create table if not exists public.creator_team_checks (
  source      text primary key check (source in ('sideshift', 'trybe', 'kora')),
  last_try_at timestamptz not null,
  last_ok_at  timestamptz,
  error       text
);
alter table public.creator_team_checks enable row level security;
revoke all on public.creator_team_checks from anon, authenticated;
