// 2026-11-29: every URL used to declare itself a duplicate of the homepage.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { renderShell, canonicalPath } from "../../server/lib/seo-shell";

const html = fs.readFileSync(path.resolve(__dirname, "../../client/index.html"), "utf8");

describe("per-URL SEO shell", () => {
  it("country pages get their own canonical, title and description", () => {
    const out = renderShell(html, "/country/qatar?utm_source=x");
    expect(out).toContain('<link rel="canonical" href="https://workabroadhub.tech/country/qatar" />');
    expect(out).toContain('<meta property="og:url" content="https://workabroadhub.tech/country/qatar" />');
    expect(out).toMatch(/<title>Qatar Jobs for Kenyans/);
    expect(out).toMatch(/<meta name="description" content="How Kenyans get work in Qatar/);
    expect((out.match(/rel="canonical"/g) || []).length).toBe(1);
  });
  it("other pages get a self canonical and keep the default title", () => {
    const out = renderShell(html, "/tools/ats-cv-checker/");
    expect(out).toContain('href="https://workabroadhub.tech/tools/ats-cv-checker"');
    expect(out).toMatch(/<title>WorkAbroad Hub - Find Verified/);
  });
  it("unsafe or odd paths fall back to the homepage canonical", () => {
    expect(canonicalPath('/x"><script>')).toBe("/");
    expect(canonicalPath("/")).toBe("/");
  });
});
