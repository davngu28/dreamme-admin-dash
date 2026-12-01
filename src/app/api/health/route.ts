/**
 * Public health check for an outside uptime monitor (no sign-in, no secret):
 * 200 {"ok":true} when the DAD can reach its database and the 15-minute
 * error watch is getting its self-test through; 503 otherwise. See
 * src/lib/errors/health-check.ts for what each answer means.
 *
 * It reads one row and is cached for 30 seconds per server instance, so a
 * checker (or anyone else) hitting it often costs next to nothing. It
 * returns nothing but the two states and a timestamp.
 */
import { healthAnswer, type HealthAnswer } from "@/lib/errors/health-check";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 10;

const CACHE_MS = 30_000;
let cached: { at: number; answer: HealthAnswer } | null = null;

async function check(): Promise<HealthAnswer> {
  const now = new Date();
  if (cached && now.getTime() - cached.at < CACHE_MS) return cached.answer;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  let dbOk = false;
  let canaryAt: string | null = null;
  if (url && key) {
    try {
      const res = await fetch(`${url}/rest/v1/err_heartbeat?select=last_at&source=eq.canary&limit=1`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      });
      if (res.ok) {
        dbOk = true;
        canaryAt = ((await res.json()) as { last_at: string }[])[0]?.last_at ?? null;
      }
    } catch {
      dbOk = false;
    }
  }
  const answer = healthAnswer({ dbOk, canaryAt }, now);
  cached = { at: now.getTime(), answer };
  return answer;
}

const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };

export async function GET() {
  const a = await check();
  const { status, ...body } = a;
  return new Response(JSON.stringify(body), { status, headers });
}

export async function HEAD() {
  const a = await check();
  return new Response(null, { status: a.status, headers });
}
