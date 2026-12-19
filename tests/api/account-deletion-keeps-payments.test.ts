// 2026-12-19: deleting an account keeps payments as anonymised financial records and
// deletes visit-visa case files immediately.
import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";

vi.mock("../../server/db", () => ({ pool: { query: vi.fn(), connect: vi.fn() }, db: {} }));

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "../..", p), "utf8");
const storageSrc = read("server/storage.ts");

describe("account deletion keeps payment records", () => {
  const fn = storageSrc.slice(storageSrc.indexOf("async deleteUserAccount(userId: string)"), storageSrc.indexOf("// ── Agency Jobs"));
  it("payments and retry logs are no longer deleted; they are anonymised", () => {
    expect(fn).not.toContain("db.delete(payments)");
    expect(fn).not.toContain("db.delete(paymentRetryLogs)");
    expect(fn).toContain("await anonymisePaymentsForDeletedUser(userId);");
    expect(fn.indexOf("anonymisePaymentsForDeletedUser")).toBeLessThan(fn.indexOf("db.delete(users)"));
  });
  it("anonymising clears email, phone, the user link and personal metadata keys", () => {
    const helper = storageSrc.slice(storageSrc.indexOf("export async function anonymisePaymentsForDeletedUser"));
    for (const x of ["userId: tag", "email: null", "phone: null", "stripPaymentMetadataPii(", "matched_user_id = ${tag}"]) expect(helper).toContain(x);
  });
  it("visit-visa files and messages are deleted at account deletion; consent record kept", () => {
    expect(storageSrc).toContain("await deleteVisitVisaDataForUser(userId);");
    const vv = read("server/routes/visit-visa-cases.ts");
    const f = vv.slice(vv.indexOf("export async function deleteVisitVisaDataForUser"), vv.indexOf("/** Deletes files of cases closed"));
    expect(f).toContain(".remove(docs.map(");
    expect(f).toContain("DELETE FROM visit_visa_case_messages");
    expect(f).toContain("answers = '{}'::jsonb");
    expect(f).not.toMatch(/consent\\s*=/);
    expect(f).toContain('throw new Error("storage client unavailable');
  });
});

describe("metadata scrubbing (real function)", () => {
  it("removes phone/email/name keys, keeps amounts and references, leaves non-JSON alone", async () => {
    const { stripPaymentMetadataPii, deletedUserTag } = await import("../../server/storage");
    const out = JSON.parse(stripPaymentMetadataPii(JSON.stringify({ phone: "254700000000", email: "a@b.c", name: "J", serviceOrderId: "o1", chargedKes: 50 }))!);
    expect(out.phone).toBeUndefined();
    expect(out.email).toBeUndefined();
    expect(out.name).toBeUndefined();
    expect(out).toMatchObject({ serviceOrderId: "o1", chargedKes: 50 });
    expect(stripPaymentMetadataPii("not json")).toBe("not json");
    expect(stripPaymentMetadataPii(null)).toBeNull();
    expect(deletedUserTag("u1")).toMatch(/^deleted_user:[0-9a-f]{16}$/);
    expect(deletedUserTag("u1")).toBe(deletedUserTag("u1"));
    expect(deletedUserTag("u1")).not.toContain("u1");
  }, 240_000);
});
