// 2026-12-20: Google Play consumption-only mode.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { isPurchaseStartPath, playSafeText, PLAY_NOTICE, blockPurchasesFromPlayApp } from "../../server/lib/play-mode";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("server: no payment can start from the Play app", () => {
  it("covers every payment-start endpoint and nothing else", () => {
    for (const p of ["/api/payments/initiate", "/api/mpesa/stk", "/api/paypal/create-order", "/api/tools/pay", "/api/tools/pay/paypal",
      "/api/services/order/cv_fix_lite", "/api/services/order/abc/pay-guest", "/api/payments/paybill-intent", "/api/subscriptions/upgrade",
      "/api/payments/mpesa/stk-push", "/api/pay", "/api/scout-jobs/init", "/api/write-from-scratch/paypal-init"]) expect(isPurchaseStartPath(p), p).toBe(true);
    for (const p of ["/api/payments/mpesa/callback", "/api/payments/paypal/webhook", "/api/nanjila/chat", "/api/auth/user", "/api/services/order/x/status"]) expect(isPurchaseStartPath(p), p).toBe(false);
  });
  it("blocks only POSTs that carry the Play header", () => {
    const run = (method: string, header?: string) => {
      let status = 0; let nextCalled = false;
      const req: any = { method, path: "/api/payments/initiate", headers: header ? { "x-app-channel": header } : {} };
      const res: any = { status: (s: number) => { status = s; return { json: () => res }; } };
      blockPurchasesFromPlayApp(req, res, () => { nextCalled = true; });
      return { status, nextCalled };
    };
    expect(run("POST", "play")).toEqual({ status: 403, nextCalled: false });
    expect(run("POST")).toEqual({ status: 0, nextCalled: true });
    expect(run("GET", "play")).toEqual({ status: 0, nextCalled: true });
  });
});

describe("server: Nanjila never quotes prices or payment methods in the Play app", () => {
  it("removes money sentences and adds the neutral notice once", () => {
    const out = playSafeText("Great question! The Quick Fix costs KES 200. Pay with M-Pesa at /pricing. Also, update your skills section.");
    expect(out).not.toMatch(/KES|M-Pesa|\/pricing/);
    expect(out).toContain("Great question!");
    expect(out).toContain("update your skills section");
    expect(out.endsWith(PLAY_NOTICE)).toBe(true);
    expect(playSafeText("Tailor your CV to each job.")).toBe("Tailor your CV to each job.");
  });
  it("is wired before the routes", () => {
    const r = read("server/routes.ts");
    expect(r).toContain("app.use(blockPurchasesFromPlayApp);");
    expect(r).toContain('app.use("/api/nanjila/chat", playSafeNanjila);');
    expect(r.indexOf("app.use(blockPurchasesFromPlayApp);")).toBeLessThan(r.indexOf("registerServiceOrderRoutes(app"));
    expect(r.indexOf("app.use(blockPurchasesFromPlayApp);")).toBeLessThan(r.indexOf("registerWriteFromScratchRoutes(app)"));
  });
});

describe("client: Play mode", () => {
  const lib = read("client/src/lib/play-mode.ts");
  it("detects the Play app by referrer, keeps it per session only", () => {
    expect(lib).toContain("android-app://${PLAY_PACKAGE}");
    expect(lib).toContain('PLAY_PACKAGE = "tech.workabroadhub.app"');
    expect(lib).toContain("sessionStorage.setItem(KEY");
    expect(lib).not.toMatch(/localStorage\.(set|get)Item/);
  });
  it("tags API calls, blocks payment calls, hides buy buttons and payment dialogs", () => {
    expect(lib).toContain('headers.set("X-App-Channel", "play")');
    expect(lib).toContain("PLAY_APP_NO_PURCHASES");
    expect(lib).toContain('[data-testid="button-pay-mpesa"]');
    expect(lib).toContain('data-testid", "play-notice-dialog"');
    expect(read("client/src/main.tsx")).toContain("initPlayMode();");
    expect(read("client/src/App.tsx")).toContain("<PlayPurchaseGate><Router /></PlayPurchaseGate>");
  });
  it("notice wording has no payment-method names or links to a payment page", () => {
    const gate = read("client/src/components/play-purchase-gate.tsx");
    expect(gate).not.toMatch(/M-?Pesa|PayPal|href="https?:/);
    expect(lib.match(/PLAY_NOTICE = "([^"]+)"/)![1]).not.toMatch(/M-?Pesa|PayPal|http/);
  });
});
