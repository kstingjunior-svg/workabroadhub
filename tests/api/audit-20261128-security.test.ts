// 2026-11-28 full audit — regression guards for every security fix made that day.
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "../..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const routes = read("server/routes.ts");
/** The route's own code: from its signature to the next route registration. */
const handler = (src: string, sig: string) => {
  const i = src.indexOf(sig);
  expect(i, sig).toBeGreaterThan(-1);
  const rest = src.slice(i + sig.length);
  const next = rest.search(/\n\s*(app|router)\.(get|post|put|patch|delete)\(/);
  return sig + (next === -1 ? rest : rest.slice(0, next));
};

describe("audit 2026-11-28: access control", () => {
  it("admin payment lookup requires admin and never returns the full user row", () => {
    const h = handler(routes, 'app.get("/api/admin/verify-payment/:code"');
    expect(h.split("\n")[0]).toMatch(/isAuthenticated, isAdmin/);
    expect(h).not.toMatch(/from\("users"\)\s*\.select\("\*"\)/);
  });

  it("raw STK push endpoint is admin-only", () => {
    expect(routes).toMatch(/app\.post\("\/api\/mpesa\/stkpush", isAuthenticated, isAdmin,/);
  });

  it("licence-renewal payments are visible only to the agency's approved claimant or an admin", () => {
    expect(handler(routes, 'app.get("/api/license-renewal/history/:agencyId"')).toMatch(/canSeeAgencyPayments/);
    expect(handler(routes, 'app.get("/api/license-renewal/status/:paymentId"')).toMatch(/canSeeAgencyPayments/);
  });

  it("every /api/admin route has a visible admin check", () => {
    const pat = /(app|router)\.(get|post|put|patch|delete)\(\s*['"](\/api\/admin[^'"]*)['"]/g;
    const GUARD = /isAdmin\b|requireAdmin|requireSuperAdmin|adminOnly|ensureAdmin|authGuard|\badmin\(|is_admin|isUserAdmin|ADMIN_FORCE_KEY/;
    const missing: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
        const rel = path.join(d, e.name);
        if (e.isDirectory()) walk(rel);
        else if (rel.endsWith(".ts")) {
          const src = read(rel);
          for (const m of src.matchAll(pat)) {
            const body = src.slice(m.index!, m.index! + 1500);
            if (!GUARD.test(body)) missing.push(`${rel} ${m[3]}`);
          }
        }
      }
    };
    walk("server");
    expect(missing).toEqual([]);
  });
});

describe("audit 2026-11-28: payments", () => {
  it("Job Scout PayPal capture only accepts the order created for that listing", () => {
    const h = handler(read("server/routes/scout-jobs.ts"), 'app.post("/api/scout-jobs/:id/paypal-capture"');
    expect(h).toMatch(/!row\.payment_id \|\| String\(row\.payment_id\) !== String\(paypalOrderId\)/);
  });
  it("Write-from-Scratch PayPal capture is strict about the order id", () => {
    const h = handler(read("server/routes/write-from-scratch.ts"), 'app.post("/api/write-from-scratch/:id/paypal-capture"');
    expect(h).toMatch(/!draft\.mpesa_checkout_id \|\| draft\.mpesa_checkout_id !== paypalOrderId/);
  });
});

describe("audit 2026-11-28: uploads and tokens", () => {
  it("uploaded files never keep the uploader's extension, and are served with safe headers", () => {
    expect(routes).not.toMatch(/path\.extname\(file\.originalname\)/);
    const scam = handler(routes, 'app.get("/api/uploads/scam-evidence/:filename"');
    expect(scam).toMatch(/nosniff/);
    const claim = handler(routes, 'app.get("/api/uploads/agency-claims/:filename"');
    expect(claim).toMatch(/nosniff/);
    expect(read("server/routes/fraud-intelligence.ts")).toMatch(/image\/svg\+xml/);
  });

  it("password reset tokens are stored and looked up as SHA-256 only", () => {
    const auth = read("server/replit_integrations/auth/routes.ts");
    expect(auth).toMatch(/INSERT INTO password_reset_tokens[\s\S]{0,200}createHash\("sha256"\)\.update\(token\)/);
    expect(auth).toMatch(/FROM password_reset_tokens WHERE token = \$1 LIMIT 1`,\s*\[crypto\.createHash\("sha256"\)/);
    expect(read("server/routes/email-admin.ts")).toMatch(/INSERT INTO password_reset_tokens[\s\S]{0,200}createHash\("sha256"\)/);
  });
});

describe("audit 2026-11-28: reliability", () => {
  it("/api/track answers immediately, never passes a UUID into funnel_events.user_id, and catches errors", () => {
    const h = handler(routes, 'app.post("/api/track"');
    expect(h.indexOf("res.json({ ok: true })")).toBeLessThan(h.indexOf("INSERT INTO funnel_events"));
    expect(h).toMatch(/VALUES \(NULL, \$1, \$2, \$3\)/);
    expect(h).toMatch(/catch \(err/);
  });
});
