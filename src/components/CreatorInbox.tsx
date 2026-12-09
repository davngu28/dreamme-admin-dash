"use client";

/**
 * Inbox view of the Creator Pipeline tab: creators on Sideshift, Trybe and
 * Kora who wrote last and are waiting on a reply, newest first. Replies happen
 * on the platform; "Done" clears a message that doesn't need one. Nothing here
 * sends anything.
 */

import * as React from "react";
import { Button } from "./ui";
import { ErrorBanner, FilterPill, InfoWell, InitialsAvatar, hueFromName } from "./porcelain";
import { SOURCE_LABEL } from "./creator-parts";
import { useIsMobile } from "@/lib/useIsMobile";
import { INBOX_SOURCES, inboxWarnings, isWaiting, type InboxCheck, type InboxThread } from "@/lib/creator-inbox";

const label = (s: string) => SOURCE_LABEL[s] ?? s;
const when = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `today at ${time}` : `${d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} at ${time}`;
};
const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (m < 60) return `${Math.max(1, m)} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} hr ago`;
  return `${Math.round(m / 1440)} days ago`;
};

function ThreadRow({ t, now, first, onDone }: { t: InboxThread; now: number; first: boolean; onDone: (done: boolean) => void }) {
  const stacked = useIsMobile();
  const waiting = isWaiting(t);
  return (
    <li
      style={{
        display: "grid", gridTemplateColumns: stacked ? "36px minmax(0, 1fr)" : "36px minmax(0, 1fr) auto", gap: stacked ? "10px 12px" : 16, alignItems: "start",
        padding: stacked ? 16 : "18px 22px", borderTop: first ? "none" : "1px solid var(--line)",
      }}
    >
      <InitialsAvatar name={t.name} hue={hueFromName(t.name)} size={36} />
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "2px 10px", flexWrap: "wrap" }}>
          <h3 style={{ margin: 0, font: "650 15px var(--font-ui)", color: "var(--ink)" }}>{t.name}</h3>
          <span title={when(t.last_at)} style={{ font: "500 12.5px var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
            {label(t.source)}, {ago(t.last_at, now)}
          </span>
        </div>
        <p style={{ margin: "5px 0 0", font: "400 14px/1.55 var(--font-ui)", color: "var(--ink)", maxWidth: "70ch", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {t.last_text || "Sent an attachment"}
        </p>
      </div>
      <div style={{ display: "flex", gap: 8, gridColumn: stacked ? 2 : undefined }}>
        {t.url && <Button variant={waiting ? "primary" : undefined} onClick={() => window.open(t.url!, "_blank", "noopener")}>{waiting ? "Reply" : "Open"} in {label(t.source)}</Button>}
        <Button onClick={() => onDone(waiting)}>{waiting ? "Done" : "Put back"}</Button>
      </div>
    </li>
  );
}

export function CreatorInbox({
  threads, checks, error, now, onDone,
}: {
  threads: InboxThread[] | null; checks: InboxCheck[]; error: string | null; now: number; onDone: (t: InboxThread, done: boolean) => void;
}) {
  const phone = useIsMobile();
  const [done, setDone] = React.useState(false);
  const [source, setSource] = React.useState<string | null>(null);
  if (!threads) {
    return error ? <ErrorBanner>Couldn&apos;t load creator messages. {error}</ErrorBanner> : <div aria-busy="true" style={{ height: 320, borderRadius: 16, background: "var(--bg-2)" }} />;
  }
  const inView = threads.filter((t) => isWaiting(t) !== done);
  const shown = inView.filter((t) => !source || t.source === source);
  const checked = checks.filter((c) => c.last_ok_at).map((c) => c.last_ok_at!).sort()[0];
  const warnings = inboxWarnings(checks, now, label, when);
  return (
    <div>
      {warnings.map((w) => <ErrorBanner key={w}>{w}</ErrorBanner>)}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <FilterPill label="Waiting on you" count={threads.filter(isWaiting).length} selected={!done} onClick={() => setDone(false)} />
        <FilterPill label="Done" count={threads.filter((t) => !isWaiting(t)).length} selected={done} onClick={() => setDone(true)} />
        {!phone && <span style={{ width: 1, alignSelf: "stretch", background: "var(--line)", margin: "0 4px" }} />}
        {INBOX_SOURCES.map((s) => (
          <FilterPill key={s} label={label(s)} count={inView.filter((t) => t.source === s).length} selected={source === s} onClick={() => setSource(source === s ? null : s)} />
        ))}
      </div>
      {checked && !warnings.length && (
        <p style={{ margin: "10px 0 0", font: "400 12.5px var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
          All three checked {when(checked)}. A chat leaves this list once you reply, on the next check.
        </p>
      )}
      {shown.length ? (
        <ul style={{ listStyle: "none", margin: "16px 0 0", padding: 0, background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 16, boxShadow: "var(--shadow-card)" }}>
          {shown.map((t, i) => <ThreadRow key={`${t.source}:${t.thread_id}`} t={t} now={now} first={i === 0} onDone={(d) => onDone(t, d)} />)}
        </ul>
      ) : (
        <InfoWell style={{ marginTop: 16 }}>
          {done ? "Messages you mark as done show up here." : warnings.length ? "Nobody is waiting in the messages read so far." : "Nobody is waiting on a reply."}
        </InfoWell>
      )}
    </div>
  );
}
