-- Errors tab, part 8: the weekly errors email.
--
-- pg_cron 'err-digest' calls /api/cron/error-digest every Monday at 14:05 UTC
-- (9:05 am Eastern in winter, 10:05 am in summer). The route builds the
-- digest (src/lib/errors/digest.ts) and emails it once per ISO week; the
-- send is recorded in err_alerts_sent (alert_id 'errors:digest').
--
-- Like err_watch_tick (0125) it reuses the capi-trial-engaged Vault secrets:
-- the same DAD host and CRON_SECRET, with the route name swapped.
-- Re-applying is safe.

create or replace function public.err_digest_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tick_url text;
  tick_secret text;
begin
  select replace(decrypted_secret, 'capi-trial-engaged', 'error-digest') into tick_url
    from vault.decrypted_secrets where name = 'capi_trial_engaged_url';
  select decrypted_secret into tick_secret
    from vault.decrypted_secrets where name = 'capi_trial_engaged_secret';
  if tick_url is null or tick_secret is null or tick_url not like '%error-digest%' then
    return;
  end if;
  perform net.http_get(
    url := tick_url,
    headers := jsonb_build_object('Authorization', 'Bearer ' || tick_secret),
    timeout_milliseconds := 120000
  );
end;
$$;

revoke all on function public.err_digest_tick() from public, anon, authenticated;

-- The digest rows must outlive a week, and err_prune keeps alerts 60 days: fine.

-- cron.schedule upserts by jobname, so re-applying this file is safe.
select cron.schedule('err-digest', '5 14 * * 1', 'select public.err_digest_tick()');
