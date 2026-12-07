/**
 * Creators tab storage: public.ugc_creator_leads (migration 0137).
 * Instagram and TikTok GLP-1 creators (1K-10K followers) to recruit for paid UGC.
 * Loaded from DreamMe\Claude tools\glp1-ig-creators; status/notes edited here.
 */

export const LEAD_STATUSES = ["new", "contacted", "replied", "interested", "signed", "passed"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export type Platform = "instagram" | "tiktok";

export interface CreatorLead {
  platform: Platform;
  handle: string;
  profile_url: string;
  name: string | null;
  followers: number | null;
  type: "personal" | "pro" | null;
  pro_role: string | null;
  glp1_focus: "core" | "regular" | "occasional" | null;
  glp1_posts_last12: number | null;
  medications: string | null;
  last_post: string | null;
  posts_per_month: number | null;
  reels_share: number | null;
  avg_reel_views: number | null;
  engagement_rate_pct: number | null;
  email: string | null;
  link: string | null;
  competitor_mentions: string | null;
  example_glp1_post: string | null;
  ugc_score: number | null;
  bio: string | null;
  country: string | null;
  summary: string | null;
  on_glp1_themselves: string | null;
  source: string | null;
  status: LeadStatus;
  notes: string | null;
  contacted_at: string | null;
  dm_message: string | null;
  dm_video_url: string | null;
  dm_skip_reason: string | null;
  /** from watching their videos, see lib/creator-grades */
  grade: string | null;
  grade_reason: string | null;
  checked_at: string;
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_ROLE =
  (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) ?? "";
const sbHeaders = () => ({ apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`, "Content-Type": "application/json" });

export function creatorLeadsDbConfigured(): boolean {
  return !!SUPABASE_URL && !!SERVICE_ROLE;
}

export async function listCreatorLeads(): Promise<CreatorLead[]> {
  const out: CreatorLead[] = [];
  for (let offset = 0; ; offset += 1000) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/ugc_creator_leads?select=*&order=ugc_score.desc.nullslast,followers.desc&limit=1000&offset=${offset}`,
      { headers: sbHeaders(), cache: "no-store" },
    );
    if (!res.ok) throw new Error(`Supabase ${res.status} (ugc_creator_leads): ${(await res.text()).slice(0, 200)}`);
    const page = (await res.json()) as CreatorLead[];
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

export async function updateCreatorLead(platform: Platform, handle: string, patch: { status?: LeadStatus; notes?: string | null; dm_message?: string }): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.status !== undefined) {
    if (!LEAD_STATUSES.includes(patch.status)) throw new Error(`bad status ${patch.status}`);
    body.status = patch.status;
    if (patch.status === "contacted") body.contacted_at = new Date().toISOString();
    if (patch.status === "new") body.contacted_at = null;
  }
  if (patch.notes !== undefined) body.notes = patch.notes ? String(patch.notes).slice(0, 2000) : null;
  if (patch.dm_message?.trim()) body.dm_message = patch.dm_message.slice(0, 1000);
  if (!Object.keys(body).length) return;
  if (platform !== "instagram" && platform !== "tiktok") throw new Error(`bad platform ${platform}`);
  const res = await fetch(`${SUPABASE_URL}/rest/v1/ugc_creator_leads?platform=eq.${encodeURIComponent(platform)}&handle=eq.${encodeURIComponent(handle)}`, {
    method: "PATCH",
    headers: { ...sbHeaders(), Prefer: "return=minimal" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
