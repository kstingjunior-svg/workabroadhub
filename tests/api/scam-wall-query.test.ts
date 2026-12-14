import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import {
  queryScamWall, scamWallStats, scamWallCountries, categorize, toCard, reportRef,
  type PublicScamRow,
} from "../../shared/scam-wall";

const NOW = new Date("2026-12-15T12:00:00Z").getTime();
const day = 86_400_000;

function row(i: number, over: Partial<PublicScamRow> = {}): PublicScamRow {
  return {
    id: `id-${String(i).padStart(4, "0")}-aaaa`,
    agencyName: `Agency ${i}`,
    description: `Promised a job abroad, asked for money number ${i}.`,
    country: "Kenya",
    destinationCountry: null,
    jobApplied: null,
    employerName: null,
    amountLost: i * 1000,
    currency: "KES",
    incidentDate: null,
    createdAt: new Date(NOW - i * day).toISOString(),
    viewsCount: i % 7,
    status: "approved",
    hasOpenDispute: false,
    evidenceCount: 0,
    ...over,
  };
}

const ROWS: PublicScamRow[] = Array.from({ length: 50 }, (_, i) => row(i + 1));

describe("Scam Wall query — pagination", () => {
  it("pages through every report exactly once (no duplicates, nothing missing)", () => {
    const seen: string[] = [];
    const first = queryScamWall(ROWS, { pageSize: 12 }, NOW);
    expect(first.total).toBe(50);
    expect(first.pages).toBe(5);
    for (let p = 1; p <= first.pages; p++) {
      const r = queryScamWall(ROWS, { pageSize: 12, page: p }, NOW);
      expect(r.from).toBe((p - 1) * 12 + 1);
      seen.push(...r.items.map((x) => x.id));
    }
    expect(seen).toHaveLength(50);
    expect(new Set(seen).size).toBe(50);
  });
  it("clamps page and page size", () => {
    expect(queryScamWall(ROWS, { page: 999 }, NOW).page).toBe(5);
    expect(queryScamWall(ROWS, { pageSize: 500 }, NOW).pageSize).toBe(24);
    expect(queryScamWall(ROWS, { page: "abc" }, NOW).page).toBe(1);
  });
  it("latest first by default; ties broken deterministically", () => {
    const r = queryScamWall(ROWS, {}, NOW);
    expect(r.items[0].agencyName).toBe("Agency 1");
  });
});

describe("Scam Wall query — search and filters", () => {
  const rows = [
    row(1, { agencyName: "Blue Mark Travel Agency", description: "Dubai cleaner job, paid commitment fee", destinationCountry: "UAE" }),
    row(2, { agencyName: "Joel Muasya", description: "Claimed to work at the Australia embassy, visa processing fee", destinationCountry: "Australia" }),
    row(3, { agencyName: "Profit Zone Agencies", description: "Paying Kenyans for watching ads — investment", amountLost: 2000 }),
    row(4, { agencyName: "Fake Canadex Petroleum", description: "Employment contract asking worker to pay for work permit", destinationCountry: "Canada", currency: "EUR", amountLost: 500 }),
    row(5, { agencyName: "Someone", description: "Sent fake good conduct certificate and attestation", amountLost: null }),
    row(6, { agencyName: "Dan", description: "An agent promised a job, took a registration fee", status: "blacklisted" }),
    row(7, { agencyName: "Mary", description: "TikTok job post", hasOpenDispute: true }),
  ];
  it("search matches agency, description and country, all words required", () => {
    expect(queryScamWall(rows, { q: "blue mark" }, NOW).items.map((x) => x.agencyName)).toEqual(["Blue Mark Travel Agency"]);
    expect(queryScamWall(rows, { q: "embassy" }, NOW).total).toBe(1);
    expect(queryScamWall(rows, { q: "uae" }, NOW).total).toBe(1);
    expect(queryScamWall(rows, { q: "dubai nairobi" }, NOW).total).toBe(0);
  });
  it("search by report reference", () => {
    const ref = reportRef(rows[1].id);
    expect(queryScamWall(rows, { q: ref }, NOW).items[0].agencyName).toBe("Joel Muasya");
  });
  it("categories", () => {
    expect(categorize(rows[0])).toBe("agency");
    expect(categorize(rows[1])).toBe("visa");
    expect(categorize(rows[2])).toBe("investment");
    expect(categorize(rows[3])).toBe("fake_employer");
    expect(categorize(rows[4])).toBe("document");
    expect(categorize(rows[5])).toBe("recruitment");
    expect(categorize(rows[6])).toBe("job");
    expect(queryScamWall(rows, { category: "investment" }, NOW).total).toBe(1);
    expect(queryScamWall(rows, { category: "all" }, NOW).total).toBe(7);
  });
  it("country filter checks reporter and destination country", () => {
    expect(queryScamWall(rows, { country: "Canada" }, NOW).total).toBe(1);
    expect(queryScamWall(rows, { country: "kenya" }, NOW).total).toBe(7);
  });
  it("verification status: user-submitted, verified (blacklisted), disputed", () => {
    expect(queryScamWall(rows, { status: "verified" }, NOW).items.map((x) => x.agencyName)).toEqual(["Dan"]);
    expect(queryScamWall(rows, { status: "disputed" }, NOW).items.map((x) => x.agencyName)).toEqual(["Mary"]);
    expect(queryScamWall(rows, { status: "user_submitted" }, NOW).total).toBe(5);
    expect(toCard(rows[0]).verification).toBe("user_submitted");
  });
  it("date filter", () => {
    expect(queryScamWall(rows, { since: "3" }, NOW).total).toBe(3);
  });
  it("amount bands use KES only and never convert other currencies", () => {
    expect(queryScamWall(rows, { amount: "lt10k" }, NOW).items.map((x) => x.agencyName).sort()).toEqual(["Blue Mark Travel Agency", "Dan", "Joel Muasya", "Mary", "Profit Zone Agencies"].sort());
    expect(queryScamWall(rows, { amount: "none" }, NOW).items.map((x) => x.agencyName)).toEqual(["Someone"]);
    const eur = toCard(rows[3]);
    expect(eur.currency).toBe("EUR");
    expect(eur.amountLost).toBe(500);
  });
  it("highest-loss sort ranks KES amounts and puts other currencies / no amount last", () => {
    const r = queryScamWall(rows, { sort: "loss" }, NOW).items.map((x) => x.agencyName);
    expect(r[0]).toBe("Mary");
    expect(r.slice(-2).sort()).toEqual(["Fake Canadex Petroleum", "Someone"].sort());
  });
});

describe("Scam Wall stats", () => {
  it("counts only what the data holds", () => {
    const s = scamWallStats([row(1, { amountLost: 1000 }), row(2, { amountLost: 2000, destinationCountry: "UAE" }), row(3, { currency: "EUR", amountLost: 50 }), row(4, { status: "blacklisted" })]);
    expect(s.totalReports).toBe(4);
    expect(s.reportedLossKes).toBe(1000 + 2000 + 4000);
    expect(s.countries).toBe(2);
    expect(s.verifiedReports).toBe(1);
    expect(scamWallCountries([row(1, { destinationCountry: "UAE" })])).toEqual(["Kenya", "UAE"]);
  });
});

describe("Scam Wall API — public data only", () => {
  const src = readFileSync("server/routes/fraud-intelligence.ts", "utf8");
  it("reads only published reports and public columns", () => {
    const i = src.indexOf("async function loadPublicScamRows");
    const body = src.slice(i, src.indexOf('app.get("/api/scam-wall/reports"', i));
    expect(body).toContain("WHERE r.status IN ('approved', 'blacklisted')");
    for (const secret of ["reporter_email", "reported_by", "reporter_ip_hash", "mpesa_number", "bank_account", "phone_numbers", "email_addresses", "admin_note", "crypto_wallet", "whatsapp_number"]) {
      expect(body).not.toContain(secret);
    }
  });
  it("detail endpoint only serves published reports", () => {
    const i = src.indexOf('app.get("/api/scam-wall/reports/:id"');
    expect(src.slice(i, i + 600)).toContain("rows.find((r) => r.id === id)");
  });
});

describe("Scam Wall admin actions stay admin-only", () => {
  it("every /api/admin/scam-reports route checks admin on the server", () => {
    for (const file of ["server/routes.ts", "server/routes/fraud-intelligence.ts"]) {
      const src = readFileSync(file, "utf8");
      const rx = /app\.(get|post|patch|put|delete)\("\/api\/admin\/scam-reports[^"]*"[^\n]*\n?([^\n]*\n){0,3}/g;
      let m: RegExpExecArray | null; let n = 0;
      while ((m = rx.exec(src))) { n++; expect(m[0]).toMatch(/isAdmin|ensureAdmin/); }
      expect(n).toBeGreaterThan(0);
    }
  });
  it("the new public endpoints are read-only (GET only)", () => {
    const src = readFileSync("server/routes/fraud-intelligence.ts", "utf8");
    expect(src).not.toMatch(/app\.(post|patch|put|delete)\("\/api\/scam-wall\/reports/);
  });
});
