"use client";

/**
 * Creators tab, Messages view: the next creators to DM, best grade first.
 * Nothing is sent from here. You watch the video, copy the message, paste it in
 * Instagram or TikTok, then mark it sent.
 */

import * as React from "react";
import { Button, useCopy } from "./ui";
import { Card } from "./porcelain";
import type { CreatorLead, LeadStatus } from "@/lib/creator-leads";

export type LeadPatch = { status?: LeadStatus; notes?: string; dm_message?: string };

/** A cautious pace for hand-sent DMs. Neither app publishes a limit. */
const DAILY_PACE = 15;
const PAGE = 15;

export const inMessageQueue = (l: CreatorLead) => l.status === "new" && !!l.dm_message;

const isToday = (iso: string | null) => !!iso && new Date(iso).toDateString() === new Date().toDateString();
const linkStyle: React.CSSProperties = { color: "var(--accent-text)", font: "600 13px var(--font-ui)", textUnderlineOffset: 3 };

/** Grade from watching their videos. Renders nothing for creators nobody has graded. */
export function GradeBadge({ grade }: { grade: string | null }) {
  if (!grade) return null;
  const k = grade[0] === "A" ? "success" : grade[0] === "B" ? "info" : "neutral";
  return (
    <span aria-label={`Grade ${grade}`} style={{ display: "inline-block", minWidth: 30, textAlign: "center", padding: "2px 7px", borderRadius: 999, font: "650 12px var(--font-ui)", background: `var(--${k}-soft)`, color: `var(--${k}-text)` }}>
      {grade}
    </span>
  );
}

function MessageCard({ lead, onChange }: { lead: CreatorLead; onChange: (patch: LeadPatch) => void }) {
  const [text, setText] = React.useState(lead.dm_message ?? "");
  const { copied, copy } = useCopy();
  React.useEffect(() => setText(lead.dm_message ?? ""), [lead.dm_message]);
  const app = lead.platform === "tiktok" ? "TikTok" : "Instagram";
  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap", marginBottom: 12 }}>
        <div style={{ minWidth: 0, flex: "1 1 300px" }}>
          {lead.grade && <span style={{ marginRight: 8 }}><GradeBadge grade={lead.grade} /></span>}
          <a href={lead.profile_url} target="_blank" rel="noreferrer" style={{ ...linkStyle, fontSize: 15 }}>@{lead.handle}</a>
          <span style={{ marginLeft: 8, font: "400 13px var(--font-ui)", color: "var(--ink-2)" }}>
            {app}, {(lead.followers ?? 0).toLocaleString()} followers
          </span>
          <div style={{ marginTop: 4, font: "400 13px/1.45 var(--font-ui)", color: "var(--ink-2)" }}>{lead.summary}</div>
          {lead.grade_reason && (
            <div style={{ marginTop: 4, font: "400 13px/1.45 var(--font-ui)", color: "var(--ink)" }}>
              {lead.grade ? "Why this grade" : "Not graded"}: {lead.grade_reason}
            </div>
          )}
        </div>
        {lead.dm_video_url && (
          <a href={lead.dm_video_url} target="_blank" rel="noreferrer" style={{ ...linkStyle, whiteSpace: "nowrap" }}>Watch the video first</a>
        )}
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() && text !== lead.dm_message && onChange({ dm_message: text })}
        aria-label={`Message to @${lead.handle}`}
        maxLength={1000}
        style={{
          display: "block", width: "100%", boxSizing: "border-box", minHeight: 150, fieldSizing: "content", resize: "vertical",
          font: "400 14px/1.55 var(--font-ui)", color: "var(--ink)", background: "var(--surface-2)", border: "1px solid var(--line)",
          borderRadius: 10, padding: "12px 14px",
        } as React.CSSProperties}
      />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
        <Button variant="primary" disabled={!text.trim()} onClick={() => copy(text)}>{copied ? "Copied" : "Copy message"}</Button>
        <Button onClick={() => window.open(lead.profile_url, "_blank", "noopener")}>Open {app}</Button>
        <Button onClick={() => onChange({ status: "contacted" })}>Mark as sent</Button>
        <Button variant="ghost" style={{ marginLeft: "auto" }} onClick={() => onChange({ status: "passed" })}>Not a fit</Button>
      </div>
    </Card>
  );
}

export function CreatorMessages({ leads, total, onChange }: {
  /** queue after the platform filter */
  leads: CreatorLead[];
  /** every lead, for today's count */
  total: CreatorLead[];
  onChange: (lead: CreatorLead, patch: LeadPatch) => void;
}) {
  const [limit, setLimit] = React.useState(PAGE);
  const [last, setLast] = React.useState<{ lead: CreatorLead; what: string } | null>(null);
  const sent = total.filter((l) => l.status !== "new" && isToday(l.contacted_at)).length;
  const act = (lead: CreatorLead, patch: LeadPatch) => {
    if (patch.status) setLast({ lead, what: patch.status === "contacted" ? "marked as sent" : "marked not a fit" });
    onChange(lead, patch);
  };
  return (
    <div style={{ maxWidth: 820 }}>
      <div aria-live="polite" style={{ display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap", minHeight: 34, marginBottom: 12, font: "400 13.5px var(--font-ui)", color: "var(--ink-2)" }}>
        <span>
          <strong style={{ color: "var(--ink)" }}>{sent} sent today.</strong>{" "}
          {sent >= DAILY_PACE ? "That's enough for today, carry on tomorrow." : `Stop around ${DAILY_PACE} a day so the account stays safe.`}
        </span>
        {last && (
          <span style={{ marginLeft: "auto" }}>
            @{last.lead.handle} {last.what}
            <Button variant="tertiary" size="sm" onClick={() => { onChange(last.lead, { status: "new" }); setLast(null); }}>Undo</Button>
          </span>
        )}
      </div>
      <div style={{ display: "grid", gap: 14 }}>
        {leads.slice(0, limit).map((l) => (
          <MessageCard key={`${l.platform}:${l.handle}`} lead={l} onChange={(p) => act(l, p)} />
        ))}
      </div>
      {!leads.length && <p style={{ font: "400 14px var(--font-ui)", color: "var(--ink-2)" }}>No messages waiting here. Ask Claude to draft more.</p>}
      {leads.length > limit && <Button style={{ marginTop: 14 }} onClick={() => setLimit((n) => n + PAGE)}>Show more</Button>}
    </div>
  );
}
