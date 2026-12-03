/**
 * Errors tab: GET the issue list (admin). Issues, 14-day series, headline
 * numbers, each issue's urgency grade, crash-free users per version and whether the tracker is receiving. src/lib/errors/.
 */
import { NextResponse } from "next/server";
import { checkAdminAuth } from "@/lib/auth-ingest";
import { MissingTableError, internalConfigured } from "@/lib/revenue-plan/db";
import { errorsConfig } from "@/lib/errors/ingest";
import { listCrashFree, listCrashFreePlatforms, listIssueReach, listIssues, loadUsersRefresh } from "@/lib/errors/store";
import { loadCanary } from "@/lib/errors/watch";
import { gradeIssues, versionUsersMap } from "@/lib/errors/urgency";
import { buildIssueViews, connectionState, usersStaleOf } from "@/lib/errors/view";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!checkAdminAuth(req)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  if (!internalConfigured()) return NextResponse.json({ ok: false, error: "Supabase service role not configured" }, { status: 500 });
  const now = new Date();
  try {
    const [{ issues, daily }, crashFree, usersRefresh, reach, crashFreePlatforms, canary] = await Promise.all([
      listIssues(now),
      listCrashFree(now),
      loadUsersRefresh().catch(() => null),
      listIssueReach(),
      // Both are extras on this page: a failure leaves their panel out, not the tab.
      listCrashFreePlatforms(now).catch(() => ({})),
      loadCanary(now).catch(() => null),
    ]);
    const usersStale = usersStaleOf(usersRefresh, now);
    // Each issue with its urgency grade and one-line reason (src/lib/errors/urgency.ts).
    const views = gradeIssues(buildIssueViews(issues, daily, now), { now, reach, versionUsers: usersRefresh?.lastAt && !usersStale ? versionUsersMap(crashFree) : undefined });
    const cfg = errorsConfig();
    return NextResponse.json({
      ok: true,
      now: now.toISOString(),
      configured: !!cfg.publicKey,
      projectId: cfg.projectId,
      connection: connectionState(issues, now),
      views,
      crashFree,
      crashFreePlatforms,
      canary,
      usersStale,
    });
  } catch (e) {
    if (e instanceof MissingTableError) {
      return NextResponse.json({ ok: false, error: "The error tracker tables are not in the database yet (migration 0123)." }, { status: 500 });
    }
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
