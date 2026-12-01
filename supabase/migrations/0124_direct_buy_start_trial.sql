-- Direct buys (a first purchase with no free trial) for the no-trial monthly
-- test (RevenueCat exp2dac310194, started 2026-11-29).
--
-- 1. rc_direct_starts_daily: the twin of rc_trial_starts_daily (0058/0060) for
--    first purchases that skipped the trial. Kept as its own view on purpose:
--    rc_trial_starts_daily feeds the switchback guard and cost per trial, so
--    "trial" keeps meaning trial. Screens show the two side by side.
--
-- 2. capi_direct_buy_log + a 15-minute pg_cron tick for
--    /api/cron/capi-direct-buy, which sends Meta a StartTrial for each direct
--    buy of DreamMeLifeSubscriptionMonthlyNoTrial. Our iOS campaigns bid on
--    StartTrial; a direct buyer only ever sends Subscribe, so Meta sees these
--    people but does not bid on them. Dan, 2026-12-01: "fix 1 and 2".
--    Off switch: select cron.unschedule('capi-direct-buy');

-- security_invoker, like rc_trial_starts_daily: inherits rc_events' RLS
-- (service-role only), so nothing new is exposed.
create or replace view public.rc_direct_starts_daily
  with (security_invoker = on) as
select
  (event_at at time zone 'America/New_York')::date as date,
  count(*)::integer as direct_starts
from public.rc_events
where type = 'INITIAL_PURCHASE'
  and period_type = 'NORMAL'
  and coalesce(environment, '') <> 'SANDBOX'
group by 1;

comment on view public.rc_direct_starts_daily is
  'First purchases with no free trial (INITIAL_PURCHASE + NORMAL), per Eastern day. Twin of rc_trial_starts_daily; show both, never add them inside that view.';

create table if not exists public.capi_direct_buy_log (
  original_transaction_id text primary key,
  app_user_id text not null,
  product_id text not null,
  purchased_at timestamptz not null,
  status text not null check (status in ('sent','no_user_map','no_email','send_failed')),
  meta_response jsonb,
  created_at timestamptz not null default now()
);

comment on table public.capi_direct_buy_log is
  'Dedupe + audit for server-side StartTrial CAPI events sent for direct (no-trial) buys. One row per original_transaction_id.';

alter table public.capi_direct_buy_log enable row level security;

-- Reuses the capi-trial-engaged Vault secrets (same host, same CRON_SECRET):
-- the URL is that job's URL with the route name swapped.
create or replace function public.capi_direct_buy_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tick_url text;
  tick_secret text;
begin
  select replace(decrypted_secret, 'capi-trial-engaged', 'capi-direct-buy') into tick_url
    from vault.decrypted_secrets where name = 'capi_trial_engaged_url';
  select decrypted_secret into tick_secret
    from vault.decrypted_secrets where name = 'capi_trial_engaged_secret';
  if tick_url is null or tick_secret is null or tick_url not like '%capi-direct-buy%' then
    return;
  end if;
  perform net.http_get(
    url := tick_url,
    headers := jsonb_build_object('Authorization', 'Bearer ' || tick_secret),
    timeout_milliseconds := 300000
  );
end;
$$;

revoke all on function public.capi_direct_buy_tick() from public, anon, authenticated;

select cron.schedule('capi-direct-buy', '*/15 * * * *', 'select public.capi_direct_buy_tick()');
