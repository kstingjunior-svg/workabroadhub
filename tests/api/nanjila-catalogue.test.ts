import { describe, it, expect, vi } from "vitest";

// Rows shaped like production (2026-12-07).
vi.mock("../../server/db", () => ({
  pool: {
    query: vi.fn(async (sql: string) => {
      if (/FROM plans/i.test(sql)) return { rows: [
        { plan_id: "monthly", slug: "monthly", plan_name: "Monthly Access", name: "Monthly Access", price: 1000, billing_period: "monthly" },
        { plan_id: "pro_referral", slug: "pro_referral", plan_name: "Pro (Referral Discount)", name: "Pro (Referral Discount)", price: 3600, billing_period: "yearly" },
        { plan_id: "yearly", slug: "yearly", plan_name: "Yearly Access", name: "Yearly Access", price: 4500, billing_period: "yearly" },
        { plan_id: "pro", slug: "pro", plan_name: "Yearly Access", name: "Yearly Access", price: 4500, billing_period: "yearly" },
      ] };
      if (/FROM services/i.test(sql)) return { rows: [
        { slug: "cv_fix_lite", name: "The Quick Fix", price: 200 },
        { slug: "motivation_letter", name: "Motivation Letter Writing", price: 699 },
        { slug: "ats_cover_bundle", name: "ATS + Cover Letter Bundle", price: 700 },
        { slug: "sop_writing", name: "Your Story, On Paper", price: 999 },
      ] };
      if (/FROM application_packs/i.test(sql)) return { rows: [
        { name: "Starter Pack", price: 1299, application_count: 3, pack_type: "job" },
        { name: "Student Pro", price: 1999, application_count: 6, pack_type: "student" },
      ] };
      return { rows: [] };
    }),
  },
}));
vi.mock("../../server/mpesa", () => ({ stkPush: vi.fn() }));
vi.mock("../../server/storage", () => ({ storage: {} }));

import { getPriceCatalogue, formatCatalogueForPrompt, invalidatePriceCatalogue } from "../../server/ai/nanjila-catalogue";
import { sanitizeReply, invalidatePriceWhitelist } from "../../server/ai/price-sanitizer";

describe("Nanjila price catalogue", () => {
  it("knows every live charge, read from the code that charges it", async () => {
    invalidatePriceCatalogue();
    const c = await getPriceCatalogue();
    const price = (k: string) => c.items.find((i) => i.key === k)?.price;
    expect(price("tool_offer_check")).toBe(300);
    expect(price("tool_ats_check")).toBe(50);
    expect(price("tool_visa_check")).toBe(300);
    expect(price("tool_ielts_verify")).toBe(300);
    expect(price("tool_job_scam_check")).toBe(300);
    expect(price("write_cv")).toBe(300);
    expect(price("write_retailor")).toBe(100);
    expect(price("cv_fix_lite")).toBe(200);
    expect(price("monthly")).toBe(1000);
    expect(price("scout_job")).toBe(200);
    expect(price("kazi_karibu_post")).toBe(100);
    expect(c.items.some((i) => i.key.startsWith("pack_") && i.price === 1299)).toBe(true);
    expect(c.items.filter((i) => i.price === 4500)).toHaveLength(1); // yearly + pro deduped
    expect(c.derived.find((d) => d.key === "yearly_saving")?.price).toBe(7500);

    const block = formatCatalogueForPrompt(c);
    expect(block).toMatch(/Offer Letter Screening: KES 300 per check/);
    expect(block).toMatch(/NOT included in Monthly\/Yearly/);
    expect(block).toMatch(/FREE/);
  });

  it("sanitizer keeps correct prices and fixes the old per-check price", async () => {
    invalidatePriceWhitelist();
    invalidatePriceCatalogue();
    const ok = "Offer Letter Screening is KES 300 per check. Yearly Access is KES 4,500 — you save KES 7,500.";
    expect(await sanitizeReply(ok)).toBe(ok);
    expect(await sanitizeReply("The visa screening costs KES 100 per check.")).toContain("KES 300");
    expect(await sanitizeReply("The ATS check is $50 per check.")).toContain("KES 50");
    expect(await sanitizeReply("Salaries start at $2,000 a month.")).toContain("$2,000");
    const ats = "The ATS CV check is KES 50 per check.";
    expect(await sanitizeReply(ats)).toBe(ats);
    const retailor = "To tailor it for another job it's KES 100.";
    expect(await sanitizeReply(retailor)).toBe(retailor);
    expect(await sanitizeReply("CV help is KES 3,500")).not.toContain("3,500");
  });
});
