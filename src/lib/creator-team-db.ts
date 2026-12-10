/** creator_team and creator_team_checks (migration 0149). Server only. */
import type { TeamCheck, TeamMember } from "./creator-team";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_ROLE =
  (process.env.DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY) ?? "";

async function sb(path: string): Promise<Response> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}` },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase ${res.status} (${path.split("?")[0]}): ${(await res.text()).slice(0, 200)}`);
  return res;
}

export async function listTeam(): Promise<TeamMember[]> {
  return (await (await sb("creator_team?select=*&order=name.asc&limit=1000")).json()) as TeamMember[];
}

export async function listTeamChecks(): Promise<TeamCheck[]> {
  return (await (await sb("creator_team_checks?select=source,last_try_at,last_ok_at,error")).json()) as TeamCheck[];
}

/** Dan's note on one Team row. team_load.py --push never sends `note`, so a refresh keeps it. */
export async function updateTeamNote(source: string, memberId: string, team: string, note: string | null): Promise<void> {
  const where = `source=eq.${encodeURIComponent(source)}&member_id=eq.${encodeURIComponent(memberId)}&team=eq.${encodeURIComponent(team)}`;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/creator_team?${where}`, {
    method: "PATCH",
    headers: { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify({ note }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Supabase ${res.status} (creator_team): ${(await res.text()).slice(0, 200)}`);
  const rows = (await res.json()) as unknown[];
  if (!rows.length) throw new Error("No such Team row");
}
