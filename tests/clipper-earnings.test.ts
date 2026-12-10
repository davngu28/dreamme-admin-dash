import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeEarnings, creatorEventsFilter, revshareWindowEnd, type RcEventRow } from "@/lib/clippers";

const charge = (event_at: string, over: Partial<RcEventRow> = {}): RcEventRow => ({
  id: event_at, type: "RENEWAL", event_at, store: "APP_STORE", environment: "PRODUCTION",
  app_user_id: null, original_app_user_id: null, product_id: null, period_type: "NORMAL",
  transaction_id: event_at, original_transaction_id: "sub", offer_code: null, creator_code: "TESTCODE",
  clipper_id: null, price_usd: 50, tax_percentage: 0, commission_percentage: 0.15, cancel_reason: null,
  ...over,
});
const paidOn = (...dates: string[]) =>
  computeEarnings(dates.map((d) => charge(d)), 15, [], new Date("2030-01-01T00:00:00Z"))
    .txns.map((t) => t.eventAt).sort();

describe("12-month rev-share window", () => {
  it.each([
    ["on the anniversary", "2028-01-08T14:00:00.000Z"],
    ["a few hours early (App Store charges up to 24 h before)", "2028-01-08T02:00:00.000Z"],
    ["late", "2028-01-10T14:00:00.000Z"],
  ])("a yearly plan's second payment does not earn: %s", (_, second) => {
    expect(paidOn("2027-01-08T14:00:00.000Z", second)).toEqual(["2027-01-08T14:00:00.000Z"]);
  });

  it("all 12 monthly payments earn, the 13th does not", () => {
    const months = Array.from({ length: 13 }, (_, i) => new Date(Date.UTC(2027, i, 8, 14)).toISOString());
    expect(paidOn(...months)).toEqual(months.slice(0, 12));
  });

  it("all 4 quarterly payments earn, the 5th does not", () => {
    const quarters = Array.from({ length: 5 }, (_, i) => new Date(Date.UTC(2027, i * 3, 8, 14)).toISOString());
    expect(paidOn(...quarters)).toEqual(quarters.slice(0, 4));
  });

  it("a free trial does not start the window", () => {
    const r = computeEarnings(
      [charge("2026-12-09T14:00:00.000Z", { price_usd: 0, type: "INITIAL_PURCHASE" }), charge("2027-01-08T14:00:00.000Z"), charge("2027-12-20T14:00:00.000Z")],
      15, [], new Date("2030-01-01T00:00:00Z"),
    );
    expect(r.txns).toHaveLength(2);
  });

  it("leap day", () => {
    expect(revshareWindowEnd("2028-02-29T12:00:00.000Z").toISOString()).toBe("2029-02-27T12:00:00.000Z");
    expect(revshareWindowEnd("2027-03-01T12:00:00.000Z").toISOString()).toBe("2028-02-29T12:00:00.000Z");
  });
});

describe("creator code on ingest", () => {
  let stored: Record<string, unknown>[];
  let lookupFails: boolean;
  beforeEach(() => {
    stored = [];
    lookupFails = false;
    vi.resetModules();
    vi.stubEnv("RC_WEBHOOK_SECRET", "secret");
    vi.stubEnv("TIKTOK_APP_STORE_ID", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://internal.supabase.test");
    vi.stubEnv("DM_INTERNAL_SUPABASE_SERVICE_ROLE_KEY", "service");
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = decodeURIComponent(String(input));
      if (init?.method === "POST") {
        stored.push(...JSON.parse(String(init.body)));
        return new Response("[]");
      }
      if (lookupFails) return new Response("down", { status: 500 });
      return new Response(JSON.stringify(url.includes("clippers?code=eq.TESTCODE") ? [{ id: "clipper-1" }] : []));
    }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  const ingest = async (event: object) => {
    const { POST } = await import("@/app/api/ingest/rc-webhook/route");
    const res = await POST(new Request("https://dad.test/api/ingest/rc-webhook", {
      method: "POST", headers: { authorization: "secret" },
      body: JSON.stringify({ event: { id: "e1", type: "INITIAL_PURCHASE", ...event } }),
    }));
    expect(res.status).toBe(200);
    return stored[0];
  };
  const typed = (value: string) => ({ subscriber_attributes: { referral_code: { value } } });

  it("a store offer name is not a creator code, but is still stored as the offer", async () => {
    expect(await ingest({ offer_code: "free-trial-7-days" })).toMatchObject({ creator_code: null, clipper_id: null, offer_code: "free-trial-7-days" });
  });
  it("an offer code that is a clipper's code still counts", async () => {
    expect(await ingest({ offer_code: "testcode" })).toMatchObject({ creator_code: "TESTCODE", clipper_id: "clipper-1" });
  });
  it("the code typed in the app wins over the offer name", async () => {
    expect(await ingest({ ...typed("testcode"), offer_code: "free-trial-7-days" })).toMatchObject({ creator_code: "TESTCODE", clipper_id: "clipper-1" });
  });
  it("an offer code stored before its clipper existed is still found for earnings", async () => {
    expect(await ingest({ offer_code: "mia20" })).toMatchObject({ creator_code: null, offer_code: "mia20" });
    expect(creatorEventsFilter("Mia20")).toBe('(creator_code.eq."MIA20",and(creator_code.is.null,offer_code.in.("MIA20","mia20")))');
  });
  it("a typed code is kept before its clipper exists, and when the lookup fails", async () => {
    expect(await ingest(typed("newcode"))).toMatchObject({ creator_code: "NEWCODE", clipper_id: null });
    stored = []; lookupFails = true;
    expect(await ingest(typed("testcode"))).toMatchObject({ creator_code: "TESTCODE", clipper_id: null });
  });
});
