-- Trial emails cron (lib/trial-emails/db.ts priorBuyers) filters rc_events by
-- app_user_id. With no index it read every purchase/renewal row and passed the
-- 8 s PostgREST statement timeout (57014), failing the cron Dec 1-3 2026.
-- Already created live on Dec 3; "if not exists" keeps this a no-op there.
create index if not exists rc_events_app_user_idx
  on public.rc_events (app_user_id, event_at);
