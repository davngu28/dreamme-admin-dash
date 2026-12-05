-- Instagram GLP-1 creators to recruit for paid UGC (Creators tab).
-- Rows are loaded from DreamMe\Claude tools\glp1-ig-creators (Lightreel
-- discovery + ScrapeCreators profile checks). status and notes are edited on
-- the tab; a reload must not overwrite them (the loader merges on handle and
-- leaves status/notes/contacted_at alone).
create table if not exists public.ugc_creator_leads (
  handle              text primary key,
  profile_url         text not null,
  name                text,
  followers           integer,
  type                text,          -- personal | pro
  pro_role            text,
  glp1_focus          text,          -- core | regular | occasional
  glp1_posts_last12   integer,
  medications         text,
  last_post           date,
  posts_per_month     numeric,
  reels_share         numeric,
  avg_reel_views      integer,
  engagement_rate_pct numeric,
  email               text,
  link                text,
  competitor_mentions text,
  example_glp1_post   text,
  ugc_score           integer,
  bio                 text,
  source              text,
  status              text not null default 'new',  -- new | contacted | replied | interested | signed | passed
  notes               text,
  contacted_at        timestamptz,
  checked_at          timestamptz not null default now(),
  created_at          timestamptz not null default now()
);

-- Contact data: service role only.
alter table public.ugc_creator_leads enable row level security;
revoke all on public.ugc_creator_leads from anon, authenticated;
