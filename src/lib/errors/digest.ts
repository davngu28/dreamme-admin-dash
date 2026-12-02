/**
 * The weekly errors email: crash-free users per version, every open issue
 * under its urgency grade (Urgent, Soon, Later), the server's failures, and
 * whether reporting itself works. Pure text building (tested in
 * tests/error-digest.test.ts); /api/cron/error-digest loads the data and
 * sends it through sendOperationalAlert, once per ISO week.
 *
 * Counts are production only (store phones and the DAD's server), like the
 * alerts. Days in the issue series are UTC; crash-free days are Eastern.
 */
import { URGENCY_LABEL, URGENCY_MEANING } from "./urgency";
import { isServerIssue, MIN_REPORTING_VERSION, pct, type ErrorHealth, type IssueView, type VersionHealth } from "./view";

const DAY = 86_400_000;
const n = (v: number) => v.toLocaleString("en-US");
const plural = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const clip = (s: string, k: number) => (s.length > k ? `${s.slice(0, k - 1)}…` : s);

/** "2026-W49": the ISO week, so the digest is sent once per week whatever day the cron fires. */
export function isoWeekKey(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / DAY + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

export interface ErrorDigest {
  subject: string;
  bodyText: string;
  weekKey: string;
}

export function buildErrorDigest(inp: { views: IssueView[]; crashFree: VersionHealth[]; health: ErrorHealth; now: Date; dashUrl: string }): ErrorDigest {
  const { now } = inp;
  const live = inp.views.filter((v) => v.issue.status !== "ignored");
  const week = (v: IssueView) => sum(v.storeSeries.slice(-7));
  const before = (v: IssueView) => sum(v.storeSeries.slice(-14, -7));
  const within7 = (iso: string | null | undefined) => !!iso && now.getTime() - Date.parse(iso) <= 7 * DAY;

  const total = sum(live.map(week));
  const totalBefore = sum(live.map(before));
  const fresh = live.filter((v) => within7(v.issue.store_first_seen));
  const back = live.filter((v) => v.issue.status === "unresolved" && within7(v.issue.regressed_at) && week(v) > 0);
  const server = live.filter((v) => isServerIssue(v.issue) && week(v) > 0);
  const reporting = inp.crashFree.filter((v) => v.reporting);
  const lead = reporting.find((v) => v.enough) ?? null;

  const lines: string[] = [];
  lines.push(
    `${plural(total, "error report")} from store phones and the server in the last 7 days (${n(totalBefore)} the week before). ` +
      `${plural(fresh.length, "new issue")}, ${n(back.length)} came back.`,
  );

  lines.push("", "CRASH-FREE USERS BY VERSION (7 days)");
  if (!reporting.length) {
    lines.push(`No one opened ${MIN_REPORTING_VERSION} or later this week.`);
  } else {
    for (const v of reporting.slice(0, 4)) {
      const two = v.days.slice(-2);
      const users2 = sum(two.map((d) => d.users));
      const recent = users2 > 0 ? `, ${pct(Math.max(0, 1 - sum(two.map((d) => d.crashed)) / users2))} since yesterday` : "";
      lines.push(
        v.crashFree == null
          ? `${v.version}: no one counted yet`
          : `${v.version}: ${pct(v.crashFree)} crash-free${recent} (${plural(v.crashed, "person", "people")} crashed, about ${n(v.latestUsers)} people a day${v.share != null ? `, ${pct(v.share)} of users` : ""})${v.enough ? "" : " - too few people to judge"}`,
      );
    }
  }

  // Every open production issue under its urgency grade, most urgent first.
  // Views that were not graded (older callers) all land under Later.
  const gradeOf = (v: IssueView) => v.urgency?.grade ?? "later";
  const open = live.filter((v) => v.issue.status === "unresolved" && !v.testOnly);
  const SHOWN: Record<"urgent" | "soon" | "later", number> = { urgent: 8, soon: 6, later: 4 };
  for (const g of ["urgent", "soon", "later"] as const) {
    const group = open.filter((v) => gradeOf(v) === g).sort((x, y) => week(y) - week(x) || y.issue.last_seen.localeCompare(x.issue.last_seen));
    lines.push("", `${URGENCY_LABEL[g].toUpperCase()}: ${URGENCY_MEANING[g]} (${n(group.length)})`);
    if (!group.length) {
      lines.push(g === "urgent" ? "Nothing urgent." : "None.");
      continue;
    }
    for (const v of group.slice(0, SHOWN[g])) {
      const flags = [v.crash ? "crash" : null, isServerIssue(v.issue) ? "server" : null, within7(v.issue.store_first_seen) ? "new" : null, back.includes(v) ? "came back" : null].filter(Boolean).join(", ");
      lines.push(`- ${clip(v.issue.title, 110)}${flags ? ` [${flags}]` : ""}`, `  ${v.urgency ? `${v.urgency.reason}; ` : ""}${n(week(v))} this week (${n(before(v))} the week before)`);
    }
    if (group.length > SHOWN[g]) lines.push(`and ${n(group.length - SHOWN[g])} more`);
  }

  if (server.length) {
    lines.push("", "DASHBOARD SERVER", `${plural(server.length, "failing route or cron", "failing routes or crons")}, ${plural(sum(server.map(week)), "failure")} this week:`);
    for (const v of server.slice(0, 6)) lines.push(`- ${v.issue.culprit ?? "unknown route"}: ${clip(v.issue.title, 90)} (${n(week(v))})`);
  }

  lines.push("", "IS REPORTING WORKING");
  lines.push(
    !inp.health.selfTest.lastAt
      ? "The self-test has never run."
      : inp.health.selfTest.ok
        ? "Self-test: passing (a test report every 15 minutes gets through)."
        : "Self-test: FAILING. App reports are being lost.",
  );
  lines.push(
    inp.health.silence?.level
      ? `Store phones: silent. About ${Math.round(inp.health.silence.expected)} reports were expected and none came.`
      : `Store phones: ${plural(inp.health.store.reportsYesterday, "report")} yesterday${inp.health.users.count != null ? `, ${plural(inp.health.users.count, "person", "people")} a day on ${MIN_REPORTING_VERSION}+` : ""}.`,
  );

  if (inp.health.usersStale) {
    const u = inp.health.usersStale;
    lines.push(
      `User counts: STALE. Mixpanel was last read ${Math.round(u.hours)} hours ago, so the crash-free numbers above are out of date and the no-reports check is paused.` +
        (u.error ? ` Last error: ${clip(u.error, 200)}` : ""),
    );
  }

  lines.push("", `Open the Errors tab: ${inp.dashUrl}/?tab=errors`, "", "Sent by the DreamMe dashboard every Monday. Only urgent problems are emailed as they happen; everything else waits for this summary.");

  const urgentCount = open.filter((v) => gradeOf(v) === "urgent").length;
  const soonCount = open.filter((v) => gradeOf(v) === "soon").length;
  const gradeText = `${n(urgentCount)} urgent, ${n(soonCount)} soon`;
  const subject = lead?.crashFree != null ? `Errors this week: ${gradeText}, ${pct(lead.crashFree)} crash-free on ${lead.version}` : `Errors this week: ${gradeText}, ${plural(total, "report")}`;
  return { subject, bodyText: lines.join("\n"), weekKey: isoWeekKey(now) };
}
