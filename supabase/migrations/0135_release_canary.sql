-- Release safety: usage canary per platform and version, and crash-free split by platform.
--
-- Android 1.6.0 (Dec 2 2026) froze after the first log and threw no error, so
-- the Errors tab saw nothing. What did change within hours was behaviour: of
-- its users who logged a meal, none logged a second one within 45 seconds,
-- against about 1 in 6 on the Android version before it.
--
-- 1. release_canary_daily: per Eastern day, platform and app version, how many
--    people logged, how many logged twice within 45 s, and sessions. Filled
--    hourly by the error watch from Mixpanel (src/lib/errors/canary.ts).
-- 2. err_version_platform_users: Mixpanel users per day, version AND platform
--    (err_version_users has no platform and is left as it is).
-- 3. err_crash_users.os ('ios' | 'android'): err_crash_users.platform holds the
--    SDK that reported (javascript, cocoa, java, native), which says nothing
--    about the phone for a JS crash. err_ingest now also stores the OS family,
--    read from the event's OS name. Rows from before this migration keep
--    os = null and are counted only in the all-platforms number.
--    err_ingest is the 0130 function with that one insert changed.
--
-- Re-applying is safe.

create table if not exists public.release_canary_daily (
  day date not null,
  platform text not null,
  version text not null,
  loggers integer not null default 0,
  relog integer not null default 0,
  meal_loggers integer not null default 0,
  meal_relog integer not null default 0,
  session_users integer not null default 0,
  sessions integer not null default 0,
  fetched_at timestamptz not null default now(),
  primary key (day, platform, version)
);

comment on table public.release_canary_daily is
  'DAD release canary: per Eastern day, platform and app version, people who logged, people who logged twice within 45 s, and sessions (Mixpanel, hourly). Service-role only.';

alter table public.release_canary_daily enable row level security;
revoke all on public.release_canary_daily from anon, authenticated;

create table if not exists public.err_version_platform_users (
  day date not null,
  version text not null,
  platform text not null,
  users integer not null default 0,
  fetched_at timestamptz not null default now(),
  primary key (day, version, platform)
);

comment on table public.err_version_platform_users is
  'DAD Errors tab: Mixpanel users per Eastern day, app version and platform (crash-free by platform). Service-role only.';

alter table public.err_version_platform_users enable row level security;
revoke all on public.err_version_platform_users from anon, authenticated;

alter table public.err_crash_users add column if not exists os text;

create or replace function public.err_os_family(os text)
returns text
language sql
immutable
as $$
  select case
    when lower(coalesce(os, '')) like 'android%' then 'android'
    when lower(coalesce(os, '')) like 'ios%' or lower(coalesce(os, '')) like 'ipados%' then 'ios'
    else null
  end;
$$;

create or replace view public.err_crash_daily_os
with (security_invoker = true) as
  select day, version, os, count(*)::integer as users
    from public.err_crash_users
   where os is not null
   group by day, version, os;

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
  v_key integer[];
  v_users integer;
begin
  -- The app version as comparable numbers ([1,6,0,0]), built in event.ts.
  if jsonb_typeof(e->'version_key') = 'array' then
    select array_agg(x::integer order by ord) into v_key
      from jsonb_array_elements_text(e->'version_key') with ordinality as t(x, ord);
  end if;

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
    culprit = coalesce(i.culprit, excluded.culprit)
  returning * into v_issue;

  v_new := v_issue.event_count = 1;
  v_users := v_issue.user_count;

  -- A resolved issue comes back on a new event. "Resolved in next version"
  -- (resolved_version_key set) only comes back from a version newer than the
  -- one current when it was resolved; an event with no readable version
  -- reopens it, so nothing stays hidden by accident.
  if v_issue.status = 'resolved'
     and (v_issue.resolved_version_key is null or v_key is null or v_key > v_issue.resolved_version_key) then
    update public.err_issues
       set status = 'unresolved', regressed_at = v_now, status_changed_at = v_now, status_changed_by = 'regression',
           resolved_in_version = null, resolved_version_key = null
     where id = v_issue.id;
  end if;

  -- store_* means production: store phones, and since 0128 the DAD's own server.
  if v_source in ('store', 'server') then
    update public.err_issues set
      store_events = store_events + 1,
      store_first_seen = least(coalesce(store_first_seen, v_at), v_at),
      store_last_seen = greatest(coalesce(store_last_seen, v_at), v_at)
    where id = v_issue.id;
  end if;

  -- Crash-free users per version: one row per person per Eastern day per app
  -- version, store phones only. `crash` and `version` come from event.ts.
  if v_source = 'store' and coalesce((e->>'crash')::boolean, false)
     and coalesce(e->>'version', '') <> '' and coalesce(e->>'user_key', '') <> '' then
    insert into public.err_crash_users (day, version, user_key, platform, os)
    values ((v_at at time zone 'America/New_York')::date, e->>'version', e->>'user_key', e->>'platform', public.err_os_family(e->>'os'))
    on conflict do nothing;
  end if;

  if coalesce(e->>'user_key', '') <> '' then
    insert into public.err_issue_users (issue_id, user_key, store, last_seen, events)
    values (v_issue.id, e->>'user_key', v_source = 'store', v_at, 1)
    on conflict do nothing;
    if found then
      v_users := v_users + 1;
      update public.err_issues
         set user_count = user_count + 1,
             store_users = store_users + case when v_source = 'store' then 1 else 0 end
       where id = v_issue.id;
    else
      if v_source = 'store' then
        update public.err_issue_users set store = true
         where issue_id = v_issue.id and user_key = e->>'user_key' and not store;
        if found then
          update public.err_issues set store_users = store_users + 1 where id = v_issue.id;
        end if;
      end if;
      -- Seen before: count it and move the user's last_seen (Support Inbox).
      update public.err_issue_users
         set last_seen = greatest(coalesce(last_seen, first_seen), v_at), events = events + 1
       where issue_id = v_issue.id and user_key = e->>'user_key';
    end if;
  end if;

  -- A snooze ends on the first event after its date, or once enough more
  -- people have hit the issue. It then counts as "came back".
  if v_issue.status = 'ignored'
     and ((v_issue.snooze_until is not null and v_now >= v_issue.snooze_until)
       or (v_issue.snooze_until_users is not null and v_users >= v_issue.snooze_until_users)) then
    update public.err_issues
       set status = 'unresolved', regressed_at = v_now, status_changed_at = v_now, status_changed_by = 'snooze ended',
           snooze_until = null, snooze_until_users = null
     where id = v_issue.id;
  end if;

  -- Where it happens: events per app release, OS and device model, per issue.
  insert into public.err_issue_tags as t (issue_id, key, value, events)
  select v_issue.id, x.key, left(x.value, 160), 1
    from (values ('release', nullif(v_release, '')), ('os', e->>'os'), ('device', e->>'device')) as x(key, value)
   where x.value is not null and x.value <> ''
  on conflict (issue_id, key, value) do update set events = t.events + 1;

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

revoke all on public.err_crash_daily_os from anon, authenticated;
grant select on public.err_crash_daily_os to service_role;
revoke all on function public.err_os_family(text) from public, anon, authenticated;
grant execute on function public.err_os_family(text) to service_role;
revoke all on function public.err_ingest(jsonb, integer, integer) from public, anon, authenticated;
grant execute on function public.err_ingest(jsonb, integer, integer) to service_role;
