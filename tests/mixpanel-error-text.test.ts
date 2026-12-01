import { describe, expect, it } from "vitest";
import { mixpanelErrorText } from "@/lib/vendors/mixpanel";

describe("mixpanelErrorText", () => {
  it("puts Mixpanel's reason first instead of the request it echoes back", () => {
    const body = JSON.stringify({
      request: "/api/query/segmentation?project_id=3972700&event=app_session_started&from_date=2026-11-30&to_date=2026-12-01&unit=day&type=unique&on=properties%5B%22app_version%22%5D",
      status: "error",
      error: "Service account does not have permission to query this project",
    });
    expect(mixpanelErrorText(body)).toBe("Service account does not have permission to query this project");
  });

  it("reads message or detail when there is no error field", () => {
    expect(mixpanelErrorText('{"message":"rate limit exceeded"}')).toBe("rate limit exceeded");
    expect(mixpanelErrorText('{"detail":"Not found"}')).toBe("Not found");
  });

  it("falls back to the text, without the echoed request, when it is not whole JSON", () => {
    const cut = '{"request": "/api/query/segmentation?project_id=1&on=properties%5B%22a%22%5D", "status": "error", "error": "Service acc';
    expect(mixpanelErrorText(cut)).toBe('{"status": "error", "error": "Service acc');
    expect(mixpanelErrorText("<html>Bad gateway</html>")).toBe("<html>Bad gateway</html>");
    expect(mixpanelErrorText("")).toBe("");
  });

  it("keeps it short", () => {
    expect(mixpanelErrorText(JSON.stringify({ error: "x".repeat(900) }))).toHaveLength(300);
  });
});
