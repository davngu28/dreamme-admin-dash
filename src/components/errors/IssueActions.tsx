"use client";

/**
 * The status actions at the top of an issue: Resolve, Resolve in next
 * version, snooze / ignore, Reopen. The rules are in src/lib/errors/view.ts
 * (statusPatch) and err_ingest (migration 0127).
 */
import * as React from "react";
import { Button } from "../ui";
import { Icons } from "../Icons";
import { controlStyle } from "../competitor-ads/parts";
import type { IssueRow } from "@/lib/errors/store";
import { SNOOZE_DAYS, SNOOZE_USERS, type StatusAction } from "@/lib/errors/view";

export function IssueActions({
  issue,
  newestVersion,
  busy,
  onAction,
  children,
}: {
  issue: Pick<IssueRow, "status" | "platform">;
  /** Newest app version known; "resolve in next version" waits for a newer one. */
  newestVersion: string | null;
  busy: boolean;
  onAction: (a: StatusAction) => void;
  children?: React.ReactNode;
}) {
  // Server issues have no app version to wait for, and no users to count.
  const server = issue.platform === "node";
  const nextVersionFrom = server ? null : newestVersion;
  const open = issue.status === "unresolved";
  return (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 16 }}>
        {open ? (
          <>
            <Button size="sm" variant="primary" icon={<Icons.Check />} disabled={busy} onClick={() => onAction({ status: "resolved" })}>
              Resolve
            </Button>
            {nextVersionFrom && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAction({ status: "resolved", nextVersion: true })}>
                Resolve in next version
              </Button>
            )}
            <select
              aria-label="Snooze or ignore this issue"
              value=""
              disabled={busy}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "forever") onAction({ status: "ignored" });
                else if (v.startsWith("d")) onAction({ status: "ignored", days: Number(v.slice(1)) });
                else if (v.startsWith("u")) onAction({ status: "ignored", moreUsers: Number(v.slice(1)) });
              }}
              className="err-focus"
              style={{ ...controlStyle, font: "500 12px var(--font-ui)", height: 30, cursor: "pointer" }}
            >
              <option value="" disabled>
                Snooze or ignore
              </option>
              {SNOOZE_DAYS.map((k) => (
                <option key={`d${k}`} value={`d${k}`}>
                  Snooze {k === 1 ? "1 day" : `${k} days`}
                </option>
              ))}
              {!server &&
                SNOOZE_USERS.map((k) => (
                  <option key={`u${k}`} value={`u${k}`}>
                    Until {k} more users hit it
                  </option>
                ))}
              <option value="forever">Ignore for good</option>
            </select>
          </>
        ) : (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onAction({ status: "unresolved" })}>
            Reopen
          </Button>
        )}
        {children}
      </div>
      {open && nextVersionFrom && (
        <p style={{ font: "400 12.5px/1.55 var(--font-ui)", color: "var(--ink-3)", margin: "10px 0 0", maxWidth: "70ch" }}>
          Resolve reopens on any new report. Resolve in next version waits for a version newer than {nextVersionFrom}, so reports from older
          versions stay quiet. A fix sent over the air keeps the version number, so use Resolve for those.
        </p>
      )}
    </>
  );
}
