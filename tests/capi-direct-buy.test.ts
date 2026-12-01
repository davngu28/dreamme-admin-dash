import { describe, expect, it } from "vitest";
import { eligibleDirectBuys, startTrialEvent, type DirectBuyRow } from "@/lib/capi-direct-buy";

const row = (over: Partial<DirectBuyRow> = {}): DirectBuyRow => ({
  original_transaction_id: "100",
  app_user_id: "u1",
  product_id: "DreamMeLifeSubscriptionMonthlyNoTrial",
  store: "APP_STORE",
  event_at: "2026-12-01T15:00:00Z",
  ...over,
});

describe("eligibleDirectBuys", () => {
  it("keeps an App Store no-trial monthly buy after go-live", () => {
    expect(eligibleDirectBuys([row()], new Set())).toHaveLength(1);
  });

  it("drops buys before go-live, other products, other stores, and decided ones", () => {
    const rows = [
      row({ original_transaction_id: "1", event_at: "2026-11-30T23:59:00Z" }),
      row({ original_transaction_id: "2", product_id: "DreamMeLifeSubscriptionMonthly" }),
      row({ original_transaction_id: "3", store: "PLAY_STORE" }),
      row({ original_transaction_id: "4" }),
      row({ original_transaction_id: "5" }),
    ];
    expect(eligibleDirectBuys(rows, new Set(["4"])).map((r) => r.original_transaction_id)).toEqual(["5"]);
  });

  it("sends one event per transaction even when RevenueCat re-sent the row", () => {
    expect(eligibleDirectBuys([row(), row()], new Set())).toHaveLength(1);
  });
});

describe("startTrialEvent", () => {
  it("is a StartTrial at the purchase time with a hashed email and a prefixed id", () => {
    const e = startTrialEvent(row(), "  Someone@Example.com ");
    expect(e.event_name).toBe("StartTrial");
    expect(e.event_time).toBe(Math.floor(Date.parse("2026-12-01T15:00:00Z") / 1000));
    expect(e.event_id).toBe("direct-buy:100");
    expect(e.action_source).toBe("app");
    // sha256("someone@example.com")
    expect(e.user_data.em[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(e.user_data.em[0]).not.toContain("@");
    expect(e.app_data.extinfo[0]).toBe("i2");
    expect(e).not.toHaveProperty("custom_data.value");
  });
});
