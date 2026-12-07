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
    const out = renderShell(html, "/tools/some-unlisted-page/");
    expect(out).toContain('href="https://workabroadhub.tech/tools/some-unlisted-page"');
    expect(out).toMatch(/<title>WorkAbroad Hub - Find Verified/);
  });
  it("2026-12-07: about/faq/contact/guides/ATS checker get their own titles", () => {
    for (const [p, t] of [["/about", "About WorkAbroad Hub"], ["/faq", "Frequently Asked Questions"], ["/contact", "Contact WorkAbroad Hub"], ["/visa-guides", "Work Visa Guides"], ["/tools/ats-cv-checker", "Free ATS CV Checker"]] as const) {
      const out = renderShell(html, p);
      expect(out).toContain(`<title>${t}`);
      expect(out).toContain(`href="https://workabroadhub.tech${p}"`);
    }
  });
  it("unsafe or odd paths fall back to the homepage canonical", () => {
    expect(canonicalPath('/x"><script>')).toBe("/");
    expect(canonicalPath("/")).toBe("/");
  });
});
