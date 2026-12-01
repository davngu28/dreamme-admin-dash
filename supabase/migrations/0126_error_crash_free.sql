-- Errors tab, part 3: crash-free users per app version (Sentry's "release health").
--
-- The app keeps Sentry sessions off, so this is counted from what we have:
--   crashed  = distinct store-phone users with a crash event that day on that
--              version (err_crash_users, written by err_ingest);
--   everyone = Mixpanel users that day on that version (err_version_users,
--              refreshed every 3 h by the error watch, migration 0125).
-- crash-free = 1 - crashed / everyone. Both sides use the Eastern day.
--
-- What counts as a crash is decided in src/lib/errors/event.ts (isCrashEvent,
-- the Sentry SDKs' session rule) and arrives as e->>'crash'; the app version
-- ("1.6.0") arrives as e->>'version'. Events from code deployed before this
-- migration carry neither, and are simply not counted.
--
-- See src/lib/errors/view.ts (crashFreeByVersion) and docs/error-tracker.md.
-- Re-applying is safe.

create table if not exists public.err_crash_users (
  day date not null,
  version text not null,
  user_key text not null,
  platform text,
  first_at timestamptz not null default now(),
  primary key (day, version, user_key)
);

comment on table public.err_crash_users is
  'DAD Errors tab: store-phone users who crashed, per Eastern day per app version (for crash-free %). Service-role only.';

-- Counts per day and version, so the dashboard reads a few rows, not every user.
create or replace view public.err_crash_daily
with (security_invoker = true) as
  select day, version, count(*)::integer as users
    from public.err_crash_users
   group by day, version;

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

  -- Crash-free users per version: one row per person per Eastern day per app
  -- version, store phones only. `crash` and `version` come from event.ts.
  if v_source = 'store' and coalesce((e->>'crash')::boolean, false)
     and coalesce(e->>'version', '') <> '' and coalesce(e->>'user_key', '') <> '' then
    insert into public.err_crash_users (day, version, user_key, platform)
    values ((v_at at time zone 'America/New_York')::date, e->>'version', e->>'user_key', e->>'platform')
    on conflict do nothing;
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

-- Daily cleanup, as in 0125, plus crash users.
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
  delete from public.err_crash_users where day < current_date - 60;
  delete from public.err_alerts_sent where sent_at < now() - interval '60 days';
end;
$$;

alter table public.err_crash_users enable row level security;
revoke all on public.err_crash_users from anon, authenticated;
revoke all on public.err_crash_daily from anon, authenticated;
grant select on public.err_crash_daily to service_role;
revoke all on function public.err_ingest(jsonb, integer, integer) from public, anon, authenticated;
revoke all on function public.err_prune() from public, anon, authenticated;
grant execute on function public.err_ingest(jsonb, integer, integer) to service_role;
grant execute on function public.err_prune() to service_role;
