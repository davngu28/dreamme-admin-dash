import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Singular Internal BI postbacks (POST /api/attr/singular) and the app's
 * lookup (GET /api/attr/lookup), Supabase stubbed at fetch.
 */

const SUPABASE = "https://internal.supabase.test";
const KEY = "bi-key-for-tests";
const TOKEN = "sdk-token-for-tests";
const IDFV = "A1B2C3D4-E5F6-7890-ABCD-EF1234567890";

// Shape from Singular's "Internal BI Postbacks from Self-Attributed Networks"
// Facebook sample, made iOS. Ids as bare JSON numbers, as Singular sends them.
const FACEBOOK_TEXT = `{
  "app_name": "DreamMe", "longname": "com.dreamme.app", "platform": "iOS",
  "event_name": "__START__", "idfv": "${IDFV.toLowerCase()}",
  "install_utc_timestamp": 1796341293, "is_organic": 0, "is_viewthrough": 0, "is_reengagement": 0,
  "match_type": "deterministic", "network": "Facebook",
  "campaign": "Scaling US:120230000000000002",
  "fb_campaign_id": 120230000000000002, "fb_campaign_name": "Scaling US",
  "fb_adset_id": 120230000000000003, "fb_adset_name": "Broad 25-54",
  "fb_ad_id": 120230000000000004, "fb_ad_name": "Sushi hook v3",
  "tracker_campaign_id": 120230000000000002, "tracker_campaign_name": "Scaling US",
  "tracker_sub_campaign_id": 120230000000000003, "tracker_sub_campaign_name": "Broad 25-54",
  "tracker_creative_id": 120230000000000004, "tracker_creative_name": "Sushi hook v3",
  "tracker_publisher_site_name": "Instagram", "creative": "N/A"
}`;

type Call = { method: string; url: string; body: Record<string, unknown> | null };

function stubSupabase(opts: { rows?: unknown[]; failWrite?: boolean } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const call: Call = {
        method: init?.method ?? "GET",
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      };
      calls.push(call);
      if (call.method === "GET") return Response.json(opts.rows ?? []);
      if (opts.failWrite) return new Response("boom", { status: 503 });
      return new Response(null, { status: 201 });
    }),
  );
  return calls;
}

async function postback(text: string, key = KEY) {
  const { POST } = await import("@/app/api/attr/singular/route");
  return POST(new Request(`https://go.dreamme.test/api/attr/singular?key=${key}`, { method: "POST", body: text }));
}

async function lookup(idfv: string | null, token = TOKEN) {
  const { GET } = await import("@/app/api/attr/lookup/route");
  const q = idfv === null ? "" : `?idfv=${encodeURIComponent(idfv)}`;
  return GET(new Request(`https://go.dreamme.test/api/attr/lookup${q}`, { headers: { authorization: `Bearer ${token}` } }));
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE);
  vi.stubEnv("DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY", "service-role");
  vi.stubEnv("SINGULAR_BI_KEY", KEY);
  vi.stubEnv("ATTR_LOOKUP_TOKEN", TOKEN);
  vi.stubEnv("ATTR_SDK_TOKEN", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/attr/singular", () => {
  it("stores a Facebook install keyed by upper-case IDFV, Meta ids exact", async () => {
    const calls = stubSupabase();
    const res = await postback(FACEBOOK_TEXT);
    expect(res.status).toBe(200);
    const write = calls.find((c) => c.method === "POST")!;
    expect(write.url).toBe(`${SUPABASE}/rest/v1/attr_singular_installs?on_conflict=idfv`);
    expect(write.body).toMatchObject({
      idfv: IDFV,
      network: "Facebook",
      is_organic: false,
      match_type: "deterministic",
      campaign_id: "120230000000000002",
      campaign_name: "Scaling US",
      adset_id: "120230000000000003",
      adset_name: "Broad 25-54",
      ad_id: "120230000000000004",
      ad_name: "Sushi hook v3",
      publisher_site: "Instagram",
      platform: "iOS",
      installed_at: new Date(1796341293 * 1000).toISOString(),
    });
    // raw keeps the exact digits too.
    expect((write.body!.raw as Record<string, unknown>).fb_ad_id).toBe("120230000000000004");
  });

  it("falls back to the fb_* fields when the tracker_* ones are missing", async () => {
    const calls = stubSupabase();
    await postback(JSON.stringify({ idfv: IDFV, network: "Facebook", fb_campaign_name: "C", fb_adset_id: "9", fb_ad_name: "A" }));
    expect(calls[0].body).toMatchObject({ campaign_name: "C", adset_id: "9", ad_name: "A" });
  });

  it("a network-only Facebook postback (no allowlist, no fb_* / tracker_* fields) is still stored as Facebook", async () => {
    const calls = stubSupabase();
    const res = await postback(JSON.stringify({ idfv: IDFV, network: "Facebook", is_organic: 0 }));
    expect(res.status).toBe(200);
    expect(calls[0].body).toMatchObject({ idfv: IDFV, network: "Facebook", is_organic: false, campaign_id: null, adset_id: null, ad_id: null });
  });

  it("stores an organic install too (the app needs a definite answer)", async () => {
    const calls = stubSupabase();
    const res = await postback(JSON.stringify({ idfv: IDFV, network: "Organic", is_organic: 1 }));
    expect(res.status).toBe(200);
    expect(calls[0].body).toMatchObject({ network: "Organic", is_organic: true, campaign_id: null });
  });

  it("skips Android (no IDFV) and re-engagements with a 200, writing nothing", async () => {
    const calls = stubSupabase();
    expect(await (await postback(JSON.stringify({ aifa: "x", network: "Facebook" }))).json()).toMatchObject({ skipped: "no_idfv" });
    expect(await (await postback(JSON.stringify({ idfv: IDFV, is_reengagement: 1 }))).json()).toMatchObject({ skipped: "reengagement" });
    expect(calls).toHaveLength(0);
  });

  it("wrong or missing key → 401; unconfigured → 503; bad JSON → 400 (no Singular retry)", async () => {
    stubSupabase();
    expect((await postback(FACEBOOK_TEXT, "nope")).status).toBe(401);
    expect((await postback("{not json")).status).toBe(400);
    vi.stubEnv("SINGULAR_BI_KEY", "");
    vi.resetModules();
    expect((await postback(FACEBOOK_TEXT)).status).toBe(503);
  });

  it("a failed database write answers 500 so Singular retries", async () => {
    stubSupabase({ failWrite: true });
    expect((await postback(FACEBOOK_TEXT)).status).toBe(500);
  });
});

describe("GET /api/attr/lookup", () => {
  it("pending until the postback lands", async () => {
    const calls = stubSupabase({ rows: [] });
    const res = await lookup(IDFV.toLowerCase());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "pending" });
    expect(calls[0].url).toContain(`idfv=eq.${IDFV}`);
  });

  it("found → network and the Meta campaign / ad set / ad", async () => {
    stubSupabase({ rows: [{ network: "Facebook", is_organic: false, campaign_name: "Scaling US", ad_name: "Sushi hook v3" }] });
    expect(await (await lookup(IDFV)).json()).toMatchObject({ status: "found", network: "Facebook", ad_name: "Sushi hook v3" });
  });

  it("found with only the network (no campaign fields) still answers found", async () => {
    stubSupabase({ rows: [{ network: "Facebook", is_organic: false, campaign_name: null, ad_name: null }] });
    expect(await (await lookup(IDFV)).json()).toMatchObject({ status: "found", network: "Facebook" });
  });

  it("wrong token → 401, bad idfv → 400, unconfigured → 503", async () => {
    stubSupabase();
    expect((await lookup(IDFV, "nope")).status).toBe(401);
    expect((await lookup("not-an-idfv")).status).toBe(400);
    expect((await lookup(null)).status).toBe(400);
    vi.stubEnv("ATTR_LOOKUP_TOKEN", "");
    vi.resetModules();
    expect((await lookup(IDFV)).status).toBe(503);
  });
});
