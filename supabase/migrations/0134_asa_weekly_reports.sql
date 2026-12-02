-- Weekly Apple Ads report (src/lib/asa/weekly.ts, cron /api/cron/asa-weekly).
--
-- asa_trial_outcomes: every Apple Ads trial start with whether it turned into
-- a paid renewal on the same original transaction. Same filter as
-- asa_rc_events (0121) so it rides rc_events_trial_starts_idx; the renewal
-- lookup uses rc_events_orig_txn_idx (~1.4 s for 120 days on 2026-12-02).
create or replace view public.asa_trial_outcomes
with (security_invoker = true) as
select
  e.id,
  e.event_at,
  e.app_user_id,
  e.product_id,
  e.raw->'event'->'subscriber_attributes'->'$campaign'->>'value' as asa_campaign,
  e.raw->'event'->'subscriber_attributes'->'$keyword'->>'value'  as asa_keyword,
  e.raw->'event'->>'country_code'                               as country,
  exists (
    select 1 from public.rc_events r
    where r.original_transaction_id = e.original_transaction_id
      and r.type = 'RENEWAL'
      and coalesce(r.environment, 'PRODUCTION') = 'PRODUCTION'
  ) as paid
from public.rc_events e
where e.type = 'INITIAL_PURCHASE'
  and e.period_type = 'TRIAL'
  and e.raw->'event'->'subscriber_attributes'->'$mediaSource'->>'value' = 'Apple Search Ads'
  and coalesce(e.environment, 'PRODUCTION') = 'PRODUCTION';

revoke all on public.asa_trial_outcomes from anon, authenticated;

-- One saved report per week (Monday to Sunday, New York time). The cron
-- writes the week that just ended; "Build now" on the tab rewrites it.
create table if not exists public.asa_weekly_reports (
  week_start   date primary key,
  week_end     date not null,
  generated_at timestamptz not null default now(),
  report       jsonb not null
);

alter table public.asa_weekly_reports enable row level security;
revoke all on public.asa_weekly_reports from anon, authenticated;
