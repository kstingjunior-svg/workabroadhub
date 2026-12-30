// 2026-12-30 (Tony): a CV we revamped must be recognised on re-check (even
// after a PDF re-export or small edits), and the customer's ORIGINAL CV must
// be told apart from the revamped one.
import { describe, it, expect, vi } from "vitest";
vi.mock("../../server/db", () => ({ pool: { query: vi.fn(async () => ({ rows: [] })) } }));
import { cvSimilarity, pickRecognition, SAME_CV_SIMILARITY } from "../../server/lib/cv-fingerprint";

const ORIGINAL = `Jane Wanjiku Nairobi Kenya 0712345678 jane@example.com
Shop assistant at Naivas Supermarket 2019 to 2023. Served customers, stocked shelves, handled cash.
Education KCSE 2018 Moi Girls High School. Skills customer service cash handling teamwork Swahili English.
Hobbies reading football church choir volunteering community cleanups.`;

const REVAMPED = `JANE WANJIKU
Nairobi, Kenya | 0712345678 | jane@example.com
PROFESSIONAL SUMMARY
Customer-focused retail professional with four years of supermarket experience in fast-paced stores,
trusted with daily cash reconciliation, stock rotation and serving high volumes of shoppers.
CORE SKILLS
Customer service; Cash handling and reconciliation; Stock rotation and merchandising; Teamwork; English and Swahili
WORK EXPERIENCE
Shop Assistant, Naivas Supermarket, Nairobi, 2019 to 2023
Served an average of customers daily at the till and on the shop floor with accuracy.
Restocked shelves and rotated perishable stock to reduce waste and keep displays full.
Balanced the cash drawer at the end of every shift with no recorded shortages.
EDUCATION
Kenya Certificate of Secondary Education (KCSE), Moi Girls High School, 2018
LANGUAGES
English (fluent); Swahili (native)`;

const order = {
  id: "ord-1", service_slug: "cv_fix_lite", completed_at: new Date("2026-12-20T10:00:00Z"),
  cv_text: ORIGINAL, output_text: REVAMPED,
  ai_output: {
    inputAtsScore: 52, outputAtsScore: 81,
    atsImprovements: [{ key: "fixed-summary", title: "Fixed: Weak professional summary", detail: "Added a summary." }],
  },
};

describe("cvSimilarity", () => {
  it("is 1 for the same CV re-saved with different layout and punctuation", () => {
    const pdfExport = REVAMPED.replace(/\|/g, " ").replace(/;/g, "\n").replace(/\n/g, "  \n  ").toUpperCase();
    expect(cvSimilarity(REVAMPED, pdfExport)).toBe(1);
  });
  it("stays above the threshold after a small edit (one line changed)", () => {
    const edited = REVAMPED.replace("2019 to 2023", "2019 to 2024").replace("with accuracy", "with care");
    expect(cvSimilarity(REVAMPED, edited)).toBeGreaterThanOrEqual(SAME_CV_SIMILARITY);
  });
  it("tells the original apart from the revamped CV", () => {
    expect(cvSimilarity(ORIGINAL, REVAMPED)).toBeLessThan(SAME_CV_SIMILARITY);
  });
  it("returns 0 for texts too short to compare", () => {
    expect(cvSimilarity("hello world", "hello world")).toBe(0);
  });
});

describe("pickRecognition", () => {
  it("recognises the revamped CV and carries its measured score and fixes", () => {
    const r = pickRecognition(REVAMPED.replace(/\|/g, ","), [order]);
    expect(r?.kind).toBe("revamped");
    expect(r?.deliveredScore).toBe(81);
    expect(r?.originalScore).toBe(52);
    expect(r?.fixed[0].title).toBe("Fixed: Weak professional summary");
  });
  it("recognises the ORIGINAL CV as the pre-revamp file", () => {
    const r = pickRecognition(ORIGINAL, [order]);
    expect(r?.kind).toBe("original");
    expect(r?.deliveredScore).toBe(81);
  });
  it("does not match someone else's CV", () => {
    const other = REVAMPED.replace(/Jane|Wanjiku|JANE|WANJIKU|Naivas|Moi Girls|jane/g, "X")
      .replace(/Customer|customers|Shop Assistant|Cash|cash|Stock|stock/g, "Driver") + " heavy vehicle licence Mombasa route logistics fleet maintenance";
    expect(pickRecognition(other, [order])).toBeNull();
  });
  it("falls back to issuesFixed when atsImprovements is missing", () => {
    const r = pickRecognition(REVAMPED, [{ ...order, ai_output: { outputAtsScore: 80, issuesFixed: ["Missing relevant keywords"] } }]);
    expect(r?.fixed).toEqual([{ title: "Fixed: Missing relevant keywords" }]);
  });
  it("gives a null score when the delivery was never measured (no invented numbers)", () => {
    const r = pickRecognition(REVAMPED, [{ ...order, ai_output: null }]);
    expect(r?.deliveredScore).toBeNull();
    expect(r?.fixed).toEqual([]);
  });
});
