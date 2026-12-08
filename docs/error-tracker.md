# Errors tab: our own error tracker (in place of sentry.io)

The app keeps the `@sentry/react-native` SDK. Only its DSN changes, so it
sends to the DAD instead of sentry.io. The DAD accepts Sentry's envelope
protocol, groups errors into issues, and shows them on the **Errors** tab
(`?tab=errors`, admin only). New, regressed and spiking issues, and a tracker
that has gone quiet, show up in the Overview's "Needs attention".

## Switching it on

1. Vercel env (Production):
   - `ERRORS_DSN_PUBLIC_KEY`: any random 32-character hex string. It is public (it ships in the app bundle), like a Sentry DSN key.
   - `ERRORS_PROJECT_ID`: optional, default `1`. `next.config.ts` reads it at build time for the rewrite, so changing it needs a redeploy.
   - `ERRORS_CAP_PER_MINUTE`: optional, default 300.
   - `ERRORS_UPLOAD_TOKEN`: a random string (16+ characters) for the source-map upload, so the app's build never holds the DAD's master secret.
2. Migration `0123_error_tracker.sql` creates the tables, the `error-sourcemaps` bucket and the `err-prune` pg_cron job. It was applied to DreamMe Internal on 2026-11-22.
3. In the app (`app/_layout.tsx`), set the DSN to
   `https://<ERRORS_DSN_PUBLIC_KEY>@<dad host>/<ERRORS_PROJECT_ID>`.
   Also turn off what the DAD drops: `tracesSampleRate: 0`, `profilesSampleRate: 0`, no `mobileReplayIntegration`, replay rates 0.
   The DSN host can only change with an app release, so pick it once (a `dreamme.life` subdomain survives a move off Vercel).
4. Source maps (readable JavaScript stacks): after each `npx expo export` (EAS Update) and each native build, run
   `DAD_URL=… ERRORS_UPLOAD_TOKEN=… node scripts/upload-error-sourcemaps.mjs <dir> [--release R --dist D]`.
   Keep the token in an EAS secret, not in the app repo.

## How it works

- **Ingest:** `POST /api/<project>/envelope/` is rewritten to `/api/errors/envelope` (`src/lib/errors/ingest.ts`).
  - It handles gzip/deflate/br bodies, `length`-prefixed and newline items (attachments included), and the key from the `sentry_key` query, the `X-Sentry-Auth` header or the envelope's `dsn`.
  - Only `event` items are stored. Everything else is acknowledged and dropped.
  - Every response carries `X-Sentry-Rate-Limits: 86400:transaction;span;profile;…;replay;session;attachment;…`, so the SDK stops sending those for a day. Checked with the real `@sentry/core` 10.30 client: after one response it dropped the next transaction itself.
  - It never answers 5xx, because SDKs resend cached envelopes after server errors. A database failure answers 429 with `Retry-After: 300`. Over `ERRORS_CAP_PER_MINUTE` it answers 429 with `Retry-After: 60`, and that event is accepted when retried.
- **Grouping** (`src/lib/errors/event.ts`, `GROUPING_VERSION` 1, stored on each issue):
  - An SDK `fingerprint` wins.
  - Otherwise: exception type + message with digits, hex, UUIDs, paths, emails and URL query strings normalized.
  - Native events (`cocoa`, `java`, `native`) add the newest frame from the app bundle (React.framework counts, because it ships inside `DreamMe.app`). Messages like "App hanging for at least 2000 ms" would otherwise merge every hang. The very top frame is not used: it is whatever system call was running when the hang was sampled. This reproduces Sentry's split of the real DREAMME-E / -W / -1Y hangs.
  - JS frames are left out on purpose: Hermes production frames are minified.
- **Scrubbing** is an allowlist. Dropped: emails, IPs, cookies, request bodies, `extra`, local variables, breadcrumb URL query strings. Kept: the app user id (a UUID), so an issue can be tied to a support thread. Users are counted by a hash of the user id, or of the device hash for signed-out users.
- **Storage** (all service-role only, RLS on; `err_ingest()` is not executable by `anon`):
  - `err_issues`
  - `err_events`: up to 15 samples per issue, plus the first from each release, kept 60 days.
  - `err_issue_daily`
  - `err_issue_users`
  - `err_seen`: dedupe by event id, 3 days.
  - `err_ingest_minute`
  - `err_sourcemaps`
  - A resolved issue that gets a new event goes back to unresolved with `regressed_at` set.
- **Symbolication** (`src/lib/errors/symbolicate.ts`):
  - It runs when someone opens an event, not at ingest. The result is saved on `err_events.symbolicated`, and the issue's minified culprit is replaced with the resolved function.
  - The map is found by the event's `debug_meta` sourcemap debug id. Sentry's Metro plugin writes `debugId` into the map, and `copy-debugid.js` copies it into the Hermes map on native builds. Without one, release + dist + bundle name is used.
  - Maps are uploaded gzipped through a signed storage URL, because Vercel caps request bodies at 4.5 MB.

## Proven on real devices (2026-12-01)

- **Real builds send to it.** Before release it was tested with the real `@sentry/core` 10.30 client, `sentry-cli send-event` and hand-built sentry-cocoa envelopes. Since app 1.6.0 (DSN pointed here) shipped, it has had reports from the iOS simulator, iOS and Android test builds (JavaScript, `cocoa` and `native` events) and a store phone, each tagged with the right source.
- **First store-phone report:** a `WatchdogTermination` (iOS killed the app, probably for memory) on an `iPhone10,3` (iPhone X), iOS 16.7, `com.dreamme.app@1.6.0+1.0.94`, at 20:44 UTC. It arrived as a `cocoa` event, was grouped, counted as a crash, and shows its breadcrumbs (the paywall had just loaded its `.heic` images).
- **First server issue:** a Supabase statement timeout (`57014`) from a DAD route, emailed as a new server error at 22:15 UTC.
- **Reach is still small.** Only 1.6.0+ reports here. On 2026-12-01 Mixpanel had 53 people on 1.6.0 against about 2,400 on 1.5.9, so the tab sees roughly 2% of users until 1.6.0 spreads.

## Not proven yet

- **Android store builds:** an Android test build has sent here (a native `SIGABRT`), but no Android store phone has yet.
- **Hermes column semantics:** frames are resolved as line, column-1 into the uploaded map, the same as Sentry's generic JS path. Checked against a synthetic map only. Confirm on the first real event with an uploaded map.
- **Native iOS crashes are not symbolicated** (no dSYM handling). Function names on native frames are whatever the device resolves itself; Sentry's copies were symbolicated server-side, so a device may send fewer names, and grouping then falls back to the image name. Use Xcode Organizer for the readable native stack.
- **Plain Resolve bounces on any new event.** Old app versions keep sending, so resolving a bug that still fires on old versions brings it straight back ("came back" alert). Use "Resolve in next version" for that (migration 0127, below). An OTA fix keeps the same release string, so it can only be handled with the plain Resolve.
- **Old app versions keep reporting to sentry.io.** Only versions with the new DSN appear here.

## Error watch: is reporting working? (migration 0125, Dec 2026)

Simulator and dev-build events used to make the tab say "Receiving", which hid a real silence from store phones, and every alert lived on the Overview only. Now:

- **Every event has a source**, worked out in SQL (`err_source_of`) from the scrubbed payload: `store` (release build on a real phone), `prerelease` (debug / TestFlight / ad hoc / enterprise build, or `environment: development`), `simulator` (`contexts.device.simulator` or `build_type: simulator`), `canary` (the self-test, `environment: dad-canary`). `err_issue_daily` has a `source` column; `err_issues` has `store_events`, `store_users`, `store_first_seen`, `store_last_seen`; `err_heartbeat` keeps the newest event per source.
- **Self-test:** every 15 minutes `/api/cron/error-watch` posts one event to `/api/<project>/envelope/` with the app's public key (the same URL and key the app uses) and checks `err_heartbeat` recorded it. The canary stops in `err_ingest` and never becomes an issue. Failing for 40+ minutes is a critical alert. It can't catch the whole DAD being down (the watch runs inside it); `/api/health` plus an outside checker covers that (below).
- **Silence:** Mixpanel `app_session_started` users per `app_version` (every 3 h into `err_version_users`) tell how many people run a reporting build (1.6.0+). Expected reports = users x 0.01 a day (Sentry's Oct-Nov rate, rounded down) over the time since the last store report (max 48 h). 5+ expected and none came = warning, 15+ = critical.
- **Alerts** (`errorUrgents` in `src/lib/errors/view.ts`) count store phones only: new issue (3+ store users or 10+ events in 24 h), came back, spiking, silence, self-test. A new issue seen on a test build on a real phone shows on the Overview as "New in a test build" and is never emailed.
- **Email:** only urgent alerts are emailed (see "Urgency grades" below), each once (id + fingerprint, `err_alerts_sent`), to dan@ via `sendOperationalAlert` ("[dash] Errors: ..."). A failed send isn't recorded, so the next run retries. Until 2026-12-02 every alert was emailed.
- **Overview:** the alerts join "Needs attention"; Pipeline health gets "Error tracker self-test" and "App error reports" rows (with yesterday's store reports and users on 1.6.0+). Those rows never raise the generic "isn't running" alert.
- **Errors tab:** issues never seen on a store phone are labelled "Test builds only". The tab's own "Receiving" line still counts every source.
- **Schedule:** pg_cron `err-watch` (`*/15 * * * *`) calls `err_watch_tick()`, which reuses the `capi_trial_engaged_url` / `_secret` Vault secrets with the route name swapped. `GET /api/cron/error-watch?dry=1` (cron secret) runs everything but the email.

## Sentry-style additions (migrations 0126+, Dec 2026)

### Crash-free users per version (0126)

Sentry's "release health" needs sessions, and the app keeps them off on purpose (`enableAutoSessionTracking: false`). So it is counted from what we have:

- **Crashed** = distinct store-phone users with a crash event that day on that version. `err_ingest` writes one row per person per day per version into `err_crash_users`; the dashboard reads the view `err_crash_daily`.
- **Everyone** = Mixpanel `app_session_started` users that day on that version (`err_version_users`, refreshed every 3 h by the error watch).
- **Crash-free** = 1 - crashed / everyone. Both sides use the Eastern day (Mixpanel's), and a multi-day figure is per user-day, not distinct people over the period (Mixpanel gives daily uniques only).
- **What counts as a crash** (`isCrashEvent` in `event.ts`) is the rule the Sentry SDKs use to mark a session crashed (`_updateSessionFromEvent` in @sentry/core, `SentryHub` in sentry-cocoa): any exception with `mechanism.handled === false`, or level `fatal` when the event has no exception. App hangs and ANRs are left out, because Sentry ends those sessions as "abnormal", not "crashed". A watchdog termination (iOS killed the app, usually for memory; mechanism `watchdog_termination`) counts, as in Sentry: sentry-cocoa ends that session as crashed. React Native's unhandled promise rejections arrive `handled: true` and are not crashes.
- **Only 1.6.0+ is listed.** Older versions report to sentry.io, so here they would read 100%. They are never used as the baseline for a comparison.
- **Errors tab:** "Crash-free users by version" (7 days, newest version first, share of users, crashed people per day on one scale). A version with under 200 user-days is shown with "too few people to judge".
- **Alerts** (`crashFreeUrgents`, through the same email + Overview path), judged on yesterday plus today so far, only with 200+ user-days and 5+ people crashed: under 99% crash-free is a warning (Play's bad-behaviour line is 1.09% of daily users), under 97% with 10+ crashed is critical, and the newest version crashing at least twice as often as the one before it (and half a point worse) is a warning.
- **No alert on stale user counts.** Crash users count in real time, Mixpanel users are refreshed every 3 h. If that refresh stops, the denominator freezes low and a healthy version would look like it is crashing, so crash-free alerts are paused when Mixpanel was last read over 6 hours ago. The pause is never silent: see "Stale user counts" below.
- Not split by iOS / Android: Mixpanel users per version are not fetched per platform yet. `err_crash_users.platform` is stored for when they are.

### Resolve in next version, snooze, ignore until more users (0127)

- **Resolve** (as before): reopens on any new event, with `regressed_at` set.
- **Resolve in next version:** stores the newest app version known at that moment (`resolved_in_version`, and `resolved_version_key` as four integers). The issue only reopens from a version that is newer by number (1.10.0 > 1.9.0), so reports from old versions stay quiet. This is Sentry's "resolved in next release" with semver ordering. "Newest known" is the highest of Mixpanel's versions with users this week, the newest store/test release that reported, and the issue's own last release.
  - An event with no readable version reopens the issue, so nothing stays hidden by accident.
  - A test build of a newer version reopens it too: the fix isn't in that build.
  - Not offered on server issues (no app version).
- **Snooze N days** (`snooze_until`): status `ignored`; the first event after that time reopens it. With no new event it stays ignored and the drawer says "Snooze over, reopens on the next report".
- **Until N more users hit it** (`snooze_until_users` = users now + N): reopens when `user_count` reaches it. Not offered on server issues (no users).
- **Ignore for good:** as before.
- A snooze that ends sets `regressed_at` and `status_changed_by = 'snooze ended'`, so it shows as "Came back" and alerts as "Back after a snooze".
- Every status change clears the fields of the other kinds (`statusPatch` in `view.ts`). The version key is built in TS (`versionKey` in `event.ts`) and compared in SQL as `integer[]`.
- The issue list falls back to the 0125 column set when the new columns are missing, so the tab works whichever of Vercel and db-migrate finishes first.

### Server errors: the DAD reports its own failures (0128)

- `src/lib/errors/server-report.ts`:
  - `withErrorReport(route, handler)` wraps a route handler. A thrown error or a 5xx answer is reported, then passed on unchanged. All 41 cron routes use it (`export const GET = withErrorReport("/api/cron/<name>", handleGET)`); `error-watch` is left out on purpose.
  - `src/instrumentation.ts` (`onRequestError`) reports anything else a route, page or server action throws. The import of the reporter must stay inside `if (process.env.NEXT_RUNTIME === "nodejs") { ... }`: the file is also compiled for the edge runtime, and an early `return` instead of that block breaks `next build` ("Reading from node:crypto is not handled").
- Events are Sentry-shaped (`platform: "node"`, release `dad@<commit>`, tags `runtime`, `route`, `kind`, `status`) and go straight to `err_ingest` with `server: true`. The public envelope route never sets that field, so nobody holding the app's public key can pose as the server.
- **Source `server`** = `server: true` and `environment: production`. A preview or local run counts as `prerelease`. Reporting is off outside production anyway, unless `ERRORS_SERVER_REPORT=1` (and `=0` turns it off in production).
- **Grouping:** fingerprint `dad-server | route | error type | normalized message`. Without the explicit fingerprint a server "TypeError: fetch failed" would merge into the app's JavaScript issue, because `summarize` groups `node` with `javascript`. A 5xx answer is titled `HTTP 500: <the answer's error text>`.
- **Throttle (per server instance):** the same failure once a minute, 20 reports a minute in all. The tracker's own routes (`/api/errors*`, the envelope, `error-watch`, `error-digest`, `/api/health`) never report, so a failing tracker can't report into itself.
- **Alert slots:** new app issues and new server issues are capped separately (three each, the worst app issue first), and app issues go first among "came back" and "spiking", so several failing crons can't crowd out an app crash.
- **First day after this ships:** a cron that already answers 5xx in production today (a missing key, a vendor that is down) becomes a "New server error", once per cron, in one email per 15-minute run. That is the point, but expect a few. Resolve or "Ignore for good" each.
- **Counts as production.** Server events add to the issue's `store_events` / `store_first_seen` / `store_last_seen` (read `store_*` as "production"), so the same alerts cover them. A new server issue shows on the Overview after one event (no users to count); an app issue still needs 3 users or 10 events. Neither is emailed unless it grades Urgent.
- **Errors tab:** a "Server" filter, the culprit is the route, Users shows a dash. "Resolve in next version" and "until N more users" are not offered.
- **Not covered:** a cron that answers 200 with `{ ok: false }`, a function that is killed at its time limit, and Supabase edge functions (follow-up).

### Per-issue breakdown by app version, OS and device (0129)

- `err_events` keeps 15 samples per issue, so "which devices does this hit" could not be answered from it. `err_issue_tags(issue_id, key, value, events)` counts every event under `release`, `os` ("iOS 26.1") and `device` (the model, "iPhone17,2"), for every source, like `event_count`.
- The migration fills `release` in exactly from `err_issue_daily` for issues that have no release rows yet. OS and device start counting from the migration on.
- The issue drawer shows "Where it happens": the top five of each as bars with their share of events, the rest folded into "N more" (`tagBreakdown` in `view.ts`, `TagBars.tsx`). It replaces the old per-version line under the 30-day chart, which is kept only as the fallback before the migration.
- A server issue shows one column, "Deploy" (the commit).

### A user's errors in the Support Inbox (0130)

- When a support thread maps to an app user (`user_context.appUserId` / `resolved_app_user_id`), the right rail shows an "App errors" card: the issues that user hit, most recent first, five shown, each linking to `?tab=errors&issue=<id>` (the Errors tab opens that issue's drawer).
- The lookup is by hash. `err_issue_users.user_key` is `sha256("u:" + app user id)` cut to 32 characters (`userKeyFor` in `event.ts`), so the id itself is never stored there or sent to the database. `err_events.user_id` could not be used: it only exists on the 15 stored samples.
- Migration 0130 adds `last_seen` and `events` to `err_issue_users` (when this user last hit the issue, and how often) and an index on `user_key`. Before it, the card shows the first time only.
- `GET /api/errors/user/<app user id>` is admin only. For a viewer, or when the lookup fails, the card is simply not shown.
- Signed-out reports are counted under a device hash and can't be tied to an account. Ignored issues are left out.
- Only app 1.6.0+ reports here, so "None recorded" does not clear an older version.

### Weekly digest email (0131)

- Every Monday at 14:05 UTC (9:05 am Eastern in winter) pg_cron `err-digest` calls `err_digest_tick()`, which calls `/api/cron/error-digest` the same way `err_watch_tick` calls the watch (the `capi_trial_engaged_url` / `_secret` Vault secrets with the route name swapped).
- The email (`buildErrorDigest` in `src/lib/errors/digest.ts`, sent with `sendOperationalAlert`, subject `[dash] Errors this week: ...`):
  - reports this week against the week before, new issues, issues that came back;
  - crash-free users per reporting version (7 days, and since yesterday);
  - the five biggest issues of the week;
  - new this week, came back, and the dashboard server's failing routes and crons;
  - whether reporting works (self-test, store reports yesterday, silence).
- Production only (store phones and the server), like the alerts. Ignored issues and test-build-only issues are left out.
- Sent once per ISO week: the send is recorded in `err_alerts_sent` as `errors:digest` + `2026-W50`, after the mail went out, so a failed send is retried by the next call.
- `GET /api/cron/error-digest?dry=1` (cron secret) returns the subject and text without sending or recording. `?force=1` sends again in the same week.

### Outside uptime check: `/api/health`

The error watch runs inside the DAD, so it can't see the DAD being down, and nothing watches the watch. `GET /api/health` (also `HEAD`) is public, needs no secret, and is meant for an outside uptime service:

| Answer | Meaning |
|---|---|
| no answer, or a 5xx from Vercel | the DAD is down |
| `503 {"ok":false,"db":"down"}` | the DAD is up but can't reach its database |
| `503 {"ok":false,"watch":"stale"}` | the 15-minute error watch hasn't got its self-test through for 40+ minutes (pg_cron stopped, the ingest route broke, or the cron secret changed) |
| `503 {"ok":false,"watch":"never"}` | the self-test has never run on this database |
| `200 {"ok":true,"db":"ok","watch":"ok"}` | all good |

- It reads one row (`err_heartbeat`, source `canary`) and caches the answer 30 seconds per server instance. It returns the two states, the self-test's age in minutes and a timestamp, nothing else.
- **Outside checker (set up 2026-12-01):** Sentry uptime monitor `11127288`, "DAD health (dashboard, database, error watch)", in the old sentry.io org `dreamme-2q`, project `dreamme`. It fetches `https://dreamme-admin-dash.vercel.app/api/health` every 5 minutes with a 15 s timeout and marks the DAD down after 2 failed checks in a row (one deploy can blip). Whether its checks arrive, and who its alert emails, was not confirmed on the day; look at the monitor page.

### Still open after this pass

- **Source maps:** the DAD side works; the app's EAS build and `eas update` don't upload yet (handoff to David, 2026-12-01).
- **Supabase edge functions** don't report into the tracker.
- **Crash-free by platform** (iOS / Android) needs Mixpanel users per version per platform.
- **Real-data check:** everything above was tested with unit tests, with each migration run on live inside a rolled-back transaction, and with the UI driven in a browser on fixture data. The first week of real 1.6.0+ traffic should be read against it: crash-free numbers and the first Monday digest. The first server issue arrived and was emailed on 2026-12-01, and the screens were checked on live the same day.

### Stale user counts (0132)

Crash-free users and the "no reports from store phones" check both divide by Mixpanel users per app version (`err_version_users`, refreshed every 3 h by the watch). On 2026-12-01 the DAD's Mixpanel service account started getting 403 on queries, the refresh failed every run, and both checks kept running on a frozen count without a word. Now:

- **Stale** = Mixpanel was read at some point, but not in the last 6 hours (`VERSION_USERS_STALE_HOURS`, two missed refreshes). The time is the newest `fetched_at` over all rows, not only the 7-day window, so a long outage still reads as stale. Never read at all is not "stale"; that stays "users on the new version not counted yet".
- **What is paused while stale:** crash-free alerts and the silence check (`computeHealth` leaves `silence` null). Alerts that count events only (new issue, came back, spiking, self-test, server errors) are not affected.
- **What says so:**
  - an alert `errors:users-stale` (warning) on the Overview and by email, once per outage (its fingerprint is the time of the last good read), quoting the last error;
  - the Overview's "App error reports" row goes late and its note starts with "user counts stale (Mixpanel last read 7h ago): the no-reports check is paused";
  - the Errors tab's crash-free panel says the numbers are out of date, since when, and the last error;
  - the Monday digest has a "User counts: STALE" line.
- **The real error is kept.** `refreshVersionUsers` already threw Mixpanel's own text ("Mixpanel 403: ..."), but it only went into the cron's JSON answer. The watch now writes each attempt's outcome to `err_watch_state` (key `version_users_refresh`, value `{ ok, error, at }`); a later success clears the error. Before migration 0132 the warning still works, without the error text.
- **Fixing the cause is not in the code:** the service account (`MIXPANEL_SERVICE_ACCOUNT_USER`) needs query/read access to the Mixpanel project again. Once a refresh succeeds the alert clears by itself on the next 15-minute run.

### Urgency grades, and email only when it is urgent (0133)

Dan, 2026-12-02: "please only email for me if it's actually urgent and add a grade of urgency to each of the errors so i know what needs taking care of urgently". The night before, five failing crons had each sent a "New server error" email, and he had said of a one-user crash: "we cant fix all these errors for just one or two people".

Every issue gets one grade and a one-line reason (`src/lib/errors/urgency.ts`, pure, thresholds in `URGENT` and `SOON`):

| Grade | Means | An app issue gets it when | A server issue gets it when |
|---|---|---|---|
| **Urgent** | fix now | a crash hit 10+ people in 24 hours, or 1%+ of that version's daily users (at least 3 people, and the version has 100+ people a day). An error that is not a crash needs 50+ people in 24 hours, or 5% of the version with 10+ | a route users or money depend on failed 3+ times since yesterday and is still failing (last failure within 2 hours); or any route failed 12+ times since yesterday, is still failing, and has been for 6+ hours |
| **Soon** | this week | 3+ people in 7 days, or spiking, or it came back after a resolve | 3+ failures in 7 days, or spiking, or it came back |
| **Later** | roadmap | 1 or 2 people in 7 days, or nobody lately | 1 or 2 failures in 7 days |
| **None** | nothing to do | test builds only, resolved, ignored or snoozed | a preview or local run |

- **"People" are recent, store phones only.** `err_issues.store_users` is everyone who ever hit an issue, so migration 0133 adds the view `err_issue_reach` (people whose last hit was in the last 24 hours / 7 days, from `err_issue_users.last_seen`). Before the migration the grader falls back to the all-time count while the issue is still happening, and the reason says "so far" instead of "in 24h".
- **Share of a version** = people in 24 hours over Mixpanel's people a day on the issue's newest version. It is left out when the version has under 100 people a day (8 people on 1.6.0 must not make 1 crash "12%") and while user counts are stale.
- **Routes users or money depend on** (`CRITICAL_SERVER_ROUTES`): the trial emails and pings crons, the ad signal senders (`capi-*`, `attr-*`, `drain-tiktok-events`), `support-poll`, `sync-revenuecat`, `/api/attr/*`, `/api/support/*`, and the public `/l` and `/i` pages. Everything else is the dashboard's own bookkeeping.
- **Where it shows:** an Urgency column on the Errors tab (the one filled badge in the list, Urgent solid red), the reason under the title, sorted Urgent first by default, an "Any urgency" filter, the counts in the first stat tile, the badge and reason at the top of the drawer, and the Monday digest (issues grouped Urgent / Soon / Later, each with its reason).
- **What emails** (`emailable` in `view.ts`), each once:
  - an issue graded Urgent (alert `errors:urgent:<id>`, in place of its new / came back / spiking lines; it emails at the moment the grade reaches Urgent, and again only if it is resolved and comes back);
  - the tracker not accepting reports (self-test failing);
  - store phones gone silent at the critical level;
  - a version under 99% crash-free.
- **What no longer emails:** new issues, came back, spiking, server errors that are not Urgent, the stale-user-counts warning, a version that is only "worse than the one before". They stay on the Overview, the Errors tab and in the digest.
- **The DAD itself being down** can't be emailed from inside the DAD; that is the outside uptime monitor's job.
- A status change in the drawer reloads the list, because the grade depends on the status.

### Release canary: is a new version behaving? (0135)

A build that freezes after a log throws no error, so the watch also compares behaviour. Hourly, from Mixpanel: of the people who logged a meal on a version since yesterday (Eastern), how many logged another within 45 seconds. Rules in `src/lib/errors/canary.ts`.

- **Judged:** a version in its first 7 days, once 15 people have logged a meal on it, against the newest earlier version on that platform with 60+ logger-days in the last 9 days.
- **Alerts** when the share is under half the earlier one's and unlikely by chance. If nobody logged again: 1 in 20 (critical 1 in 100). If anybody did: 1 in 100 (critical 1 in 1,000).
- **Why two limits (2026-12-08):** the first email was a false alarm, iOS 1.6.1 at 1 of 16, healthy and 11 of 63 five hours later. The real freeze (Android 1.6.0, Dec 2) was 0 of 16 and still fires at the same hour. Simulated, looking after every 2 new people: a healthy release raises a false alarm about 3-4% of the time, down from about 10%; a full freeze is still caught at 15-16 people. A build where about 5% still get through takes about 22 people instead of 16.
- **Not compared over the same hours, on purpose.** On Dec 8 the same-day share on 1.6.0 was higher than its 9-day one, so the false alarm would still have fired. On Android the old version empties out within a day, which would have left the real freeze with nothing to compare against.
