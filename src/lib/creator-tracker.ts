/**
 * Overview > Creators: the rules. Pure, no I/O. Loading is in
 * ./creator-tracker-data.ts; the per-creator detail lives in the Creator
 * Performance tab (./creator-performance.ts), whose types and rules this reuses.
 *
 * What counts:
 * - Sideshift posts only when the caption looks like DreamMe (isBrandVideo).
 *   Sideshift's account also tracks creators' videos for other brands.
 * - Posts added by hand always count as DreamMe: an admin pasted the link.
 *   They count toward posts and views and never toward pay.
 * - Pay is read, never worked out: Sideshift payouts (paid), Sideshift payouts
 *   still pending (owed), and the Trybe/Kora earnings figure, which those
 *   platforms do not split into paid and owed.
 */
import { isBrandVideo, viewTrend, type PostRow, type StatsRow, type ViewSnapshot } from "@/lib/creator-performance";

const DAY = 86_400_000;
export const TRACKER_WINDOWS = [14, 30] as const;
export type TrackerDays = (typeof TRACKER_WINDOWS)[number];
export const PLATFORMS = ["tiktok", "instagram", "facebook", "youtube"] as const;
export type Platform = (typeof PLATFORMS)[number];
/** Posts sent per window for the top-posts grid. */
export const TOP_POSTS_LIMIT = 24;

// ---------------------------------------------------------------------------
// Links added by hand

/** Platform from a post link; null when it is not one we can track. */
export function platformFromUrl(raw: string): Platform | null {
  let host: string;
  try {
    host = new URL(raw.trim()).hostname.toLowerCase().replace(/^www\.|^m\./, "");
  } catch {
    return null;
  }
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "tiktok";
  if (host === "instagram.com" || host === "instagr.am") return "instagram";
  if (host === "facebook.com" || host === "fb.watch" || host.endsWith(".facebook.com")) return "facebook";
  if (host === "youtube.com" || host === "youtu.be" || host.endsWith(".youtube.com")) return "youtube";
  return null;
}

/**
 * One spelling per post, so the same link pasted twice (with tracking
 * parameters, a reel path or a short link) is caught by the unique check.
 * TikTok short links (vm./vt.) can only be resolved by fetching; the data
 * layer swaps in the canonical link the platform returns.
 */
export function canonicalPostUrl(raw: string): string | null {
  const platform = platformFromUrl(raw);
  if (!platform) return null;
  const u = new URL(raw.trim());
  const path = u.pathname.replace(/\/+$/, "");
  if (platform === "tiktok") {
    const m = path.match(/^\/@([^/]+)\/(video|photo)\/(\d+)/);
    if (m) return `https://www.tiktok.com/@${m[1].toLowerCase()}/${m[2]}/${m[3]}`;
    return `https://${u.hostname.toLowerCase()}${path}`;
  }
  if (platform === "instagram") {
    const m = path.match(/\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
    if (m) return `https://www.instagram.com/${m[1] === "p" ? "p" : "reel"}/${m[2]}/`;
    return null;
  }
  if (platform === "youtube") {
    const id = u.hostname.endsWith("youtu.be") ? path.slice(1) : path.startsWith("/shorts/") ? path.split("/")[2] : u.searchParams.get("v");
    return id ? `https://www.youtube.com/watch?v=${id}` : null;
  }
  // Facebook keeps meaningful query strings (watch?v=, story_fbid=).
  const keep = ["v", "story_fbid", "id", "fbid"].filter((k) => u.searchParams.has(k));
  const qs = keep.map((k) => `${k}=${u.searchParams.get(k)}`).join("&");
  return `https://www.facebook.com${path}${qs ? `?${qs}` : ""}`;
}

/** A creator_manual_posts row. */
export interface ManualPostRow {
  id: string;
  creator_id: string | null;
  creator_name: string;
  platform: string;
  url: string;
  posted_at: string | null;
  views: number | null;
  views_checked_at: string | null;
  views_note: string | null;
  thumbnail_url: string | null;
  caption: string | null;
  account_handle: string | null;
  added_at: string;
}

// ---------------------------------------------------------------------------
// Inputs that are not posts

/** A creator_submissions row, as far as the card needs it. */
export interface SubmissionRow {
  source: string;
  member_id: string;
  creator_name: string;
  status: "pending" | "approved" | "revisions" | "rejected";
  submitted_at: string | null;
}

/** A Sideshift /payouts row (amount is dollars, negative for money out; createdAt is unix seconds). */
export interface PayoutRow {
  amount: number;
  type: string;
  description: string;
  status: string;
  creatorId: string | null;
  creatorName: string | null;
  createdAt: number | null;
}

/** Someone who can be picked when adding a link: a roster or team member. */
export interface RosterRef {
  id: string;
  name: string;
  source: string;
}

// ---------------------------------------------------------------------------
// Output

export interface TrackerPost {
  id: string;
  platform: string;
  creatorKey: string;
  creatorName: string;
  /** The account it went out on, when known. */
  handle: string | null;
  postedAt: string | null;
  views: number | null;
  url: string | null;
  thumbnail: string | null;
  text: string | null;
  manual: boolean;
}

export interface TrackerCreator {
  key: string;
  name: string;
  /** sideshift | trybe | kora | manual */
  sources: string[];
  posts: Partial<Record<string, number>>;
  postCount: number;
  views: number;
  /** Submitted in the window, by current status. */
  submissions: { pending: number; approved: number; other: number };
  /** Ads running now (Trybe/Kora snapshot); null when no source reports it. */
  adsLive: number | null;
  /** Sideshift payouts made in the window; null when payouts could not be read. */
  paidCents: number | null;
  /** Trybe/Kora earnings to date (paid or owed, not split). */
  earnedCents: number | null;
  lastPostAt: string | null;
  hasManual: boolean;
}

export interface Kpi {
  value: number | null;
  /** Same measure for the window before; null when the data does not support a comparison. */
  prev: number | null;
}

export interface TrackerWindow {
  days: TrackerDays;
  views: Kpi;
  posts: Kpi;
  creatorsPosting: Kpi;
  submissions: { pending: number; approved: number; other: number };
  adsLive: number | null;
  paidCents: number | null;
  owedCents: number | null;
  earnedCents: number | null;
  /** Views gained per UTC day, oldest first; null on a day with no snapshot. */
  daily: { date: string; gained: number | null }[];
  avgViewsPerPost: number | null;
  /** DreamMe posts per weekday, Monday first (Eastern time). */
  weekdays: number[];
  creators: TrackerCreator[];
  topPosts: TrackerPost[];
}

export interface TrackerInput {
  now: number;
  /** Every Sideshift post; other brands' are filtered out here. */
  posts: PostRow[];
  stats: StatsRow[];
  manual: ManualPostRow[];
  /** social_post_views for Sideshift posts and creator_manual_post_views for manual ones. */
  snapshots: ViewSnapshot[];
  submissions: SubmissionRow[];
  /** null when the payouts read failed. */
  payouts: PayoutRow[] | null;
  roster: RosterRef[];
}

// ---------------------------------------------------------------------------
// Who is who

export const normName = (s: string | null | undefined) =>
  (s ?? "")
    .toLowerCase()
    .replace(/["“”'’]/g, "")
    .replace(/\s+/g, " ")
    .trim();

interface Entry {
  key: string;
  name: string;
  sources: Set<string>;
}

/**
 * One person can show up under a roster id, a submission id, a payout id and
 * a bare name (Sideshift posts before the roster columns were filled). Match
 * by id first, then by name; the first id seen becomes the key.
 */
export class Registry {
  private byId = new Map<string, Entry>();
  private byName = new Map<string, Entry>();
  readonly entries: Entry[] = [];

  get(id: string | null, name: string | null, source: string | null): Entry {
    const n = normName(name);
    let e = (id ? this.byId.get(id) : undefined) ?? (n ? this.byName.get(n) : undefined);
    if (!e) {
      e = { key: id ?? `name:${n || "unknown"}`, name: name?.trim() || "Unknown creator", sources: new Set() };
      this.entries.push(e);
    }
    if (id && !this.byId.has(id)) this.byId.set(id, e);
    if (n && !this.byName.has(n)) this.byName.set(n, e);
    if (source) e.sources.add(source);
    return e;
  }
}

/** Which person a Sideshift post belongs to: its contract's roster row, then its contractor, then its name. */
function sideshiftPostOwner(p: PostRow, contractOwner: Map<string, string>): string | null {
  if (p.contract_id && contractOwner.has(p.contract_id)) return contractOwner.get(p.contract_id)!;
  if (p.contractor_id) return `sideshift:${p.contractor_id}`;
  return null;
}

// ---------------------------------------------------------------------------
// The numbers

const ms = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? null : t;
};
/** Inside the window `back` windows ago (0 = the current one). */
const inWindow = (t: number | null, now: number, days: number, back = 0) =>
  t != null && t <= now - back * days * DAY && t > now - (back + 1) * days * DAY;

/** Monday = 0, in Eastern time (Dan's day). */
export function easternWeekday(iso: string): number {
  const name = new Date(iso).toLocaleDateString("en-US", { weekday: "short", timeZone: "America/New_York" });
  return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(name);
}

/**
 * Views gained per day over `days`, from daily snapshots. A day is null, never
 * zero, when it has no snapshot (the job did not run) or the day before has
 * none (nothing to measure the gain from: the first day after a gap).
 */
export function gainedSeries(posts: { id: string; postedAt: string | null }[], snapshots: ViewSnapshot[], now: number, days: number) {
  const values = viewTrend(posts, snapshots, now, days);
  const seen = new Set(snapshots.map((s) => s.date));
  const dayOf = (back: number) => new Date(now - back * DAY).toISOString().slice(0, 10);
  return values.map((v, i) => {
    const back = days - 1 - i;
    return { date: dayOf(back), gained: seen.has(dayOf(back)) && seen.has(dayOf(back + 1)) ? v : null };
  });
}

/** Every DreamMe post the card counts: Sideshift ones that look like ours, plus every hand-added link. */
export function trackedPosts(input: Pick<TrackerInput, "posts" | "stats" | "manual">, reg: Registry): TrackerPost[] {
  const contractOwner = new Map<string, string>();
  for (const s of input.stats) for (const c of s.contract_ids ?? []) contractOwner.set(c, s.creator_id);
  const out: TrackerPost[] = [];
  for (const p of input.posts) {
    const text = p.caption ?? p.hook;
    if (!isBrandVideo(text)) continue;
    const e = reg.get(sideshiftPostOwner(p, contractOwner), p.handle, "sideshift");
    out.push({
      id: p.id,
      platform: p.platform,
      creatorKey: e.key,
      creatorName: e.name,
      handle: p.account_handle ?? null,
      postedAt: p.posted_at,
      views: p.views,
      url: p.post_url,
      thumbnail: p.thumbnail_url ?? null,
      text: text ? text.split("\n")[0].trim().slice(0, 140) : null,
      manual: false,
    });
  }
  for (const m of input.manual) {
    const e = reg.get(m.creator_id, m.creator_name, "manual");
    out.push({
      id: m.id,
      platform: m.platform,
      creatorKey: e.key,
      creatorName: e.name,
      handle: m.account_handle,
      postedAt: m.posted_at ?? m.added_at,
      views: m.views,
      url: m.url,
      thumbnail: m.thumbnail_url,
      text: m.caption ? m.caption.split("\n")[0].trim().slice(0, 140) : null,
      manual: true,
    });
  }
  return out;
}

const isContractPayout = (p: PayoutRow) => p.type === "debit" && p.description === "contract_payout";
const PAID = new Set(["completed"]);
const NOT_OWED = new Set(["completed", "failed", "cancelled", "reversed"]);
const cents = (dollars: number) => Math.round(Math.abs(dollars) * 100);

export function buildWindow(input: TrackerInput, days: TrackerDays): TrackerWindow {
  const { now } = input;
  const reg = new Registry();
  // Rosters first, so their names and sources are the ones shown.
  for (const s of input.stats) reg.get(s.creator_id, s.name, s.source);
  for (const r of input.roster) reg.get(r.id, r.name, r.source);
  const all = trackedPosts(input, reg);
  const cur = all.filter((p) => inWindow(ms(p.postedAt), now, days));
  const prev = all.filter((p) => inWindow(ms(p.postedAt), now, days, 1));

  const rows = new Map<string, TrackerCreator>();
  const owners = new Map<string, Entry>();
  const row = (e: Entry): TrackerCreator => {
    let r = rows.get(e.key);
    if (!r) {
      owners.set(e.key, e);
      r = {
        key: e.key, name: e.name, sources: [], posts: {}, postCount: 0, views: 0,
        submissions: { pending: 0, approved: 0, other: 0 }, adsLive: null, paidCents: null, earnedCents: null,
        lastPostAt: null, hasManual: false,
      };
      rows.set(e.key, r);
    }
    return r;
  };
  const byKey = new Map(reg.entries.map((e) => [e.key, e]));

  for (const p of cur) {
    const r = row(byKey.get(p.creatorKey)!);
    r.posts[p.platform] = (r.posts[p.platform] ?? 0) + 1;
    r.postCount += 1;
    r.views += p.views ?? 0;
    if (p.manual) r.hasManual = true;
    if (!r.lastPostAt || (p.postedAt ?? "") > r.lastPostAt) r.lastPostAt = p.postedAt;
  }

  const subs = { pending: 0, approved: 0, other: 0 };
  for (const s of input.submissions) {
    if (!inWindow(ms(s.submitted_at), now, days)) continue;
    const r = row(reg.get(`${s.source}:${s.member_id}`, s.creator_name, s.source));
    const k = s.status === "pending" ? "pending" : s.status === "approved" ? "approved" : "other";
    r.submissions[k] += 1;
    subs[k] += 1;
  }

  let adsLive: number | null = null;
  let earnedCents: number | null = null;
  for (const s of input.stats) {
    if (s.ads_live == null && (s.source === "sideshift" || s.earnings_cents == null)) continue;
    const r = row(reg.get(s.creator_id, s.name, s.source));
    if (s.ads_live != null) {
      r.adsLive = (r.adsLive ?? 0) + s.ads_live;
      adsLive = (adsLive ?? 0) + s.ads_live;
    }
    // Sideshift pay comes from its payouts, never from this column.
    if (s.source !== "sideshift" && s.earnings_cents != null) {
      r.earnedCents = (r.earnedCents ?? 0) + s.earnings_cents;
      earnedCents = (earnedCents ?? 0) + s.earnings_cents;
    }
  }

  let paidCents: number | null = null;
  let owedCents: number | null = null;
  if (input.payouts) {
    paidCents = 0;
    owedCents = 0;
    for (const p of input.payouts.filter(isContractPayout)) {
      if (!NOT_OWED.has(p.status)) owedCents += cents(p.amount);
      if (!PAID.has(p.status) || !inWindow(p.createdAt == null ? null : p.createdAt * 1000, now, days)) continue;
      paidCents += cents(p.amount);
      const r = row(reg.get(p.creatorId ? `sideshift:${p.creatorId}` : null, p.creatorName, "sideshift"));
      r.paidCents = (r.paidCents ?? 0) + cents(p.amount);
    }
  }

  for (const r of rows.values()) r.sources = [...owners.get(r.key)!.sources].sort();
  // A roster row with nothing in the window is left to the Creator Performance tab.
  const active = (r: TrackerCreator) =>
    r.postCount > 0 || r.submissions.pending + r.submissions.approved + r.submissions.other > 0 || (r.paidCents ?? 0) > 0 || (r.adsLive ?? 0) > 0 || (r.earnedCents ?? 0) > 0;
  const creators = [...rows.values()].filter(active).sort(
    (a, b) =>
      b.views - a.views ||
      b.postCount - a.postCount ||
      b.submissions.pending + b.submissions.approved - (a.submissions.pending + a.submissions.approved) ||
      (b.paidCents ?? 0) - (a.paidCents ?? 0) ||
      a.name.localeCompare(b.name),
  );

  const counted = cur.filter((p) => p.views != null);
  const daily = gainedSeries(
    all.filter((p) => {
      const t = ms(p.postedAt);
      return t != null && now - t <= (days + 45) * DAY;
    }),
    input.snapshots,
    now,
    days,
  );
  const weekdays = [0, 0, 0, 0, 0, 0, 0];
  for (const p of cur) if (p.postedAt) weekdays[easternWeekday(p.postedAt)] += 1;
  const creatorsWith = (ps: TrackerPost[]) => new Set(ps.map((p) => p.creatorKey)).size;

  return {
    days,
    // Lifetime views on posts published in the window. No comparison: older
    // posts have had longer to collect views, so it would flatter the past.
    views: { value: counted.reduce((n, p) => n + (p.views ?? 0), 0), prev: null },
    posts: { value: cur.length, prev: prev.length },
    creatorsPosting: { value: creatorsWith(cur), prev: creatorsWith(prev) },
    submissions: subs,
    adsLive,
    paidCents,
    owedCents,
    earnedCents,
    daily,
    avgViewsPerPost: counted.length ? Math.round(counted.reduce((n, p) => n + (p.views ?? 0), 0) / counted.length) : null,
    weekdays,
    creators,
    topPosts: [...cur].sort((a, b) => (b.views ?? -1) - (a.views ?? -1)).slice(0, TOP_POSTS_LIMIT),
  };
}

/** Percent change, or null when there is nothing to compare with. */
export function pctChange(k: Kpi): number | null {
  if (k.value == null || k.prev == null || k.prev === 0) return null;
  return ((k.value - k.prev) / k.prev) * 100;
}

/** People who can be picked when adding a link: rosters, the team, and anyone with tracked posts. */
export function pickList(input: Pick<TrackerInput, "stats" | "roster" | "posts" | "manual">): RosterRef[] {
  const reg = new Registry();
  for (const s of input.stats) reg.get(s.creator_id, s.name, s.source);
  for (const r of input.roster) reg.get(r.id, r.name, r.source);
  trackedPosts({ posts: input.posts, stats: input.stats, manual: input.manual }, reg);
  return reg.entries
    .map((e) => ({ id: e.key, name: e.name, source: [...e.sources].filter((s) => s !== "manual")[0] ?? "manual" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
