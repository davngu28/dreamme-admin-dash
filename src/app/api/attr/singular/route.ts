/**
 * Singular Internal BI postbacks (installs only) → attr_singular_installs.
 * See src/lib/attr-singular.ts for why.
 *
 * Configure in Singular: Attribution > Partner Configuration > Internal BI,
 * URL https://go.dreamme.life/api/attr/singular?key=<SINGULAR_BI_KEY>, install
 * events only. Facebook fields arrive only after Singular allowlists the URL.
 *
 * Auth: a secret in the URL (Singular posts to a fixed URL), compared
 * constant-time. Unset → 503 so nothing is stored by accident.
 * Singular retries only on 5xx (1, 5, 15, 30, 60 min), so only a failed
 * database write answers 5xx; bad or skipped bodies answer 2xx/4xx.
 */
import { NextResponse } from "next/server";
import { constEq } from "@/lib/attr-installs";
import { SINGULAR_BI_KEY_ENV, parsePostbackText, rowFromPostback, upsertSingularInstall } from "@/lib/attr-singular";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  const key = process.env[SINGULAR_BI_KEY_ENV] ?? "";
  if (!key) return NextResponse.json({ error: "singular postbacks not configured" }, { status: 503 });
  const presented = new URL(req.url).searchParams.get("key") ?? "";
  if (!constEq(presented, key)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let raw: unknown;
  try {
    raw = parsePostbackText((await req.text()).replace(/\u0000/g, ""));
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const out = rowFromPostback(raw);
  if (out.kind === "skip") return NextResponse.json({ ok: true, skipped: out.reason });
  try {
    await upsertSingularInstall(out.row);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
