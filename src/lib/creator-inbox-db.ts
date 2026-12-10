/** creator_inbox_threads and creator_inbox_checks (migration 0148). Server only: private messages. */
import type { InboxCheck, InboxThread } from "./creator-inbox";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_ROLE =
  (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) ?? "";

async function sb(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`, "Content-Type": "application/json", ...init.headers },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase ${res.status} (${path.split("?")[0]}): ${(await res.text()).slice(0, 200)}`);
  return res;
}

/** Chats where the creator spoke last, newest first. PostgREST stops at 1000 rows. */
export async function listInboxThreads(): Promise<InboxThread[]> {
  const res = await sb("creator_inbox_threads?select=source,thread_id,name,last_at,last_from,last_text,url,done_at&last_from=eq.creator&order=last_at.desc&limit=1000");
  return (await res.json()) as InboxThread[];
}

export async function listInboxChecks(): Promise<InboxCheck[]> {
  return (await (await sb("creator_inbox_checks?select=source,last_try_at,last_ok_at,error")).json()) as InboxCheck[];
}

/** `doneAt` is the last_at the person was looking at, so a message that arrived since stays waiting. */
export async function setInboxDone(source: string, threadId: string, doneAt: string | null): Promise<void> {
  await sb(`creator_inbox_threads?source=eq.${encodeURIComponent(source)}&thread_id=eq.${encodeURIComponent(threadId)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ done_at: doneAt }),
  });
}
