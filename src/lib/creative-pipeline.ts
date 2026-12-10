/**
 * Creator Pipeline tab data (public.creative_creators, migrations 0144, 0146 and 0147).
 * Rows come from DreamMe\Claude tools\creative-pipeline; the tab edits only
 * stage, rating and notes. Service role only: the table holds names and emails.
 */

import type { CreatorReview, QueueRun } from "./creator-queue";

/** Before a call: applied, call_booked, then yes / maybe / passed / no_show.
 *  After a call (the roster): signed, video_in (first video delivered), not_fit. */
export const STAGES = ["applied", "call_booked", "yes", "maybe", "signed", "video_in", "not_fit", "passed", "no_show"] as const;
export const ROSTER_STAGES: readonly Stage[] = ["signed", "video_in", "not_fit"];
export type Stage = (typeof STAGES)[number];
export type Track = "ugc" | "paid_ads" | "both";

export interface CreatorVideo {
  platform: string;
  link: string | null;
  caption: string | null;
  views: number | null;
  thumbnail: string | null;
  /** Short or small file played on hover. */
  preview_url: string | null;
  /** Full file played with sound in the viewer. */
  video_url: string | null;
}

export interface CreatorApplication {
  job_title: string;
  track: string;
  applied_at: string | null;
  status: string | null;
}

export interface PipelineCreator {
  id: string;
  name: string;
  email: string | null;
  source: string;
  source_ref: string | null;
  source_url: string | null;
  track: Track | null;
  stage: Stage;
  /** Score out of 10, set before the call. */
  rating: number | null;
  snippet: string | null;
  facts: string[];
  handles: { instagram?: string | null; tiktok?: string | null };
  avatar_url: string | null;
  applications: CreatorApplication[];
  videos: CreatorVideo[];
  call_at: string | null;
  call_end_at: string | null;
  call_link: string | null;
  call_via: string | null;
  notes: string | null;
  stage_changed_at: string | null;
  loaded_at: string;
  /** Set for graded Sideshift and Trybe applicants only. */
  grade?: string | null;
  queue_status?: "open" | "gone" | null;
  review?: CreatorReview | null;
  graded_at?: string | null;
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_ROLE =
  (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) ?? "";
const sbHeaders = () => ({ apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`, "Content-Type": "application/json" });

export function creativePipelineDbConfigured(): boolean {
  return !!SUPABASE_URL && !!SERVICE_ROLE;
}

export async function listPipelineCreators(): Promise<PipelineCreator[]> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/creative_creators?select=*&order=call_at.asc.nullslast,name.asc&limit=1000`,
    { headers: sbHeaders(), cache: "no-store" },
  );
  if (!res.ok) throw new Error(`Supabase ${res.status} (creative_creators): ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as PipelineCreator[];
}

/** The newest applicant refresh, or null before the first one has run. */
export async function latestQueueRun(): Promise<QueueRun | null> {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/creative_queue_runs?select=finished_at,sources,backlog&order=finished_at.desc&limit=1`,
    { headers: sbHeaders(), cache: "no-store" },
  );
  if (!res.ok) return null; // the call list must load even if the refresh log doesn't
  return ((await res.json()) as QueueRun[])[0] ?? null;
}

export async function updatePipelineCreator(id: string, patch: { stage?: Stage; rating?: number | null; notes?: string | null }): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.stage !== undefined) {
    if (!STAGES.includes(patch.stage)) throw new Error(`bad stage ${patch.stage}`);
    body.stage = patch.stage;
    body.stage_changed_at = new Date().toISOString();
  }
  if (patch.rating !== undefined) {
    const r = patch.rating;
    if (r !== null && !(Number.isInteger(r) && r >= 1 && r <= 10)) throw new Error(`bad rating ${r}`);
    body.rating = r;
  }
  if (patch.notes !== undefined) body.notes = patch.notes ? String(patch.notes).slice(0, 4000) : null;
  if (!Object.keys(body).length) return;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/creative_creators?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { ...sbHeaders(), Prefer: "return=minimal" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
