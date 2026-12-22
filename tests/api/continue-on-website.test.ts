// 2026-12-21: bold website name in the Play notice (not a link) + "continue where you left off".
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";

vi.mock("../../server/db", () => ({ pool: { query: vi.fn() }, db: {} }));
import { cleanIntentLabel, cleanIntentPath, INTENT_DAYS } from "../../server/routes/purchase-intent";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("intent storage is safe", () => {
  it("only same-site page paths are stored", () => {
    expect(cleanIntentPath("/services/order/cv_fix_lite")).toBe("/services/order/cv_fix_lite");
    expect(cleanIntentPath("/tools/ats-cv-checker?x=1")).toBe("/tools/ats-cv-checker?x=1");
    for (const bad of ["https://evil.com", "//evil.com", "/api/payments/initiate", "javascript:alert(1)", "/a<script>", "", null, "/" + "a".repeat(400)])
      expect(cleanIntentPath(bad), String(bad)).toBeNull();
  });
  it("labels are short plain text", () => {
    expect(cleanIntentLabel("<b>CV</b> Quick Fix")).toBe("CV Quick Fix");
    expect(cleanIntentLabel("")).toBe("the service you were looking at");
    expect(cleanIntentLabel("x".repeat(200)).length).toBe(80);
    expect(INTENT_DAYS).toBe(7);
  });
  it("routes: signed-in only, registered after auth, hidden once paid or closed", () => {
    const r = read("server/routes.ts");
    expect(r.indexOf("registerPurchaseIntentRoutes(app, isAuthenticated)")).toBeGreaterThan(r.indexOf("await setupAuth(app);"));
    const src = read("server/routes/purchase-intent.ts");
    expect(src).toContain('app.post("/api/purchase-intent", isAuthenticated');
    expect(src).toContain('app.get("/api/purchase-intent/latest", isAuthenticated');
    expect(src).toContain("p.status IN ('success','completed')");
    expect(src).toContain("c.event_name = 'closed'");
  });
});

describe("Play app notice and website banner", () => {
  const lib = read("client/src/lib/play-mode.ts");
  const gate = read("client/src/components/play-purchase-gate.tsx");
  it("website name is big, bold, coloured — and never a link", () => {
    expect(gate).toContain('text-3xl font-extrabold text-emerald-700');
    expect(gate).toContain("{SITE_NAME}");
    expect(gate).not.toMatch(/href=\{?["'`]?https?:/);
    expect(lib).toContain('font-size:24px;font-weight:800;color:#047857');
    expect(lib).not.toMatch(/<a\s+href|window\.open|location\.href\s*=/);
  });
  it("the app records the paid page; the website (not the app) offers Continue", () => {
    expect(gate).toContain("recordPurchaseIntent(loc + window.location.search)");
    expect(lib).toContain("void recordPurchaseIntent();");
    const banner = read("client/src/components/continue-purchase-banner.tsx");
    expect(banner).toContain("if (isPlayMode()) return;");
    expect(banner).toContain('fetch("/api/purchase-intent/latest"');
    expect(read("client/src/App.tsx")).toContain("<ContinuePurchaseBanner />");
  });
});

describe("no dead ends in the app", () => {
  const lib = read("client/src/lib/play-mode.ts");
  it("every hidden buy button gets a 'How to get this' button that opens the notice and saves the service", () => {
    expect(lib).toContain(`root.querySelectorAll<HTMLElement>('button[data-play-hidden="1"]').forEach(addAltButton);`);
    expect(lib).toContain('alt.textContent = "How to get this";');
    expect(lib).toContain("openNoticeOverlay()");
    const overlay = lib.slice(lib.indexOf("function openNoticeOverlay"), lib.indexOf("function addAltButton"));
    expect(overlay).toContain("card.innerHTML = noticeHtml();");
    expect(overlay).toContain("recordPurchaseIntent()");
    expect(overlay).not.toMatch(/window\.open|location\.href|<a /);
  });
});
