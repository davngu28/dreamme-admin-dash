"use client";

/**
 * Creator database (a view of the Creator Pipeline tab since Dec 10, 2026; it was the sidebar
 * Creators tab before, and ?tab=creator-leads still opens it): Instagram and TikTok accounts (1K-10K followers) that post GLP-1 content,
 * to recruit for paid UGC. Found with Lightreel + ScrapeCreators Reels search,
 * every profile checked with ScrapeCreators (DreamMe\Claude tools\glp1-ig-creators).
 * Status and notes are the outreach tracker; everything else is from the last check.
 */

import * as React from "react";
import { PageHeader } from "./Shell";
import { useToast } from "./ui";
import { CategoryTag, ErrorBanner, FilterPill, InfoWell, Segmented, StatStrip, thStyle } from "./porcelain";
import { LEAD_STATUSES, type CreatorLead, type LeadStatus, type Platform } from "@/lib/creator-leads";
import { byGrade } from "@/lib/creator-grades";
import { CreatorMessages, GradeBadge, inMessageQueue, type LeadPatch } from "./CreatorMessages";

type TypeFilter = "all" | "personal" | "pro";
type PlatformFilter = "all" | Platform;
const keyOf = (l: CreatorLead) => `${l.platform}:${l.handle}`;
type FocusFilter = "all" | "core" | "regular" | "occasional";
type Sort = "score" | "grade" | "followers" | "recent" | "engagement";

const num = (n: number | null) => (n == null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
const pct = (n: number | null) => (n == null ? "–" : `${Math.round(n * 100)}%`);
const daysAgo = (d: string | null) => {
  if (!d) return "–";
  const days = Math.round((Date.now() - Date.parse(d)) / 86_400_000);
  return days <= 0 ? "today" : `${days}d ago`;
};
const td: React.CSSProperties = { padding: "10px 12px", borderBottom: "1px solid var(--line)", font: "400 13px var(--font-ui)", color: "var(--ink)", verticalAlign: "top" };
const STATUS_LABEL: Record<LeadStatus, string> = {
  new: "New", contacted: "Contacted", replied: "Replied", interested: "Interested", signed: "Signed", passed: "Passed",
};

function ScoreBadge({ n }: { n: number | null }) {
  const v = n ?? 0;
  const k = v >= 70 ? "success" : v >= 50 ? "info" : "neutral";
  return (
    <span style={{ display: "inline-block", minWidth: 30, textAlign: "center", padding: "2px 7px", borderRadius: 999, font: "650 12px var(--font-ui)", background: `var(--${k}-soft)`, color: `var(--${k}-text)` }}>
      {n ?? "–"}
    </span>
  );
}

function Row({ r, onChange }: { r: CreatorLead; onChange: (patch: { status?: LeadStatus; notes?: string }) => void }) {
  const [notes, setNotes] = React.useState(r.notes ?? "");
  React.useEffect(() => setNotes(r.notes ?? ""), [r.notes]);
  return (
    <tr>
      <td style={{ ...td, textAlign: "center" }}><ScoreBadge n={r.ugc_score} /></td>
      <td title={r.grade_reason ?? undefined} style={{ ...td, textAlign: "center" }}>{r.grade ? <GradeBadge grade={r.grade} /> : "–"}</td>
      <td style={{ ...td, minWidth: 200, maxWidth: 280 }}>
        <a href={r.profile_url} target="_blank" rel="noreferrer" style={{ font: "600 13px var(--font-ui)", color: "var(--accent)", textDecoration: "none" }}>
          @{r.handle}
        </a>
        <span style={{ marginLeft: 6, font: "500 11px var(--font-ui)", color: "var(--ink-3)" }}>{r.platform === "tiktok" ? "TikTok" : "Instagram"}</span>
        <div style={{ color: "var(--ink-3)", font: "400 12px var(--font-ui)", marginTop: 2 }}>{r.name}</div>
        <div title={r.bio ?? ""} style={{ color: "var(--ink-3)", font: "400 11.5px/1.4 var(--font-ui)", marginTop: 4, maxWidth: 270, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
          {r.summary || r.bio}
        </div>
      </td>
      <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{num(r.followers)}</td>
      <td style={td}>
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          <CategoryTag family={r.type === "pro" ? "info" : "accent"}>{r.type === "pro" ? r.pro_role || "pro" : "personal"}</CategoryTag>
          {r.competitor_mentions && <CategoryTag family="warning">{r.competitor_mentions}</CategoryTag>}
        </div>
        {r.medications && <div style={{ color: "var(--ink-3)", font: "400 11.5px var(--font-ui)", marginTop: 4 }}>{r.medications}</div>}
        <div style={{ color: "var(--ink-3)", font: "400 11.5px var(--font-ui)", marginTop: 2 }}>
          {[r.country, r.on_glp1_themselves === "yes" ? "on a GLP-1" : null].filter(Boolean).join(" · ")}
        </div>
      </td>
      <td style={td}>
        <span style={{ textTransform: "capitalize" }}>{r.glp1_focus}</span>
        <div style={{ color: "var(--ink-3)", font: "400 11.5px var(--font-ui)" }}>{r.glp1_posts_last12 ?? 0}/12 posts</div>
        {r.example_glp1_post && (
          <a href={r.example_glp1_post} target="_blank" rel="noreferrer" style={{ font: "400 11.5px var(--font-ui)", color: "var(--accent)" }}>example</a>
        )}
      </td>
      <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
        {pct(r.reels_share)}
        <div style={{ color: "var(--ink-3)", font: "400 11.5px var(--font-ui)" }}>{num(r.avg_reel_views)} views</div>
      </td>
      <td style={{ ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{r.engagement_rate_pct == null ? "–" : `${r.engagement_rate_pct}%`}</td>
      <td style={{ ...td, whiteSpace: "nowrap" }}>{daysAgo(r.last_post)}</td>
      <td style={{ ...td, maxWidth: 170, overflowWrap: "anywhere", font: "400 12px var(--font-ui)" }}>
        {r.email ? <a href={`mailto:${r.email}`} style={{ color: "var(--accent)" }}>{r.email}</a> : <span style={{ color: "var(--ink-3)" }}>DM</span>}
      </td>
      <td style={td}>
        <select
          value={r.status}
          onChange={(e) => onChange({ status: e.target.value as LeadStatus })}
          aria-label={`Status for @${r.handle}`}
          style={{ font: "500 12.5px var(--font-ui)", color: "var(--ink)", background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 8, padding: "5px 8px" }}
        >
          {LEAD_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <input
          value={notes}
          placeholder="Notes"
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => notes !== (r.notes ?? "") && onChange({ notes })}
          aria-label={`Notes for @${r.handle}`}
          style={{ display: "block", marginTop: 6, width: 130, font: "400 12px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 8, padding: "5px 8px" }}
        />
      </td>
    </tr>
  );
}

export function CreatorLeads({ embedded = false }: { embedded?: boolean } = {}) {
  const [leads, setLeads] = React.useState<CreatorLead[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [type, setType] = React.useState<TypeFilter>("all");
  const [platform, setPlatform] = React.useState<PlatformFilter>("all");
  const [focus, setFocus] = React.useState<FocusFilter>("all");
  const [status, setStatus] = React.useState<LeadStatus | "all">("all");
  const [emailOnly, setEmailOnly] = React.useState(false);
  const [naOnly, setNaOnly] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [view, setView] = React.useState("list");
  const [sort, setSort] = React.useState<Sort>("score");
  const toast = useToast();

  React.useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/creator-leads", { cache: "no-store" });
        const j = await res.json();
        if (!j.ok) throw new Error(j.error || `HTTP ${res.status}`);
        setLeads(j.leads);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  const update = async (lead: CreatorLead, patch: LeadPatch) => {
    const { platform: p, handle } = lead;
    const before = all.find((l) => keyOf(l) === keyOf(lead)) ?? lead;
    const local: Partial<CreatorLead> = { ...patch };
    if (patch.status === "contacted") local.contacted_at = new Date().toISOString();
    if (patch.status === "new") local.contacted_at = null;
    const apply = (p2: Partial<CreatorLead>) => setLeads((ls) => ls && ls.map((l) => (keyOf(l) === keyOf(lead) ? { ...l, ...p2 } : l)));
    apply(local);
    let err = "";
    try {
      const res = await fetch("/api/creator-leads", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ platform: p, handle, ...patch }) });
      const j = await res.json().catch(() => ({}));
      if (!j.ok) err = String(j.error ?? res.status);
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    }
    if (err) {
      if (patch.status) apply({ status: before.status, contacted_at: before.contacted_at });
      toast(`Couldn't save @${handle}: ${err}`);
    }
  };

  const all = leads ?? [];
  const shown = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    const out = all.filter(
      (l) =>
        (platform === "all" || l.platform === platform) &&
        (type === "all" || l.type === type) &&
        (focus === "all" || l.glp1_focus === focus) &&
        (status === "all" || l.status === status) &&
        (!emailOnly || !!l.email) &&
        (!naOnly || l.country === "US" || l.country === "CA") &&
        (!needle || [l.handle, l.name, l.bio, l.medications, l.pro_role].some((x) => (x ?? "").toLowerCase().includes(needle))),
    );
    if (sort === "grade") return [...out].sort(byGrade);
    const key: Record<Exclude<Sort, "grade">, (l: CreatorLead) => number> = {
      score: (l) => l.ugc_score ?? 0,
      followers: (l) => l.followers ?? 0,
      recent: (l) => (l.last_post ? Date.parse(l.last_post) : 0),
      engagement: (l) => l.engagement_rate_pct ?? 0,
    };
    return [...out].sort((a, b) => key[sort](b) - key[sort](a));
  }, [all, platform, type, focus, status, emailOnly, naOnly, q, sort]);

  const count = (f: (l: CreatorLead) => boolean) => all.filter(f).length;

  return (
    <div>
      {embedded ? (
        <p style={{ margin: "0 0 14px", font: "400 13.5px/1.55 var(--font-ui)", color: "var(--ink-2)", maxWidth: "70ch" }}>
          Instagram and TikTok accounts with 1K-10K followers that post GLP-1 content, ranked for paid ads outreach.
        </p>
      ) : (
        <PageHeader
          eyebrow="Growth"
          title="Creators"
          subtitle="Instagram and TikTok accounts with 1K-10K followers that post GLP-1 content, ranked for paid UGC"
        />
      )}
      {!leads && !error && <div aria-busy="true" style={{ height: 320, borderRadius: 16, background: "var(--bg-2)" }} />}
      {error && <ErrorBanner>{error}</ErrorBanner>}
      {leads && (
        <>
          <StatStrip
            stats={[
              { label: "Creators", value: all.length },
              { label: "Personal journeys", value: count((l) => l.type === "personal") },
              { label: "US / Canada", value: count((l) => l.country === "US" || l.country === "CA") },
              { label: "Pros", value: count((l) => l.type === "pro") },
              { label: "Public email", value: count((l) => !!l.email) },
              { label: "Contacted", value: count((l) => l.status !== "new") },
              { label: "Signed", value: count((l) => l.status === "signed") },
            ]}
          />
          <div style={{ margin: "18px 0 14px" }}>
            <Segmented
              value={view}
              onChange={setView}
              size={embedded ? "sm" : "md"}
              options={[
                { value: "list", label: embedded ? "Full list" : "All creators" },
                { value: "messages", label: `Messages to send (${count(inMessageQueue)})` },
              ]}
            />
          </div>
          {view === "messages" ? (
            <>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
                {(["all", "instagram", "tiktok"] as PlatformFilter[]).map((p) => (
                  <FilterPill key={p} label={p === "all" ? "Both platforms" : p === "tiktok" ? "TikTok" : "Instagram"} count={p === "all" ? undefined : count((l) => l.platform === p && inMessageQueue(l))} selected={platform === p} onClick={() => setPlatform(p)} />
                ))}
              </div>
              <CreatorMessages leads={all.filter((l) => inMessageQueue(l) && (platform === "all" || l.platform === platform)).sort(byGrade)} total={all} onChange={update} />
            </>
          ) : (
          <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "0 0 10px" }}>
            {(["all", "instagram", "tiktok"] as PlatformFilter[]).map((p) => (
              <FilterPill key={p} label={p === "all" ? "Both platforms" : p === "tiktok" ? "TikTok" : "Instagram"} count={p === "all" ? undefined : count((l) => l.platform === p)} selected={platform === p} onClick={() => setPlatform(p)} />
            ))}
            <span style={{ width: 1, height: 20, background: "var(--line)" }} />
            {(["all", "personal", "pro"] as TypeFilter[]).map((t) => (
              <FilterPill key={t} label={t === "all" ? "Everyone" : t === "pro" ? "Pros" : "Personal"} selected={type === t} onClick={() => setType(t)} />
            ))}
            <span style={{ width: 1, height: 20, background: "var(--line)" }} />
            {(["all", "core", "regular", "occasional"] as FocusFilter[]).map((f) => (
              <FilterPill key={f} label={f === "all" ? "Any GLP-1 focus" : f[0].toUpperCase() + f.slice(1)} selected={focus === f} onClick={() => setFocus(f)} />
            ))}
            <span style={{ width: 1, height: 20, background: "var(--line)" }} />
            <FilterPill label="Has email" selected={emailOnly} onClick={() => setEmailOnly((v) => !v)} />
            <FilterPill label="US / Canada" selected={naOnly} onClick={() => setNaOnly((v) => !v)} />
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 14 }}>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search handle, bio, medication…"
              aria-label="Search creators"
              style={{ flex: "1 1 240px", maxWidth: 360, font: "400 13px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 12px" }}
            />
            <select value={status} onChange={(e) => setStatus(e.target.value as LeadStatus | "all")} aria-label="Filter by status"
              style={{ font: "500 13px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px" }}>
              <option value="all">Any status</option>
              {LEAD_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort"
              style={{ font: "500 13px var(--font-ui)", color: "var(--ink)", background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10, padding: "8px 10px" }}>
              <option value="score">Sort: UGC fit</option>
              <option value="grade">Sort: grade</option>
              <option value="followers">Sort: followers</option>
              <option value="recent">Sort: last post</option>
              <option value="engagement">Sort: engagement</option>
            </select>
            <span style={{ font: "400 12.5px var(--font-ui)", color: "var(--ink-3)" }}>{shown.length} shown</span>
          </div>
          <div style={{ background: "var(--surface)", border: "1px solid var(--line)", borderRadius: 16, boxShadow: "var(--shadow-card)", overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={thStyle("center")}>Fit</th>
                  <th style={thStyle("center")}>Grade</th>
                  <th style={thStyle("left")}>Account</th>
                  <th style={thStyle("right")}>Followers</th>
                  <th style={thStyle("left")}>Who</th>
                  <th style={thStyle("left")}>GLP-1 focus</th>
                  <th style={thStyle("right")}>Video</th>
                  <th style={thStyle("right")}>Eng.</th>
                  <th style={thStyle("left")}>Last post</th>
                  <th style={thStyle("left")}>Contact</th>
                  <th style={thStyle("left")}>Outreach</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => <Row key={keyOf(r)} r={r} onChange={(p) => update(r, p)} />)}
              </tbody>
            </table>
          </div>
          <InfoWell style={{ marginTop: 14 }}>
            Fit score (0-100) is for paid UGC: share of posts that are videos (on camera), posted in the last 30 days, how much of their feed is GLP-1,
            engagement rate, a public email, and personal journeys slightly ahead of pros. Grade comes from looking at their videos: talks to camera, uses a GLP-1,
            fits our audience (X = outside the US, – = not graded yet). GLP-1 focus counts GLP-1 posts in their last 12.
            Numbers are from the last profile check, not live.
          </InfoWell>
          </>
          )}
        </>
      )}
      {!leads && !error && <div style={{ color: "var(--ink-3)", font: "400 13px var(--font-ui)" }}>Loading…</div>}
    </div>
  );
}
