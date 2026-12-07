import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { sitemapUrls, INDEXNOW_KEY } from "../../server/lib/indexnow";

describe("IndexNow", () => {
  it("submits only our own sitemap URLs", () => {
    const urls = sitemapUrls(fs.readFileSync("client/public/sitemap.xml", "utf8"));
    expect(urls.length).toBeGreaterThan(20);
    expect(urls.every((u) => u.startsWith("https://workabroadhub.tech/"))).toBe(true);
    expect(sitemapUrls("<loc>https://evil.example/x</loc><loc>https://workabroadhub.tech/pricing</loc>")).toEqual(["https://workabroadhub.tech/pricing"]);
  });
  it("has a valid key", () => {
    expect(INDEXNOW_KEY).toMatch(/^[a-f0-9]{32}$/);
  });
});
