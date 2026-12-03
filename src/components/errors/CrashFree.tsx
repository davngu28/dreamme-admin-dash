"use client";

/**
 * Errors tab: crash-free users per app version (Sentry's "release health").
 * People who crashed on a version that day over people who used it, from
 * /api/errors (crashFreeByVersion in src/lib/errors/view.ts). Only versions
 * that report to the DAD are listed; older ones get one line underneath.
 */
import * as React from "react";
import { thStyle } from "../porcelain";
import { CRASH_FREE_DAYS, CRASH_FREE_WARN, CRASH_MIN_USER_DAYS, CRASH_PLATFORM_LABEL, CRASH_PLATFORMS, MIN_REPORTING_VERSION, pct, type PlatformCrashFree, type UsersStale, type VersionHealth } from "@/lib/errors/view";
import { ago, Bars, n, when } from "./shared";

const MAX_ROWS = 4;

function rateColor(v: VersionHealth) {
  if (!v.enough || v.crashFree == null) return "var(--ink-3)";
  return v.crashFree < CRASH_FREE_WARN ? "var(--danger-text)" : "var(--ink)";
}

const people = (k: number) => `${n(k)} ${k === 1 ? "person" : "people"}`;

/** What to say under a version's number when it can't be judged yet. */
function caveat(v: VersionHealth): string | null {
  if (v.users === 0) return "no one counted yet";
  if (!v.enough) return "too few people to judge";
  return null;
}

/**
 * One version's numbers per phone platform, e.g.
 * "iOS 99.4% (3 of 1,204) · Android: too few people to judge (0 of 64)".
 * Null when the split has nothing for this version (before migration 0135).
 */
export function platformLine(version: string, platforms: PlatformCrashFree | undefined): string | null {
  const parts: string[] = [];
  for (const p of CRASH_PLATFORMS) {
    const v = platforms?.[p]?.find((x) => x.version === version);
    if (!v || (v.users === 0 && v.crashed === 0)) continue;
    const counts = `${n(v.crashed)} of ${n(v.users)}`;
    parts.push(v.enough && v.crashFree != null ? `${CRASH_PLATFORM_LABEL[p]} ${pct(v.crashFree)} (${counts})` : `${CRASH_PLATFORM_LABEL[p]}: too few people to judge (${counts})`);
  }
  return parts.length ? parts.join(" · ") : null;
}

export function CrashFree({ versions, platforms, stale, isMobile }: { versions: VersionHealth[]; platforms?: PlatformCrashFree; stale?: UsersStale | null; isMobile: boolean }) {
  // Nothing loaded (before migration 0126) or Mixpanel has no rows yet.
  if (!versions.length) return null;
  const reporting = versions.filter((v) => v.reporting);
  const older = versions.filter((v) => !v.reporting);
  const olderUsers = older.reduce((s, v) => s + v.latestUsers, 0);
  const rows = reporting.slice(0, MAX_ROWS);
  const busiest = Math.max(0, ...rows.flatMap((v) => v.days.map((d) => d.crashed)));

  const cell: React.CSSProperties = { padding: "12px 16px", font: "400 13.5px var(--font-ui)", color: "var(--ink-2)", textAlign: "right", whiteSpace: "nowrap" };

  return (
    <section aria-labelledby="crash-free-title" style={{ margin: "26px 0 4px" }}>
      <h3 id="crash-free-title" style={{ font: "650 15px var(--font-ui)", color: "var(--ink)", margin: "0 0 10px" }}>
        Crash-free users by version
      </h3>

      {stale && (
        <p role="status" style={{ font: "400 13px/1.55 var(--font-ui)", color: "var(--warning-text)", margin: "0 2px 12px", maxWidth: "78ch", overflowWrap: "anywhere" }}>
          <strong style={{ fontWeight: 650 }}>These numbers are out of date.</strong> The people-per-version counts come from Mixpanel, which was last read{" "}
          {ago(stale.lastAt)} ({when(stale.lastAt)}). Crash-free alerts and the no-reports check are paused until it works again.
          {stale.error ? ` Last error: ${stale.error.slice(0, 220)}` : ""}
        </p>
      )}

      {rows.length === 0 ? (
        <p style={{ font: "400 13px/1.5 var(--font-ui)", color: "var(--ink-3)", margin: 0 }}>
          No one has opened {MIN_REPORTING_VERSION} or later in the last {CRASH_FREE_DAYS} days.
        </p>
      ) : isMobile ? (
        <div>
          {rows.map((v, i) => (
            <div key={v.version} style={{ padding: "12px 4px", borderTop: i ? "1px solid var(--line)" : undefined }}>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                <span style={{ font: "600 14px var(--font-ui)", color: "var(--ink)" }}>{v.version}</span>
                <span style={{ font: "650 16px var(--font-ui)", color: rateColor(v), fontVariantNumeric: "tabular-nums" }}>{v.crashFree == null ? "—" : pct(v.crashFree)}</span>
              </div>
              <div style={{ font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)", marginTop: 2 }}>
                {people(v.crashed)} crashed · {n(v.latestUsers)} a day{caveat(v) ? ` · ${caveat(v)}` : ""}
              </div>
              {platformLine(v.version, platforms) && (
                <div style={{ font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)", marginTop: 2 }}>{platformLine(v.version, platforms)}</div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 16, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontVariantNumeric: "tabular-nums" }}>
            <thead>
              <tr>
                <th style={{ ...thStyle("left"), width: "100%" }}>Version</th>
                <th style={thStyle()}>Crash-free, {CRASH_FREE_DAYS} days</th>
                <th style={thStyle()}>People who crashed</th>
                <th style={thStyle()}>People a day</th>
                <th style={thStyle("left")}>Crashed per day</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((v, i) => (
                <tr key={v.version} style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
                  <td style={{ ...cell, textAlign: "left", whiteSpace: "normal" }}>
                    <span style={{ font: "600 14px var(--font-ui)", color: "var(--ink)" }}>{v.version}</span>
                    {v.share != null && (
                      <span style={{ font: "400 12.5px var(--font-ui)", color: "var(--ink-3)", marginLeft: 10 }}>{pct(v.share)} of users</span>
                    )}
                    {platformLine(v.version, platforms) && (
                      <div style={{ font: "400 12.5px var(--font-ui)", color: "var(--ink-3)", marginTop: 3 }}>{platformLine(v.version, platforms)}</div>
                    )}
                  </td>
                  <td style={cell}>
                    <span style={{ font: "650 15px var(--font-ui)", color: rateColor(v) }}>{v.crashFree == null ? "—" : pct(v.crashFree)}</span>
                    {caveat(v) && <div style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)", marginTop: 1 }}>{caveat(v)}</div>}
                  </td>
                  <td style={cell}>{n(v.crashed)}</td>
                  <td style={cell}>{n(v.latestUsers)}</td>
                  <td style={{ ...cell, textAlign: "left" }}>
                    <Bars values={v.days.map((d) => d.crashed)} width={70} max={busiest} label={`People who crashed per day on ${v.version}`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p style={{ font: "400 12.5px/1.55 var(--font-ui)", color: "var(--ink-3)", margin: "10px 2px 0", maxWidth: "78ch" }}>
        People who crashed that day, out of the people who used that version (Mixpanel). Days are Eastern and today is still filling in. A version
        needs {n(CRASH_MIN_USER_DAYS)} user-days before its number means much, and so does each platform's line under it (crashed of user-days).
        {olderUsers > 0 && ` Versions before ${MIN_REPORTING_VERSION} (${n(olderUsers)} people a day) still report to sentry.io and aren't counted.`}
      </p>
    </section>
  );
}
