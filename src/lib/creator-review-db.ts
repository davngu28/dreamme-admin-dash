/** creator_submissions (migration 0150). Server only. The page writes Dan's decision columns and nothing else. */
import { checkDecision, type Decision, type Submission } from "./creator-review";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_ROLE =
  (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) ?? "";
const headers = { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}` };

async function sb(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init?.headers ?? {}) }, cache: "no-store" });
  if (!res.ok) throw new Error(`Supabase ${res.status} (${path.split("?")[0]}): ${(await res.text()).slice(0, 200)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** Everything still open, plus the last 30 days of history. */
export async function listSubmissions(now = Date.now()): Promise<Submission[]> {
  const since = new Date(now - 30 * 86_400_000).toISOString();
  const open = `or=(status.eq.pending,decided_at.gte.${since},submitted_at.gte.${since})`;
  return (await sb(`creator_submissions?select=*&${open}&order=submitted_at.asc&limit=500`)) as Submission[];
}

const key = (source: string, id: string) => `source=eq.${encodeURIComponent(source)}&submission_id=eq.${encodeURIComponent(id)}`;

/**
 * Store (or with decision null, clear) Dan's decision. Checked against the stored row, and the write itself
 * only matches a row that is still pending and unsent, so a send that lands in between can't be overwritten.
 */
export async function decide(source: string, submissionId: string, decision: Decision | null, note: string | null): Promise<Submission> {
  const rows = (await sb(`creator_submissions?select=source,status,sent_at&${key(source, submissionId)}`)) as Pick<Submission, "source" | "status" | "sent_at">[];
  if (!rows.length) throw new Error("No such video");
  const why = checkDecision(rows[0], decision, note);
  if (why) throw new DecisionRefused(why);
  const body = decision
    ? { decision, decision_note: note?.trim() || null, decided_at: new Date().toISOString(), send_error: null }
    : { decision: null, decision_note: null, decided_at: null, send_error: null };
  const out = (await sb(`creator_submissions?${key(source, submissionId)}&status=eq.pending&sent_at=is.null`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(body),
  })) as Submission[];
  if (!out?.length) throw new DecisionRefused("It was sent or reviewed on the platform a moment ago. Reload to see it.");
  return out[0];
}

export class DecisionRefused extends Error {}
