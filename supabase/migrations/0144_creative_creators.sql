-- Creator Pipeline tab: one row per creator we are talking to about UGC or
-- paid ad videos, whatever platform we found them on (Sideshift, Trybe, Kora,
-- Instagram outreach). Rows are loaded from DreamMe\Claude tools\creative-pipeline
-- (a Claude session reads the platforms and the calendar). stage and notes are
-- edited on the tab; the loader never sends them after the first insert.
create table if not exists public.creative_creators (
  id               text primary key,             -- "<source>:<id on that platform>"
  name             text not null,
  email            text,
  source           text not null default 'unknown', -- sideshift | trybe | kora | instagram | tiktok | unknown
  source_ref       text,                         -- id on the source platform
  source_url       text,                         -- their page on the source platform
  track            text,                         -- ugc | paid_ads | both
  stage            text not null default 'applied', -- applied | call_booked | yes | maybe | passed | no_show
  snippet          text,                         -- two or three plain sentences, from what they posted
  facts            jsonb not null default '[]'::jsonb, -- short chips: ["12.4K on TikTok", "Texas"]
  handles          jsonb not null default '{}'::jsonb, -- { instagram, tiktok }
  avatar_url       text,
  applications     jsonb not null default '[]'::jsonb, -- [{ job_title, track, applied_at, status }]
  videos           jsonb not null default '[]'::jsonb, -- [{ platform, link, caption, views, thumbnail, preview_url, video_url }]
  call_at          timestamptz,
  call_end_at      timestamptz,
  call_link        text,
  call_via         text,                         -- sideshift | google_meet
  notes            text,
  stage_changed_at timestamptz,
  loaded_at        timestamptz not null default now(),
  created_at       timestamptz not null default now()
);

create index if not exists creative_creators_call_at_idx on public.creative_creators (call_at);

-- Names and emails: service role only.
alter table public.creative_creators enable row level security;
revoke all on public.creative_creators from anon, authenticated;
