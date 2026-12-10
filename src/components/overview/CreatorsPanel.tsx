"use client";

/**
 * Overview > Creators: every DreamMe creator post we can see (Sideshift, plus
 * links added by hand), the views on them, what creators sent for paid ads,
 * and what we paid. Laid out after Sideshift's Analytics page (numbers, a
 * daily chart with a side rail, a creator table, top posts), in Porcelain.
 *
 * Its own admin-only route, /api/overview/creators: it shows names and pay,
 * and it never goes through the shared Overview cache. Rules in
 * src/lib/creator-tracker.ts.
 */

import * as React from "react";
import type { DashId } from "../Shell";
import { Card, ErrorBanner, InfoWell, SectionHeader, Segmented, SourceTag, StatStrip, thStyle } from "../porcelain";
import { useIsMobile } from "@/lib/useIsMobile";
import { pctChange, type Kpi, type TrackerCreator, type TrackerPost, type TrackerWindow } from "@/lib/creator-tracker";
import type { TrackerPayload } from "@/lib/creator-tracker-data";
import type { WatchPayload } from "@/lib/creator-watch-data";
import { CreatorWatch } from "./CreatorWatch";
import { EmptyState, GoToLink, fmtCompact, fmtMoney, fmtNum, relTime, shortDay } from "./shared";

type WinKey = "d14" | "d30";
/** /api/overview/creators also carries the "Is this ours?" list. */
type CardPayload = TrackerPayload & { watch?: WatchPayload };
const PLATFORM_LABEL: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", youtube: "YouTube" };
const PLATFORM_SHORT: Record<string, string> = { tiktok: "TikTok", instagram: "IG", facebook: "FB", youtube: "YT" };
const SOURCE_LABEL: Record<string, string> = { sideshift: "Sideshift", trybe: "Trybe", kora: "Kora", manual: "By hand" };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const TOP_SHOWN = 12;

const small: React.CSSProperties = { font: "400 12px/1.5 var(--font-ui)", color: "var(--ink-3)" };
const label: React.CSSProperties = { font: "500 12px var(--font-ui)", color: "var(--ink-3)" };
const figure: React.CSSProperties = { font: "650 18px/1.2 var(--font-ui)", color: "var(--ink)", fontVariantNumeric: "tabular-nums" };
const money = (cents: number | null) => (cents == null ? "—" : fmtMoney(cents / 100, cents % 100 && cents < 100_000 ? 2 : 0));
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function delta(k: Kpi): { delta?: string; deltaFamily?: "success" | "danger" | "neutral" } {
  const p = pctChange(k);
  if (p == null) return {};
  return { delta: `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(0)}%`, deltaFamily: p > 0 ? "success" : p < 0 ? "danger" : "neutral" };
}

/** "Kora/Trybe as of Dec 9", or why there is no date. */
function freshness(asOf: Record<string, string>): string {
  const dates = ["kora", "trybe"].map((s) => asOf[s]).filter(Boolean).sort();
  if (!dates.length) return "Kora/Trybe not loaded yet";
  return `Kora/Trybe as of ${shortDay(dates[0])}`;
}

export function CreatorsPanel({ onNavigate, refreshKey }: { onNavigate: (id: DashId) => void; refreshKey: number }) {
  const isMobile = useIsMobile();
  const [data, setData] = React.useState<CardPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [win, setWin] = React.useState<WinKey>("d14");

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/overview/creators", { cache: "no-store" });
      const body = (await res.json()) as ({ ok: true } & CardPayload) | { ok: false; error: string };
      if (!body.ok) throw new Error(body.error);
      setData(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => {
    load();
  }, [load, refreshKey]);

  const header = (
    <SectionHeader
      family="accent"
      icon="UserOutline"
      title="Creators"
      meta={data && !isMobile ? freshness(data.asOf) : undefined}
      right={
        <span style={{ display: "inline-flex", alignItems: "center", gap: 14 }}>
          <Segmented size="sm" value={win} onChange={(v) => setWin(v as WinKey)} options={[{ value: "d14", label: "14 days" }, { value: "d30", label: "30 days" }]} />
          {!isMobile && <GoToLink label="Creator Performance" onClick={() => onNavigate("creator-performance")} />}
        </span>
      }
    />
  );

  if (!data) {
    return (
      <section>
        {header}
        {error ? <ErrorBanner>Couldn&apos;t load creators: {error}</ErrorBanner> : <Card><div style={{ ...small, textAlign: "center", padding: "18px 0" }}>Loading creators…</div></Card>}
      </section>
    );
  }

  const w = data.windows[win];
  return (
    <section>
      {header}
      {error && <ErrorBanner>Couldn&apos;t refresh creators: {error}</ErrorBanner>}
      <Kpis w={w} data={data} isMobile={isMobile} />
      {isMobile && <div style={{ ...small, marginTop: 8 }}>{freshness(data.asOf)}</div>}
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(0, 1fr) 260px", gap: 14, marginTop: 14 }}>
        <Card pad={isMobile ? "16px" : "18px 20px"}>
          <DailyChart w={w} height={isMobile ? 120 : 190} />
        </Card>
        <Rail w={w} data={data} />
      </div>
      <CreatorTable creators={w.creators} days={w.days} isMobile={isMobile} onOpen={() => onNavigate("creator-performance")} />
      <TopPosts posts={w.topPosts} isMobile={isMobile} />
      {data.watch && <CreatorWatch watch={data.watch} pickList={data.pickList} onChanged={load} isMobile={isMobile} />}
      <ManualPosts data={data} onChanged={load} isMobile={isMobile} />
    </section>
  );
}

// ---------------------------------------------------------------------------

function Kpis({ w, data, isMobile }: { w: TrackerWindow; data: TrackerPayload; isMobile: boolean }) {
  const s = w.submissions;
  return (
    <StatStrip
      minColWidth={isMobile ? 140 : 160}
      stats={[
        { label: "Views", value: fmtCompact(w.views.value), note: "on posts from these days" },
        { label: "Posts", value: fmtNum(w.posts.value), ...delta(w.posts), note: `${fmtNum(w.posts.prev)} the ${w.days} days before` },
        { label: "Creators posting", value: fmtNum(w.creatorsPosting.value), ...delta(w.creatorsPosting), note: `${fmtNum(w.creatorsPosting.prev)} before` },
        {
          label: "Ad videos sent",
          value: fmtNum(s.pending + s.approved + s.other),
          note: `${s.pending} to review · ${s.approved} approved`,
        },
        {
          label: "Paid on Sideshift",
          value: data.payoutsError ? "—" : money(w.paidCents),
          note: data.payoutsError ? "payouts unreadable" : `${money(w.owedCents)} still owed`,
        },
      ]}
    />
  );
}

function DailyChart({ w, height }: { w: TrackerWindow; height: number }) {
  const [hover, setHover] = React.useState<number | null>(null);
  const known = w.daily.filter((d) => d.gained != null);
  const max = Math.max(1, ...known.map((d) => d.gained!));
  const total = known.reduce((n, d) => n + d.gained!, 0);
  const missing = w.daily.length - known.length;
  const active = hover != null ? w.daily[hover] : null;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={label}>Views gained in these days</div>
          <div style={{ ...figure, fontSize: 24, marginTop: 4 }}>{known.length ? fmtNum(total) : "—"}</div>
        </div>
        <div style={{ ...small, fontVariantNumeric: "tabular-nums", minHeight: 18 }}>
          {active ? `${shortDay(active.date)}: ${active.gained == null ? "no snapshot" : `${fmtNum(active.gained)} views`}` : ""}
        </div>
      </div>
      <div
        style={{ display: "flex", alignItems: "flex-end", gap: 3, height, marginTop: 14, borderBottom: "1px solid var(--chart-grid)" }}
        onMouseLeave={() => setHover(null)}
      >
        {w.daily.map((d, i) => (
          <div
            key={d.date}
            onMouseEnter={() => setHover(i)}
            title={`${shortDay(d.date)} · ${d.gained == null ? "no snapshot that day" : `${fmtNum(d.gained)} views`}`}
            style={{ flex: 1, minWidth: 0, height: "100%", display: "flex", alignItems: "flex-end", borderRadius: "5px 5px 0 0", background: hover === i ? "var(--surface-2)" : "transparent" }}
          >
            {d.gained == null ? (
              <div style={{ width: "100%", height: 10, borderTop: "1px dashed var(--line-2)" }} />
            ) : (
              <div style={{ width: "100%", height: Math.max(2, (d.gained / max) * (height - 6)), background: "var(--cat-1)", borderRadius: "4px 4px 0 0" }} />
            )}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6, ...small, fontSize: 11 }}>
        <span>{shortDay(w.daily[0].date)}</span>
        <span>{shortDay(w.daily[w.daily.length - 1].date)}</span>
      </div>
      <div style={{ ...small, marginTop: 10 }}>
        Views DreamMe posts gained each day, from the daily view check.
        {missing > 0 && ` ${missing} ${missing === 1 ? "day has" : "days have"} no check and ${missing === 1 ? "is" : "are"} left blank.`}
      </div>
    </div>
  );
}

function Rail({ w, data }: { w: TrackerWindow; data: TrackerPayload }) {
  const peak = w.daily.reduce<{ date: string; gained: number } | null>((b, d) => (d.gained != null && (!b || d.gained > b.gained) ? { date: d.date, gained: d.gained } : b), null);
  const maxDay = Math.max(1, ...w.weekdays);
  const paid = w.paidCents ?? 0;
  const owed = w.owedCents ?? 0;
  const block: React.CSSProperties = { paddingBottom: 14, marginBottom: 14, borderBottom: "1px solid var(--line)" };
  return (
    <Card pad="18px 20px">
      <div style={block}>
        <div style={label}>Best day</div>
        <div style={{ ...figure, marginTop: 4 }}>{peak ? fmtNum(peak.gained) : "—"}</div>
        <div style={small}>{peak ? shortDay(peak.date) : "No daily checks yet"}</div>
      </div>
      <div style={block}>
        <div style={label}>Views per post</div>
        <div style={{ ...figure, marginTop: 4 }}>{w.avgViewsPerPost == null ? "—" : fmtNum(w.avgViewsPerPost)}</div>
        <div style={small}>{w.avgViewsPerPost == null ? "No posts in these days" : "average, posts made in these days"}</div>
      </div>
      <div style={block}>
        <div style={label}>Ads running</div>
        <div style={{ ...figure, marginTop: 4 }}>{w.adsLive == null ? "—" : fmtNum(w.adsLive)}</div>
        <div style={small}>{w.adsLive == null ? "Trybe and Kora report this; not loaded yet" : `from creator videos, ${freshness(data.asOf)}`}</div>
      </div>
      <div style={block}>
        <div style={label}>Sideshift pay</div>
        {data.payoutsError ? (
          <div style={{ ...small, marginTop: 4 }}>Couldn&apos;t read payouts: {data.payoutsError}</div>
        ) : (
          <>
            <div style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", background: "var(--bg-2)", marginTop: 8 }}>
              {paid + owed > 0 && <div style={{ width: `${(paid / (paid + owed)) * 100}%`, background: "var(--cat-3)" }} />}
              {owed > 0 && <div style={{ width: `${(owed / (paid + owed)) * 100}%`, background: "var(--cat-1)" }} />}
            </div>
            <div style={{ ...small, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
              {money(w.paidCents)} paid · {money(w.owedCents)} owed
            </div>
          </>
        )}
        <div style={small}>
          {w.earnedCents == null ? "Trybe and Kora pay not loaded yet" : `Trybe and Kora: ${money(w.earnedCents)} earned to date (paid and owed together)`}
        </div>
      </div>
      <div>
        <div style={label}>Days creators post</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 4, marginTop: 8 }}>
          {w.weekdays.map((n, i) => (
            <div key={i} title={`${WEEKDAYS[i]}: ${n} posts`} style={{ textAlign: "center" }}>
              <div
                style={{
                  height: 26,
                  borderRadius: 6,
                  background: n ? `color-mix(in srgb, var(--cat-1) ${Math.round(18 + (n / maxDay) * 82)}%, var(--surface))` : "var(--bg-2)",
                }}
              />
              <div style={{ ...small, fontSize: 10.5, marginTop: 3 }}>{WEEKDAYS[i].slice(0, 2)}</div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function postsLine(c: TrackerCreator): string {
  const parts = Object.entries(c.posts).map(([p, n]) => `${n} ${PLATFORM_SHORT[p] ?? p}`);
  return parts.length ? parts.join(" · ") : "No posts";
}

function payCell(c: TrackerCreator): string {
  if (c.paidCents != null && c.paidCents > 0) return `${money(c.paidCents)} paid`;
  if (c.earnedCents != null && c.earnedCents > 0) return `${money(c.earnedCents)} earned`;
  return "—";
}

function CreatorTable({ creators, days, isMobile, onOpen }: { creators: TrackerCreator[]; days: number; isMobile: boolean; onOpen: () => void }) {
  if (!creators.length) {
    return (
      <div style={{ marginTop: 14 }}>
        <EmptyState title={`No creator activity in the last ${days} days`}>No DreamMe posts, ad videos or payouts in this window.</EmptyState>
      </div>
    );
  }
  const plats = ["tiktok", "instagram", "facebook", "youtube"];
  const td: React.CSSProperties = { padding: "10px 16px", font: "400 13px var(--font-ui)", color: "var(--ink-2)", fontVariantNumeric: "tabular-nums", textAlign: "right", borderBottom: "1px solid var(--line)", whiteSpace: "nowrap" };
  const sources = (c: TrackerCreator) => (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
      {c.sources.map((s) => (
        <SourceTag key={s} size={9.5}>{SOURCE_LABEL[s] ?? s}</SourceTag>
      ))}
    </span>
  );
  return (
    <Card pad={0} style={{ marginTop: 14, overflow: "hidden" }}>
      {isMobile ? (
        creators.map((c) => (
          <button key={c.key} onClick={onOpen} className="dm-tile dm-tile-cell" style={{ display: "block", width: "100%", textAlign: "left", background: "transparent", border: "none", borderBottom: "1px solid var(--line)", padding: "12px 16px", cursor: "pointer" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ font: "600 14px var(--font-ui)", color: "var(--ink)" }}>{c.name}</span>
              {sources(c)}
            </div>
            <div style={{ ...small, marginTop: 4 }}>
              {[postsLine(c), c.postCount ? `${fmtCompact(c.views)} views` : null, c.submissions.pending ? `${c.submissions.pending} to review` : null, c.submissions.approved ? `${c.submissions.approved} approved` : null, payCell(c) !== "—" ? payCell(c) : null]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </button>
        ))
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={thStyle("left")}>Creator</th>
                {plats.map((p) => (
                  <th key={p} style={thStyle()}>{PLATFORM_SHORT[p]}</th>
                ))}
                <th style={thStyle()}>Views</th>
                <th style={thStyle()}>Ad videos</th>
                <th style={thStyle()}>Pay</th>
                <th style={thStyle()}>Last post</th>
              </tr>
            </thead>
            <tbody>
              {creators.map((c) => (
                <tr key={c.key} onClick={onOpen} className="dm-tile dm-tile-cell" style={{ cursor: "pointer" }} title="Open in Creator Performance">
                  <td style={{ ...td, textAlign: "left", whiteSpace: "normal" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ font: "600 13.5px var(--font-ui)", color: "var(--ink)" }}>{c.name}</span>
                      {sources(c)}
                    </div>
                  </td>
                  {plats.map((p) => (
                    <td key={p} style={{ ...td, color: c.posts[p] ? "var(--ink)" : "var(--ink-4)" }}>{c.posts[p] ?? "–"}</td>
                  ))}
                  <td style={{ ...td, color: "var(--ink)", fontWeight: 600 }}>{c.postCount ? fmtCompact(c.views) : "–"}</td>
                  <td style={td}>
                    {c.submissions.pending + c.submissions.approved + c.submissions.other === 0
                      ? "–"
                      : [c.submissions.pending && `${c.submissions.pending} to review`, c.submissions.approved && `${c.submissions.approved} approved`, c.submissions.other && `${c.submissions.other} sent back`].filter(Boolean).join(" · ")}
                  </td>
                  <td style={td}>{payCell(c)}</td>
                  <td style={td}>{c.lastPostAt ? day(c.lastPostAt) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------

function TopPosts({ posts, isMobile }: { posts: TrackerPost[]; isMobile: boolean }) {
  const [sort, setSort] = React.useState<"views" | "new">("views");
  if (!posts.length) return null;
  const shown = (sort === "views" ? posts : [...posts].sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? ""))).slice(0, TOP_SHOWN);
  return (
    <Card style={{ marginTop: 14 }} pad={isMobile ? "16px" : "18px 20px"}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
        <h4 style={{ font: "600 14px var(--font-ui)", color: "var(--ink)", margin: 0 }}>Top posts</h4>
        <Segmented size="sm" value={sort} onChange={(v) => setSort(v as "views" | "new")} options={[{ value: "views", label: "Most views" }, { value: "new", label: "Newest" }]} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${isMobile ? 104 : 128}px, 1fr))`, gap: 12 }}>
        {shown.map((p) => (
          <PostTile key={p.id} p={p} />
        ))}
      </div>
    </Card>
  );
}

function PostTile({ p }: { p: TrackerPost }) {
  const [broken, setBroken] = React.useState(false);
  const thumb = p.thumbnail && !broken;
  const inner = (
    <>
      <div style={{ position: "relative", aspectRatio: "9 / 16", borderRadius: 10, overflow: "hidden", background: "var(--surface-2)", border: "1px solid var(--line)" }}>
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.thumbnail!} alt="" loading="lazy" onError={() => setBroken(true)} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        ) : (
          <div style={{ padding: "12px 10px", font: "400 11.5px/1.45 var(--font-ui)", color: "var(--ink-3)", overflow: "hidden", height: "100%", boxSizing: "border-box" }}>
            {p.text ?? "No caption"}
          </div>
        )}
        <span
          style={{
            position: "absolute", left: 7, bottom: 7, padding: "3px 8px", borderRadius: 999,
            background: "rgba(29,29,31,.72)", color: "#F5F5F7", font: "650 11.5px var(--font-ui)", fontVariantNumeric: "tabular-nums",
          }}
        >
          {p.views == null ? "views —" : `${fmtCompact(p.views)} views`}
        </span>
      </div>
      <div style={{ marginTop: 7, font: "600 12px var(--font-ui)", color: "var(--ink)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {PLATFORM_LABEL[p.platform] ?? p.platform} · {p.handle ? `@${p.handle}` : p.creatorName}
      </div>
      <div style={{ ...small, fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {[p.handle ? p.creatorName : null, p.postedAt ? day(p.postedAt) : null, p.manual ? "added by hand" : null].filter(Boolean).join(" · ")}
      </div>
    </>
  );
  return p.url ? (
    <a href={p.url} target="_blank" rel="noreferrer" style={{ textDecoration: "none", minWidth: 0 }}>
      {inner}
    </a>
  ) : (
    <div style={{ minWidth: 0 }}>{inner}</div>
  );
}

// ---------------------------------------------------------------------------

function ManualPosts({ data, onChanged, isMobile }: { data: TrackerPayload; onChanged: () => Promise<void>; isMobile: boolean }) {
  const [url, setUrl] = React.useState("");
  const [who, setWho] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const field: React.CSSProperties = { font: "400 13px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line-2)", borderRadius: 9, padding: "8px 10px", minWidth: 0, minHeight: 36 };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const person = data.pickList.find((p) => p.id === who);
    if (!url.trim() || !person) return setMsg({ ok: false, text: "Paste a post link and pick who made it." });
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/overview/creators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim(), creatorId: person.id, creatorName: person.name }),
      });
      const body = (await res.json()) as { ok: boolean; error?: string; post?: { views: number | null; views_note: string | null } };
      if (!body.ok) throw new Error(body.error ?? "failed");
      setUrl("");
      setMsg({ ok: true, text: body.post?.views != null ? `Tracking it: ${fmtNum(body.post.views)} views now.` : `Tracking it. ${body.post?.views_note ?? "No view count yet."}` });
      await onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/overview/creators?id=${id}`, { method: "DELETE" });
      const body = (await res.json()) as { ok: boolean; error?: string };
      if (!body.ok) throw new Error(body.error ?? "failed");
      await onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ marginTop: 14 }} pad={isMobile ? "16px" : "18px 20px"}>
      <h4 style={{ font: "600 14px var(--font-ui)", color: "var(--ink)", margin: 0 }}>Posts added by hand</h4>
      <div style={{ ...small, marginTop: 4 }}>For DreamMe posts no platform tracks. They count toward posts and views, never toward pay.</div>
      {!data.manualReady ? (
        <InfoWell style={{ marginTop: 12 }}>Adding links turns on once migration 0151 has run.</InfoWell>
      ) : (
        <>
          <form onSubmit={add} style={{ display: "grid", gridTemplateColumns: isMobile ? "minmax(0, 1fr)" : "minmax(0, 2fr) minmax(0, 1fr) auto", gap: 8, marginTop: 12 }}>
            <input aria-label="Post link" placeholder="Paste a TikTok, Instagram or Facebook post link" value={url} onChange={(e) => setUrl(e.target.value)} style={field} />
            <select aria-label="Creator" value={who} onChange={(e) => setWho(e.target.value)} style={field}>
              <option value="">Who made it?</option>
              {data.pickList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({SOURCE_LABEL[p.source] ?? p.source})
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={busy}
              style={{ font: "600 13px var(--font-ui)", color: "var(--on-accent)", background: busy ? "var(--ink-4)" : "var(--accent)", border: "none", borderRadius: 9, padding: "8px 16px", minHeight: 36, cursor: busy ? "default" : "pointer", whiteSpace: "nowrap" }}
            >
              {busy ? "Reading the post…" : "Track post"}
            </button>
          </form>
          {msg && <div style={{ ...small, marginTop: 8, color: msg.ok ? "var(--success-text)" : "var(--danger-text)" }}>{msg.text}</div>}
          {data.manual.length > 0 && (
            <ul style={{ listStyle: "none", margin: "12px 0 0", padding: 0 }}>
              {data.manual.map((m) => (
                <li key={m.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <a href={m.url} target="_blank" rel="noreferrer" style={{ font: "500 13px var(--font-ui)", color: "var(--ink)", textDecorationColor: "var(--line-2)", textUnderlineOffset: 3 }}>
                      {m.creator_name} · {PLATFORM_LABEL[m.platform] ?? m.platform}
                    </a>
                    <div style={small}>
                      {m.views == null ? `Views —: ${m.views_note ?? "not read yet"}` : `${fmtNum(m.views)} views, checked ${relTime(m.views_checked_at)}`}
                    </div>
                  </div>
                  <button onClick={() => remove(m.id)} disabled={busy} style={{ font: "500 12.5px var(--font-ui)", color: "var(--ink-3)", background: "transparent", border: "1px solid var(--line-2)", borderRadius: 9, padding: "6px 12px", cursor: "pointer" }}>
                    Stop tracking
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}
