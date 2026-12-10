"use client";

/**
 * Overview > Creators > "Is this ours?". New videos from creator accounts we
 * watch (migration 0152), each with Yes / No. Yes adds the post to the posts
 * added by hand, which count toward posts and views and never toward pay.
 * Nothing is counted until someone answers. Rules in src/lib/creator-watch.ts.
 */

import * as React from "react";
import { Card, ErrorBanner, InfoWell } from "../porcelain";
import type { RosterRef } from "@/lib/creator-tracker";
import type { WatchPayload, WatchVideo } from "@/lib/creator-watch-data";
import { fmtCompact, relTime } from "./shared";

const small: React.CSSProperties = { font: "400 12px/1.5 var(--font-ui)", color: "var(--ink-3)" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
const quiet: React.CSSProperties = {
  font: "500 12.5px var(--font-ui)", color: "var(--ink-2)", background: "transparent", border: "1px solid var(--line-2)",
  borderRadius: 9, padding: "6px 12px", minHeight: 32, cursor: "pointer", whiteSpace: "nowrap",
};
const primary: React.CSSProperties = { ...quiet, color: "var(--on-accent)", background: "var(--accent)", border: "1px solid var(--accent)", fontWeight: 600 };
const textButton: React.CSSProperties = { font: "500 12.5px var(--font-ui)", color: "var(--accent)", background: "none", border: "none", padding: 0, cursor: "pointer" };
const SOURCE_LABEL: Record<string, string> = { sideshift: "Sideshift", trybe: "Trybe", kora: "Kora", manual: "By hand" };

async function send(method: "PATCH" | "POST" | "DELETE", body?: unknown, query = ""): Promise<void> {
  const res = await fetch(`/api/overview/creators/watch${query}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const out = (await res.json()) as { ok: boolean; error?: string };
  if (!out.ok) throw new Error(out.error ?? "failed");
}

export function CreatorWatch({ watch, pickList, onChanged, isMobile }: { watch: WatchPayload; pickList: RosterRef[]; onChanged: () => Promise<void>; isMobile: boolean }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [showAll, setShowAll] = React.useState(false);
  const [showDecided, setShowDecided] = React.useState(false);

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const answer = (v: WatchVideo, status: "ours" | "not_ours" | "pending") => act(`${v.id}:${status}`, () => send("PATCH", { id: v.id, status }));

  // Lead with the videos that mention DreamMe; the rest (her news videos, mostly) stay folded until asked for.
  const likely = watch.pending.filter((v) => v.likely_ours);
  const others = watch.pending.filter((v) => !v.likely_ours);
  const lastChecked = watch.accounts.map((a) => a.last_checked_at).filter(Boolean).sort().pop() ?? null;

  return (
    <Card style={{ marginTop: 14 }} pad={isMobile ? "16px" : "18px 20px"}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <h4 style={{ font: "600 14px var(--font-ui)", color: "var(--ink)", margin: 0 }}>
          Is this ours?{watch.pending.length > 0 && <span style={{ color: "var(--ink-3)", fontWeight: 500 }}> {watch.pending.length} to answer</span>}
        </h4>
        {lastChecked && <span style={small}>Checked {relTime(lastChecked)}</span>}
      </div>
      <div style={{ ...small, marginTop: 4 }}>
        New videos from creator accounts we watch. Yes counts it like a post added by hand; nothing counts until you answer.
      </div>
      {watch.error && <div style={{ marginTop: 12 }}><ErrorBanner>Couldn&apos;t read the list: {watch.error}</ErrorBanner></div>}
      {!watch.ready ? (
        !watch.error && <InfoWell style={{ marginTop: 12 }}>This turns on once migration 0152 has run.</InfoWell>
      ) : (
        <>
          {error && <div style={{ ...small, marginTop: 10, color: "var(--danger-text)" }}>{error}</div>}
          {watch.pending.length === 0 ? (
            <div style={{ ...small, marginTop: 14, color: "var(--ink-2)" }}>
              {watch.accounts.length ? "Nothing to answer. New videos show up here the day after they are posted." : "No accounts are watched yet."}
            </div>
          ) : (
            <>
              {likely.length > 0 ? (
                <ul style={listStyle}>
                  {likely.map((v) => (
                    <Candidate key={v.id} v={v} busy={busy} onAnswer={answer} isMobile={isMobile} />
                  ))}
                </ul>
              ) : (
                <div style={{ ...small, marginTop: 14, color: "var(--ink-2)" }}>No new video mentions DreamMe.</div>
              )}
              {others.length > 0 && (
                <button style={{ ...textButton, marginTop: 12 }} onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
                  {showAll ? "Hide the others" : `Show all (${others.length} more that don't mention DreamMe)`}
                </button>
              )}
              {showAll && others.length > 0 && (
                <ul style={listStyle}>
                  {others.map((v) => (
                    <Candidate key={v.id} v={v} busy={busy} onAnswer={answer} isMobile={isMobile} />
                  ))}
                </ul>
              )}
            </>
          )}

          {watch.decided.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <button style={textButton} onClick={() => setShowDecided(!showDecided)} aria-expanded={showDecided}>
                {showDecided ? "Hide answered" : `Answered recently (${watch.decided.length})`}
              </button>
              {showDecided && (
                <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8 }}>
                  {watch.decided.map((v) => (
                    <li key={v.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{ font: "600 12.5px var(--font-ui)", color: v.status === "ours" ? "var(--success-text)" : "var(--ink-3)", width: 60, flexShrink: 0 }}>
                        {v.status === "ours" ? "Ours" : "Not ours"}
                      </span>
                      <a href={v.url} target="_blank" rel="noreferrer" style={{ ...small, color: "var(--ink-2)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: "none" }}>
                        {firstLine(v.caption) ?? "No caption"}
                      </a>
                      <button style={quiet} disabled={busy != null} onClick={() => answer(v, "pending")}>
                        {busy === `${v.id}:pending` ? "Undoing…" : "Undo"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <Accounts watch={watch} pickList={pickList} busy={busy} act={act} isMobile={isMobile} />
        </>
      )}
    </Card>
  );
}

const listStyle: React.CSSProperties = { listStyle: "none", margin: "12px 0 0", padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 14 };
const firstLine = (s: string | null) => (s ? s.split("\n")[0].trim().slice(0, 160) : null);

function Candidate({ v, busy, onAnswer, isMobile }: { v: WatchVideo; busy: string | null; onAnswer: (v: WatchVideo, s: "ours" | "not_ours") => void; isMobile: boolean }) {
  const [broken, setBroken] = React.useState(false);
  const meta = [`@${v.handle}`, v.creator_name, v.posted_at ? day(v.posted_at) : null, v.views != null ? `${fmtCompact(v.views)} views` : null].filter(Boolean).join(" · ");
  const buttons = (
    <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
      <button style={primary} disabled={busy != null} onClick={() => onAnswer(v, "ours")}>
        {busy === `${v.id}:ours` ? "Adding…" : "Yes, ours"}
      </button>
      <button style={quiet} disabled={busy != null} onClick={() => onAnswer(v, "not_ours")}>
        {busy === `${v.id}:not_ours` ? "Saving…" : "No"}
      </button>
    </div>
  );
  return (
    <li style={{ display: "grid", gridTemplateColumns: isMobile ? "52px minmax(0, 1fr)" : "60px minmax(0, 1fr) auto", gap: 12, alignItems: "center" }}>
      <a href={v.url} target="_blank" rel="noreferrer" title="Open on TikTok" style={{ display: "block", aspectRatio: "9 / 16", borderRadius: 8, overflow: "hidden", background: "var(--surface-2)" }}>
        {v.thumbnail_url && !broken && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={v.thumbnail_url} alt="" loading="lazy" onError={() => setBroken(true)} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        )}
      </a>
      <div style={{ minWidth: 0 }}>
        <a
          href={v.url}
          target="_blank"
          rel="noreferrer"
          style={{ font: "500 13px/1.45 var(--font-ui)", color: "var(--ink)", textDecoration: "none", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
        >
          {firstLine(v.caption) ?? "No caption"}
        </a>
        <div style={{ ...small, marginTop: 3 }}>{meta}</div>
        {v.likely_ours && (
          <div style={{ font: "600 12px/1.5 var(--font-ui)", color: "var(--success-text)", marginTop: 2 }}>Likely ours: {v.likely_reason ?? "mentions DreamMe"}</div>
        )}
        {!v.likely_ours && (!v.transcript_checked_at || v.transcript_note) && (
          <div style={{ ...small, marginTop: 2 }}>{v.transcript_checked_at ? v.transcript_note : "Transcript not read yet"}</div>
        )}
        {isMobile && <div style={{ marginTop: 10 }}>{buttons}</div>}
      </div>
      {!isMobile && buttons}
    </li>
  );
}

function Accounts({
  watch, pickList, busy, act, isMobile,
}: {
  watch: WatchPayload;
  pickList: RosterRef[];
  busy: string | null;
  act: (key: string, fn: () => Promise<void>) => Promise<void>;
  isMobile: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [handle, setHandle] = React.useState("");
  const [who, setWho] = React.useState("");
  const field: React.CSSProperties = { font: "400 13px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line-2)", borderRadius: 9, padding: "8px 10px", minWidth: 0, minHeight: 36 };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const person = pickList.find((p) => p.id === who);
    if (!handle.trim() || !person) return;
    act("account:add", async () => {
      await send("POST", { handle: handle.trim(), creatorId: person.id, creatorName: person.name });
      setHandle("");
      setWho("");
    });
  };

  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--line)" }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ ...small, color: "var(--ink-2)" }}>
          {watch.accounts.length === 0
            ? "Not watching any accounts."
            : `Watching ${watch.accounts.map((a) => `@${a.handle} (${a.creator_name})`).join(", ")}`}
        </div>
        <button style={textButton} onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Done" : "Change accounts"}
        </button>
      </div>
      {open && (
        <>
          {watch.accounts.length > 0 && (
            <ul style={{ listStyle: "none", margin: "10px 0 0", padding: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 8 }}>
              {watch.accounts.map((a) => (
                <li key={a.id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ font: "500 13px var(--font-ui)", color: "var(--ink)" }}>TikTok @{a.handle} · {a.creator_name}</div>
                    <div style={small}>
                      Videos since {day(a.start_at)}
                      {a.last_error ? ` · last check failed: ${a.last_error}` : ""}
                    </div>
                  </div>
                  <button style={quiet} disabled={busy != null} onClick={() => act(`account:${a.id}`, () => send("DELETE", undefined, `?id=${a.id}`))}>
                    Stop watching
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form onSubmit={add} style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr) auto", gap: 8, marginTop: 12 }}>
            <input aria-label="TikTok handle" placeholder="TikTok @handle" value={handle} onChange={(e) => setHandle(e.target.value)} style={field} />
            <select aria-label="Whose account" value={who} onChange={(e) => setWho(e.target.value)} style={field}>
              <option value="">Whose account?</option>
              {pickList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({SOURCE_LABEL[p.source] ?? p.source})
                </option>
              ))}
            </select>
            <button type="submit" disabled={busy != null || !handle.trim() || !who} style={{ ...primary, minHeight: 36, opacity: !handle.trim() || !who ? 0.5 : 1 }}>
              {busy === "account:add" ? "Adding…" : "Watch account"}
            </button>
          </form>
          <div style={{ ...small, marginTop: 6 }}>Videos posted from today on are asked about.</div>
        </>
      )}
    </div>
  );
}
