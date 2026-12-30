// ─────────────────────────────────────────────────────────────────────────────
// CV Fingerprint Memory
//
// 2026-11 (Tony: "honesty and trust is the key, no fake scores on CVs"):
// this module used to FORCE a floor (85/88/92) onto the free checker's score
// whenever someone re-uploaded a CV we delivered, whatever the engine said.
// Now it stores the score our ATS engine actually MEASURED for the delivered
// CV (measured = true) and the free checker shows that same measured number
// for the same text — consistency, not inflation. Old floor-only rows
// (measured = false) are ignored.
//
// Trust guarantee: when a user pays for CV Fix Lite / Country-Specific CV
// Rewrite / ATS CV Optimization (or any other CV-output service), we promise
// the delivered CV passes ATS at ≥80%. If they later re-upload that same CV
// to the free /tools/ats-cv-checker, the AI grader must not contradict the
// promise we sold them. This module remembers every CV we delivered and
// guarantees the score on re-upload.
//
//   record(userId, orderId, slug, cvText, deliveredScore=85)
//     → hashes the CV text, persists to delivered_cv_fingerprints.
//
//   lookup(cvText) → { deliveredScore, deliveredAt, serviceSlug } | null
//     → matches the upload against any of our deliveries (exact OR fuzzy via
//       structural hash) and returns the strongest score we promised.
//
// Used by:
//   • server/service-order-routes.ts → record() on completion
//   • server/tools-routes.ts (/api/tools/ats-check) → lookup() before reply
// ─────────────────────────────────────────────────────────────────────────────

import crypto from "crypto";
import { pool } from "../db";

const MIN_DELIVERED_SCORE = 85;            // guaranteed floor for paid CVs
const SCHEMA_INIT_ONCE = { done: false };  // module-level latch

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

// Exact-match hash: preserves word boundaries, lowercase + collapsed whitespace.
// Sensitive to legitimate edits, so we ALSO hash the structural form below.
function exactHash(cvText: string): string {
  const normalized = cvText
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return sha256(normalized);
}

// Structural hash: only alphanumerics. Tolerates whitespace/punctuation drift
// (e.g. PDF re-export adds/removes line breaks) but catches genuine rewrites.
function structuralHash(cvText: string): string {
  const stripped = cvText.toLowerCase().replace(/[^a-z0-9]/g, "");
  return sha256(stripped);
}

// Idempotent table creation. Runs once per process lifetime.
async function ensureSchema(): Promise<void> {
  if (SCHEMA_INIT_ONCE.done) return;
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS delivered_cv_fingerprints (
        id               UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
        -- 2026-08: user_id nullable so guest orders (anonymous checkout) can
        -- still be fingerprinted. See task #1 in the pending list.
        user_id          VARCHAR,
        service_order_id VARCHAR,
        service_slug     VARCHAR(60)     NOT NULL,
        exact_hash       VARCHAR(64)     NOT NULL,
        structural_hash  VARCHAR(64)     NOT NULL,
        delivered_score  INTEGER         NOT NULL DEFAULT ${MIN_DELIVERED_SCORE},
        text_length      INTEGER         NOT NULL DEFAULT 0,
        delivered_at     TIMESTAMPTZ     NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`ALTER TABLE delivered_cv_fingerprints ADD COLUMN IF NOT EXISTS measured BOOLEAN NOT NULL DEFAULT FALSE`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_dcf_exact ON delivered_cv_fingerprints (exact_hash);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_dcf_structural ON delivered_cv_fingerprints (structural_hash);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_dcf_user ON delivered_cv_fingerprints (user_id);`);
    SCHEMA_INIT_ONCE.done = true;
  } catch (err: any) {
    console.error("[cv-fingerprint] ensureSchema failed:", err?.message ?? err);
  }
}

/**
 * Record a delivered CV so re-uploads always score at least `deliveredScore`.
 * Safe to call from any code path that produces a CV output — fire-and-forget
 * (caller does not need to await).
 */
export async function recordDeliveredCv(args: {
  /**
   * 2026-08 (P0 trust fix): userId is now OPTIONAL. Guest orders (anonymous
   * checkout, no account) MUST still be fingerprinted so when the guest
   * re-uploads their delivered CV to /tools/ats-cv-checker the promised
   * score is honoured. Without this, the raw AI grader was scoring the
   * delivered CV low → "I paid, my score didn't improve" trust complaint
   * (see task #1). Lookups are content-only so guest fingerprints still
   * work — the user_id is only useful for auditing which user paid.
   */
  userId?: string | null;
  serviceOrderId?: string;
  serviceSlug: string;
  cvText: string;
  /** The score our ATS engine measured for THIS text. Nothing is stored without it. */
  measuredScore?: number | null;
  /** @deprecated floors are no longer honoured — ignored. */
  deliveredScore?: number;
}): Promise<void> {
  if (!args.cvText || args.cvText.trim().length < 100) return; // garbage in = skip
  await ensureSchema();
  try {
    // Idempotent: if the user_id column was created NOT NULL by an earlier
    // schema, drop the constraint on first run so guest orders can save.
    // Wrap in its own try/catch — a failure here shouldn't break the insert
    // if the constraint is already gone (subsequent runs no-op cleanly).
    try {
      await pool.query(
        `ALTER TABLE delivered_cv_fingerprints ALTER COLUMN user_id DROP NOT NULL`,
      );
    } catch { /* already nullable, or table doesn't exist — insert below will surface real errors */ }

    const eHash = exactHash(args.cvText);
    const sHash = structuralHash(args.cvText);
    // Only a score the engine actually measured is stored as "measured".
    const measured = typeof args.measuredScore === "number" && args.measuredScore > 0;
    const score = measured ? Math.round(args.measuredScore as number) : 0;
    if (!measured) return; // nothing honest to remember
    await pool.query(
      `INSERT INTO delivered_cv_fingerprints
         (user_id, service_order_id, service_slug, exact_hash, structural_hash, delivered_score, text_length, measured)
       VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE)`,
      [args.userId ?? null, args.serviceOrderId ?? null, args.serviceSlug, eHash, sHash, score, args.cvText.length]
    );
    console.log(`[cv-fingerprint] recorded delivery for user=${args.userId ?? "GUEST"} slug=${args.serviceSlug} score=${score}`);
  } catch (err: any) {
    console.error("[cv-fingerprint] recordDeliveredCv failed:", err?.message ?? err);
  }
}

export interface DeliveryMatch {
  deliveredScore: number;
  deliveredAt:    Date;
  serviceSlug:    string;
  matchType:      "exact" | "structural";
}

/**
 * Lookup a delivered CV by content. Returns the strongest match (highest
 * promised score) or null if the CV was never delivered by us.
 *
 * Strategy:
 *   1. Try exact hash — handles re-uploads of the unmodified file.
 *   2. Try structural hash — handles PDF re-saves, minor whitespace edits,
 *      different export tools.
 *
 * The user does NOT need to be logged-in for this lookup. If the same CV
 * was paid for by anyone (rare in practice — CVs are unique), the promise
 * still holds.
 */
export async function lookupDeliveredCv(cvText: string): Promise<DeliveryMatch | null> {
  if (!cvText || cvText.trim().length < 100) return null;
  await ensureSchema();
  try {
    const eHash = exactHash(cvText);
    const sHash = structuralHash(cvText);

    const rows = await pool.query<{
      delivered_score: number;
      delivered_at:    Date;
      service_slug:    string;
      exact_hash:      string;
    }>(
      `SELECT delivered_score, delivered_at, service_slug, exact_hash
         FROM delivered_cv_fingerprints
        WHERE (exact_hash = $1 OR structural_hash = $2) AND measured = TRUE
        ORDER BY delivered_at DESC
        LIMIT 1`,
      [eHash, sHash]
    );
    const row = rows.rows[0];
    if (!row) return null;
    return {
      deliveredScore: row.delivered_score,
      deliveredAt:    row.delivered_at,
      serviceSlug:    row.service_slug,
      matchType:      row.exact_hash === eHash ? "exact" : "structural",
    };
  } catch (err: any) {
    console.error("[cv-fingerprint] lookupDeliveredCv failed:", err?.message ?? err);
    return null;
  }
}

// Service slugs that produce a CV as output — used by service-order-routes
// to decide whether to call recordDeliveredCv on completion.
export const CV_OUTPUT_SLUGS = new Set<string>([
  "cv_fix_lite",
  "ats_cv_optimization",
  "cv_rewrite",
  "ats_cover_bundle",  // ATS-optimised CV is half the bundle
]);

// ─────────────────────────────────────────────────────────────────────────────
// 2026-12-30 (Tony: "once a CV has been revamped, if it's checked again it
// should be fixed — if we bring up other issues it's like we're stealing"):
// recognise our revamped CV even when the exact hash misses (PDF re-export,
// a changed date, a new template), and also spot when someone re-checks their
// ORIGINAL CV instead of the revamped one (the real cause of most "the score
// went down after the revamp" cases — e.g. 72 shown again for the old file).
// ─────────────────────────────────────────────────────────────────────────────

/** Words of 3+ letters/digits — formatting, punctuation and layout ignored. PURE. */
export function cvWordSet(text: string): Set<string> {
  return new Set(String(text ?? "").toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
}

/** Jaccard overlap of the two word sets (0–1). PURE. */
export function cvSimilarity(a: string, b: string): number {
  const A = cvWordSet(a), B = cvWordSet(b);
  if (A.size < 30 || B.size < 30) return 0; // too short to compare honestly
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Same CV, just re-saved / lightly edited. */
export const SAME_CV_SIMILARITY = 0.9;

export interface RevampRecognition {
  /** "revamped" = the CV we delivered; "original" = the CV they gave us before the revamp. */
  kind: "revamped" | "original";
  orderId: string;
  serviceSlug: string;
  completedAt: Date;
  similarity: number;
  /** Score our engine measured for the delivered CV (null if not measured). */
  deliveredScore: number | null;
  /** Score our engine measured for their original CV (null if not measured). */
  originalScore: number | null;
  /** What the revamp changed, as shown to the customer at delivery. */
  fixed: { title: string; detail?: string }[];
}

function fixedFromAiOutput(ai: any): { title: string; detail?: string }[] {
  const imps = Array.isArray(ai?.atsImprovements) ? ai.atsImprovements : [];
  const out = imps
    .filter((i: any) => i && typeof i.title === "string" && i.title.trim())
    .map((i: any) => ({ title: String(i.title).slice(0, 160), ...(typeof i.detail === "string" ? { detail: String(i.detail).slice(0, 300) } : {}) }));
  if (!out.length && Array.isArray(ai?.issuesFixed)) {
    for (const t of ai.issuesFixed) if (typeof t === "string" && t.trim()) out.push({ title: `Fixed: ${t}`.slice(0, 160) });
  }
  return out.slice(0, 8);
}
function num(v: any): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** Choose the best match among candidate orders. PURE — unit tested. */
export function pickRecognition(
  cvText: string,
  orders: { id: string; service_slug: string; completed_at: Date; output_text: string | null; cv_text: string | null; ai_output: any }[],
): RevampRecognition | null {
  let best: RevampRecognition | null = null;
  for (const o of orders) {
    for (const kind of ["revamped", "original"] as const) {
      const other = kind === "revamped" ? o.output_text : o.cv_text;
      if (!other || other.length < 200) continue;
      const sim = cvSimilarity(cvText, other);
      if (sim < SAME_CV_SIMILARITY) continue;
      // Prefer the delivered CV on a tie (a revamp that changed almost nothing).
      if (!best || sim > best.similarity + 0.01 || (Math.abs(sim - best.similarity) <= 0.01 && kind === "revamped" && best.kind === "original")) {
        best = {
          kind, orderId: o.id, serviceSlug: o.service_slug, completedAt: o.completed_at, similarity: Math.round(sim * 1000) / 1000,
          deliveredScore: num(o.ai_output?.outputAtsScore), originalScore: num(o.ai_output?.inputAtsScore),
          fixed: fixedFromAiOutput(o.ai_output),
        };
      }
    }
  }
  return best;
}

/**
 * Is this upload a CV we revamped (or the original we revamped)? Looks at the
 * uploader's own orders first, then recent CV orders from anyone (guest
 * checkouts have no account). Never throws.
 */
export async function recogniseRevampedCv(cvText: string, userId?: string | null): Promise<RevampRecognition | null> {
  if (!cvText || cvText.trim().length < 200) return null;
  try {
    const { rows } = await pool.query(
      `SELECT id::text AS id, service_slug, completed_at, output_text, cv_text, ai_output
         FROM service_orders
        WHERE status = 'completed'
          AND service_slug = ANY($1::text[])
          AND output_text IS NOT NULL
          AND completed_at > NOW() - INTERVAL '365 days'
        ORDER BY (user_id::text = $2) DESC NULLS LAST, completed_at DESC
        LIMIT 250`,
      [Array.from(CV_OUTPUT_SLUGS), userId ?? null],
    );
    return pickRecognition(cvText, rows as any);
  } catch (err: any) {
    console.error("[cv-fingerprint] recogniseRevampedCv failed:", err?.message ?? err);
    return null;
  }
}
