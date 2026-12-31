// @ts-nocheck
/**
 * extractTextFromBuffer
 *
 * Single shared utility for turning an uploaded file buffer into plain text.
 * Handles PDF, DOCX, plain-text, and unknown formats with a graceful cascade:
 *
 *   PDF  → pdfjs-dist (legacy) → BT/ET operator extraction → Tesseract OCR → ""
 *   DOCX → mammoth extractRawText
 *   TXT  → UTF-8 decode
 *   ???  → try each in order: pdfjs-dist → mammoth → raw UTF-8 strip
 *
 * Returns:
 *   { text: string; method: string }
 *   `text` is always a string (may be empty if nothing worked).
 *   `method` is a short label useful for logging.
 *
 * Callers should check `text.trim().length < MIN_CV_LENGTH` themselves and
 * surface an appropriate user message.
 */

import { pdfPasswordFor, recordPdfLock, pdfLockCodeFor } from "../lib/pdf-password";

export const MIN_CV_LENGTH = 50; // characters — below this the extraction is considered empty

/** 2026-12-31: after tryPdfJs, say why a locked PDF gave no text (skips the paid OpenAI fallback, which can't open it either). */
function lockedResult(buf: Buffer): ExtractionResult | null {
  const code = pdfLockCodeFor(buf);
  if (code === 1) return { text: "", method: "pdf-password-required" };
  if (code === 2) return { text: "", method: "pdf-password-wrong" };
  return null;
}

/**
 * Parse the ATS score that the AI bakes into the structured CV output.
 * Matches "ATS SCORE: 82/100" (case-insensitive, flexible spacing).
 * Returns null when no score is present (e.g. for the free checker output,
 * which is JSON rather than the paid-service text format).
 */
export function extractScore(text: string): number | null {
  const m = text.match(/ATS SCORE:\s*(\d{1,3})\s*\/\s*100/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return n >= 0 && n <= 100 ? n : null;
}

export interface ExtractionResult {
  text:   string;
  method: string;
}

/**
 * Decides whether an extracted string contains actual human-readable text.
 *
 * Criteria:
 *  1. At least 40 % of non-whitespace characters must be ASCII letters (a-z/A-Z).
 *  2. There must be at least 8 "word tokens" of 3+ alphabetical characters.
 *
 * This catches the common failure mode where the raw-ASCII-strip fallback
 * returns binary PDF metadata noise that superficially looks like text.
 */
export function isReadableText(text: string): boolean {
  if (!text || text.trim().length === 0) return false;

  const noSpace   = text.replace(/\s+/g, "");
  if (noSpace.length === 0) return false;

  const letterCount = (text.match(/[a-zA-Z]/g) ?? []).length;
  const letterRatio = letterCount / noSpace.length;

  const wordTokens  = (text.match(/[a-zA-Z]{3,}/g) ?? []).length;

  return letterRatio >= 0.40 && wordTokens >= 8;
}

/**
 * Conservative BT/ET operator-block extractor.
 * Only returns text if we can find real word-like sequences from the blocks.
 * Returns "" (empty) if the result doesn't look human-readable — which lets
 * callers surface a proper "couldn't parse" error instead of sending garbage to AI.
 */
function extractRawPdfText(buf: Buffer): string {
  try {
    const raw     = buf.toString("latin1");
    const matches = raw.match(/BT[\s\S]{0,2000}?ET/g) ?? [];
    const words: string[] = [];

    for (const block of matches) {
      // Tj / TJ operators carry the actual visible text
      const tjs = block.match(/\((.*?)\)\s*T[jJ]/g) ?? [];
      for (const tj of tjs) {
        const m = tj.match(/\((.*?)\)/);
        if (m) {
          const token = m[1]
            .replace(/\\n/g, " ")
            .replace(/\\r/g, " ")
            .replace(/\\t/g, " ")
            .replace(/\\\(/g, "(")
            .replace(/\\\)/g, ")")
            .replace(/\\/g, "")
            .trim();
          // Only keep tokens that look like actual words/phrases
          if (token.length > 0 && /[a-zA-Z]{2,}/.test(token)) {
            words.push(token);
          }
        }
      }
    }

    const candidate = words.join(" ");
    // Only return if we have genuinely readable content
    if (isReadableText(candidate) && candidate.length >= MIN_CV_LENGTH) {
      return candidate;
    }

    // All extraction paths exhausted — return empty so callers can show a
    // proper "we couldn't read your PDF" message instead of sending noise to AI.
    return "";
  } catch {
    return "";
  }
}

/**
 * pdf-parse extraction — DEPRECATED, kept only to avoid breaking any
 * downstream importer that might still call it.
 *
 * 2026-06 PERMANENT FIX (Tony's daily audit): the installed pdf-parse
 * (v2.4.5) is a complete rewrite that internally uses pdfjs-dist v5, which
 * now requires native canvas bindings (DOMMatrix / ImageData / Path2D)
 * just to LOAD the module in Node.js. Installing canvas on Render is heavy
 * and brittle; we don't need it. Our pdfjs-dist legacy build (used by
 * tryPdfJs below) does the same job without canvas and works reliably in
 * production — every successful CV extraction in the prod logs comes from
 * that path.
 *
 * Old v1 API used to be `const pdfParse = (await import("pdf-parse")).default;`
 * which only worked because the package exported a function. v2 has no
 * default export (only the `PDFParse` class), so that call always threw
 * "pdfParse is not a function" and we silently fell through.
 *
 * Rather than wire up the v2 class API and then fail at canvas-polyfill
 * time, we just stop attempting this path. The cascade below uses
 * pdfjs-dist as the primary extractor, which is what was always doing the
 * real work anyway.
 */
async function tryPdf(_buf: Buffer): Promise<string> {
  // No-op — pdfjs-dist legacy (tryPdfJs) is the primary PDF extractor now.
  return "";
}

async function tryMammoth(buf: Buffer): Promise<string> {
  const mammoth = await import("mammoth");
  const result  = await mammoth.extractRawText({ buffer: buf });
  return result.value ?? "";
}

/**
 * pdfjs-dist extraction — handles compressed / cross-reference-stream PDFs.
 * Uses the legacy Node.js build (no canvas dependency required).
 */
async function tryPdfJs(buf: Buffer, pageMarkers = false): Promise<string> {
  try {
    const { pathToFileURL } = await import("url");
    const { resolve }       = await import("path");

    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs" as string) as any;

    // v5 requires an explicit workerSrc — point at the bundled worker file
    if (pdfjs.GlobalWorkerOptions) {
      const workerPath = resolve(process.cwd(), "node_modules/pdfjs-dist/build/pdf.worker.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
    }

    const data        = new Uint8Array(buf);
    // 2026-12-31: password-locked PDFs — use the owner's password if they gave one
    // (see server/lib/pdf-password.ts; never logged or stored).
    const password    = pdfPasswordFor(buf);
    const loadingTask = pdfjs.getDocument({ data, password, useWorkerFetch: false, isEvalSupported: false });
    let pdf;
    try {
      pdf = await loadingTask.promise;
    } catch (e) {
      if (e?.name === "PasswordException") {
        recordPdfLock(buf, e.code === 2 ? 2 : 1);
        console.warn(`[extractText] PDF is password-locked (${password ? "wrong password given" : "no password given"})`);
        return "";
      }
      throw e;
    }

    const pageTexts: string[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page    = await pdf.getPage(p);
      const content = await page.getTextContent();
      const text    = (content.items as any[])
        .map((item: any) => item.str ?? "")
        .join(" ");
      pageTexts.push(pageMarkers ? `=== Page ${p} ===\n${text}` : text);
    }

    return pageTexts.join(pageMarkers ? "\n\n" : "\n").trim();
  } catch (err) {
    console.warn("[extractText] pdfjs-dist failed:", err instanceof Error ? err.message : err);
    return "";
  }
}

/**
 * OpenAI file-upload fallback for scanned / image-only PDFs.
 * Uploads the PDF to OpenAI Files, asks gpt-4o to extract all text (native
 * document understanding — handles scans, mixed scripts, complex layouts).
 * Costs a few cents per call but is the most reliable fallback when
 * pdfjs / Tesseract both fail.
 *
 * 2026-08 (Tony's SUSSAN NYABOKE contract): Tesseract failed silently on
 * a scanned PDF; user saw the generic "couldn't read enough text" error.
 * This path makes that scenario recover instead of hard-failing.
 */
/** True when a model's "extraction" is really a refusal / apology rather than document text. */
export function isExtractionRefusal(text: string): boolean {
  const t = (text || "").trim();
  if (!t || t.length > 800) return false;
  return /\b(I'?m|I am|I'?m sorry|sorry,? (but )?I)\b[^.]{0,80}\b(unable|can(?:'|no)t|not able)\b[^.]{0,80}\b(extract|read|transcribe|process|access|view)/i.test(t)
    || /\bcontains? images? of text\b/i.test(t)
    || /\bI can (?:provide|offer) a summary\b/i.test(t);
}

async function tryOpenAIPdfExtract(buf: Buffer, filename?: string): Promise<string> {
  try {
    if (!process.env.OPENAI_API_KEY) return "";
    const OpenAI = (await import("openai")).default;
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const safeName = filename || "document.pdf";

    console.log(`[extractText] Attempting OpenAI file-upload PDF extract (${buf.length} bytes)…`);

    // Upload the PDF buffer to OpenAI Files
    const uploaded = await client.files.create({
      // openai v6 accepts a Node Buffer wrapped in File (available as global in Node 20+)
      file: new File([new Uint8Array(buf)], safeName, { type: "application/pdf" }),
      purpose: "user_data",
    });

    try {
      const resp = await client.chat.completions.create({
        model: "gpt-4o",
        temperature: 0,
        messages: [
          {
            role: "user",
            content: [
              { type: "file", file: { file_id: uploaded.id } } as any,
              {
                type: "text",
                text:
                  "Extract ALL readable text from this document verbatim. " +
                  "Preserve line breaks. Include headers, tables, signatures, " +
                  "stamps, and any handwritten notes if legible. " +
                  "Return ONLY the extracted text — no commentary, no summary.",
              },
            ],
          },
        ],
        max_tokens: 4000,
      });

      const text = (resp.choices?.[0]?.message?.content ?? "").toString().trim();
      console.log(`[extractText] OpenAI PDF extract returned ${text.length} chars`);
      // 2026-12-21: the model sometimes answers with a refusal ("I'm unable to extract
      // text…") instead of the document. That sentence used to be analysed as the
      // letter itself, giving a paid customer an empty report. Treat it as no text,
      // so the check fails cleanly and the credit is given back.
      if (isExtractionRefusal(text)) {
        console.warn("[extractText] OpenAI PDF extract returned a refusal, not document text — ignoring");
        return "";
      }
      return text;
    } finally {
      // Best-effort cleanup — don't let a delete failure block the extract
      client.files.delete(uploaded.id).catch(() => {});
    }
  } catch (err) {
    console.warn("[extractText] OpenAI PDF extract failed:", err instanceof Error ? err.message : err);
    return "";
  }
}

/**
 * OCR fallback using Tesseract.js.
 *
 * 2026-09 (Tony's "PDF offer letter exits before showing results" audit —
 * verified directly against tesseract.js@7): this claimed "a PDF buffer can
 * be passed directly" — NOT TRUE for the installed version. worker.recognize()
 * on a raw PDF buffer throws "Error in pixReadStream: Pdf reading is not
 * supported" every time. That's caught below and returns "" like any other
 * failure, so it silently falls through to tryOpenAIPdfExtract() — which
 * DOES handle PDFs natively and is therefore doing 100% of the real work
 * for every scanned/image-only PDF today, at OpenAI's per-call cost. This
 * step still works correctly on an actual image buffer (confirmed: ~600ms,
 * 95%+ confidence on a test scan) — it just never receives one, since PDF
 * callers pass PDF bytes. Rendering a PDF page to a raster image first
 * would let this free/fast path do that job instead, but pdfjs-dist's
 * renderer needs a `canvas` implementation, which this codebase deliberately
 * avoids on Render (see tryPdf's comment above) — so fixing this for real
 * means picking a canvas-free rasterizer, not a quick patch here.
 * Returns "" on failure so the caller can move to the next fallback.
 */
async function tryOCR(buf: Buffer, filename?: string): Promise<string> {
  try {
    const { createWorker } = await import("tesseract.js");
    console.log("[extractText] Attempting Tesseract OCR…");
    const worker = await createWorker("eng", 1, {
      logger: () => {},          // silence progress spam
      errorHandler: () => {},
    });
    const { data } = await worker.recognize(buf);
    await worker.terminate();
    const text = (data.text ?? "").trim();
    console.log(`[extractText] OCR returned ${text.length} chars (confidence: ${Math.round(data.confidence ?? 0)}%)`);
    return text;
  } catch (err) {
    console.warn("[extractText] Tesseract OCR failed:", err instanceof Error ? err.message : err);
    return "";
  }
}

/** 2026-10: photo uploads (WhatsApp JPEGs etc.). */
function isImageFile(mime: string, name: string): boolean {
  return mime.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|bmp|gif|tiff?)$/.test(name);
}

/** Magic-number check: JPEG, PNG, GIF, WEBP, ZIP, PDF, TIFF. */
function looksLikeBinaryBuffer(buf: Buffer): boolean {
  if (!buf || buf.length < 4) return false;
  const b = buf;
  return (b[0] === 0xff && b[1] === 0xd8) ||                                    // JPEG
         (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) ||  // PNG
         (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) ||                   // GIF
         (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) ||  // RIFF/WEBP
         (b[0] === 0x50 && b[1] === 0x4b) ||                                    // ZIP
         (b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) ||                   // TIFF
         (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0x00);                     // TIFF
}

/** Text that is really image/file metadata (e.g. "JFIF", "Exif", "%PDF"). */
export function looksLikeBinary(text: string): boolean {
  const head = text.slice(0, 400);
  return /\bJFIF\b|\bExif\b|%PDF-|IHDR|\bWEBPVP8/.test(head);
}

/**
 * FAST-ONLY extraction — pdfjs + BT/ET + mammoth + plain-text only.
 * Never runs Tesseract OCR or OpenAI PDF file-upload (both can take 30-90 s).
 * Guaranteed to return in under ~2 s for any input.
 *
 * 2026-08 (Tony's "Creating order..." infinite spinner long-term fix):
 * used by /api/services/order/:slug to keep order creation snappy. When
 * this returns empty, the caller stores the raw file for background
 * extraction after payment confirms.
 */
export async function extractTextFast(
  buffer:    Buffer,
  mimeType:  string,
  filename?: string,
): Promise<ExtractionResult> {
  const r = await extractTextFastRaw(buffer, mimeType, filename);
  return r && typeof r.text === "string" ? { ...r, text: r.text.replace(/\u0000/g, "") } : r;
}

/**
 * 2026-12-21 audit: old binary Word (.doc, OLE "D0 CF 11 E0") files can't be read by mammoth,
 * so every .doc upload failed instantly. Pull the readable text runs out of the file instead
 * (Word stores body text as UTF-16LE or 8-bit runs). Rough, but enough for the AI to read a
 * letter; returns "" when nothing readable is found.
 */
export function extractLegacyDocText(buf: Buffer): string {
  if (!buf || buf.length < 8 || !(buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0)) return "";
  const runs = (src: string) => (src.match(/[A-Za-z0-9\u00C0-\u024F .,;:'"()\-\/@&%$#!?+*=\r\n\t]{6,}/g) ?? [])
    .map((r) => r.replace(/\s+/g, " ").trim())
    .filter((r) => (r.match(/[A-Za-z]/g) ?? []).length >= 4 && !/^[A-Z0-9_ ]+$/.test(r) || r.split(" ").length >= 3);
  const u16 = runs(buf.toString("utf16le"));
  const ansi = runs(buf.toString("latin1"));
  const pick = u16.join(" ").length >= ansi.join(" ").length ? u16 : ansi;
  // Word's internal stream / style names, not document text.
  const STRUCTURAL = /^(Root Entry|WordDocument|1Table|0Table|Data|CompObj|ObjectPool|SummaryInformation|DocumentSummaryInformation|Normal|Heading( \d)?|Body Text|caption|Preformatted Text|Default Paragraph Font|Table Normal|No List|Times New Roman|Arial|Calibri|Symbol|Microsoft Word.*|MSWordDoc|Word\.Document\.\d+)$/i;
  const seen = new Set<string>();
  const out = pick.filter((r) => !STRUCTURAL.test(r) && (seen.has(r) ? false : (seen.add(r), true)));
  return out.join("\n").slice(0, 60_000).trim();
}

async function extractTextFastRaw(
  buffer:    Buffer,
  mimeType:  string,
  filename?: string,
): Promise<ExtractionResult> {
  const mime = (mimeType  ?? "").toLowerCase();
  const name = (filename  ?? "").toLowerCase();

  const isPdf  = mime.includes("pdf")  || name.endsWith(".pdf");
  const isDocx = mime.includes("word") || mime.includes("officedocument") ||
                 name.endsWith(".docx") || name.endsWith(".doc");
  const isTxt  = mime.includes("text") || name.endsWith(".txt") || name.endsWith(".rtf");

  if (isPdf) {
    // Only try the two fast paths; skip Tesseract + OpenAI.
    try {
      const pdfjsText = await tryPdfJs(buffer);
      const locked = lockedResult(buffer);
      if (locked) return locked;
      if (pdfjsText.length >= MIN_CV_LENGTH && isReadableText(pdfjsText)) {
        return { text: pdfjsText, method: "pdfjs-fast" };
      }
      const raw = extractRawPdfText(buffer);
      if (raw.length >= MIN_CV_LENGTH) {
        return { text: raw, method: "pdf-raw-fast" };
      }
      // Return low-quality pdfjs text if any, else empty
      if (pdfjsText.length >= MIN_CV_LENGTH) {
        return { text: pdfjsText, method: "pdfjs-fast-lowquality" };
      }
      return { text: "", method: "pdf-fast-empty" };
    } catch {
      return { text: "", method: "pdf-fast-error" };
    }
  }
  if (isDocx) {
    try {
      const text = await tryMammoth(buffer);
      if (text.trim().length >= 20) return { text, method: "mammoth-fast" };
      const legacy = extractLegacyDocText(buffer);
      return legacy ? { text: legacy, method: "legacy-doc-fast" } : { text, method: "mammoth-fast" };
    } catch {
      const legacy = extractLegacyDocText(buffer);
      return legacy ? { text: legacy, method: "legacy-doc-fast" } : { text: "", method: "mammoth-fast-error" };
    }
  }
  if (isTxt) {
    return { text: buffer.toString("utf-8"), method: "utf8-fast" };
  }
  return { text: "", method: "unknown-fast-empty" };
}

// 2026-12-06: strip NUL bytes — Postgres text columns reject 0x00 and the
// order INSERT 500'd for a paying customer.
export async function extractTextFromBuffer(
  buffer:    Buffer,
  mimeType:  string,
  filename?: string,
): Promise<ExtractionResult> {
  const r = await extractTextFromBufferRaw(buffer, mimeType, filename);
  return r && typeof r.text === "string" ? { ...r, text: r.text.replace(/\u0000/g, "") } : r;
}

async function extractTextFromBufferRaw(
  buffer:    Buffer,
  mimeType:  string,
  filename?: string,
): Promise<ExtractionResult> {
  const mime = (mimeType  ?? "").toLowerCase();
  const name = (filename  ?? "").toLowerCase();

  const isPdf  = mime.includes("pdf")  || name.endsWith(".pdf");
  const isDocx = mime.includes("word") || mime.includes("officedocument") ||
                 name.endsWith(".docx") || name.endsWith(".doc");
  const isTxt  = mime.includes("text") || name.endsWith(".txt") || name.endsWith(".rtf");

  // ── PDF ───────────────────────────────────────────────────────────────────
  if (isPdf) {
    let lowQualityFallback = "";

    // 2026-06 (Tony's audit): pdf-parse is intentionally NOT attempted
    // here anymore — see the long comment on `tryPdf` for the reason. The
    // pdfjs-dist legacy build is the primary extractor.

    // Attempt 1: pdfjs-dist legacy build — handles compressed / XRef-stream
    // PDFs, no native canvas required. This was the de-facto primary
    // extractor in production already (the old pdf-parse attempt always
    // failed); now it's officially the first try.
    try {
      const pdfjsText = await tryPdfJs(buffer);
      if (pdfjsText.length >= MIN_CV_LENGTH && isReadableText(pdfjsText)) {
        console.log(`[extractText] pdfjs-dist succeeded (${pdfjsText.length} chars)`);
        return { text: pdfjsText, method: "pdfjs-dist" };
      }
      if (pdfjsText.length >= MIN_CV_LENGTH) {
        lowQualityFallback = pdfjsText;
        console.warn("[extractText] pdfjs-dist returned low-quality text — keeping as fallback");
      }
    } catch { /* handled inside tryPdfJs */ }

    // 2026-12-31: locked PDF with no / wrong password — say so. The raw BT/ET
    // and OpenAI fallbacks can't read encrypted content (and the OpenAI one costs money).
    const locked = lockedResult(buffer);
    if (locked) return locked;
    // Unlocked with the owner's password, but no text layer (a scan): the OpenAI
    // fallback would get the encrypted file and fail, so ask for photos instead.
    if (pdfPasswordFor(buffer) && !lowQualityFallback && /\/Encrypt\b/.test(buffer.toString("latin1"))) {
      return { text: "", method: "pdf-password-scanned" };
    }

    // Attempt 2: BT/ET operator extraction (only returns readable text or "")
    const raw = extractRawPdfText(buffer);
    if (raw.length >= MIN_CV_LENGTH) {
      return { text: raw, method: "pdf-raw-fallback" };
    }

    // Attempt 3 (Tesseract OCR) skipped for PDFs — 2026-11-30: tesseract.js
    // can't read PDF bytes ("Pdf reading is not supported"), so it always
    // failed here after spinning up a worker (seconds of wasted wait + error
    // logs). Scanned PDFs go straight to the OpenAI extract below, which is
    // what already did 100% of the work. See tryOCR's comment.

    // Attempt 4: OpenAI file-upload native PDF extract — the reliable
    // fallback for scanned contracts / mixed-script docs where Tesseract
    // struggles. Costs ~2-5¢ per call so only fires when everything else
    // failed — worth it for a paid user's document.
    const openaiText = await tryOpenAIPdfExtract(buffer, filename);
    if (openaiText.length >= MIN_CV_LENGTH && isReadableText(openaiText)) {
      return { text: openaiText, method: "openai-pdf-extract" };
    }
    // Even if it failed our readability heuristic, keep it as a fallback
    // if it's substantially longer than what pdfjs got.
    if (openaiText.length > lowQualityFallback.length && openaiText.length >= MIN_CV_LENGTH) {
      lowQualityFallback = openaiText;
    }

    // Attempt 5: Return the best text we have even if it failed the
    // readability heuristic — better to send imperfect text to the AI than
    // nothing. Sourced from the pdfjs-dist / openai attempts above.
    if (lowQualityFallback.length >= MIN_CV_LENGTH) {
      console.warn("[extractText] Using low-quality text as last resort");
      return { text: lowQualityFallback, method: "low-quality-fallback" };
    }

    // All local extraction methods exhausted.
    console.warn("[extractText] All PDF extraction methods failed or returned unreadable text.");
    return { text: "", method: "pdf-failed" };
  }

  // ── DOCX / DOC ────────────────────────────────────────────────────────────
  if (isDocx) {
    try {
      const text = await tryMammoth(buffer);
      if (text.trim().length >= 20) return { text, method: "mammoth" };
      const legacy = extractLegacyDocText(buffer);
      return legacy ? { text: legacy, method: "legacy-doc" } : { text, method: "mammoth" };
    } catch (err) {
      const legacy = extractLegacyDocText(buffer);
      if (legacy) return { text: legacy, method: "legacy-doc" };
      console.warn("[extractText] mammoth failed:", err instanceof Error ? err.message : err);
      return { text: "", method: "mammoth-error" };
    }
  }

  // ── Plain text / RTF ──────────────────────────────────────────────────────
  if (isTxt) {
    return { text: buffer.toString("utf-8"), method: "utf8" };
  }

  // ── Photo of a CV (WhatsApp JPEG etc.) ────────────────────────────────────
  // 2026-10: images used to fall into the "unknown format" cascade, where the
  // raw-UTF-8 fallback turned JPEG bytes into "readable" gibberish and the AI
  // replied "this document is not readable". OCR the photo instead; if that
  // yields nothing usable, return empty so the order is flagged honestly.
  if (isImageFile(mime, name)) {
    const ocrText = await tryOCR(buffer, filename);
    if (ocrText.length >= MIN_CV_LENGTH && isReadableText(ocrText) && !looksLikeBinary(ocrText)) {
      return { text: ocrText, method: "image-ocr" };
    }
    return { text: "", method: "image-ocr-failed" };
  }

  // ── Unknown format: cascade ───────────────────────────────────────────────
  // 1. pdfjs-dist (was pdf-parse before the v2-API breakage)
  try {
    const text = await tryPdfJs(buffer);
    if (text.trim().length >= MIN_CV_LENGTH && isReadableText(text)) {
      return { text, method: "pdfjs-guess" };
    }
  } catch { /* try next */ }

  // 2. mammoth
  try {
    const text = await tryMammoth(buffer);
    if (text.trim().length >= MIN_CV_LENGTH) return { text, method: "mammoth-guess" };
  } catch { /* try next */ }

  // 3. raw UTF-8 — only return if it looks readable AND isn't binary data
  //    (image/PDF/zip headers survive the strip and fooled isReadableText).
  if (looksLikeBinaryBuffer(buffer)) return { text: "", method: "binary-rejected" };
  const utf8text = buffer.toString("utf-8").replace(/[^\x20-\x7E\n]/g, " ");
  if (isReadableText(utf8text) && !looksLikeBinary(utf8text)) return { text: utf8text, method: "utf8-strip-guess" };

  return { text: "", method: "unknown-failed" };
}


/**
 * VerifyX (2026-11): PDF text with "=== Page N ===" markers so document
 * forensics can say WHERE a name or number appears. Returns "" when the PDF
 * has no text layer (caller falls back to the normal OCR cascade).
 */
export async function extractPdfTextWithPages(buf: Buffer): Promise<string> {
  const t = await tryPdfJs(buf, true);
  return t.replace(/=== Page \d+ ===/g, "").trim().length >= 50 ? t : "";
}
