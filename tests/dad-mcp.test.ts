import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DAD_TOOLS, GROWTH_READ_TOOLS, shapeOf } from "@/lib/dad-mcp/tools";

describe("DAD MCP tools", () => {
  it("never exposes the analyst's tools that spend money or propose ad changes", () => {
    const names = DAD_TOOLS.map((t) => t.name);
    expect(names).not.toContain("start_deep_research");
    expect(names).not.toContain("propose_action");
    expect(new Set(names).size).toBe(names.length);
  });

  it("still finds every analyst tool it names", () => {
    const names = DAD_TOOLS.map((t) => t.name);
    for (const n of GROWTH_READ_TOOLS) expect(names).toContain(n);
  });

  it("turns the analyst's input schemas into zod", () => {
    const s = z.object(shapeOf({ properties: { q: { type: "string" }, level: { type: "string", enum: ["a", "b"] }, n: { type: "number" } }, required: ["q"] }));
    expect(s.safeParse({ q: "x" }).success).toBe(true);
    expect(s.safeParse({}).success).toBe(false);
    expect(s.safeParse({ q: "x", level: "c" }).success).toBe(false);
  });
});
