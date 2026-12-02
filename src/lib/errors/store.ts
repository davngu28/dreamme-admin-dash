/**
 * Server-only: the Errors tab's database and storage access (DreamMe
 * Internal, service role). Never import from a client component.
 */
import { gunzipSync } from "node:zlib";
import { TraceMap } from "@jridgewell/trace-mapping";
import { MissingTableError, sbAll, sbGet } from "@/lib/revenue-plan/db";
import { easternDateOffset } from "@/lib/socialViews";
import type { MapKey } from "./symbolicate";
import type { IssueReach } from "./urgency";
import { symbolicateExceptions } from "./symbolicate";
import { appVersionOf, userKeyFor, versionKey, type ExceptionValue, type Summary } from "./event";
import { CRASH_FREE_DAYS, crashFreeByPlatform, crashFreeByVersion, newestVersion, statusPatch, type CrashDaily, type CrashDailyOs, type PlatformCrashFree, type PlatformUsers, type StatusAction, type TagRow, type UserIssue, type UserIssueLink, type UsersRefresh, type VersionHealth, type VersionUsers, userIssueList } from "./view";

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const KEY = (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) ?? "";
const headers = () => ({ apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" });
export const BUCKET = "error-sourcemaps";

/** Max events a minute across everything, then 429 (protects Vercel + Supabase). */
export const INGEST_CAP_PER_MINUTE = Number(process.env.ERRORS_CAP_PER_MINUTE ?? 300);
/** Max stored samples per issue (plus the first one from each release). */
export const SAMPLES_PER_ISSUE = 15;

export type IngestStatus = "ok" | "duplicate" | "rate_limited";

/**
 * Record one event. `server` marks a DAD server failure (server-report.ts);
 * the public envelope route never passes it, so the app's public key can't
 * pose as the server (err_source_of, migration 0128).
 */
export async function ingestEvent(
  s: Summary,
  payload: Record<string, unknown>,
  opts: { server?: boolean } = {},
): Promise<{ status: IngestStatus; issue_id?: number; new_issue?: boolean }> {
  const res = await fetch(`${URL_}/rest/v1/rpc/err_ingest`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ e: { ...s, payload, ...(opts.server ? { server: true } : {}) }, p_cap: INGEST_CAP_PER_MINUTE, p_samples: SAMPLES_PER_ISSUE }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`err_ingest ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { status: IngestStatus; issue_id?: number; new_issue?: boolean };
}

export interface IssueRow {
  id: number;
  fingerprint: string;
  platform: string | null;
  level: string | null;
  type: string | null;
  value: string | null;
  title: string;
  culprit: string | null;
  mechanism: string | null;
  handled: boolean | null;
  status: "unresolved" | "resolved" | "ignored";
  status_changed_at: string | null;
  status_changed_by: string | null;
  regressed_at: string | null;
  first_seen: string;
  last_seen: string;
  first_release: string | null;
  last_release: string | null;
  event_count: number;
  user_count: number;
  sample_count: number;
  store_events: number;
  store_users: number;
  store_first_seen: string | null;
  store_last_seen: string | null;
  /** Migration 0127. Undefined until it is applied. */
  resolved_in_version?: string | null;
  snooze_until?: string | null;
  snooze_until_users?: number | null;
}

export interface DailyRow {
  issue_id: number;
  day: string;
  release: string;
  source: string;
  events: number;
}

export interface EventRow {
  event_id: string;
  issue_id: number;
  occurred_at: string;
  release: string | null;
  dist: string | null;
  environment: string | null;
  platform: string | null;
  os: string | null;
  device: string | null;
  user_id: string | null;
  payload: Record<string, unknown>;
  symbolicated: Record<string, unknown> | null;
  symbolicated_at: string | null;
}

const ISSUE_COLS_0125 =
  "id,fingerprint,platform,level,type,value,title,culprit,mechanism,handled,status,status_changed_at,status_changed_by,regressed_at,first_seen,last_seen,first_release,last_release,event_count,user_count,sample_count,store_events,store_users,store_first_seen,store_last_seen";
const ISSUE_COLS = `${ISSUE_COLS_0125},resolved_in_version,snooze_until,snooze_until_users`;

/** PostgREST says a selected column is not there (a migration not applied yet). */
const missingColumn = (e: unknown) => e instanceof Error && /42703|PGRST204|column .* does not exist/i.test(e.message);

/**
 * Issues with the newest columns, falling back to the 0125 set while a
 * migration is still on its way (Vercel and db-migrate race on merge).
 */
async function selectIssues(filter: string): Promise<IssueRow[]> {
  try {
    return await sbGet<IssueRow[]>("internal", `err_issues?select=${ISSUE_COLS}&${filter}`);
  } catch (e) {
    if (!missingColumn(e)) throw e;
    return sbGet<IssueRow[]>("internal", `err_issues?select=${ISSUE_COLS_0125}&${filter}`);
  }
}

export const dayKey = (d: Date) => d.toISOString().slice(0, 10);
export const daysAgo = (now: Date, n: number) => dayKey(new Date(now.getTime() - n * 86_400_000));

export async function listIssues(now = new Date()) {
  const [issues, daily] = await Promise.all([
    selectIssues("order=last_seen.desc&limit=500"),
    // PostgREST caps rows per request (1000 on Supabase), so page with an order.
    sbAll<DailyRow>("internal", `err_issue_daily?select=issue_id,day,release,source,events&day=gte.${daysAgo(now, 13)}&order=issue_id.asc,day.asc,release.asc,source.asc`),
  ]);
  return { issues, daily };
}

/** Mixpanel users per version for the crash-free window (also feeds the silence check). */
export const listVersionUsers = (now = new Date()) =>
  sbGet<VersionUsers[]>("internal", `err_version_users?select=day,version,users,fetched_at&day=gte.${easternDateOffset(CRASH_FREE_DAYS - 1, now)}&order=day.desc`);

/**
 * People on store phones who hit each issue in the last 24 hours and 7 days
 * (view err_issue_reach, migration 0133). null before the migration: the
 * grader then falls back to all-time counts.
 */
export async function listIssueReach(): Promise<IssueReach[] | null> {
  try {
    return await sbAll<IssueReach>("internal", "err_issue_reach?select=issue_id,users_24h,users_7d&order=issue_id.asc");
  } catch (e) {
    if (e instanceof MissingTableError) return null;
    throw e;
  }
}

const USERS_REFRESH_KEY = "version_users_refresh";

/**
 * When Mixpanel users per version were last read, and the error of the last
 * failed refresh. The time is the newest fetched_at over ALL rows (not only
 * the crash-free window), so a long outage still reads as stale. The error
 * comes from err_watch_state (migration 0132; missing table = no error text).
 */
export async function loadUsersRefresh(): Promise<UsersRefresh> {
  const [newest, state] = await Promise.all([
    sbGet<{ fetched_at: string }[]>("internal", "err_version_users?select=fetched_at&order=fetched_at.desc&limit=1"),
    sbGet<{ value: { ok?: boolean; error?: string | null } }[]>("internal", `err_watch_state?select=value&key=eq.${USERS_REFRESH_KEY}`).catch(() => []),
  ]);
  const v = state[0]?.value;
  return { lastAt: newest[0]?.fetched_at ?? null, error: v && v.ok === false && typeof v.error === "string" ? v.error : null };
}

/** How one of the watch's own refreshes last went (err_watch_state, migration 0132). */
export interface WatchState {
  ok?: boolean;
  error?: string | null;
  at?: string;
}

/** Read one key of err_watch_state; null when it was never written (or the table is missing). */
export async function loadWatchState(key: string): Promise<WatchState | null> {
  const rows = await sbGet<{ value: WatchState }[]>("internal", `err_watch_state?select=value&key=eq.${encodeURIComponent(key)}`).catch(() => []);
  return rows[0]?.value ?? null;
}

/** Remember how a refresh attempt went (never throws: it must not break the watch). */
export async function saveWatchState(key: string, result: { ok: boolean; error?: string | null }, now = new Date()): Promise<void> {
  try {
    const res = await fetch(`${URL_}/rest/v1/err_watch_state?on_conflict=key`, {
      method: "POST",
      headers: { ...headers(), Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ key, value: { ok: result.ok, error: result.ok ? null : (result.error ?? "unknown error").slice(0, 400), at: now.toISOString() }, updated_at: now.toISOString() }),
      cache: "no-store",
    });
    if (!res.ok) console.error(`[errors] could not save the ${key} state`, res.status);
  } catch (e) {
    console.error(`[errors] could not save the ${key} state`, e instanceof Error ? e.message : e);
  }
}

/** Remember how the last users-per-version refresh went (the watch calls this; never throws). */
export const saveUsersRefresh = (result: { ok: boolean; error?: string | null }, now = new Date()) => saveWatchState(USERS_REFRESH_KEY, result, now);

/** Crash-free users per version. Empty until migration 0126 is applied. */
export async function listCrashFree(now = new Date(), versionUsers?: VersionUsers[]): Promise<VersionHealth[]> {
  const from = easternDateOffset(CRASH_FREE_DAYS - 1, now);
  try {
    const [users, crashed] = await Promise.all([
      versionUsers ?? listVersionUsers(now),
      sbGet<CrashDaily[]>("internal", `err_crash_daily?select=day,version,users&day=gte.${from}`),
    ]);
    return crashFreeByVersion(users, crashed, now);
  } catch (e) {
    if (e instanceof MissingTableError) return [];
    throw e;
  }
}

/**
 * Crash-free users per version, split by phone platform. Empty before
 * migration 0135, and for a platform until Mixpanel has been read for it.
 * Crashes recorded before 0135 carry no OS and are only in the all-platforms
 * numbers.
 */
export async function listCrashFreePlatforms(now = new Date()): Promise<PlatformCrashFree> {
  const from = easternDateOffset(CRASH_FREE_DAYS - 1, now);
  try {
    const [users, crashed] = await Promise.all([
      sbGet<PlatformUsers[]>("internal", `err_version_platform_users?select=day,version,platform,users,fetched_at&day=gte.${from}&order=day.desc&limit=2000`),
      sbGet<CrashDailyOs[]>("internal", `err_crash_daily_os?select=day,version,os,users&day=gte.${from}&limit=2000`),
    ]);
    return crashFreeByPlatform(users, crashed, now);
  } catch (e) {
    if (e instanceof MissingTableError) return {};
    throw e;
  }
}

export async function getIssue(id: number, now = new Date()) {
  const [issues, daily, samples, tags] = await Promise.all([
    selectIssues(`id=eq.${id}`),
    sbAll<DailyRow>("internal", `err_issue_daily?select=issue_id,day,release,source,events&issue_id=eq.${id}&day=gte.${daysAgo(now, 29)}&order=day.asc,release.asc,source.asc`),
    sbGet<Omit<EventRow, "payload" | "symbolicated">[]>(
      "internal",
      `err_events?select=event_id,issue_id,occurred_at,release,dist,environment,platform,os,device,user_id,symbolicated_at&issue_id=eq.${id}&order=occurred_at.desc&limit=50`,
    ),
    // Every event counted by release, OS and device. Empty before migration 0129.
    sbGet<TagRow[]>("internal", `err_issue_tags?select=key,value,events&issue_id=eq.${id}&order=events.desc&limit=600`).catch((e) => {
      if (e instanceof MissingTableError) return [] as TagRow[];
      throw e;
    }),
  ]);
  return { issue: issues[0] ?? null, daily, samples, tags };
}

/**
 * The error issues one app user hit, for the Support Inbox. Looked up by the
 * hash the user is counted under; signed-out reports (device hash) can't be
 * tied to an account. Null when the id is not an app user id.
 */
export async function listUserIssues(appUserId: string): Promise<UserIssue[] | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(appUserId)) return null;
  const key = userKeyFor(appUserId.toLowerCase());
  const keys = appUserId === appUserId.toLowerCase() ? [key] : [key, userKeyFor(appUserId)];
  const filter = `user_key=in.(${keys.join(",")})&order=first_seen.desc&limit=40`;
  let links: UserIssueLink[];
  try {
    links = await sbGet<UserIssueLink[]>("internal", `err_issue_users?select=issue_id,first_seen,last_seen,events&${filter}`);
  } catch (e) {
    if (!missingColumn(e)) throw e;
    links = await sbGet<UserIssueLink[]>("internal", `err_issue_users?select=issue_id,first_seen&${filter}`);
  }
  if (!links.length) return [];
  const ids = [...new Set(links.map((l) => l.issue_id))];
  const issues = await sbGet<Pick<IssueRow, "id" | "title" | "culprit" | "platform" | "status" | "handled" | "mechanism">[]>(
    "internal",
    `err_issues?select=id,title,culprit,platform,status,handled,mechanism&id=in.(${ids.join(",")})`,
  );
  return userIssueList(links, issues);
}

export async function getEvent(eventId: string): Promise<EventRow | null> {
  if (!/^[0-9a-f]{8,64}$/i.test(eventId)) return null;
  const rows = await sbGet<EventRow[]>("internal", `err_events?select=*&event_id=eq.${eventId}`);
  return rows[0] ?? null;
}

/**
 * The newest app version we know of: from Mixpanel users per version and from
 * the newest releases that reported. "Resolved in next version" means a
 * version newer than this one.
 */
export async function newestKnownVersion(now = new Date()): Promise<string | null> {
  const [users, beats] = await Promise.all([
    listVersionUsers(now).catch(() => [] as VersionUsers[]),
    sbGet<{ last_release: string | null }[]>("internal", "err_heartbeat?select=last_release&source=in.(store,prerelease)").catch(() => []),
  ]);
  return newestVersion([...users.filter((u) => u.users > 0).map((u) => u.version), ...beats.map((b) => appVersionOf(b.last_release))]);
}

/** Resolve, resolve in next version, snooze, ignore or reopen an issue. */
export async function setIssueStatus(id: number, action: StatusAction, by: string, now = new Date()) {
  const current = (await selectIssues(`id=eq.${id}`))[0];
  if (!current) return null;
  let newest: string | null = null;
  if (action.status === "resolved" && action.nextVersion) {
    newest = newestVersion([await newestKnownVersion(now), appVersionOf(current.last_release)]);
    if (!newest) throw new Error("No app version is known yet, so there is no next version to wait for. Use Resolve.");
  }
  const patch = statusPatch(action, { now, by, userCount: current.user_count, newestVersion: newest, newestKey: versionKey(newest) });
  const send = (body: Record<string, unknown>) =>
    fetch(`${URL_}/rest/v1/err_issues?id=eq.${id}`, {
      method: "PATCH",
      headers: { ...headers(), Prefer: "return=representation" },
      body: JSON.stringify(body),
    });
  let res = await send(patch);
  if (!res.ok) {
    const text = (await res.text()).slice(0, 200);
    if (!/42703|PGRST204/.test(text)) throw new Error(`update ${res.status}: ${text}`);
    // Migration 0127 not applied yet: a plain change still works on the old columns.
    const plain = patch.resolved_in_version == null && patch.snooze_until == null && patch.snooze_until_users == null;
    if (!plain) throw new Error("Migration 0127 is not applied yet, so only plain Resolve, Ignore and Reopen work for now.");
    res = await send({ status: patch.status, status_changed_at: patch.status_changed_at, status_changed_by: patch.status_changed_by });
    if (!res.ok) throw new Error(`update ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return ((await res.json()) as IssueRow[])[0] ?? null;
}

// ---------------------------------------------------------------------------
// Source maps

interface SourcemapRow {
  id: number;
  debug_id: string | null;
  release: string | null;
  dist: string | null;
  bundle: string | null;
  storage_path: string;
  size_bytes: number | null;
  uploaded_at: string;
}

export function storagePathFor(m: { debugId?: string | null; release?: string | null; dist?: string | null; bundle?: string | null }): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9._@+-]/g, "_").slice(0, 120);
  if (m.debugId) return `debug-id/${safe(m.debugId.toLowerCase())}.map.gz`;
  return `release/${safe(m.release ?? "none")}/${safe(m.dist ?? "none")}/${safe(m.bundle ?? "bundle")}.map.gz`;
}

/** A signed URL the upload script PUTs the gzipped map to (Vercel caps request bodies at 4.5 MB). */
export async function createSourcemapUpload(m: { debugId: string | null; release: string | null; dist: string | null; bundle: string | null; sizeBytes: number | null }) {
  const path = storagePathFor(m);
  const sign = await fetch(`${URL_}/storage/v1/object/upload/sign/${BUCKET}/${path}`, {
    method: "POST",
    headers: { ...headers(), "x-upsert": "true" },
    body: "{}",
  });
  if (!sign.ok) throw new Error(`sign upload ${sign.status}: ${(await sign.text()).slice(0, 200)}`);
  const { url } = (await sign.json()) as { url: string };
  const row = await fetch(`${URL_}/rest/v1/err_sourcemaps?on_conflict=storage_path`, {
    method: "POST",
    headers: { ...headers(), Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ debug_id: m.debugId?.toLowerCase() ?? null, release: m.release, dist: m.dist, bundle: m.bundle, storage_path: path, size_bytes: m.sizeBytes, uploaded_at: new Date().toISOString() }),
  });
  if (!row.ok) throw new Error(`register map ${row.status}: ${(await row.text()).slice(0, 200)}`);
  return { path, uploadUrl: `${URL_}/storage/v1${url}` };
}

const mapCache = new Map<string, TraceMap>();

async function downloadMap(path: string): Promise<TraceMap | null> {
  const hit = mapCache.get(path);
  if (hit) return hit;
  const res = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${path}`, { headers: headers(), cache: "no-store" });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  const text = (buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf) : buf).toString("utf8");
  const map = new TraceMap(text);
  // Keep the two most recent: RN maps are 5-30 MB each once parsed.
  if (mapCache.size >= 2) mapCache.delete(mapCache.keys().next().value as string);
  mapCache.set(path, map);
  return map;
}

async function findMap(key: MapKey, release: string | null, dist: string | null): Promise<TraceMap | null> {
  let rows: SourcemapRow[] = [];
  if (key.debugId) {
    rows = await sbGet<SourcemapRow[]>("internal", `err_sourcemaps?select=*&debug_id=eq.${encodeURIComponent(key.debugId.toLowerCase())}&order=uploaded_at.desc&limit=1`);
  }
  // Fall back to release + dist + bundle only when the event carries no debug
  // id. With one, a different map for the same release (an OTA update keeps the
  // release string) would resolve to wrong lines and be saved for good.
  if (!key.debugId && release) {
    const q = [`release=eq.${encodeURIComponent(release)}`, dist ? `dist=eq.${encodeURIComponent(dist)}` : null, key.bundle ? `bundle=eq.${encodeURIComponent(key.bundle)}` : null]
      .filter(Boolean)
      .join("&");
    rows = await sbGet<SourcemapRow[]>("internal", `err_sourcemaps?select=*&${q}&order=uploaded_at.desc&limit=1`);
  }
  return rows[0] ? downloadMap(rows[0].storage_path) : null;
}

/**
 * The event's exceptions with bundle frames resolved, from the stored copy
 * when there is one. Writes a new result back.
 */
export async function symbolicatedFor(ev: EventRow): Promise<{ exceptions: unknown[]; resolvedFrames: number; missing: string[] } | null> {
  if (ev.symbolicated) return ev.symbolicated as { exceptions: unknown[]; resolvedFrames: number; missing: string[] };
  const exceptions = (ev.payload.exceptions ?? []) as ExceptionValue[];
  const images = (ev.payload.debug_images ?? []) as Record<string, unknown>[];
  const out = await symbolicateExceptions(exceptions, images, (key) => findMap(key, ev.release, ev.dist));
  if (out) {
    await fetch(`${URL_}/rest/v1/err_events?event_id=eq.${ev.event_id}`, {
      method: "PATCH",
      headers: { ...headers(), Prefer: "return=minimal" },
      body: JSON.stringify({ symbolicated: out, symbolicated_at: new Date().toISOString() }),
    }).catch(() => undefined);
    // The issue's culprit was taken from a minified bundle frame at ingest
    // ("a(main.jsbundle)"); replace it with the resolved in-app function.
    const main = out.exceptions.at(-1);
    const top = main ? [...main.frames].reverse().find((f) => f.resolved && f.in_app && f.function) : null;
    if (top) {
      const culprit = `${top.function}(${(top.filename ?? "").split("/").pop()})`.slice(0, 300);
      await fetch(`${URL_}/rest/v1/err_issues?id=eq.${ev.issue_id}&or=(culprit.like.*jsbundle*,culprit.like.*.bundle*,culprit.is.null)`, {
        method: "PATCH",
        headers: { ...headers(), Prefer: "return=minimal" },
        body: JSON.stringify({ culprit }),
      }).catch(() => undefined);
    }
  }
  return out;
}
