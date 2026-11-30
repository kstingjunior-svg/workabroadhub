// 2026-11-30 — CV check → revenue funnel (Tony's CV-conversion brief).
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { bandFor, copyFor, categorizeFindings, BANDS, REVAMP_BENEFITS } from "../../shared/cv-score-bands";
import { parseRef, normalizeKePhone } from "../../server/lib/cv-funnel";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");

describe("Part 2 — score bands", () => {
  it("exact boundaries from the brief", () => {
    const cases: [number, string, string][] = [
      [0, "critical", "red"], [49, "critical", "red"], [50, "high_risk", "orange"], [59, "high_risk", "orange"],
      [60, "serious", "orange"], [65, "serious", "orange"], [66, "needs_improvement", "amber"], [69, "needs_improvement", "amber"],
      [70, "retouch", "blue"], [79, "retouch", "blue"], [80, "good", "green"], [100, "good", "green"],
    ];
    for (const [s, k, tone] of cases) { expect(bandFor(s).key, String(s)).toBe(k); expect(bandFor(s).tone).toBe(tone); }
  });
  it("brief copy for variant A", () => {
    expect(copyFor(30, "A", 5)).toMatchObject({ headline: "Your CV Needs Urgent Improvement.", cta: "REVAMP MY CV — KES 200" });
    expect(copyFor(55, "A", 5).cta).toBe("IMPROVE MY CV — KES 200");
    expect(copyFor(62, "A", 5).cta).toBe("GET MY CV PROFESSIONALLY REVAMPED — KES 200");
    expect(copyFor(68, "A", 5).headline).toBe("You're Getting There, But There's Room to Improve.");
    expect(copyFor(75, "A", 5).cta).toBe("POLISH MY CV PROFESSIONALLY — KES 200");
    expect(copyFor(85, "B", 2).headline).toBe("Your CV Has a Strong Assessment Score."); // good band never A/B'd into problems
    expect(copyFor(40, "B", 3).cta).toBe("FIX ALL 3 FOR ME — KES 200");
    expect(BANDS.every((b) => !/[0-9]{3,}/.test(b.cta.replace("200", "")))).toBe(true); // KES 200 only
  });
});

describe("Part 4 — findings are honest", () => {
  it("built only from real weaknesses/keywords; nothing invented", () => {
    const { findings, issuesCount } = categorizeFindings(
      ["Professional summary is generic and too short", "Uses a two-column table layout that ATS cannot parse", "Experience bullets list duties without results"],
      ["IV therapy", "patient assessment"],
    );
    expect(findings.map((f) => f.key)).toEqual(["summary", "keywords", "experience", "formatting"]);
    expect(issuesCount).toBe(4);
    expect(findings.find((f) => f.key === "summary")!.detail).toContain("Professional summary is generic");
    expect(findings.find((f) => f.key === "keywords")!.detail).toContain("IV therapy");
  });
  it("no weaknesses → no findings, zero issues", () => {
    expect(categorizeFindings([], [])).toEqual({ findings: [], issuesCount: 0 });
    expect(categorizeFindings(undefined, null)).toEqual({ findings: [], issuesCount: 0 });
  });
  it("missing sections detected", () => {
    expect(categorizeFindings(["No contact section found"], []).findings[0].key).toBe("missing_sections");
  });
});

describe("Part 3 — benefits section", () => {
  it("three benefits + heading + final CTA on the results page", () => {
    expect(REVAMP_BENEFITS.map((b) => b.title)).toEqual(["Professional wording", "Better CV structure and formatting", "Relevant keyword optimization"]);
    const c = read("client/src/components/cv-assessment-conversion.tsx");
    expect(c).toContain("WHAT HAPPENS WHEN YOU REVAMP YOUR CV?");
    expect(c).toContain("LET'S MAKE YOUR CV BETTER.");
    expect(c).toContain("REVAMP MY CV NOW — KES 200");
    expect(c).toContain("No need to upload again.");
    const page = read("client/src/pages/tools/ats-cv-checker.tsx");
    expect(page).toContain("<CvAssessmentConversion result={result} cvRef={cvRef} />");
    expect(page).not.toContain("/service-order/cv_rewrite"); // retired service link gone
  });
});

describe("Part 5 — one-click revamp reuses the stored CV securely", () => {
  it("cvRef format: id + secret; reminder tokens; junk rejected", () => {
    expect(parseRef("123e4567-e89b-12d3-a456-426614174000.abcdefghijklmnopqrstuvwxyz012345")?.id).toBe("123e4567-e89b-12d3-a456-426614174000");
    expect(parseRef("r_abcdefghijklmnopqrstuvwxyz012345")?.id).toBe("");
    expect(parseRef("123e4567-e89b-12d3-a456-426614174000")).toBeNull();
    expect(parseRef("../../etc/passwd")).toBeNull();
    expect(parseRef(undefined)).toBeNull();
  });
  it("secret stored hashed + timing-safe compare; RLS on in migration", () => {
    const lib = read("server/lib/cv-funnel.ts");
    expect(lib).toContain("ref_hash");
    expect(lib).toContain("timingSafeEqual");
    expect(read("migrations/0072_cv_conversion_funnel.sql")).toContain("ALTER TABLE cv_checks ENABLE ROW LEVEL SECURITY");
  });
  it("order endpoint loads the file from cvRef only when no file is uploaded; links order", () => {
    const r = read("server/service-order-routes.ts");
    expect(r).toMatch(/config\.needsCv && !\(req as any\)\.file && req\.body\?\.cvRef/);
    expect(r).toContain('code: "CV_REF_EXPIRED"');
    expect(r).toContain("m.linkOrder(funnelCheckId!, String(orderId))");
  });
  it("ATS check stores the CV + returns cvRef in the 202; result carries band/findings", () => {
    const t = read("server/tools-routes.ts");
    expect(t).toContain('res.status(202).json({ jobId, status: "processing", cvRef })');
    expect(t).toContain("finalResult = { ...finalResult, ...funnelFields }");
  });
  it("order page uses the stored CV (no upload) and secret travels in POST body, not URL", () => {
    const f = read("client/src/pages/service-order-flow.tsx");
    expect(f).toContain('form.append("cvRef", storedCv.ref)');
    expect(f).toContain('"/api/cv-check/lookup"');
    expect(f).toContain('data-testid="stored-cv"');
    const c = read("client/src/components/cv-assessment-conversion.tsx");
    expect(c).toContain('navigate(`/services/order/cv_fix_lite?from=ats-checker${cvRef ? "&reuse=1" : ""}`)');
  });
  it("privacy copy no longer claims the CV is not stored", () => {
    const p = read("client/src/pages/tools/ats-cv-checker.tsx");
    expect(p).not.toContain("not stored on our servers");
    expect(p).toContain("7 days");
  });
});

describe("Part 6 — cover letter cross-sell", () => {
  it("shown after a CV Revamp; prefill endpoint checks ownership; purchases tagged", () => {
    expect(read("client/src/pages/service-order-flow.tsx")).toContain('slug === "cv_fix_lite" && <CoverLetterCrossSell');
    const r = read("server/routes/cv-funnel.ts");
    expect(r).toMatch(/const owns = o && \(\(sessionUserId && o\.user_id === sessionUserId\) \|\| \(token && o\.download_token && token === o\.download_token\)\)/);
    expect(r).toContain("!o.paid_at");
    expect(read("server/routes/write-from-scratch.ts")).toContain("tagSourceOrder(draftId, req)");
  });
});

describe("Part 7 — admin analytics", () => {
  it("admin-only; revenue counts paid, non-refunded orders only", () => {
    const r = read("server/routes/cv-funnel.ts");
    expect(r).toMatch(/app\.get\("\/api\/admin\/cv-funnel", isAuthenticated, isAdmin/);
    expect(r).toContain("o.paid_at IS NOT NULL AND o.refund_processed_at IS NULL");
    expect(r).toContain("refund_processed_at IS NULL)::int AS cv_revamp_revenue");
  });
});

describe("Part 8 — consent-based reminders", () => {
  it("consent required, max 3, stop on purchase/opt-out, WhatsApp gated", () => {
    const lib = read("server/lib/cv-funnel.ts");
    expect(lib).toContain('if (input.consent !== true)');
    expect(lib).toContain("c.reminders_sent BETWEEN 1 AND 2");
    expect(lib).toContain("reminder_opt_out_at IS NULL");
    expect(lib).toMatch(/NOT EXISTS \(SELECT 1 FROM service_orders o WHERE o\.id::text = c\.revamp_order_id AND o\.paid_at IS NOT NULL\)/);
    expect(lib).toContain('(process.env.CV_REMINDER_WHATSAPP ?? "off").toLowerCase() === "on"');
    expect(normalizeKePhone("0712345678")).toBe("254712345678");
    expect(normalizeKePhone("12345")).toBeNull();
  });
});
