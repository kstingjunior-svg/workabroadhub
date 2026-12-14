import { describe, it, expect, vi } from "vitest";
vi.mock("../../server/db", () => ({ pool: { query: vi.fn() }, db: {} }));
import { readFileSync } from "fs";

describe("public scam reports never expose reporter data (2026-12-14)", () => {
  it("publicScamReport keeps only public fields", async () => {
    const src = readFileSync("server/routes.ts", "utf8");
    const i = src.indexOf("export function publicScamReport");
    const body = src.slice(i, src.indexOf("\n}\n", i));
    for (const secret of ["reporterEmail", "reportedBy", "reporterIpHash", "mpesaNumber", "bankAccount", "cryptoWallet", "adminNote", "evidenceImages", "phoneNumbers", "emailAddresses", "transactionReference"]) {
      expect(body).not.toContain(secret);
    }
    expect(src).toContain("reports: reports.map(publicScamReport), total, page, limit");
    expect(src).toContain("reports: reports.map(publicScamReport), total, page: pageNum");
  });
});
