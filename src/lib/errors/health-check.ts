/**
 * What the public /api/health route answers, for an outside uptime checker.
 *
 * The error watch runs inside the DAD, so it can't see the DAD itself being
 * down, and nothing watches the watch. An outside service that fetches
 * /api/health every few minutes covers both:
 *   - no answer, or a 5xx from Vercel: the DAD is down;
 *   - 503 "db": the DAD is up but can't reach its database;
 *   - 503 "watch": the database is fine, but the 15-minute error watch has
 *     not got its self-test through for 40+ minutes (pg_cron stopped, the
 *     ingest route is broken, or the cron secret changed).
 *
 * Pure; the route does the one database read. Nothing secret is returned.
 */
import { SELF_TEST_STALE_MINUTES } from "./view";

export interface HealthAnswer {
  ok: boolean;
  /** HTTP status to answer with: 200 or 503. */
  status: 200 | 503;
  db: "ok" | "down";
  /** never = the self-test has not run on this database yet. */
  watch: "ok" | "stale" | "never" | "unknown";
  /** Minutes since the self-test last got through; null when unknown. */
  watchAgeMinutes: number | null;
  at: string;
}

export function healthAnswer(inp: { dbOk: boolean; canaryAt: string | null }, now: Date): HealthAnswer {
  const at = now.toISOString();
  if (!inp.dbOk) return { ok: false, status: 503, db: "down", watch: "unknown", watchAgeMinutes: null, at };
  if (!inp.canaryAt) return { ok: false, status: 503, db: "ok", watch: "never", watchAgeMinutes: null, at };
  const age = Math.max(0, Math.round((now.getTime() - Date.parse(inp.canaryAt)) / 60_000));
  const fresh = age <= SELF_TEST_STALE_MINUTES;
  return { ok: fresh, status: fresh ? 200 : 503, db: "ok", watch: fresh ? "ok" : "stale", watchAgeMinutes: age, at };
}
