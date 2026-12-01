/**
 * Next's server hooks. onRequestError fires for anything a route handler,
 * page or server action throws; it is reported into the DAD's own error
 * tracker (src/lib/errors/server-report.ts, source `server` on the Errors
 * tab).
 *
 * This file is also compiled for the edge runtime (middleware), where the
 * reporter's node: imports don't exist. The import therefore sits inside an
 * `if (process.env.NEXT_RUNTIME === "nodejs")` block, the form Next replaces
 * at build time so the edge bundle drops it. An early return does not work.
 */
export function register() {
  // Nothing to set up; the file exists for onRequestError.
}

export async function onRequestError(err: unknown, request: { path: string; method: string }) {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { reportRequestError } = await import("@/lib/errors/server-report");
      reportRequestError(err, request);
    } catch {
      // Reporting must never add a second failure.
    }
  }
}
