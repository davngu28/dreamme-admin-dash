/**
 * Server-only: the release canary's Mixpanel read and its table
 * (release_canary_daily, migration 0135). Rules are pure, in ./canary.ts.
 *
 * The error watch calls refreshCanary on every run (every 15 minutes); it
 * reads Mixpanel at most once an hour, for yesterday and today, and replaces
 * those two days' rows. The first run (or a gap) reads CANARY_DAYS days so the
 * earlier version has a baseline.
 */
import { MissingTableError, sbGet, sbUpsert } from "@/lib/revenue-plan/db";
import { jql, mixpanelConfigured } from "@/lib/vendors/mixpanel";
import { easternDateOffset, easternWindow } from "@/lib/socialViews";
import { loadWatchState, saveWatchState } from "./store";
import {
  aggregateCanary,
  CANARY_DAYS,
  CANARY_REFRESH_MINUTES,
  LOG_EVENTS,
  MEAL_EVENT,
  SESSION_EVENT,
  type CanaryDaily,
  type CanaryRefresh,
  type CanaryUserRow,
} from "./canary";

const REFRESH_KEY = "canary_refresh";
const COLS = "day,platform,version,loggers,relog,meal_loggers,meal_relog,session_users,sessions,fetched_at";

/**
 * One row per person, platform and app version: when they logged and when
 * their sessions started (UTC ms). Days and the 45 s rule are worked out in
 * aggregateCanary, so this stays a plain collection. Same shape as the JQL in
 * src/lib/mixpanel-daily.ts (groupByUser puts the user id at key[0]).
 */
const SCRIPT = `function main() {
  var selectors = [];
  for (var i = 0; i < params.events.length; i++) selectors.push({ event: params.events[i] });
  return Events({ from_date: params.from, to_date: params.to, event_selectors: selectors })
    .groupByUser(["properties.platform", "properties.app_version"], function (state, events) {
      state = state || { meals: [], others: [], sessions: [] };
      for (var k = 0; k < events.length; k++) {
        var e = events[k];
        if (e.name === params.session) state.sessions.push(e.time);
        else if (e.name === params.meal) state.meals.push(e.time);
        else state.others.push(e.time);
      }
      return state;
    })
    .map(function (r) {
      return { platform: r.key[1], version: r.key[2], meals: r.value.meals, others: r.value.others, sessions: r.value.sessions };
    });
}`;

const addDay = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Per day, platform and version for the last `days` Eastern days ending today. */
/**
 * The read runs inside the 15-minute error watch (120 s limit) ahead of the
 * urgent emails, so it may never hang: past this it gives up, the failure is
 * recorded, and the next run tries again.
 */
export const CANARY_TIMEOUT_MS = 40_000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Mixpanel JQL gave no answer in ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

export async function fetchCanaryDays(days: number, now = new Date()): Promise<CanaryDaily[]> {
  const window = easternWindow(days, now);
  // JQL dates are UTC: one day past the last Eastern day covers its evening.
  const rows = await withTimeout(
    jql<CanaryUserRow>(SCRIPT, {
      from: window[0],
      to: addDay(window[window.length - 1], 1),
      events: [...LOG_EVENTS, SESSION_EVENT],
      meal: MEAL_EVENT,
      session: SESSION_EVENT,
    }),
    CANARY_TIMEOUT_MS,
  );
  return aggregateCanary(rows, window, now.toISOString());
}

/** The rows the panel and the alert read. Empty before migration 0135. */
export async function listCanary(now = new Date()): Promise<CanaryDaily[]> {
  try {
    return await sbGet<CanaryDaily[]>("internal", `release_canary_daily?select=${COLS}&day=gte.${easternDateOffset(CANARY_DAYS - 1, now)}&order=day.asc&limit=2000`);
  } catch (e) {
    if (e instanceof MissingTableError) return [];
    throw e;
  }
}

/** When Mixpanel was last read for the canary, and the error of the last failed read. */
export async function loadCanaryRefresh(): Promise<CanaryRefresh> {
  const [newest, state] = await Promise.all([
    sbGet<{ fetched_at: string }[]>("internal", "release_canary_daily?select=fetched_at&order=fetched_at.desc&limit=1").catch((e) => {
      if (e instanceof MissingTableError) return [] as { fetched_at: string }[];
      throw e;
    }),
    loadWatchState(REFRESH_KEY),
  ]);
  return { lastAt: newest[0]?.fetched_at ?? null, error: state && state.ok === false && typeof state.error === "string" ? state.error : null };
}

/**
 * Read Mixpanel when the last read is older than CANARY_REFRESH_MINUTES.
 * Records how the attempt went, so a read that keeps failing can say why.
 * Throws on failure (the watch turns that into a step error).
 */
export async function refreshCanary(now = new Date()): Promise<{ refreshed: boolean; detail: string }> {
  if (!mixpanelConfigured()) return { refreshed: false, detail: "Mixpanel not configured" };
  let newest: { fetched_at: string }[];
  let oldest: { day: string }[];
  try {
    [newest, oldest] = await Promise.all([
      sbGet<{ fetched_at: string }[]>("internal", "release_canary_daily?select=fetched_at&order=fetched_at.desc&limit=1"),
      sbGet<{ day: string }[]>("internal", `release_canary_daily?select=day&day=gte.${easternDateOffset(CANARY_DAYS - 1, now)}&order=day.asc&limit=1`),
    ]);
  } catch (e) {
    if (e instanceof MissingTableError) return { refreshed: false, detail: "migration 0135 not applied yet" };
    throw e;
  }
  if (newest[0] && now.getTime() - Date.parse(newest[0].fetched_at) < CANARY_REFRESH_MINUTES * 60_000) return { refreshed: false, detail: "fresh" };
  // No rows from the start of the window: fill the whole window once, so the earlier version has a baseline.
  const backfill = !oldest[0] || oldest[0].day > easternDateOffset(CANARY_DAYS - 1, now);
  try {
    const rows = await fetchCanaryDays(backfill ? CANARY_DAYS : 2, now);
    await sbUpsert("release_canary_daily", rows, "day,platform,version");
    await saveWatchState(REFRESH_KEY, { ok: true }, now);
    return { refreshed: true, detail: `${rows.length} rows${backfill ? ` (${CANARY_DAYS} days)` : ""}` };
  } catch (e) {
    await saveWatchState(REFRESH_KEY, { ok: false, error: e instanceof Error ? e.message : String(e) }, now);
    throw e;
  }
}
