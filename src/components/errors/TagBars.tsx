"use client";

/**
 * Issue drawer: where an issue happens. Every event counted by app version,
 * OS and device (err_issue_tags, migration 0129), as the top five of each
 * with the rest folded into one line.
 */
import * as React from "react";
import { tagBreakdown, type TagRow } from "@/lib/errors/view";
import { n, shortRelease } from "./shared";

const share = (v: number) => (v > 0 && v < 0.01 ? "<1%" : `${Math.round(v * 100)}%`);

function Column({ title, rows, tagKey, label }: { title: string; rows: TagRow[]; tagKey: string; label: (v: string) => string }) {
  const b = tagBreakdown(rows, tagKey);
  if (b.total === 0) return null;
  const line = (name: string, events: number, part: number, key: string, muted = false) => (
    <li key={key} style={{ margin: "0 0 9px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, font: "400 12.5px/1.4 var(--font-ui)" }}>
        <span title={name} style={{ color: muted ? "var(--ink-3)" : "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
          {name}
        </span>
        <span style={{ color: "var(--ink-3)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }} title={`${n(events)} events`}>
          {share(part)}
        </span>
      </div>
      <div aria-hidden style={{ height: 4, borderRadius: 2, background: "var(--bg-2)", marginTop: 4 }}>
        <div style={{ width: `${Math.max(1.5, part * 100)}%`, height: "100%", borderRadius: 2, background: muted ? "var(--line-2)" : "var(--chart-bar)" }} />
      </div>
    </li>
  );
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ font: "400 12px var(--font-ui)", color: "var(--ink-3)", marginBottom: 8 }}>{title}</div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {b.top.map((r) => line(label(r.value), r.events, r.share, r.value))}
        {b.other && line(`${n(b.other.values)} more`, b.other.events, b.other.share, "__other", true)}
      </ul>
    </div>
  );
}

export function TagBars({ tags, server }: { tags: TagRow[]; server: boolean }) {
  const has = (k: string) => tags.some((t) => t.key === k && t.events > 0);
  if (!has("release") && !has("os") && !has("device")) return null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "6px 28px" }}>
      <Column title={server ? "Deploy" : "App version"} rows={tags} tagKey="release" label={(v) => shortRelease(v)} />
      <Column title="OS" rows={tags} tagKey="os" label={(v) => v} />
      <Column title="Device" rows={tags} tagKey="device" label={(v) => v} />
    </div>
  );
}
