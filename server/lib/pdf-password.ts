/**
 * Password-protected PDFs (2026-12-31, Tony: "what if the offer letter or visa
 * has a password?").
 *
 * Many Kenyan visa e-mails, bank and official letters arrive as PDFs locked
 * with the owner's ID / passport number or date of birth. The customer can
 * type that password once; we use it to open the file IN MEMORY for this one
 * request and nothing else.
 *
 * Privacy rules (do not weaken):
 *   • The password travels in the `X-Pdf-Password` request header
 *     (URI-encoded), never in the form body, URL or query string.
 *   • pdfPasswordMiddleware runs before any logger / Sentry and DELETES the
 *     header from req.headers and req.rawHeaders, so it can't be logged,
 *     stored, audited or e-mailed by anything downstream.
 *   • The password is only ever held in a WeakMap keyed by the uploaded file's
 *     Buffer — it disappears with the upload when the request is finished.
 *   • We only use a password the owner gives us. We never guess or crack one.
 *
 * How it reaches the text extractor without touching every endpoint: the
 * middleware puts a tiny setter on req.file / getter on req.files, so when
 * multer attaches the upload, its Buffer is paired with the password.
 * server/utils/extract-text.ts looks the password up by Buffer.
 */
import type { Express, Request, Response, NextFunction } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";

export const PDF_PASSWORD_HEADER = "x-pdf-password";
const MAX_LEN = 200;

const passwordByBuffer = new WeakMap<object, string>();
/** Why pdfjs couldn't open a buffer: 1 = needs a password, 2 = wrong password. */
const lockCodeByBuffer = new WeakMap<object, 1 | 2>();

export function setPdfPasswordForBuffer(buf: object | null | undefined, password: string): void {
  if (buf && typeof buf === "object" && password) passwordByBuffer.set(buf, password);
}
export function pdfPasswordFor(buf: object | null | undefined): string | undefined {
  return buf && typeof buf === "object" ? passwordByBuffer.get(buf) : undefined;
}
export function recordPdfLock(buf: object, code: 1 | 2): void { lockCodeByBuffer.set(buf, code); }
export function pdfLockCodeFor(buf: object | null | undefined): 1 | 2 | undefined {
  return buf && typeof buf === "object" ? lockCodeByBuffer.get(buf) : undefined;
}

/** Decode the header value. Returns undefined for anything missing, too long or malformed. */
export function decodePdfPasswordHeader(raw: unknown): string | undefined {
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (typeof v !== "string" || v.length === 0 || v.length > MAX_LEN * 4) return undefined;
  let pw: string;
  try { pw = decodeURIComponent(v); } catch { return undefined; }
  return pw.length > 0 && pw.length <= MAX_LEN ? pw : undefined;
}

function bindFile(f: any, pw: string) {
  if (f && typeof f === "object" && f.buffer) setPdfPasswordForBuffer(f.buffer, pw);
}
function bindAll(files: any, pw: string) {
  if (!files) return;
  if (Array.isArray(files)) { files.forEach((f) => bindFile(f, pw)); return; }
  if (typeof files === "object") for (const k of Object.keys(files)) {
    const v = files[k];
    if (Array.isArray(v)) v.forEach((f) => bindFile(f, pw)); else bindFile(v, pw);
  }
}

/** Global, early middleware. Strips the header and pairs the password with the upload. */
export function pdfPasswordMiddleware(req: Request, _res: Response, next: NextFunction) {
  const raw = req.headers[PDF_PASSWORD_HEADER];
  if (raw === undefined) return next();
  delete req.headers[PDF_PASSWORD_HEADER];
  if (Array.isArray(req.rawHeaders)) {
    const kept: string[] = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      if (String(req.rawHeaders[i]).toLowerCase() !== PDF_PASSWORD_HEADER) kept.push(req.rawHeaders[i], req.rawHeaders[i + 1]);
    }
    (req as any).rawHeaders = kept;
  }
  const pw = decodePdfPasswordHeader(raw);
  if (pw) {
    let fileVal: any = (req as any).file;
    let filesVal: any = (req as any).files;
    Object.defineProperty(req, "file", {
      configurable: true, enumerable: true,
      get() { return fileVal; },
      set(v) { fileVal = v; bindFile(v, pw); },
    });
    Object.defineProperty(req, "files", {
      configurable: true, enumerable: true,
      get() { bindAll(filesVal, pw); return filesVal; },
      set(v) { filesVal = v; bindAll(v, pw); },
    });
    (req as any).hasPdfPassword = true;
  }
  next();
}

export type PdfLockState = { isPdf: boolean; locked: boolean; passwordOk: boolean | null; pages: number | null };

/**
 * Opens the PDF with pdfjs to see whether it needs a password to open, and
 * whether the given password is right. A PDF that only blocks printing or
 * copying (owner password) opens fine and counts as NOT locked.
 */
export async function checkPdfLock(buf: Buffer, password?: string): Promise<PdfLockState> {
  const isPdf = buf.length > 5 && buf.subarray(0, 1024).toString("latin1").includes("%PDF-");
  if (!isPdf) return { isPdf: false, locked: false, passwordOk: null, pages: null };
  const { pathToFileURL } = await import("url");
  const { resolve } = await import("path");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs" as string) as any;
  if (pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(resolve(process.cwd(), "node_modules/pdfjs-dist/build/pdf.worker.mjs")).href;
  }
  const open = async (pw?: string) => {
    const task = pdfjs.getDocument({ data: new Uint8Array(buf), password: pw, useWorkerFetch: false, isEvalSupported: false });
    try { const doc = await task.promise; const n = doc.numPages; await doc.destroy?.(); return { ok: true as const, pages: n }; }
    catch (err: any) {
      try { await task.destroy?.(); } catch { /* ignore */ }
      if (err?.name === "PasswordException") return { ok: false as const, code: (err.code === 2 ? 2 : 1) as 1 | 2 };
      throw err;
    }
  };
  const plain = await open(undefined);
  if (plain.ok) return { isPdf: true, locked: false, passwordOk: null, pages: plain.pages };
  if (!password) return { isPdf: true, locked: true, passwordOk: null, pages: null };
  const withPw = await open(password);
  return withPw.ok
    ? { isPdf: true, locked: true, passwordOk: true, pages: withPw.pages }
    : { isPdf: true, locked: true, passwordOk: false, pages: null };
}

/**
 * POST /api/tools/pdf-lock-check — free, before payment. Body: multipart `file`;
 * optional X-Pdf-Password header. Answers { isPdf, locked, passwordOk, pages }.
 * The file is read in memory and dropped; nothing is stored or logged.
 */
export function registerPdfLockCheckRoute(app: Express) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
  const limiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false,
    message: { message: "Too many tries. Please wait a few minutes and try again." } });
  app.post("/api/tools/pdf-lock-check", limiter, upload.single("file"), async (req, res) => {
    const f = (req as any).file as { buffer: Buffer } | undefined;
    if (!f?.buffer) return res.status(400).json({ message: "No file received." });
    try {
      const state = await checkPdfLock(f.buffer, pdfPasswordFor(f.buffer));
      res.setHeader("Cache-Control", "no-store");
      return res.json(state);
    } catch (err: any) {
      console.warn("[pdf-lock-check] could not open file:", err?.message);
      // Unreadable/damaged PDF: don't block the customer here — the paid check
      // has its own fallbacks and gives the credit back if it can't read it.
      return res.json({ isPdf: true, locked: false, passwordOk: null, pages: null, damaged: true });
    }
  });
  console.log("[pdf-lock-check] Route registered: POST /api/tools/pdf-lock-check");
}

/** The customer-facing message for an extraction that failed because of a PDF password, else null. */
export function lockedPdfMessage(method: string | undefined | null): string | null {
  if (method === "pdf-password-required") {
    return "This PDF is locked with a password. Type the password in the box under the file (we use it once and never keep it), or upload screenshots or photos of each page instead. No charge has been kept.";
  }
  if (method === "pdf-password-wrong") {
    return "The PDF password didn't work. Check it (it's often your ID or passport number, or date of birth) and try again, or upload screenshots of each page instead. No charge has been kept.";
  }
  if (method === "pdf-password-scanned") {
    return "We unlocked this PDF, but it's a scanned picture with no text inside. Please upload screenshots or photos of each page instead. No charge has been kept.";
  }
  return null;
}
