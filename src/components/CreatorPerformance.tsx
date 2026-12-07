"use client";

/**
 * Creator Performance tab: one row per creator who is accepted or posting,
 * with their source, program, videos and views per platform across Sideshift,
 * Trybe and Kora. A creator whose every recent video is under 500 views is
 * marked and sorted to the top; the same rule feeds the Overview alert.
 * The rules are in src/lib/creator-performance.ts.
 */

import * as React from "react";
import { PageHeader } from "./Shell";
import { Icons } from "./Icons";
import { CategoryTag, ErrorBanner, FilterPill, InfoWell, Segmented, SourceTag, Sparkline } from "./porcelain";
import { useIsMobile } from "@/lib/useIsMobile";
import { ALERT_WINDOW_DAYS, VIEW_FLOOR, type PerfCreator, type PerfVideo, type WindowKey } from "@/lib/creator-performance";
import type { CreatorPerformancePayload } from "@/lib/creator-performance-data";

const SOURCE_LABEL: Record<string, string> = { sideshift: "Sideshift", trybe: "Trybe", kora: "Kora", instagram: "Instagram", tiktok: "TikTok" };
const PLATFORM_LABEL: Record<string, string> = { tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", youtube: "YouTube" };
const PLATFORM_ORDER = ["tiktok", "instagram", "facebook", "youtube"];
const WINDOW_LABEL: Record<WindowKey, string> = { d14: "Last 14 days", d30: "Last 30 days", all: "All time" };
const WINDOW_WORDS: Record<WindowKey, string> = { d14: "in the last 14 days", d30: "in the last 30 days", all: "so far" };

const num = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K` : String(n);
const money = (cents: number) => `$${(cents / 100).toLocaleString(undefined, { maximumFractionDigits: cents >= 10_000 ? 0 : 2 })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const linkStyle: React.CSSProperties = { font: "500 12.5px var(--font-ui)", color: "var(--accent-text)", textDecoration: "none" };
const labelStyle: React.CSSProperties = { font: "500 11.5px var(--font-ui)", color: "var(--ink-3)" };
const figure: React.CSSProperties = { font: "650 16px var(--font-ui)", color: "var(--ink)", fontVariantNumeric: "tabular-nums", letterSpacing: "-0.01em" };
const small: React.CSSProperties = { font: "500 12px/1.5 var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" };

type Filter = "everyone" | "flagged" | "active";

/** What a paid-ad creator has handed in, as one line. Null when the source gave us nothing to say. */
function deliveredLine(c: PerfCreator): string | null {
  const d = c.delivered;
  if (!d) return null;
  const parts: string[] = [];
  if (d.submitted != null) parts.push(d.submitted ? `${plural(d.submitted, "video")} sent` : "No video sent yet");
  if (d.approved) parts.push(`${d.approved} approved`);
  if (d.adsLive) parts.push(`${plural(d.adsLive, "ad")} live`);
  if (d.spendCents) parts.push(`${money(d.spendCents)} spent`);
  if (d.impressions) parts.push(`${num(d.impressions)} impressions`);
  if (d.earningsCents) parts.push(`${money(d.earningsCents)} paid`);
  return parts.length ? parts.join(" · ") : null;
}

function factsLine(c: PerfCreator, win: WindowKey, rosterReady: boolean): string {
  const parts: string[] = [];
  if (c.status === "ended") parts.push("Contract ended");
  else if (c.status === "unknown" && rosterReady) parts.push("Not on a current roster");
  if (c.lastVideoAt) parts.push(`Last video ${day(c.lastVideoAt)}`);
  else if (c.joinedAt) parts.push(`Joined ${day(c.joinedAt)}`);
  const other = c.windows[win].otherBrand;
  if (other) parts.push(`${plural(other, "video")} for other brands not counted`);
  return parts.join(" · ");
}

function VideoList({ videos, isMobile }: { videos: PerfVideo[]; isMobile: boolean }) {
  // Thumbnails only exist for posts synced after the detail columns were added; without any, the column is left out.
  const thumbs = videos.some((v) => v.thumbnail);
  const cols = `${thumbs ? "44px " : ""}minmax(0, 1fr) ${isMobile ? "auto" : "96px 72px 84px"}`;
  return (
    <ul style={{ listStyle: "none", margin: "14px 0 0", padding: "4px 0 0", borderTop: "1px solid var(--line)", display: "grid" }}>
      {videos.map((v) => {
        const low = v.judged && (v.views ?? 0) < VIEW_FLOOR;
        const tone = v.brand ? "var(--ink)" : "var(--ink-3)";
        return (
          <li
            key={v.id}
            style={{
              display: "grid", gridTemplateColumns: cols, gap: isMobile ? 10 : 16,
              alignItems: "center", padding: "8px 0", borderBottom: "1px solid var(--line)",
            }}
          >
            {thumbs && (
              <div style={{ width: 44, aspectRatio: "9 / 16", borderRadius: 6, overflow: "hidden", background: "var(--bg-2)" }}>
                {v.thumbnail && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={v.thumbnail} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block", opacity: v.brand ? 1 : 0.55 }} />
                )}
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ font: "400 13px/1.45 var(--font-ui)", color: tone, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {v.text || "No caption"}
              </div>
              <div style={small}>
                {[
                  isMobile ? PLATFORM_LABEL[v.platform] ?? v.platform : null,
                  isMobile && v.postedAt ? day(v.postedAt) : null,
                  v.brand ? null : "Other brand, not counted",
                  low && !isMobile ? `Under ${VIEW_FLOOR} views` : null,
                ].filter(Boolean).join(" · ")}
                {v.url && (
                  <>
                    {(isMobile || !v.brand || low) && " · "}
                    <a href={v.url} target="_blank" rel="noreferrer" style={linkStyle}>{isMobile ? "Open" : "Open the post"}</a>
                  </>
                )}
              </div>
            </div>
            {!isMobile && <div style={{ ...small, color: tone }}>{PLATFORM_LABEL[v.platform] ?? v.platform}</div>}
            {!isMobile && <div style={{ ...small, color: tone }}>{v.postedAt ? day(v.postedAt) : ""}</div>}
            <div style={{ ...figure, fontSize: 14, textAlign: "right", color: low ? "var(--warning-text)" : tone }}>
              {v.views == null ? "" : num(v.views)}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function CreatorRow({
  c, win, platforms, columns, isMobile, rosterReady,
}: {
  c: PerfCreator; win: WindowKey; platforms: string[]; columns: string; isMobile: boolean; rosterReady: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const w = c.windows[win];
  const tracks = c.track === "both" ? ["paid_ads", "ugc"] : c.track ? [c.track] : [];
  const facts = factsLine(c, win, rosterReady);
  const delivered = deliveredLine(c);
  const hasTrend = c.trend.some((n) => n > 0);
  // A creator who only makes ad videos has no public posts to count: show what they handed in instead of a row of zeros.
  const adsOnly = c.windows.all.videos === 0 && c.delivered != null && c.source !== "sideshift";
  const handleLinks = [
    c.handles?.tiktok && { label: `TikTok @${c.handles.tiktok}`, href: `https://www.tiktok.com/@${c.handles.tiktok}` },
    c.handles?.instagram && { label: `Instagram @${c.handles.instagram}`, href: `https://www.instagram.com/${c.handles.instagram}/` },
  ].filter(Boolean) as { label: string; href: string }[];

  const cell = (p: string) => {
    const s = w.platforms.find((x) => x.platform === p);
    const low = win === "d14" && !!c.alert?.platforms.some((x) => x.platform === p);
    return (
      <div key={p} style={{ minWidth: isMobile ? 84 : 0 }}>
        {isMobile && <div style={labelStyle}>{PLATFORM_LABEL[p] ?? p}</div>}
        <div style={{ ...figure, color: s ? "var(--ink)" : "var(--ink-4)" }}>{s ? num(s.views) : "0"}</div>
        {s && (
          <div style={{ ...small, color: low ? "var(--warning-text)" : "var(--ink-3)" }}>
            {/* Two unbreakable halves: a narrow column wraps between them, never inside one. */}
            <span style={{ whiteSpace: "nowrap" }}>{plural(s.videos, "video")}{s.best != null && s.videos > 1 ? "," : ""}</span>
            {s.best != null && s.videos > 1 && <>{" "}<span style={{ whiteSpace: "nowrap" }}>best {num(s.best)}</span></>}
          </div>
        )}
      </div>
    );
  };

  const toggle = c.videos.length > 0 && (
    <button
      type="button"
      aria-expanded={open}
      onClick={() => setOpen((o) => !o)}
      style={{
        display: "inline-flex", alignItems: "center", gap: 4, minHeight: 32, padding: "0 4px", border: 0, background: "none", cursor: "pointer",
        font: "600 12.5px var(--font-ui)", color: "var(--accent-text)", whiteSpace: "nowrap",
      }}
    >
      {open ? "Hide videos" : "See videos"}
      <Icons.ChevronDown size={14} style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 160ms cubic-bezier(0.16, 1, 0.3, 1)" }} />
    </button>
  );

  return (
    <article
      style={{
        padding: isMobile ? "14px 16px" : "16px 22px", background: "var(--surface)", borderRadius: 16,
        border: `1px solid ${c.alert ? "var(--warning)" : "var(--line)"}`, boxShadow: "var(--shadow-card)",
      }}
    >
      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : columns, gap: isMobile ? 12 : 16, alignItems: "start" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9, flexWrap: "wrap" }}>
            {c.avatarUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.avatarUrl} alt="" width={28} height={28} style={{ borderRadius: 999, objectFit: "cover", border: "1px solid var(--line)" }} />
            )}
            <h3 style={{ margin: 0, font: "650 15.5px var(--font-ui)", color: "var(--ink)", letterSpacing: "-0.01em" }}>{c.name}</h3>
            <SourceTag size={10.5}>{SOURCE_LABEL[c.source] ?? c.source}</SourceTag>
            {tracks.map((t) => (
              <CategoryTag key={t} family={t === "paid_ads" ? "accent" : "info"} size={10.5}>{t === "paid_ads" ? "Paid ads" : "UGC"}</CategoryTag>
            ))}
            {!tracks.length && <CategoryTag family="neutral" size={10.5}>Program not set</CategoryTag>}
          </div>
          {facts && <div style={{ ...small, marginTop: 6 }}>{facts}</div>}
          {delivered && !adsOnly && <div style={{ ...small, marginTop: 2, color: "var(--ink-2)" }}>{delivered}</div>}
        </div>

        {adsOnly ? (
          <div style={{ gridColumn: isMobile ? "auto" : "2 / -1", font: "500 13px/1.5 var(--font-ui)", color: "var(--ink-2)", fontVariantNumeric: "tabular-nums", paddingTop: isMobile ? 0 : 2 }}>
            {delivered ?? "Nothing sent yet"}
          </div>
        ) : isMobile ? (
          <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-start" }}>
            {w.videos ? (
              <div style={{ minWidth: 64 }}>
                <div style={labelStyle}>Videos</div>
                <div style={figure}>{w.videos}</div>
              </div>
            ) : (
              <div style={{ ...small, alignSelf: "center" }}>No videos {WINDOW_WORDS[win]}</div>
            )}
            {platforms.filter((p) => w.platforms.some((x) => x.platform === p)).map(cell)}
            {hasTrend && (
              <div style={{ minWidth: 120 }}>
                <div style={labelStyle}>Gained in 7 days</div>
                <div style={figure}>+{num(c.gained7)}</div>
              </div>
            )}
            <div style={{ marginLeft: "auto", alignSelf: "center" }}>{toggle}</div>
          </div>
        ) : (
          <>
            {w.videos ? (
              <>
                <div style={figure}>{w.videos}</div>
                {platforms.map(cell)}
              </>
            ) : (
              <div style={{ ...small, gridColumn: `2 / span ${platforms.length + 1}`, paddingTop: 3 }}>No videos {WINDOW_WORDS[win]}</div>
            )}
            <div>
              {hasTrend ? (
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ width: 84, flex: "none" }}>
                    <Sparkline values={c.trend} family={c.alert ? "warning" : "accent"} height={26} />
                  </div>
                  <div style={{ ...figure, fontSize: 14 }}>+{num(c.gained7)}</div>
                </div>
              ) : (
                <div style={{ ...small, paddingTop: 3 }}>{w.videos ? "No new views" : ""}</div>
              )}
            </div>
            <div style={{ textAlign: "right" }}>{toggle}</div>
          </>
        )}
      </div>

      {c.alert && (
        <div
          role="status"
          style={{
            marginTop: 12, display: "flex", alignItems: "flex-start", gap: 8, padding: "9px 12px", borderRadius: 10,
            background: "var(--warning-soft)", color: "var(--warning-text)", font: "600 12.5px/1.5 var(--font-ui)", fontVariantNumeric: "tabular-nums",
          }}
        >
          <Icons.TriAlert size={15} style={{ flex: "none", marginTop: 1 }} />
          <span>
            {c.alert.videos === 1 ? "The one video" : `All ${c.alert.videos} videos`} from the last {ALERT_WINDOW_DAYS} days {c.alert.videos === 1 ? "is" : "are"} under {VIEW_FLOOR} views
            {c.alert.platforms.length > 1 ? ` on ${c.alert.platforms.map((p) => PLATFORM_LABEL[p.platform] ?? p.platform).join(" and ")}` : ""}. Best so far {num(c.alert.best)}.
          </span>
        </div>
      )}

      {open && (
        <>
          {(c.programs.length > 0 || handleLinks.length > 0) && (
            <div style={{ marginTop: 12, display: "flex", gap: 14, flexWrap: "wrap", alignItems: "baseline" }}>
              {c.programs.length > 0 && <span style={small}>{c.programs.join(", ")}</span>}
              {handleLinks.map((h) => <a key={h.href} href={h.href} target="_blank" rel="noreferrer" style={linkStyle}>{h.label}</a>)}
            </div>
          )}
          <VideoList videos={c.videos} isMobile={isMobile} />
        </>
      )}
    </article>
  );
}

export function CreatorPerformance() {
  const [data, setData] = React.useState<CreatorPerformancePayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [win, setWin] = React.useState<WindowKey>("d14");
  const [filter, setFilter] = React.useState<Filter>("everyone");
  const [source, setSource] = React.useState("all");
  const isMobile = useIsMobile(1240); // the sidebar takes ~230px, so the column layout needs a wide window

  React.useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/creator-performance", { cache: "no-store" });
        const j = await res.json();
        if (!j.ok) throw new Error(j.error || `HTTP ${res.status}`);
        setData(j);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  const all = data?.creators ?? [];
  const active = all.filter((c) => c.status === "active");
  const flagged = all.filter((c) => c.alert);
  const pool = filter === "flagged" ? flagged : filter === "active" ? active : all;
  const sources = Array.from(new Set(pool.map((c) => c.source)));
  const shown = pool.filter((c) => source === "all" || c.source === source);

  // Only the platforms someone in view posted on in this window get a column.
  const seen = new Set(shown.flatMap((c) => c.windows[win].platforms.map((p) => p.platform)));
  const platforms = PLATFORM_ORDER.filter((p) => seen.has(p) || p === "tiktok" || p === "instagram");
  const columns = `minmax(170px, 1.8fr) 52px repeat(${platforms.length}, minmax(88px, 1fr)) minmax(140px, 1.2fr) 104px`;

  const posted = shown.filter((c) => c.windows[win].videos > 0).length;
  const videos = shown.reduce((n, c) => n + c.windows[win].videos, 0);
  const views = shown.reduce((n, c) => n + c.windows[win].views, 0);
  const waiting = ["trybe", "kora"].filter((s) => !data?.asOf[s]);

  return (
    <div>
      <PageHeader
        title="Creator Performance"
        subtitle="How each creator's DreamMe videos are doing across Sideshift, Trybe and Kora"
      />
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {!data && !error && (
        <div aria-busy="true" style={{ display: "grid", gap: 12 }}>
          {[0, 1, 2, 3].map((i) => <div key={i} style={{ height: 84, borderRadius: 16, background: "var(--bg-2)" }} />)}
        </div>
      )}
      {data && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", margin: "0 0 14px" }}>
            <Segmented
              value={win}
              onChange={(v) => setWin(v as WindowKey)}
              options={(Object.keys(WINDOW_LABEL) as WindowKey[]).map((k) => ({ value: k, label: WINDOW_LABEL[k] }))}
            />
            <span style={{ font: "500 12.5px var(--font-ui)", color: "var(--ink-3)", fontVariantNumeric: "tabular-nums" }}>
              {videos
                ? `${posted} of ${plural(shown.length, "creator")} posted ${plural(videos, "video")} ${WINDOW_WORDS[win]}, ${num(views)} views`
                : `No DreamMe videos from ${shown.length === 1 ? "this creator" : `these ${shown.length} creators`} ${WINDOW_WORDS[win]}`}
            </span>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "0 0 16px" }}>
            <FilterPill label="Everyone" count={all.length} selected={filter === "everyone"} onClick={() => { setFilter("everyone"); setSource("all"); }} />
            <FilterPill label="Needs a look" count={flagged.length} attention={flagged.length > 0} selected={filter === "flagged"} onClick={() => { setFilter("flagged"); setSource("all"); }} />
            {active.length > 0 && active.length < all.length && (
              <FilterPill label="On a roster now" count={active.length} selected={filter === "active"} onClick={() => { setFilter("active"); setSource("all"); }} />
            )}
            {sources.length > 1 && <span style={{ width: 1, background: "var(--line)", margin: "0 4px" }} />}
            {sources.length > 1 && sources.map((s) => (
              <FilterPill key={s} label={SOURCE_LABEL[s] ?? s} count={pool.filter((c) => c.source === s).length} selected={source === s} onClick={() => setSource(source === s ? "all" : s)} />
            ))}
          </div>

          {shown.length === 0 ? (
            <InfoWell>
              {filter === "flagged"
                ? `Nobody is flagged. A creator shows up here when they have 3 or more videos from the last ${ALERT_WINDOW_DAYS} days on a platform and every one is under ${VIEW_FLOOR} views.`
                : "No creators yet. Anyone accepted on Sideshift, Trybe or Kora, or posting tracked videos, shows up here."}
            </InfoWell>
          ) : (
            <>
              {!isMobile && (
                <div style={{ display: "grid", gridTemplateColumns: columns, gap: 16, padding: "0 23px 8px", ...labelStyle }}>
                  <div>Creator</div>
                  <div>Videos</div>
                  {platforms.map((p) => <div key={p}>{PLATFORM_LABEL[p]} views</div>)}
                  <div>Gained in 7 days</div>
                  <div />
                </div>
              )}
              <div style={{ display: "grid", gap: 10 }}>
                {shown.map((c) => (
                  <CreatorRow key={c.id} c={c} win={win} platforms={platforms} columns={columns} isMobile={isMobile} rosterReady={data.rosterReady} />
                ))}
              </div>
            </>
          )}

          <p style={{ margin: "18px 2px 0", font: "400 12.5px/1.6 var(--font-ui)", color: "var(--ink-3)", maxWidth: "78ch" }}>
            Views are read from Sideshift once a day. A video counts when its caption mentions DreamMe or GLP-1 words, so videos for other brands stay out of the numbers.
            {Object.entries(data.asOf).filter(([s]) => s !== "sideshift").map(([s, d]) => ` ${SOURCE_LABEL[s] ?? s} was last read ${day(`${d}T12:00:00`)}.`).join("")}
            {waiting.length > 0 && ` ${waiting.map((s) => SOURCE_LABEL[s]).join(" and ")} ${waiting.length > 1 ? "have" : "has"} not been loaded yet.`}
          </p>
        </>
      )}
    </div>
  );
}
