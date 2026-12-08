"use client";

/**
 * Errors tab: the release canary. Per platform and app version, how many of
 * the people who logged a meal logged another one straight away, next to the
 * version before it. A build that freezes after a log throws no error, but
 * this number drops to zero (Android 1.6.0, Dec 2 2026). Rules and wording of
 * the alert: src/lib/errors/canary.ts.
 */
import * as React from "react";
import { thStyle } from "../porcelain";
import {
  CANARY_MIN_LOGGERS,
  CANARY_NEW_DAYS,
  CANARY_PLATFORM_LABEL,
  RELOG_WINDOW_SECONDS,
  sharePct,
  type CanaryStale,
  type CanaryVersion,
} from "@/lib/errors/canary";
import { ago, Flag, n, when } from "./shared";

const MAX_ROWS = 6;

/** New versions first, then the ones most people are on. */
function pick(versions: CanaryVersion[]): CanaryVersion[] {
  return [...versions]
    .filter((v) => v.isNew || v.loggers >= CANARY_MIN_LOGGERS)
    .sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.loggers - a.loggers)
    .slice(0, MAX_ROWS);
}

function verdictText(v: CanaryVersion): string | null {
  if (v.verdict === "low") return "far below the version before";
  if (v.verdict === "few") return `fewer than ${CANARY_MIN_LOGGERS} people so far`;
  if (v.verdict === "no-baseline") return "no earlier version to compare with";
  return null;
}

const ratio = (k: number, total: number) => `${n(k)} of ${n(total)}`;
const perUser = (v: number | null) => (v == null ? "not sent" : v.toFixed(1));

export function ReleaseCanary({ versions, stale, isMobile }: { versions: CanaryVersion[]; stale: CanaryStale | null; isMobile: boolean }) {
  const rows = pick(versions);
  // Nothing yet (before migration 0135 or the first Mixpanel read) and nothing wrong to report.
  if (!rows.length && !stale) return null;

  const cell: React.CSSProperties = { padding: "12px 16px", font: "400 13.5px var(--font-ui)", color: "var(--ink-2)", textAlign: "right", whiteSpace: "nowrap" };
  const shareColor = (v: CanaryVersion) => (v.verdict === "low" ? "var(--danger-text)" : v.loggers < CANARY_MIN_LOGGERS ? "var(--ink-3)" : "var(--ink)");
  const name = (v: CanaryVersion) => `${CANARY_PLATFORM_LABEL[v.platform]} ${v.version}`;

  return (
    <section aria-labelledby="release-canary-title" style={{ margin: "26px 0 4px" }}>
      <h3 id="release-canary-title" style={{ font: "650 15px var(--font-ui)", color: "var(--ink)", margin: "0 0 10px" }}>
        Is a new version behaving?
      </h3>

      {stale && (
        <p role="status" style={{ font: "400 13px/1.55 var(--font-ui)", color: "var(--warning-text)", margin: "0 2px 12px", maxWidth: "78ch", overflowWrap: "anywhere" }}>
          <strong style={{ fontWeight: 650 }}>{stale.lastAt ? "These numbers are out of date." : "No numbers yet."}</strong> They come from Mixpanel, which{" "}
          {stale.lastAt ? `was last read ${ago(stale.lastAt)} (${when(stale.lastAt)})` : "could not be read"}. A new version is not being checked until it works again.
          {stale.error ? ` Last error: ${stale.error.slice(0, 220)}` : ""}
        </p>
      )}

      {rows.length === 0 ? null : isMobile ? (
        <div>
          {rows.map((v, i) => (
            <div key={`${v.platform}-${v.version}`} style={{ padding: "12px 4px", borderTop: i ? "1px solid var(--line)" : undefined }}>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
                <span style={{ font: "600 14px var(--font-ui)", color: "var(--ink)" }}>
                  {name(v)} {v.isNew && <Flag kind={v.verdict === "low" ? "danger" : "info"}>New</Flag>}
                </span>
                <span style={{ font: "650 16px var(--font-ui)", color: shareColor(v), fontVariantNumeric: "tabular-nums" }}>{sharePct(v.share)}</span>
              </div>
              <div style={{ font: "400 12.5px/1.5 var(--font-ui)", color: "var(--ink-3)", marginTop: 2 }}>
                {ratio(v.relog, v.loggers)} logged again
                {v.previous ? ` · ${v.previous.version}: ${sharePct(v.previous.share)}` : ""} · {perUser(v.sessionsPerUser)} sessions each
                {verdictText(v) ? ` · ${verdictText(v)}` : ""}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 16, overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontVariantNumeric: "tabular-nums" }}>
            <thead>
              <tr>
                <th style={{ ...thStyle("left"), width: "100%" }}>Version</th>
                <th style={thStyle()}>Logged a meal again within {RELOG_WINDOW_SECONDS} s</th>
                <th style={thStyle()}>Version before</th>
                <th style={thStyle()}>Any log type</th>
                <th style={thStyle()}>Sessions per person</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((v, i) => (
                <tr key={`${v.platform}-${v.version}`} style={{ borderTop: i ? "1px solid var(--line)" : undefined }}>
                  <td style={{ ...cell, textAlign: "left", whiteSpace: "normal" }}>
                    <span style={{ font: "600 14px var(--font-ui)", color: "var(--ink)", marginRight: 8 }}>{name(v)}</span>
                    {v.isNew && <Flag kind={v.verdict === "low" ? "danger" : "info"}>New</Flag>}
                    {verdictText(v) && <div style={{ font: "400 12px var(--font-ui)", color: v.verdict === "low" ? "var(--danger-text)" : "var(--ink-3)", marginTop: 2 }}>{verdictText(v)}</div>}
                  </td>
                  <td style={cell}>
                    <span style={{ font: "650 15px var(--font-ui)", color: shareColor(v) }}>{sharePct(v.share)}</span>
                    <div style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)", marginTop: 1 }}>{ratio(v.relog, v.loggers)} people</div>
                  </td>
                  <td style={cell}>
                    {v.previous ? (
                      <>
                        {sharePct(v.previous.share)}
                        <div style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)", marginTop: 1 }}>
                          {v.previous.version}, {ratio(v.previous.relog, v.previous.loggers)}
                        </div>
                      </>
                    ) : (
                      "n/a"
                    )}
                  </td>
                  <td style={cell}>
                    {sharePct(v.allShare)}
                    <div style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)", marginTop: 1 }}>{ratio(v.allRelog, v.allLoggers)} people</div>
                  </td>
                  <td style={cell}>
                    {perUser(v.sessionsPerUser)}
                    {v.previous && (
                      <div style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)", marginTop: 1 }}>
                        {v.previous.version}: {perUser(v.previous.sessionsPerUser)}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p style={{ font: "400 12.5px/1.55 var(--font-ui)", color: "var(--ink-3)", margin: "10px 2px 0", maxWidth: "78ch" }}>
        Of the people who logged a meal since yesterday (Eastern), how many logged another within {RELOG_WINDOW_SECONDS} seconds. A build that freezes after a
        log throws no error, but this drops to zero. A version is checked for its first {CANARY_NEW_DAYS} days, once {CANARY_MIN_LOGGERS} people have logged
        on it, against the version before it over the last 9 days. Nobody logging again raises an alert quickly; if even one person did, the drop has to be
        much clearer. Only the meal number raises an alert; the other two columns are for reading alongside it.
        Android versions before 1.5.6 sent no session counts.
      </p>
    </section>
  );
}
