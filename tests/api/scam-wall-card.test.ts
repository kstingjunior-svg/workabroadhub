import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";

describe("Scam Wall card (2026-12-14)", () => {
  it("public summary endpoint returns approved-only totals and no personal fields", () => {
    const src = readFileSync("server/routes/fraud-intelligence.ts", "utf8");
    const i = src.indexOf('"/api/scam-wall/summary"');
    const body = src.slice(i, i + 2000);
    expect(body).toContain("status = 'approved'");
    expect(body).not.toMatch(/reporter_email|reported_by|mpesa_number|phone_numbers/);
  });
  it("card is on the homepage hero and the member dashboard", () => {
    expect(readFileSync("client/src/pages/landing.tsx", "utf8")).toContain("<ScamWallCard");
    expect(readFileSync("client/src/pages/dashboard.tsx", "utf8")).toContain("<ScamWallCard");
  });
});
