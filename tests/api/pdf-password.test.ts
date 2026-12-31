// 2026-12-31 (Tony): offer letters / visas locked with a password — the owner
// types it once, we open the file in memory, the password is never logged.
import { describe, it, expect } from "vitest";
import PDFDocument from "pdfkit";
import {
  decodePdfPasswordHeader, pdfPasswordMiddleware, pdfPasswordFor, setPdfPasswordForBuffer,
  checkPdfLock, lockedPdfMessage, PDF_PASSWORD_HEADER,
} from "../../server/lib/pdf-password";
import { extractTextFromBuffer } from "../../server/utils/extract-text";

const LETTER = "OFFER OF EMPLOYMENT. Dear Amina Wanjiku, we are pleased to offer you the position of Care Assistant at Example Care Home Limited in Manchester, United Kingdom, starting on 1 March 2027 with an annual salary of 24,000 pounds.";

function makePdf(userPassword?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument(userPassword ? { userPassword, ownerPassword: "owner-secret", pdfVersion: "1.7" } : {});
    const parts: Buffer[] = [];
    doc.on("data", (c: Buffer) => parts.push(c));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
    doc.fontSize(12).text(LETTER);
    doc.end();
  });
}

describe("decodePdfPasswordHeader", () => {
  it("decodes URI-encoded passwords, including spaces and non-ASCII", () => {
    expect(decodePdfPasswordHeader(encodeURIComponent("12345678"))).toBe("12345678");
    expect(decodePdfPasswordHeader(encodeURIComponent("my pass é"))).toBe("my pass é");
  });
  it("rejects empty, malformed and over-long values", () => {
    expect(decodePdfPasswordHeader(undefined)).toBeUndefined();
    expect(decodePdfPasswordHeader("")).toBeUndefined();
    expect(decodePdfPasswordHeader("%E0%A4%A")).toBeUndefined();
    expect(decodePdfPasswordHeader("a".repeat(201))).toBeUndefined();
  });
});

describe("pdfPasswordMiddleware", () => {
  it("removes the header from headers and rawHeaders, and pairs the password with the upload", () => {
    const req: any = {
      headers: { [PDF_PASSWORD_HEADER]: encodeURIComponent("29011990"), "content-type": "multipart/form-data" },
      rawHeaders: ["Content-Type", "multipart/form-data", "X-Pdf-Password", "29011990"],
    };
    let called = false;
    pdfPasswordMiddleware(req, {} as any, () => { called = true; });
    expect(called).toBe(true);
    expect(req.headers[PDF_PASSWORD_HEADER]).toBeUndefined();
    expect(req.rawHeaders).toEqual(["Content-Type", "multipart/form-data"]);
    expect(JSON.stringify(req.headers)).not.toContain("29011990");

    const buffer = Buffer.from("%PDF-1.7 test");
    req.file = { buffer, originalname: "offer.pdf" }; // what multer does for upload.single()
    expect(req.file.buffer).toBe(buffer);
    expect(pdfPasswordFor(buffer)).toBe("29011990");
  });

  it("binds every file in req.files (array uploads)", () => {
    const req: any = { headers: { [PDF_PASSWORD_HEADER]: "abc" }, rawHeaders: [] };
    pdfPasswordMiddleware(req, {} as any, () => {});
    req.files = [];
    const a = Buffer.from("a"), b = Buffer.from("b");
    req.files.push({ buffer: a }, { buffer: b });
    void req.files; // handlers read req.files before extracting
    expect(pdfPasswordFor(a)).toBe("abc");
    expect(pdfPasswordFor(b)).toBe("abc");
  });

  it("does nothing when no header is sent", () => {
    const req: any = { headers: {}, rawHeaders: [] };
    pdfPasswordMiddleware(req, {} as any, () => {});
    req.file = { buffer: Buffer.from("x") };
    expect(pdfPasswordFor(req.file.buffer)).toBeUndefined();
  });
});

describe("checkPdfLock", () => {
  it("a normal PDF is not locked", async () => {
    const s = await checkPdfLock(await makePdf());
    expect(s).toMatchObject({ isPdf: true, locked: false });
  });
  it("a non-PDF is reported as not a PDF", async () => {
    expect(await checkPdfLock(Buffer.from("hello world, not a pdf"))).toMatchObject({ isPdf: false, locked: false });
  });
  it("a password PDF is locked; the right password opens it, a wrong one doesn't", async () => {
    const pdf = await makePdf("A1234567");
    expect(await checkPdfLock(pdf)).toMatchObject({ isPdf: true, locked: true, passwordOk: null });
    expect(await checkPdfLock(pdf, "wrong")).toMatchObject({ locked: true, passwordOk: false });
    expect(await checkPdfLock(pdf, "A1234567")).toMatchObject({ locked: true, passwordOk: true });
  });
});

describe("extractTextFromBuffer with locked PDFs", () => {
  it("says the PDF needs a password when none was given (no paid fallback)", async () => {
    const pdf = await makePdf("A1234567");
    const r = await extractTextFromBuffer(pdf, "application/pdf", "offer.pdf");
    expect(r.text).toBe("");
    expect(r.method).toBe("pdf-password-required");
    expect(lockedPdfMessage(r.method)).toMatch(/locked with a password/);
  });
  it("says the password was wrong", async () => {
    const pdf = await makePdf("A1234567");
    setPdfPasswordForBuffer(pdf, "nope");
    const r = await extractTextFromBuffer(pdf, "application/pdf", "offer.pdf");
    expect(r.method).toBe("pdf-password-wrong");
    expect(lockedPdfMessage(r.method)).toMatch(/didn't work/);
  });
  it("reads the letter when the owner's password is given", async () => {
    const pdf = await makePdf("A1234567");
    setPdfPasswordForBuffer(pdf, "A1234567");
    const r = await extractTextFromBuffer(pdf, "application/pdf", "offer.pdf");
    expect(r.text).toContain("Care Assistant");
    expect(r.text).toContain("Amina Wanjiku");
  });
  it("normal PDFs are unaffected", async () => {
    const r = await extractTextFromBuffer(await makePdf(), "application/pdf", "offer.pdf");
    expect(r.text).toContain("Care Assistant");
    expect(lockedPdfMessage(r.method)).toBeNull();
  });
});
