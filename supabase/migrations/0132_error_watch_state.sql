-- Errors tab, part 9: remember how the watch's own refreshes went.
--
-- Crash-free users and the "no reports" check divide by Mixpanel users per
-- app version (err_version_users, refreshed every 3 h by the error watch).
-- When that refresh fails the count freezes and both checks would run on it
-- without a word. The watch now says so (alert errors:users-stale, Overview,
-- Errors tab), and this table keeps the last attempt's outcome so the warning
-- can quote the real error ("Mixpanel 403: ...").
--
--   key 'version_users_refresh'  value { ok, error, at }
--
-- Small on purpose: one row per kind of state. Service-role only.
-- Re-applying is safe.

create table if not exists public.err_watch_state (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

comment on table public.err_watch_state is
  'DAD Errors tab: small state the error watch keeps between runs (e.g. the last Mixpanel refresh outcome). Service-role only.';

alter table public.err_watch_state enable row level security;
revoke all on public.err_watch_state from anon, authenticated;
