/**
 * The weekly errors email: crash-free users per version, the week's biggest
 * issues, what is new, what came back, the server's failures, and whether
 * reporting itself works. Pure text building (tested in
 * tests/error-digest.test.ts); /api/cron/error-digest loads the data and
 * sends it through sendOperationalAlert, once per ISO week.
 *
 * Counts are production only (store phones and the DAD's server), like the
 * alerts. Days in the issue series are UTC; crash-free days are Eastern.
 */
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
  const top = live
    .filter((v) => week(v) > 0)
    .sort((a, b) => week(b) - week(a) || b.issue.last_seen.localeCompare(a.issue.last_seen))
    .slice(0, 5);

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

  lines.push("", "BIGGEST ISSUES THIS WEEK");
  if (!top.length) lines.push("Nothing was reported.");
  top.forEach((v, k) => {
    const flags = [v.crash ? "crash" : null, isServerIssue(v.issue) ? "server" : null, v.issue.status === "resolved" ? "resolved" : null].filter(Boolean).join(", ");
    const users = isServerIssue(v.issue) ? "" : `, ${plural(v.issue.store_users ?? v.issue.user_count, "user")} in all`;
    lines.push(`${k + 1}. ${clip(v.issue.title, 110)}`, `   ${n(week(v))} this week (${n(before(v))} the week before)${users}${flags ? ` [${flags}]` : ""}`);
  });

  if (fresh.length) {
    lines.push("", "NEW THIS WEEK");
    for (const v of fresh.slice(0, 6)) lines.push(`- ${clip(v.issue.title, 110)} (${n(week(v))}${isServerIssue(v.issue) ? ", server" : `, ${plural(v.issue.store_users ?? 0, "user")}`})`);
    if (fresh.length > 6) lines.push(`and ${fresh.length - 6} more`);
  }
  if (back.length) {
    lines.push("", "CAME BACK");
    for (const v of back.slice(0, 6)) lines.push(`- ${clip(v.issue.title, 110)} (${n(week(v))} this week)`);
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

  lines.push("", `Open the Errors tab: ${inp.dashUrl}/?tab=errors`, "", "Sent by the DreamMe dashboard every Monday. Urgent problems are emailed as they happen; this is the summary.");

  const subject = lead?.crashFree != null
    ? `Errors this week: ${pct(lead.crashFree)} crash-free on ${lead.version}, ${plural(fresh.length, "new issue")}`
    : `Errors this week: ${plural(total, "report")}, ${plural(fresh.length, "new issue")}`;
  return { subject, bodyText: lines.join("\n"), weekKey: isoWeekKey(now) };
}
