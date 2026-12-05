/**
 * Singular Internal BI postbacks → attr_singular_installs, and the app's
 * lookup of them.
 *
 * Why: Singular's on-device attribution callback is Growth-plan only and never
 * reports self-attributing networks (Facebook, Google, TikTok), so the app
 * can't learn from it that an install came from a Meta ad. Internal BI
 * postbacks are on our plan: Singular POSTs each install's finished
 * attribution (network, and for Meta the campaign / ad set / ad once our
 * endpoint is allowlisted) a few minutes after attribution, keyed by IDFV.
 * iOS only: Android postbacks carry no IDFV.
 *
 * Field names follow Singular's "Internal BI Postbacks" and "...from
 * Self-Attributed Networks" articles. Nobody has seen a real payload from our
 * account yet, so parsing is lenient and the whole body is kept in `raw`.
 */
import { z } from "zod";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_ROLE =
  (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) ?? "";

/** Env var holding the secret in the postback URL (`?key=`). */
export const SINGULAR_BI_KEY_ENV = "SINGULAR_BI_KEY";

/** IDFV in one case on both sides of the join (attr_installs stores what iOS gives, upper-case). */
export function normalizeIdfv(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toUpperCase();
  return /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(s) ? s : null;
}

/**
 * Parse a postback body without losing Facebook ids. Singular sends ids such
 * as fb_campaign_id as JSON numbers; Meta's are ~18 digits, past
 * Number.MAX_SAFE_INTEGER, so a plain JSON.parse would round them. The
 * reviver's source text (Node 21+; Vercel runs Node 24) keeps such numbers as
 * the exact digits, as strings.
 */
export function parsePostbackText(text: string): unknown {
  type Reviver = (key: string, value: unknown, context?: { source?: string }) => unknown;
  const reviver: Reviver = (_k, v, ctx) =>
    typeof v === "number" && !Number.isSafeInteger(v) && Number.isInteger(v) && ctx?.source ? ctx.source : v;
  return JSON.parse(text, reviver as (this: unknown, key: string, value: unknown) => unknown);
}

const str = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .transform((v) => (v && v !== "N/A" ? v.slice(0, 512) : null))
  .nullable()
  .optional()
  .catch(null);
const flag = z
  .union([z.number(), z.string(), z.boolean()])
  .transform((v) => v === 1 || v === "1" || v === true || v === "true")
  .nullable()
  .optional()
  .catch(null);
const epoch = z
  .union([z.number(), z.string()])
  .transform((v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : null;
  })
  .nullable()
  .optional()
  .catch(null);

/** Non-strict: unknown keys are ignored here and kept in `raw`. */
export const PostbackBody = z.object({
  idfv: z.unknown().optional(),
  platform: str,
  event_name: str,
  network: str,
  is_organic: flag,
  is_viewthrough: flag,
  is_reengagement: flag,
  match_type: str,
  install_utc_timestamp: epoch,
  tracker_campaign_id: str,
  tracker_campaign_name: str,
  fb_campaign_id: str,
  fb_campaign_name: str,
  tracker_sub_campaign_id: str,
  tracker_sub_campaign_name: str,
  fb_adset_id: str,
  fb_adset_name: str,
  tracker_creative_id: str,
  tracker_creative_name: str,
  fb_ad_id: str,
  fb_ad_name: str,
  tracker_publisher_site_name: str,
  campaign: str,
});

export interface SingularInstallRow {
  idfv: string;
  network: string | null;
  is_organic: boolean | null;
  is_viewthrough: boolean | null;
  match_type: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  adset_id: string | null;
  adset_name: string | null;
  ad_id: string | null;
  ad_name: string | null;
  publisher_site: string | null;
  event_name: string | null;
  platform: string | null;
  installed_at: string | null;
  raw: Record<string, unknown>;
  updated_at: string;
}

export type PostbackOutcome =
  | { kind: "row"; row: SingularInstallRow }
  | { kind: "skip"; reason: "no_idfv" | "reengagement" };

/** One postback → the row to store, or why it is skipped (still a 200). */
export function rowFromPostback(raw: unknown, now = new Date()): PostbackOutcome {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const b = PostbackBody.parse(obj);
  const idfv = normalizeIdfv(b.idfv);
  if (!idfv) return { kind: "skip", reason: "no_idfv" };
  if (b.is_reengagement) return { kind: "skip", reason: "reengagement" };
  return {
    kind: "row",
    row: {
      idfv,
      network: b.network ?? null,
      is_organic: b.is_organic ?? null,
      is_viewthrough: b.is_viewthrough ?? null,
      match_type: b.match_type ?? null,
      campaign_id: b.tracker_campaign_id ?? b.fb_campaign_id ?? null,
      campaign_name: b.tracker_campaign_name ?? b.fb_campaign_name ?? b.campaign ?? null,
      adset_id: b.tracker_sub_campaign_id ?? b.fb_adset_id ?? null,
      adset_name: b.tracker_sub_campaign_name ?? b.fb_adset_name ?? null,
      ad_id: b.tracker_creative_id ?? b.fb_ad_id ?? null,
      ad_name: b.tracker_creative_name ?? b.fb_ad_name ?? null,
      publisher_site: b.tracker_publisher_site_name ?? null,
      event_name: b.event_name ?? null,
      platform: b.platform ?? null,
      installed_at: b.install_utc_timestamp ?? null,
      raw: obj,
      updated_at: now.toISOString(),
    },
  };
}

function headers(extra: Record<string, string> = {}) {
  return { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`, ...extra };
}

export async function upsertSingularInstall(row: SingularInstallRow): Promise<void> {
  if (!SUPABASE_URL || !SERVICE_ROLE) throw new Error("service role not configured");
  const res = await fetch(`${SUPABASE_URL}/rest/v1/attr_singular_installs?on_conflict=idfv`, {
    method: "POST",
    headers: headers({ "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`attr_singular_installs write failed: ${res.status} ${await res.text()}`);
}

/** What the app gets back. `pending` = no postback yet (try again later). */
export type LookupResult =
  | { status: "pending" }
  | {
      status: "found";
      network: string | null;
      is_organic: boolean | null;
      campaign_id: string | null;
      campaign_name: string | null;
      adset_id: string | null;
      adset_name: string | null;
      ad_id: string | null;
      ad_name: string | null;
      publisher_site: string | null;
      received_at: string | null;
    };

const LOOKUP_COLS =
  "network,is_organic,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,publisher_site,received_at";

export async function lookupSingularInstall(idfv: string): Promise<LookupResult> {
  if (!SUPABASE_URL || !SERVICE_ROLE) throw new Error("service role not configured");
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/attr_singular_installs?select=${LOOKUP_COLS}&idfv=eq.${encodeURIComponent(idfv)}&limit=1`,
    { headers: headers(), cache: "no-store" },
  );
  if (!res.ok) throw new Error(`attr_singular_installs read failed: ${res.status} ${await res.text()}`);
  const rows = (await res.json()) as Array<Omit<Extract<LookupResult, { status: "found" }>, "status">>;
  return rows[0] ? { status: "found", ...rows[0] } : { status: "pending" };
}
