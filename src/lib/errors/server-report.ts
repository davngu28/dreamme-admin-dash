/**
 * Server-only: the DAD reports its own failures into its own error tracker
 * (the Errors tab), next to the app's.
 *
 *  - withErrorReport(route, handler) wraps a route handler: a thrown error or
 *    a 5xx answer is reported, then passed on unchanged. Every cron route
 *    uses it.
 *  - reportRequestError is called from src/instrumentation.ts
 *    (Next's onRequestError) for anything a route or page throws.
 *
 * Events are Sentry-shaped and go straight to err_ingest (no HTTP hop to our
 * own ingest; the 15-minute self-test covers that path) with server: true,
 * which err_source_of turns into the source `server` (migration 0128). The
 * public envelope route can't set that flag. Server issues alert like
 * store-phone issues.
 *
 * Reporting never throws and never changes what the caller returns. It is
 * off outside production unless ERRORS_SERVER_REPORT=1, and never reports
 * the tracker's own routes (a failing tracker reporting into itself).
 */
import { randomUUID } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { normalizeMessage, scrubEvent, summarize } from "./event";
import { ingestEvent } from "./store";

export const SERVER_RUNTIME_TAG = "dad-server";

export interface ServerErrorContext {
  /** The route's path, e.g. "/api/cron/sync-mixpanel". Part of the fingerprint. */
  route: string;
  /** cron: a wrapped cron route. request: anything else Next caught. */
  kind: "cron" | "request";
  /** Set when the handler answered 5xx instead of throwing. */
  status?: number;
  method?: string;
}

/** Routes that must not report: the tracker itself. */
const OWN_ROUTES = /^\/api\/(errors(\/|$)|\d+\/envelope|cron\/error-watch|cron\/error-digest|health)/;

export function serverReportingOn(): boolean {
  const flag = process.env.ERRORS_SERVER_REPORT?.trim();
  if (flag === "0") return false;
  if (flag === "1") return true;
  return process.env.VERCEL_ENV === "production";
}

interface StackFrame {
  function: string | null;
  filename: string | null;
  lineno: number | null;
  colno: number | null;
  in_app: boolean;
}

/** V8 stack lines to Sentry frames (oldest first, as Sentry lists them). */
export function parseStack(stack: string | undefined): StackFrame[] {
  if (!stack) return [];
  const frames: StackFrame[] = [];
  for (const line of stack.split("\n")) {
    const m = line.match(/^\s*at (?:async )?(?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/);
    if (!m) continue;
    // Deployment roots differ per build; keep the path from the app down.
    const file = m[2].replace(/^file:\/\//, "").replace(/\\/g, "/").replace(/^.*\/(\.next|src|node_modules)\//, "$1/");
    frames.push({
      function: m[1] ?? null,
      filename: file,
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !/^node:|node_modules\//.test(file) && !/^node:/.test(m[2]),
    });
  }
  return frames.slice(0, 60).reverse();
}

function describe(err: unknown): { type: string; value: string; stack: string | undefined } {
  if (err instanceof Error) return { type: err.name || "Error", value: err.message || "(no message)", stack: err.stack };
  if (typeof err === "string") return { type: "Error", value: err, stack: undefined };
  let value: string;
  try {
    value = JSON.stringify(err) ?? String(err);
  } catch {
    value = String(err);
  }
  return { type: "Error", value: value.slice(0, 2000), stack: undefined };
}

/** The Sentry-shaped event for a server failure. Pure, apart from the event id. */
export function buildServerEvent(err: unknown, ctx: ServerErrorContext, now = new Date()): Record<string, unknown> {
  const d = describe(err);
  const type = ctx.status ? `HTTP ${ctx.status}` : d.type;
  const sha = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7);
  return {
    event_id: randomUUID().replace(/-/g, ""),
    timestamp: now.getTime() / 1000,
    platform: "node",
    level: "error",
    environment: process.env.VERCEL_ENV?.trim() || "development",
    release: sha ? `dad@${sha}` : "dad",
    // Its own fingerprint: without it a server "TypeError: fetch failed" would
    // merge into the app's JavaScript issue of the same name.
    fingerprint: [SERVER_RUNTIME_TAG, ctx.route, type, normalizeMessage(d.value)],
    transaction: ctx.route,
    exception: {
      values: [
        {
          type,
          value: d.value,
          mechanism: { type: ctx.status ? "http-5xx" : ctx.kind === "cron" ? "cron" : "onRequestError", handled: !!ctx.status },
          stacktrace: { frames: parseStack(d.stack) },
        },
      ],
    },
    tags: {
      runtime: SERVER_RUNTIME_TAG,
      route: ctx.route,
      kind: ctx.kind,
      ...(ctx.status ? { status: String(ctx.status) } : {}),
      ...(ctx.method ? { method: ctx.method } : {}),
    },
    sdk: { name: "dad-server-report", version: "1" },
  };
}

// Per server instance: the same failure once a minute, and a ceiling on
// everything, so a failing loop can't eat the ingest cap the app shares.
const MAX_PER_MINUTE = 20;
const lastSent = new Map<string, number>();
let windowStart = 0;
let windowCount = 0;

/** For tests. */
export function resetServerReportThrottle() {
  lastSent.clear();
  windowStart = 0;
  windowCount = 0;
}

function allow(key: string, nowMs: number): boolean {
  if (nowMs - windowStart >= 60_000) {
    windowStart = nowMs;
    windowCount = 0;
  }
  if (windowCount >= MAX_PER_MINUTE) return false;
  const last = lastSent.get(key);
  if (last != null && nowMs - last < 60_000) return false;
  if (lastSent.size > 500) lastSent.clear();
  lastSent.set(key, nowMs);
  windowCount += 1;
  return true;
}

/** Errors already reported by a wrapper, so onRequestError doesn't report them again. */
const reported = new WeakSet<object>();

/** Report one failure. Resolves to whether it was sent; never rejects. */
export async function reportServerError(err: unknown, ctx: ServerErrorContext, now = new Date()): Promise<boolean> {
  try {
    if (!serverReportingOn() || OWN_ROUTES.test(ctx.route)) return false;
    if (err && typeof err === "object") {
      if (reported.has(err)) return false;
      reported.add(err);
    }
    const event = buildServerEvent(err, ctx, now);
    if (!allow((event.fingerprint as string[]).join("|"), now.getTime())) return false;
    await ingestEvent(summarize(event, now), scrubEvent(event), { server: true });
    return true;
  } catch (e) {
    console.error("[errors] server report failed", e instanceof Error ? e.message : e);
    return false;
  }
}

/** Keep the function alive until the report is written, without delaying the response. */
function inBackground(p: Promise<unknown>) {
  try {
    waitUntil(p);
  } catch {
    // Not inside a Vercel request (local dev, tests): the promise still runs.
  }
}

/** The message of a 5xx JSON answer ({ error } or { detail }), or its status. */
async function failureText(res: Response): Promise<string> {
  try {
    const body = (await res.clone().json()) as Record<string, unknown>;
    const msg = body.error ?? body.detail ?? body.message;
    if (typeof msg === "string" && msg) return msg;
  } catch {
    // Not JSON.
  }
  return `answered ${res.status}`;
}

/**
 * Wrap a route handler so a thrown error or a 5xx answer is reported. The
 * handler's result (or its throw) is passed on unchanged.
 */
export function withErrorReport<A extends unknown[]>(route: string, handler: (...args: A) => Response | Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    const method = args[0] instanceof Request ? args[0].method : undefined;
    try {
      const res = await handler(...args);
      if (res.status >= 500) {
        inBackground(failureText(res).then((text) => reportServerError(new Error(text), { route, kind: "cron", status: res.status, method })));
      }
      return res;
    } catch (e) {
      inBackground(reportServerError(e, { route, kind: "cron", method }));
      throw e;
    }
  };
}

/** For src/instrumentation.ts: anything a route, page or server action threw. */
export function reportRequestError(err: unknown, request: { path?: string; method?: string }) {
  const route = (request.path ?? "unknown").split("?")[0];
  inBackground(reportServerError(err, { route, kind: "request", method: request.method }));
}
