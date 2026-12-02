-- Errors tab, part 10: how many people an issue hit lately, for its urgency grade.
--
-- Every issue gets a grade (Urgent / Soon / Later / None, src/lib/errors/urgency.ts)
-- and only Urgent emails Dan. The grade asks "how many people in the last 24
-- hours, and this week", which err_issues can't answer: store_users is
-- everyone who ever hit it. err_issue_users has one row per person per issue
-- with when they last hit it (last_seen, migration 0130), so this view counts
-- the recent ones. Store phones only.
--
--   users_24h  people whose last hit was in the last 24 hours
--   users_7d   ... in the last 7 days
--
-- Issues with nobody in 7 days have no row (read as 0). Re-applying is safe.

create index if not exists err_issue_users_last_seen_idx on public.err_issue_users (last_seen);

create or replace view public.err_issue_reach
with (security_invoker = true) as
  select issue_id,
         (count(*) filter (where coalesce(last_seen, first_seen) >= now() - interval '24 hours'))::integer as users_24h,
         count(*)::integer as users_7d
    from public.err_issue_users
   where store
     and coalesce(last_seen, first_seen) >= now() - interval '7 days'
   group by issue_id;

revoke all on public.err_issue_reach from anon, authenticated;
grant select on public.err_issue_reach to service_role;
