/**
 * DAD MCP (remote, Streamable HTTP) at /api/dad-mcp/mcp: lets Claude answer
 * questions from the dashboard's data. Read-only; the tools are in
 * src/lib/dad-mcp/tools.ts.
 *
 * Auth: `Authorization: Bearer <Claude key>`, the same per-machine key Claude
 * uses to sign in to the DAD (table dad_claude_keys). Revoking the key in the
 * DAD cuts this off too. Separate from /api/ads-mcp, which can change ads.
 */
import { createMcpHandler } from "mcp-handler";
import { findLiveClaudeKey } from "@/lib/dad-claude-keys";
import { hashClaudeKey, looksLikeClaudeKey } from "@/lib/dad-session";
import { DAD_MCP_INSTRUCTIONS, DAD_TOOLS } from "@/lib/dad-mcp/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const mcpHandler = createMcpHandler(
  (server) => {
    for (const t of DAD_TOOLS) {
      server.tool(t.name, t.description, t.shape, { readOnlyHint: true, openWorldHint: false }, async (input: Record<string, unknown>) => {
        try {
          return { content: [{ type: "text" as const, text: JSON.stringify(await t.run(input)) }] };
        } catch (e) {
          return { content: [{ type: "text" as const, text: JSON.stringify({ error: e instanceof Error ? e.message : String(e) }) }], isError: true };
        }
      });
    }
  },
  { serverInfo: { name: "dreamme-dad", version: "1.0.0" }, instructions: DAD_MCP_INSTRUCTIONS },
  { basePath: "/api/dad-mcp", maxDuration: 120, disableSse: true, verboseLogs: false },
);

/** A good key is remembered for 30 s, as the sign-in check in src/middleware.ts does. */
const LIVE_MS = 30_000;
const live = new Map<string, number>();

async function allowed(req: Request): Promise<boolean> {
  const key = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!looksLikeClaudeKey(key)) return false;
  const hash = hashClaudeKey(key);
  if (Date.now() - (live.get(hash) ?? 0) < LIVE_MS) return true;
  live.delete(hash);
  try {
    if (!(await findLiveClaudeKey(key))) return false;
  } catch {
    return false;
  }
  live.set(hash, Date.now());
  return true;
}

async function guarded(req: Request): Promise<Response> {
  if (await allowed(req)) return mcpHandler(req);
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Unauthorized" } }), {
    status: 401,
    headers: { "content-type": "application/json", "WWW-Authenticate": "Bearer" },
  });
}

export { guarded as GET, guarded as POST, guarded as DELETE };
