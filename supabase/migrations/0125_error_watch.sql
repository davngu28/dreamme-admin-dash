-- Errors tab, part 2: know when error reporting is broken, and tell Dan.
--
-- 1. Every event gets a source, worked out here from the scrubbed payload so
--    the deployed ingest code needs no change:
--      store       a release build on a real phone (App Store / Play)
--      prerelease  a debug, TestFlight, ad hoc or enterprise build on a phone
--      simulator   an iOS simulator or Android emulator
--      canary      the DAD's own self-test (environment 'dad-canary')
--    Simulator and dev runs used to count as "receiving", which hid a real
--    silence from store phones. Alerts and "gone quiet" now use store only.
-- 2. err_heartbeat: the newest event per source (the canary's is the self-test).
-- 3. err_version_users: Mixpanel users per app version per day, so "no
--    reports" can be judged against how many people run a reporting build.
-- 4. err_alerts_sent: which alert emails already went out (one per problem).
-- 5. pg_cron 'err-watch' every 15 minutes calls /api/cron/error-watch, which
--    sends the self-test, refreshes version users, and emails new alerts.
--
-- See src/lib/errors/watch.ts and docs/error-tracker.md. Re-applying is safe.

alter table public.err_issues
  add column if not exists store_events bigint not null default 0,
  add column if not exists store_users integer not null default 0,
  add column if not exists store_first_seen timestamptz,
  add column if not exists store_last_seen timestamptz;

alter table public.err_issue_users
  add column if not exists store boolean not null default false;

-- Rows from before this migration all came from test builds and simulators
-- (checked 2026-12-01), so they become 'prerelease'.
alter table public.err_issue_daily
  add column if not exists source text not null default 'prerelease';
alter table public.err_issue_daily drop constraint if exists err_issue_daily_pkey;
alter table public.err_issue_daily add constraint err_issue_daily_pkey primary key (issue_id, day, release, source);

create table if not exists public.err_heartbeat (
  source text primary key,
  last_at timestamptz not null,
  last_release text,
  events bigint not null default 0
);

comment on table public.err_heartbeat is
  'DAD Errors tab: newest event per source (store / prerelease / simulator / canary). Service-role only.';

create table if not exists public.err_version_users (
  day date not null,
  version text not null,
  users integer not null,
  fetched_at timestamptz not null default now(),
  primary key (day, version)
);

comment on table public.err_version_users is
  'DAD Errors tab: Mixpanel unique users (app_session_started) per app_version per Eastern day. Service-role only.';

create table if not exists public.err_alerts_sent (
  alert_id text not null,
  fingerprint text not null,
  sent_at timestamptz not null default now(),
  primary key (alert_id, fingerprint)
);

comment on table public.err_alerts_sent is
  'DAD Errors tab: alert emails already sent, so each problem emails once. Service-role only.';

-- Where an event came from, from what the scrubbed payload keeps
-- (contexts.device.simulator, contexts.app.build_type) and the environment.
-- Sentry Cocoa's build_type: simulator, debug, test (TestFlight), adhoc,
-- enterprise, app store, unknown. Android sends none, so an Android release
-- build on a phone counts as store.
create or replace function public.err_source_of(e jsonb)
returns text
language sql
immutable
as $$
  select case
    when coalesce(e->>'environment', '') = 'dad-canary' then 'canary'
    when coalesce(e->'payload'->'contexts'->'device'->>'simulator', '') = 'true'
      or lower(coalesce(e->'payload'->'contexts'->'app'->>'build_type', '')) = 'simulator' then 'simulator'
    when coalesce(e->>'environment', '') = 'development'
      or lower(coalesce(e->'payload'->'contexts'->'app'->>'build_type', '')) in ('debug', 'test', 'testflight', 'adhoc', 'enterprise') then 'prerelease'
    else 'store'
  end;
$$;

create or replace function public.err_ingest(e jsonb, p_cap integer default 300, p_samples integer default 15)
returns jsonb
language plpgsql
as $$
declare
  v_now timestamptz := now();
  v_at timestamptz := least(coalesce((e->>'occurred_at')::timestamptz, v_now), v_now);
  v_release text := coalesce(e->>'release', '');
  v_source text := public.err_source_of(e);
  v_minute integer;
  v_issue public.err_issues%rowtype;
  v_new boolean := false;
  v_stored boolean := false;
  v_release_has_sample boolean;
begin
  insert into public.err_seen (event_id) values (e->>'event_id') on conflict do nothing;
  if not found then
    return jsonb_build_object('status', 'duplicate');
  end if;

  insert into public.err_heartbeat as h (source, last_at, last_release, events)
  values (v_source, v_now, nullif(v_release, ''), 1)
  on conflict (source) do update set last_at = excluded.last_at, last_release = excluded.last_release, events = h.events + 1;

  -- The self-test proves the path (URL, key, parsing, this function) and stops here.
  if v_source = 'canary' then
    return jsonb_build_object('status', 'ok', 'source', 'canary', 'stored', false);
  end if;

  insert into public.err_ingest_minute as m (minute, events)
  values (date_trunc('minute', v_now), 1)
  on conflict (minute) do update set events = m.events + 1
  returning events into v_minute;
  if v_minute > p_cap then
    -- Forget the id so the SDK's retry after Retry-After is accepted.
    delete from public.err_seen where event_id = e->>'event_id';
    return jsonb_build_object('status', 'rate_limited');
  end if;

  insert into public.err_issues as i (
    fingerprint, grouping_version, platform, level, type, value, title, culprit,
    mechanism, handled, first_seen, last_seen, first_release, last_release, event_count
  ) values (
    e->>'fingerprint', coalesce((e->>'grouping_version')::int, 1), e->>'platform', e->>'level',
    e->>'type', e->>'value', coalesce(e->>'title', '(no title)'), e->>'culprit',
    e->>'mechanism', (e->>'handled')::boolean, v_at, v_at, nullif(v_release, ''), nullif(v_release, ''), 1
  )
  on conflict (fingerprint) do update set
    event_count = i.event_count + 1,
    last_seen = greatest(i.last_seen, excluded.last_seen),
    first_seen = least(i.first_seen, excluded.first_seen),
    last_release = case when excluded.last_seen >= i.last_seen then coalesce(excluded.last_release, i.last_release) else i.last_release end,
    first_release = coalesce(i.first_release, excluded.first_release),
    level = excluded.level,
    culprit = coalesce(i.culprit, excluded.culprit),
    status = case when i.status = 'resolved' then 'unresolved' else i.status end,
    regressed_at = case when i.status = 'resolved' then v_now else i.regressed_at end,
    status_changed_at = case when i.status = 'resolved' then v_now else i.status_changed_at end,
    status_changed_by = case when i.status = 'resolved' then 'regression' else i.status_changed_by end
  returning * into v_issue;

  v_new := v_issue.event_count = 1;

  if v_source = 'store' then
    update public.err_issues set
      store_events = store_events + 1,
      store_first_seen = least(coalesce(store_first_seen, v_at), v_at),
      store_last_seen = greatest(coalesce(store_last_seen, v_at), v_at)
    where id = v_issue.id;
  end if;

  if coalesce(e->>'user_key', '') <> '' then
    insert into public.err_issue_users (issue_id, user_key, store) values (v_issue.id, e->>'user_key', v_source = 'store')
    on conflict do nothing;
    if found then
      update public.err_issues
         set user_count = user_count + 1,
             store_users = store_users + case when v_source = 'store' then 1 else 0 end
       where id = v_issue.id;
    elsif v_source = 'store' then
      update public.err_issue_users set store = true
       where issue_id = v_issue.id and user_key = e->>'user_key' and not store;
      if found then
        update public.err_issues set store_users = store_users + 1 where id = v_issue.id;
      end if;
    end if;
  end if;

  insert into public.err_issue_daily as d (issue_id, day, release, source, events)
  values (v_issue.id, (v_at at time zone 'UTC')::date, v_release, v_source, 1)
  on conflict (issue_id, day, release, source) do update set events = d.events + 1;

  -- Keep the first p_samples events, plus the first one from every release.
  select exists (
    select 1 from public.err_events where issue_id = v_issue.id and coalesce(release, '') = v_release
  ) into v_release_has_sample;

  if v_issue.sample_count < p_samples or not v_release_has_sample then
    insert into public.err_events (
      event_id, issue_id, occurred_at, release, dist, environment, platform, os, device, user_id, payload
    ) values (
      e->>'event_id', v_issue.id, v_at, nullif(v_release, ''), e->>'dist', e->>'environment',
      e->>'platform', e->>'os', e->>'device', e->>'user_id', coalesce(e->'payload', '{}'::jsonb)
    ) on conflict (event_id) do nothing;
    if found then
      update public.err_issues set sample_count = sample_count + 1 where id = v_issue.id;
      v_stored := true;
    end if;
  end if;

  return jsonb_build_object('status', 'ok', 'issue_id', v_issue.id, 'new_issue', v_new, 'stored', v_stored, 'source', v_source);
end;
$$;

-- Daily cleanup, as in 0123, plus the new bookkeeping tables.
create or replace function public.err_prune()
returns void
language plpgsql
as $$
begin
  delete from public.err_seen where seen_at < now() - interval '3 days';
  delete from public.err_ingest_minute where minute < now() - interval '1 day';
  delete from public.err_events ev
  where ev.occurred_at < now() - interval '60 days'
    and ev.event_id not in (
      select event_id from (
        select event_id, row_number() over (partition by issue_id order by occurred_at desc) as rn
        from public.err_events
      ) ranked where rn <= 3
    );
  update public.err_issues i
     set sample_count = (select count(*) from public.err_events ev where ev.issue_id = i.id)
   where i.sample_count <> (select count(*) from public.err_events ev where ev.issue_id = i.id);
  delete from public.err_version_users where day < current_date - 60;
  delete from public.err_alerts_sent where sent_at < now() - interval '60 days';
end;
$$;

alter table public.err_heartbeat enable row level security;
alter table public.err_version_users enable row level security;
alter table public.err_alerts_sent enable row level security;
revoke all on public.err_heartbeat from anon, authenticated;
revoke all on public.err_version_users from anon, authenticated;
revoke all on public.err_alerts_sent from anon, authenticated;
revoke all on function public.err_source_of(jsonb) from public, anon, authenticated;
revoke all on function public.err_ingest(jsonb, integer, integer) from public, anon, authenticated;
revoke all on function public.err_prune() from public, anon, authenticated;
grant execute on function public.err_source_of(jsonb) to service_role;
grant execute on function public.err_ingest(jsonb, integer, integer) to service_role;
grant execute on function public.err_prune() to service_role;

-- The watch tick reuses the capi-trial-engaged Vault secrets (same DAD host,
-- same CRON_SECRET), like capi_direct_buy_tick in 0124.
create or replace function public.err_watch_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tick_url text;
  tick_secret text;
begin
  select replace(decrypted_secret, 'capi-trial-engaged', 'error-watch') into tick_url
    from vault.decrypted_secrets where name = 'capi_trial_engaged_url';
  select decrypted_secret into tick_secret
    from vault.decrypted_secrets where name = 'capi_trial_engaged_secret';
  if tick_url is null or tick_secret is null or tick_url not like '%error-watch%' then
    return;
  end if;
  perform net.http_get(
    url := tick_url,
    headers := jsonb_build_object('Authorization', 'Bearer ' || tick_secret),
    timeout_milliseconds := 120000
  );
end;
$$;

revoke all on function public.err_watch_tick() from public, anon, authenticated;

select cron.schedule('err-watch', '*/15 * * * *', 'select public.err_watch_tick()');
