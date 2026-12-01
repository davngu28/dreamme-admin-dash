"use client";

/**
 * Support Inbox: the app errors this user hit, next to their thread. Loads
 * /api/errors/user/:id (admin). Renders nothing for a viewer, while loading,
 * or when the lookup fails: the inbox must never break over this card.
 * `frame` wraps the content in the caller's card, so no empty card shows.
 */
import * as React from "react";
import type { UserIssue } from "@/lib/errors/view";
import { ago, Flag, PLATFORM_LABEL } from "./shared";

const SHOWN = 5;

export function UserErrorsList({ issues, since }: { issues: UserIssue[]; since: string }) {
  if (issues.length === 0) {
    return <div style={{ fontSize: 13, color: "var(--ink-3)" }}>None recorded for this account. Errors are tracked from app {since} on.</div>;
  }
  const rest = issues.length - SHOWN;
  return (
    <div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 11 }}>
        {issues.slice(0, SHOWN).map((i) => (
          <li key={i.id} style={{ minWidth: 0 }}>
            <a
              href={`/?tab=errors&issue=${i.id}`}
              className="err-user-link"
              style={{ font: "600 13px/1.35 var(--font-ui)", color: "var(--ink)", textDecoration: "none", overflowWrap: "anywhere", display: "block" }}
            >
              {i.title.length > 110 ? `${i.title.slice(0, 110)}…` : i.title}
            </a>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "baseline", marginTop: 2, font: "400 12px/1.4 var(--font-ui)", color: "var(--ink-3)" }}>
              {i.crash && <Flag kind="danger">Crash</Flag>}
              {i.status === "resolved" && <Flag kind="neutral">Resolved</Flag>}
              <span>
                {ago(i.lastHit)}
                {i.times != null && i.times > 1 ? `, ${i.times} times` : ""}
                {i.platform && PLATFORM_LABEL[i.platform] ? ` · ${PLATFORM_LABEL[i.platform]}` : ""}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {rest > 0 && <div style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)", marginTop: 10 }}>and {rest} more</div>}
      <style>{`.err-user-link:hover{text-decoration:underline}.err-user-link:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}`}</style>
    </div>
  );
}

export function UserErrors({ appUserId, frame }: { appUserId: string | null | undefined; frame: (children: React.ReactNode) => React.ReactNode }) {
  const [data, setData] = React.useState<{ issues: UserIssue[]; since: string } | null>(null);

  React.useEffect(() => {
    setData(null);
    if (!appUserId) return;
    let cancelled = false;
    fetch(`/api/errors/user/${encodeURIComponent(appUserId)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((b) => {
        if (!cancelled && b.ok) setData({ issues: b.issues, since: b.since });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [appUserId]);

  if (!appUserId || !data) return null;
  return <>{frame(<UserErrorsList issues={data.issues} since={data.since} />)}</>;
}
