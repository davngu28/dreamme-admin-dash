-- WHY (2026-12-05): Singular's Internal BI postbacks, one row per iOS install.
-- Singular's on-device attribution callback is Growth-plan only and never
-- covers self-attributing networks such as Facebook, so the app can't learn
-- from it whether an install came from a Meta ad. Internal BI postbacks are on
-- our plan and carry the network (and, once Singular allowlists the endpoint,
-- the Facebook campaign / ad set / ad) a few minutes after attribution. The
-- app looks its own IDFV up here (GET /api/attr/lookup) before the paywall.
--
-- Fed by POST /api/attr/singular (go.dreamme.life), configured in Singular
-- under Attribution > Partner Configuration > Internal BI, installs only.
-- Joined to attr_installs on idfv (both stored upper-case).
--
-- Conventions: store-raw-plus-extract; service-role only (RLS on, no
-- policies, the attr_installs / rc_events convention); Facebook ids are kept
-- as text because they exceed JavaScript's safe integer range.

create table if not exists public.attr_singular_installs (
  idfv text primary key,              -- upper-case identifierForVendor
  network text,                       -- Singular network name, e.g. 'Facebook'
  is_organic boolean,
  is_viewthrough boolean,
  match_type text,
  campaign_id text,
  campaign_name text,
  adset_id text,                      -- tracker_sub_campaign_* (Meta ad set)
  adset_name text,
  ad_id text,                         -- tracker_creative_* (Meta ad)
  ad_name text,
  publisher_site text,                -- 'Facebook' | 'Instagram' | 'Audience Network'
  event_name text,
  platform text,
  installed_at timestamptz,
  raw jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists attr_singular_installs_received_idx
  on public.attr_singular_installs (received_at desc);

comment on table public.attr_singular_installs is
  'Singular Internal BI install postbacks keyed by IDFV, looked up by the DreamMe app (/api/attr/lookup) to learn the attributed network before the paywall.';

alter table public.attr_singular_installs enable row level security;
-- service-role only: no policies on purpose.
