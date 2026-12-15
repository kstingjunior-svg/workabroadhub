import { describe, it, expect, vi } from "vitest";
vi.mock("../../server/db", () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
import { resolveCampaign, readCookie } from "../../server/lib/campaign-links";
import { readFileSync } from "fs";

describe("campaign links /go/:source/:dest", () => {
  it("maps known sources and destinations", () => {
    expect(resolveCampaign("tiktok")).toEqual({ source: "tiktok", path: "/", dest: "home" });
    expect(resolveCampaign("Facebook", "scam-wall")?.path).toBe("/scam-wall");
    expect(resolveCampaign("tiktok", "cv")?.path).toBe("/tools/ats-cv-checker");
  });
  it("rejects unknown sources/destinations (no open redirect)", () => {
    expect(resolveCampaign("evil")).toBeNull();
    expect(resolveCampaign("tiktok", "https:")).toBeNull();
    expect(resolveCampaign("tiktok", "..")).toBeNull();
  });
  it("reads cookies", () => {
    expect(readCookie({ headers: { cookie: "a=1; wah_src=tiktok%7Corganic%7C1" } } as any, "wah_src")).toBe("tiktok|organic|1");
    expect(readCookie({ headers: {} } as any, "wah_src")).toBeNull();
  });
  it("is wired in, admin-only report, and hidden from search engines", () => {
    const src = readFileSync("server/routes.ts", "utf8");
    expect(src).toContain("registerCampaignRoutes(app)");
    expect(src).toMatch(/"\/api\/admin\/campaign-report", isAuthenticated, isAdmin/);
    expect(src).toContain("Disallow: /go/");
  });
});
