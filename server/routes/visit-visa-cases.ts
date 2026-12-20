/**
 * Visit Visa Assistance — paid cases, messages and secure documents (2026-12-18).
 *
 * A case is created when a signed-in customer creates an order for one of the
 * four assistance services. Payment is NEVER taken from the client: the case's
 * payment state comes from service_orders.status, which only the existing
 * M-Pesa / PayPal verification + webhook pipeline sets.
 *
 * Customer (isAuthenticated, own cases only):
 *   GET    /api/visit-visa-cases
 *   GET    /api/visit-visa-cases/:id
 *   POST   /api/visit-visa-cases/:id/messages
 *   POST   /api/visit-visa-cases/:id/documents          (multipart "file", "label")
 *   GET    /api/visit-visa-cases/:id/documents/:docId/link   → 60-second signed URL
 *   DELETE /api/visit-visa-cases/:id/documents/:docId   (own supporting files, open case)
 *
 * Admin (isAuthenticated + isAdmin):
 *   GET    /api/admin/visit-visa-cases                 (?status=&assigned=)
 *   GET    /api/admin/visit-visa-cases/:id
 *   PATCH  /api/admin/visit-visa-cases/:id             status / assignedTo (+ reason, audited)
 *   POST   /api/admin/visit-visa-cases/:id/messages
 *   POST   /api/admin/visit-visa-cases/:id/documents   reviewed document for the customer
 *   GET    /api/admin/visit-visa-cases/:id/documents/:docId/link
 *   GET    /api/admin/visit-visa-cases/payments/summary
 *
 * Files: PRIVATE bucket `visit-visa-documents`, random paths, type checked from
 * the file's bytes, 10 MB max, 25 per case, every download link logged. Files
 * are deleted 90 days after a case is closed or cancelled.
 */
import type { Express, RequestHandler, Request } from "express";
import crypto from "node:crypto";
import multer from "multer";
import { z } from "zod";
import { pool } from "../db";
import { getSupabaseAdmin } from "../supabaseClient";
import {
  ASSISTANCE_SLUGS, CASE_STATUSES, effectiveCaseStatus, FILE_RETENTION_DAYS_AFTER_CLOSE, paymentState, safeDocLabel, sniffFileType, UPLOAD_CONSENT_TEXT,
  UPLOAD_MAX_BYTES, UPLOAD_MAX_PER_CASE, type AssistanceSlug, type CaseStatus,
} from "../../shared/visit-visa-facts";
import { normalizeCountry, sanitizeProfile } from "../../shared/visit-visas";

export const CASE_BUCKET = "visit-visa-documents";
const EXT: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: UPLOAD_MAX_BYTES, files: 1 } });

export function isAssistanceSlug(slug: string): slug is AssistanceSlug {
  return (ASSISTANCE_SLUGS as string[]).includes(slug);
}

const userIdOf = (req: any): string | null => String(req.user?.claims?.sub ?? req.user?.id ?? "") || null;
const iso = (v: any) => (v ? new Date(v).toISOString() : null);

// ─── Bucket ────────────────────────────────────────────────────────────────

let bucketReady: Promise<boolean> | null = null;
export function ensureCaseBucket(): Promise<boolean> {
  if (bucketReady) return bucketReady;
  bucketReady = (async () => {
    const c = getSupabaseAdmin();
    if (!c) return false;
    const { data } = await c.storage.getBucket(CASE_BUCKET);
    if (data) {
      if (data.public) { console.error(`[visit-visa-cases] bucket ${CASE_BUCKET} is PUBLIC — uploads disabled until fixed`); return false; }
      return true;
    }
    const { error } = await c.storage.createBucket(CASE_BUCKET, { public: false, fileSizeLimit: UPLOAD_MAX_BYTES, allowedMimeTypes: Object.keys(EXT) });
    if (error) { console.warn("[visit-visa-cases] bucket create failed:", error.message); bucketReady = null; return false; }
    return true;
  })().catch((e) => { console.warn("[visit-visa-cases] bucket check failed:", e?.message); bucketReady = null; return false; });
  return bucketReady;
}

// ─── Case creation (called by the service-order flow) ──────────────────────

/** Creates the tracking case for a new assistance order. Idempotent per order. */
export async function createCaseForOrder(opts: {
  orderId: string; userId: string; slug: AssistanceSlug; targetCountry: string | null; intake?: Record<string, unknown> | null;
  consent?: Record<string, unknown> | null;
}): Promise<string | null> {
  const code = normalizeCountry(opts.targetCountry);
  const dest = code ? (await pool.query(`SELECT id FROM visit_visa_destinations WHERE country_code = $1`, [code])).rows[0] : null;
  const i = opts.intake ?? {};
  const profile = sanitizeProfile(i as any);
  const dur = Math.max(0, Math.min(3650, Math.floor(Number((i as any).durationDays) || 0))) || null;
  const purpose = typeof (i as any).purpose === "string" ? String((i as any).purpose).slice(0, 20) : null;
  const answers = typeof (i as any).answers === "object" && (i as any).answers ? (i as any).answers : {};
  const reference = "VC-" + crypto.randomBytes(4).toString("hex").toUpperCase();
  const { rows } = await pool.query(
    `INSERT INTO visit_visa_cases (reference, user_id, service_order_id, service_slug, destination_id, nationality, passport_type, residence_country, purpose, duration_days, answers, consent)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12::jsonb)
     ON CONFLICT (service_order_id) DO NOTHING RETURNING id`,
    [reference, opts.userId, opts.orderId, opts.slug, dest?.id ?? null, profile.nationality, profile.passportType, profile.residence, purpose, dur, JSON.stringify(answers).slice(0, 4000), JSON.stringify(opts.consent ?? {})],
  );
  if (rows[0]) {
    await pool.query(
      `INSERT INTO visit_visa_case_messages (case_id, author, body) VALUES ($1,'system',$2)`,
      [rows[0].id, "Your request is open. Once payment is confirmed, our team will start and post updates here. Government fees are never paid to WorkAbroad Hub."],
    );
  }
  return rows[0]?.id ?? null;
}

// ─── Reads ─────────────────────────────────────────────────────────────────

const CASE_SELECT = `
  SELECT c.*, d.name AS destination_name, d.slug AS destination_slug, d.flag AS destination_flag,
         o.status AS order_status, o.amount AS order_amount, o.currency AS order_currency, o.payment_method,
         o.paid_at, o.created_at AS order_created_at, o.service_name, o.completed_at AS order_completed_at, o.payment_ref
    FROM visit_visa_cases c
    LEFT JOIN visit_visa_destinations d ON d.id = c.destination_id
    LEFT JOIN service_orders o ON o.id::text = c.service_order_id`;

function mapCase(r: any, admin = false) {
  const status = effectiveCaseStatus(r.status as CaseStatus, r.order_status);
  return {
    id: r.id, reference: r.reference, serviceSlug: r.service_slug, serviceName: r.service_name,
    destination: r.destination_id ? { name: r.destination_name, slug: r.destination_slug, flag: r.destination_flag } : null,
    status, purpose: r.purpose, durationDays: r.duration_days,
    profile: { nationality: r.nationality, passportType: r.passport_type, residence: r.residence_country },
    payment: {
      orderId: r.service_order_id, amount: r.order_amount, currency: r.order_currency || "KES",
      status: r.order_status, state: paymentState(r.order_status), method: r.payment_method, paidAt: iso(r.paid_at),
      paid: paymentState(r.order_status) === "successful",
      providerRef: admin ? r.payment_ref ?? null : undefined,
    },
    consent: r.consent && Object.keys(r.consent).length ? { termsVersion: r.consent.termsVersion, acceptedAt: r.consent.acceptedAt } : null,
    uploadConsentAt: iso(r.upload_consent_at),
    guidanceReady: r.service_slug === "visit_visa_kit" && r.order_status === "completed",
    assignedTo: admin ? r.assigned_to : undefined,
    answers: admin ? r.answers : undefined,
    userId: admin ? r.user_id : undefined,
    createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), closedAt: iso(r.closed_at), filesPurgedAt: iso(r.files_purged_at),
  };
}

async function loadCase(id: string) {
  const { rows } = await pool.query(`${CASE_SELECT} WHERE c.id = $1`, [id]);
  return rows[0] ?? null;
}

async function caseDetail(id: string, admin: boolean) {
  const r = await loadCase(id);
  if (!r) return null;
  const [msgs, docs] = await Promise.all([
    pool.query(`SELECT id, author, body, created_at, read_at FROM visit_visa_case_messages WHERE case_id = $1 ORDER BY created_at`, [id]),
    pool.query(`SELECT id, kind, uploaded_by, label, purpose, mime_type, size_bytes, created_at FROM visit_visa_case_documents WHERE case_id = $1 AND deleted_at IS NULL ORDER BY created_at`, [id]),
  ]);
  return {
    ...mapCase(r, admin),
    messages: msgs.rows.map((m: any) => ({ id: String(m.id), author: m.author, body: m.body, createdAt: iso(m.created_at), read: !!m.read_at })),
    documents: docs.rows.map((d: any) => ({ id: d.id, kind: d.kind, uploadedBy: d.uploaded_by, label: d.label, purpose: d.purpose, mimeType: d.mime_type, sizeBytes: d.size_bytes, createdAt: iso(d.created_at) })),
  };
}

/** Owner check — 404 (not 403) for other people's cases, so IDs can't be probed. */
async function ownCase(req: any): Promise<any | null> {
  const uid = userIdOf(req);
  if (!uid) return null;
  const { rows } = await pool.query(`SELECT * FROM visit_visa_cases WHERE id = $1 AND user_id = $2`, [req.params.id, uid]);
  return rows[0] ?? null;
}

async function auditCase(req: Request, caseId: string, action: string, oldValue: unknown, newValue: unknown, reason: string | null) {
  const a: any = (req as any).user;
  await pool.query(
    `INSERT INTO visit_visa_audit_log (entity, entity_id, action, old_value, new_value, actor_id, actor_email, reason) VALUES ('case',$1,$2,$3::jsonb,$4::jsonb,$5,$6,$7)`,
    [caseId, action, oldValue == null ? null : JSON.stringify(oldValue), newValue == null ? null : JSON.stringify(newValue), userIdOf(req), a?.claims?.email ?? a?.email ?? null, reason],
  );
}

// ─── Files ─────────────────────────────────────────────────────────────────

async function storeFile(caseId: string, file: Express.Multer.File): Promise<{ path: string; mime: string; sha: string } | { error: string; status: number }> {
  const mime = sniffFileType(file.buffer);
  if (!mime) return { error: "Only PDF, JPG, PNG or WEBP files are accepted.", status: 400 };
  if (!(await ensureCaseBucket())) return { error: "Secure upload is temporarily unavailable. Please try again later.", status: 503 };
  const c = getSupabaseAdmin()!;
  const path = `${caseId}/${crypto.randomBytes(16).toString("hex")}.${EXT[mime]}`;
  const { error } = await c.storage.from(CASE_BUCKET).upload(path, file.buffer, { contentType: mime, upsert: false });
  if (error) return { error: "Upload failed. Please try again.", status: 502 };
  return { path, mime, sha: crypto.createHash("sha256").update(file.buffer).digest("hex") };
}

async function signedLink(req: Request, caseId: string, docId: string, who: "customer" | "admin"): Promise<string | null> {
  const { rows } = await pool.query(`SELECT storage_path FROM visit_visa_case_documents WHERE id = $1 AND case_id = $2 AND deleted_at IS NULL`, [docId, caseId]);
  if (!rows[0]) return null;
  const c = getSupabaseAdmin();
  if (!c) return null;
  const { data, error } = await c.storage.from(CASE_BUCKET).createSignedUrl(rows[0].storage_path, 60);
  if (error || !data?.signedUrl) return null;
  await auditCase(req, caseId, `document_link_${who}`, null, { docId }, null);
  return data.signedUrl;
}

/**
 * Account deletion (2026-12-19): delete the customer's uploaded files and messages now,
 * close their cases and unlink them from the account. The consent record (terms version,
 * time, price) and order reference stay as the business record of the sale.
 */
export async function deleteVisitVisaDataForUser(userId: string): Promise<{ cases: number; files: number }> {
  const { rows: cs } = await pool.query(`SELECT id FROM visit_visa_cases WHERE user_id = $1`, [userId]);
  if (!cs.length) return { cases: 0, files: 0 };
  const ids = cs.map((c: any) => c.id);
  const { rows: docs } = await pool.query(`SELECT storage_path FROM visit_visa_case_documents WHERE case_id = ANY($1::text[]) AND deleted_at IS NULL`, [ids]);
  if (docs.length) {
    const c = getSupabaseAdmin();
    if (!c) throw new Error("storage client unavailable — files not deleted");
    const { error } = await c.storage.from(CASE_BUCKET).remove(docs.map((d: any) => d.storage_path));
    if (error) throw new Error(`storage remove failed: ${error.message}`);
  }
  await pool.query(`UPDATE visit_visa_case_documents SET deleted_at = now() WHERE case_id = ANY($1::text[]) AND deleted_at IS NULL`, [ids]);
  await pool.query(`DELETE FROM visit_visa_case_messages WHERE case_id = ANY($1::text[])`, [ids]);
  const crypto2 = await import("node:crypto");
  const tag = "deleted_user:" + crypto2.createHash("sha256").update(String(userId)).digest("hex").slice(0, 16);
  await pool.query(
    `UPDATE visit_visa_cases SET user_id = $2, answers = '{}'::jsonb, upload_consent_text = NULL,
            status = CASE WHEN status IN ('completed','refunded','cancelled') THEN status ELSE 'closed' END,
            closed_at = COALESCE(closed_at, now()), files_purged_at = now(), updated_at = now()
      WHERE id = ANY($1::text[])`, [ids, tag]);
  return { cases: ids.length, files: docs.length };
}

/** Deletes files of cases closed/cancelled more than 90 days ago. */
export async function purgeExpiredCaseFiles(): Promise<number> {
  const { rows } = await pool.query(
    `SELECT id FROM visit_visa_cases WHERE status IN ('completed','closed','cancelled','refunded') AND files_purged_at IS NULL
       AND closed_at IS NOT NULL AND closed_at < now() - make_interval(days => $1)`,
    [FILE_RETENTION_DAYS_AFTER_CLOSE],
  );
  const c = getSupabaseAdmin();
  let n = 0;
  for (const r of rows) {
    const { rows: docs } = await pool.query(`SELECT id, storage_path FROM visit_visa_case_documents WHERE case_id = $1 AND deleted_at IS NULL`, [r.id]);
    // 2026-12-18 audit: never mark files deleted when storage isn't reachable.
    if (docs.length && !c) { console.warn("[visit-visa-cases] purge skipped: storage client unavailable"); continue; }
    if (docs.length && c) {
      const { error } = await c.storage.from(CASE_BUCKET).remove(docs.map((d: any) => d.storage_path));
      if (error) { console.warn("[visit-visa-cases] purge failed:", error.message); continue; }
    }
    await pool.query(`UPDATE visit_visa_case_documents SET deleted_at = now() WHERE case_id = $1 AND deleted_at IS NULL`, [r.id]);
    await pool.query(`UPDATE visit_visa_cases SET files_purged_at = now() WHERE id = $1`, [r.id]);
    n += docs.length;
  }
  return n;
}

// ─── Routes ────────────────────────────────────────────────────────────────

function sendErr(res: any, e: any) {
  if (e instanceof z.ZodError) return res.status(400).json({ message: e.errors.map((x) => x.message).join("; ") });
  console.error("[visit-visa-cases]", e?.message);
  return res.status(500).json({ message: "Something went wrong." });
}

/** multer wrapper that turns size/count errors into friendly 400s. */
function singleFile(req: any, res: any): Promise<boolean> {
  return new Promise((resolve) => {
    upload.single("file")(req, res, (err: any) => {
      if (err) { res.status(400).json({ message: err.code === "LIMIT_FILE_SIZE" ? "Files must be 10 MB or smaller." : "Upload failed." }); return resolve(false); }
      if (!req.file) { res.status(400).json({ message: "Choose a file to upload." }); return resolve(false); }
      resolve(true);
    });
  });
}

export function registerVisitVisaCaseRoutes(app: Express, isAuthenticated: RequestHandler, isAdmin: RequestHandler): void {
  setTimeout(() => { ensureCaseBucket().catch(() => {}); }, 8_000);
  setInterval(() => { purgeExpiredCaseFiles().then((n) => n && console.log(`[visit-visa-cases] purged ${n} file(s)`)).catch(() => {}); }, 24 * 3600_000).unref?.();

  // ── Customer ──────────────────────────────────────────────────────────
  app.get("/api/visit-visa-cases", isAuthenticated, async (req: any, res) => {
    try {
      const { rows } = await pool.query(`${CASE_SELECT} WHERE c.user_id = $1 ORDER BY c.created_at DESC LIMIT 100`, [userIdOf(req)]);
      const unread = await pool.query(
        `SELECT case_id, COUNT(*)::int AS n FROM visit_visa_case_messages m JOIN visit_visa_cases c ON c.id = m.case_id
          WHERE c.user_id = $1 AND m.author = 'staff' AND m.read_at IS NULL GROUP BY case_id`, [userIdOf(req)]);
      res.set("Cache-Control", "no-store");
      res.json(rows.map((r: any) => ({ ...mapCase(r), unreadMessages: unread.rows.find((u: any) => u.case_id === r.id)?.n ?? 0 })));
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/visit-visa-cases/:id", isAuthenticated, async (req: any, res) => {
    try {
      if (!(await ownCase(req))) return res.status(404).json({ message: "Case not found." });
      await pool.query(`UPDATE visit_visa_case_messages SET read_at = now() WHERE case_id = $1 AND author = 'staff' AND read_at IS NULL`, [req.params.id]);
      res.set("Cache-Control", "no-store");
      res.json(await caseDetail(req.params.id, false));
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/visit-visa-cases/:id/messages", isAuthenticated, async (req: any, res) => {
    try {
      const c = await ownCase(req);
      if (!c) return res.status(404).json({ message: "Case not found." });
      const body = z.object({ body: z.string().trim().min(1, "Write a message.").max(2000) }).parse(req.body).body;
      await pool.query(`INSERT INTO visit_visa_case_messages (case_id, author, author_id, body) VALUES ($1,'customer',$2,$3)`, [c.id, userIdOf(req), body]);
      await pool.query(`UPDATE visit_visa_cases SET updated_at = now() WHERE id = $1`, [c.id]);
      res.status(201).json({ ok: true });
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/visit-visa-cases/:id/documents", isAuthenticated, async (req: any, res) => {
    try {
      const c = await ownCase(req);
      if (!c) return res.status(404).json({ message: "Case not found." });
      const row = await loadCase(c.id);
      const status = effectiveCaseStatus(c.status, row?.order_status);
      if (["awaiting_payment", "closed", "cancelled", "refunded"].includes(status)) {
        return res.status(409).json({ message: status === "awaiting_payment" ? "You can upload documents once your payment is confirmed." : "This case is closed." });
      }
      // 2026-12-18 audit: uploads only once the server-side order record says paid.
      if (paymentState(row?.order_status) !== "successful") {
        return res.status(409).json({ message: "You can upload documents once your payment is confirmed." });
      }
      const { rows: cnt } = await pool.query(`SELECT COUNT(*)::int AS n FROM visit_visa_case_documents WHERE case_id = $1 AND deleted_at IS NULL`, [c.id]);
      if (cnt[0].n >= UPLOAD_MAX_PER_CASE) return res.status(409).json({ message: `You can upload up to ${UPLOAD_MAX_PER_CASE} files per case.` });
      if (!c.upload_consent_at) return res.status(409).json({ code: "UPLOAD_CONSENT_REQUIRED", message: "Please read and accept how we handle your documents before uploading." });
      if (!(await singleFile(req, res))) return;
      const stored = await storeFile(c.id, req.file);
      if ("error" in stored) return res.status(stored.status).json({ message: stored.error });
      const label = safeDocLabel(req.body?.label);
      const purpose = safeDocLabel(req.body?.purpose || "Supporting document for my visa assistance request").slice(0, 80);
      const { rows } = await pool.query(
        `INSERT INTO visit_visa_case_documents (case_id, kind, uploaded_by, uploader_id, label, purpose, storage_path, mime_type, size_bytes, sha256)
         VALUES ($1,'supporting','customer',$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [c.id, userIdOf(req), label, purpose, stored.path, stored.mime, req.file.size, stored.sha],
      );
      await auditCase(req, c.id, "document_upload_customer", null, { docId: rows[0].id, label, size: req.file.size }, null);
      await pool.query(`UPDATE visit_visa_cases SET updated_at = now() WHERE id = $1`, [c.id]);
      res.status(201).json({ id: rows[0].id, label });
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/visit-visa-cases/:id/upload-consent", isAuthenticated, async (req: any, res) => {
    try {
      const c = await ownCase(req);
      if (!c) return res.status(404).json({ message: "Case not found." });
      if (req.body?.accept !== true) return res.status(400).json({ message: "Tick the box to agree." });
      await pool.query(`UPDATE visit_visa_cases SET upload_consent_at = COALESCE(upload_consent_at, now()), upload_consent_text = COALESCE(upload_consent_text, $2), updated_at = now() WHERE id = $1`, [c.id, UPLOAD_CONSENT_TEXT]);
      await auditCase(req, c.id, "upload_consent", null, { text: UPLOAD_CONSENT_TEXT }, null);
      res.json({ ok: true });
    } catch (e) { sendErr(res, e); }
  });

  /** Customer deletes ALL their uploaded documents for a case (immediate, permanent). */
  app.delete("/api/visit-visa-cases/:id/documents", isAuthenticated, async (req: any, res) => {
    try {
      const c = await ownCase(req);
      if (!c) return res.status(404).json({ message: "Case not found." });
      const { rows } = await pool.query(
        `UPDATE visit_visa_case_documents SET deleted_at = now() WHERE case_id = $1 AND uploaded_by = 'customer' AND deleted_at IS NULL RETURNING storage_path`, [c.id]);
      if (rows.length) await getSupabaseAdmin()?.storage.from(CASE_BUCKET).remove(rows.map((r: any) => r.storage_path));
      await auditCase(req, c.id, "documents_delete_all_customer", { count: rows.length }, null, null);
      await pool.query(`INSERT INTO visit_visa_case_messages (case_id, author, body) VALUES ($1,'system',$2)`, [c.id, `You deleted ${rows.length} uploaded document(s).`]);
      res.json({ ok: true, deleted: rows.length });
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/visit-visa-cases/:id/documents/:docId/link", isAuthenticated, async (req: any, res) => {
    try {
      if (!(await ownCase(req))) return res.status(404).json({ message: "Case not found." });
      const url = await signedLink(req, req.params.id, req.params.docId, "customer");
      if (!url) return res.status(404).json({ message: "File not found." });
      res.set("Cache-Control", "no-store");
      res.json({ url, expiresInSeconds: 60 });
    } catch (e) { sendErr(res, e); }
  });

  app.delete("/api/visit-visa-cases/:id/documents/:docId", isAuthenticated, async (req: any, res) => {
    try {
      const c = await ownCase(req);
      if (!c) return res.status(404).json({ message: "Case not found." });
      if (["closed", "cancelled"].includes(c.status)) return res.status(409).json({ message: "This case is closed." });
      const { rows } = await pool.query(
        `UPDATE visit_visa_case_documents SET deleted_at = now() WHERE id = $1 AND case_id = $2 AND uploaded_by = 'customer' AND deleted_at IS NULL RETURNING storage_path`,
        [req.params.docId, c.id],
      );
      if (!rows[0]) return res.status(404).json({ message: "File not found." });
      await getSupabaseAdmin()?.storage.from(CASE_BUCKET).remove([rows[0].storage_path]);
      await auditCase(req, c.id, "document_delete_customer", { docId: req.params.docId }, null, null);
      res.json({ ok: true });
    } catch (e) { sendErr(res, e); }
  });

  // ── Admin ─────────────────────────────────────────────────────────────
  app.get("/api/admin/visit-visa-cases/payments/summary", isAuthenticated, isAdmin, async (_req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT c.service_slug, COUNT(*)::int AS cases,
                COUNT(*) FILTER (WHERE o.status IN ('paid','processing','completed','awaiting_review'))::int AS paid,
                COALESCE(SUM(o.amount) FILTER (WHERE o.status IN ('paid','processing','completed','awaiting_review')), 0)::int AS kes
           FROM visit_visa_cases c LEFT JOIN service_orders o ON o.id::text = c.service_order_id
          GROUP BY c.service_slug ORDER BY c.service_slug`,
      );
      res.json(rows);
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/admin/visit-visa-cases", isAuthenticated, isAdmin, async (req: any, res) => {
    try {
      const params: unknown[] = [];
      const where: string[] = [];
      if (CASE_STATUSES.includes(req.query.status)) { params.push(req.query.status); where.push(`c.status = $${params.length}`); }
      if (req.query.assigned === "unassigned") where.push(`c.assigned_to IS NULL`);
      const { rows } = await pool.query(`${CASE_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY c.updated_at DESC LIMIT 300`, params);
      const users = rows.length ? (await pool.query(
        `SELECT id::text AS id, email, first_name, last_name, phone FROM users WHERE id::text = ANY($1::text[])`, [rows.map((r: any) => r.user_id)],
      ).catch(() => ({ rows: [] as any[] }))).rows : [];
      res.set("Cache-Control", "no-store");
      res.json(rows.map((r: any) => {
        const u = users.find((x: any) => x.id === r.user_id);
        return { ...mapCase(r, true), customer: u ? { email: u.email, name: [u.first_name, u.last_name].filter(Boolean).join(" "), phone: u.phone } : null };
      }));
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/admin/visit-visa-cases/:id", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const d = await caseDetail(req.params.id, true);
      if (!d) return res.status(404).json({ message: "Case not found." });
      res.set("Cache-Control", "no-store");
      res.json(d);
    } catch (e) { sendErr(res, e); }
  });

  app.patch("/api/admin/visit-visa-cases/:id", isAuthenticated, isAdmin, async (req: any, res) => {
    try {
      const b = z.object({
        status: z.enum(CASE_STATUSES).optional(), assignedTo: z.string().trim().max(200).nullable().optional(),
        reason: z.string().trim().min(3, "Give a short reason.").max(500),
      }).parse(req.body);
      const before = (await pool.query(
        `SELECT c.status, c.assigned_to, o.status AS order_status FROM visit_visa_cases c LEFT JOIN service_orders o ON o.id::text = c.service_order_id WHERE c.id = $1`, [req.params.id])).rows[0];
      if (!before) return res.status(404).json({ message: "Case not found." });
      // 2026-12-18 audit: staff can't mark an unpaid case as being worked on — payment
      // comes only from the verified M-Pesa / PayPal order record.
      const WORK_STATUSES = ["paid", "in_review", "action_needed", "in_progress", "guidance_delivered", "completed"];
      if (b.status && WORK_STATUSES.includes(b.status) && paymentState(before.order_status) !== "successful") {
        return res.status(409).json({ code: "NOT_PAID", message: "This order has no confirmed payment, so the case can't be moved to a working status." });
      }
      const sets: string[] = []; const vals: unknown[] = [req.params.id];
      if (b.status) {
        vals.push(b.status); sets.push(`status = $${vals.length}`);
        // 2026-12-18 audit: "completed" also starts the 90-day file-retention clock.
        sets.push(["completed", "closed", "cancelled", "refunded"].includes(b.status) ? "closed_at = COALESCE(closed_at, now())" : "closed_at = NULL");
      }
      if (b.assignedTo !== undefined) { vals.push(b.assignedTo || null); sets.push(`assigned_to = $${vals.length}`); }
      if (!sets.length) return res.status(400).json({ message: "Nothing to change." });
      await pool.query(`UPDATE visit_visa_cases SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`, vals);
      await auditCase(req, req.params.id, "update", before, { status: b.status ?? before.status, assignedTo: b.assignedTo ?? before.assigned_to }, b.reason);
      if (b.status && b.status !== before.status) {
        await pool.query(`INSERT INTO visit_visa_case_messages (case_id, author, body) VALUES ($1,'system',$2)`,
          [req.params.id, `Status updated: ${b.status.replace(/_/g, " ")}.`]);
      }
      res.json(await caseDetail(req.params.id, true));
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/admin/visit-visa-cases/:id/messages", isAuthenticated, isAdmin, async (req: any, res) => {
    try {
      const body = z.object({ body: z.string().trim().min(1).max(4000) }).parse(req.body).body;
      const { rowCount } = await pool.query(`SELECT 1 FROM visit_visa_cases WHERE id = $1`, [req.params.id]);
      if (!rowCount) return res.status(404).json({ message: "Case not found." });
      await pool.query(`INSERT INTO visit_visa_case_messages (case_id, author, author_id, body) VALUES ($1,'staff',$2,$3)`, [req.params.id, userIdOf(req), body]);
      await pool.query(`UPDATE visit_visa_cases SET updated_at = now() WHERE id = $1`, [req.params.id]);
      await auditCase(req, req.params.id, "message_staff", null, { length: body.length }, null);
      res.status(201).json({ ok: true });
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/admin/visit-visa-cases/:id/documents", isAuthenticated, isAdmin, async (req: any, res) => {
    try {
      const { rows: cs } = await pool.query(`SELECT id FROM visit_visa_cases WHERE id = $1`, [req.params.id]);
      if (!cs[0]) return res.status(404).json({ message: "Case not found." });
      if (!(await singleFile(req, res))) return;
      const stored = await storeFile(cs[0].id, req.file);
      if ("error" in stored) return res.status(stored.status).json({ message: stored.error });
      const label = safeDocLabel(req.body?.label);
      const { rows } = await pool.query(
        `INSERT INTO visit_visa_case_documents (case_id, kind, uploaded_by, uploader_id, label, storage_path, mime_type, size_bytes, sha256)
         VALUES ($1,'reviewed','staff',$2,$3,$4,$5,$6,$7) RETURNING id`,
        [cs[0].id, userIdOf(req), label, stored.path, stored.mime, req.file.size, stored.sha],
      );
      await pool.query(`INSERT INTO visit_visa_case_messages (case_id, author, body) VALUES ($1,'system',$2)`, [cs[0].id, `A reviewed document is ready to download: ${label}.`]);
      await auditCase(req, cs[0].id, "document_upload_staff", null, { docId: rows[0].id, label }, null);
      res.status(201).json({ id: rows[0].id });
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/admin/visit-visa-cases/:id/documents/:docId/link", isAuthenticated, isAdmin, async (req: any, res) => {
    try {
      const url = await signedLink(req, req.params.id, req.params.docId, "admin");
      if (!url) return res.status(404).json({ message: "File not found." });
      res.set("Cache-Control", "no-store");
      res.json({ url, expiresInSeconds: 60 });
    } catch (e) { sendErr(res, e); }
  });
}

export const __test = { mapCase };
