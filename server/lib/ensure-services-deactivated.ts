// ─────────────────────────────────────────────────────────────────────────────
// ensure-services-deactivated — one-shot bootstrap that flips is_active=false
// on services we've retired from the storefront.
//
// Why this exists: seedDatabase() typically only INSERTS-IF-MISSING for the
// services table, so bumping isActive: false in the seed does not update rows
// that already exist in production. This runs a direct UPDATE on boot so the
// change actually takes effect for the live DB.
//
// Runs fire-and-forget with a 5s timeout. Failure is logged, non-fatal.
// ─────────────────────────────────────────────────────────────────────────────

import { pool } from "../db";
import { RETIRED_SERVICE_SLUGS } from "@shared/retired-services";

/** Slugs of services that must NEVER show in the public storefront. */
export const DEACTIVATED_SLUGS = [
  // 2026-09 (Tony's trust audit — round 1): remove per-CV upsells that
  // competed with the AI CV Builder + felt like we were selling
  // recruiter services rather than delivering them.
  "ats_cv_optimization",
  "cv_rewrite",
  // 2026-09 (Tony's trust audit — round 2): the three Monthly
  // Subscription cards overlapped with core Pro benefits and read as
  // "pay again for help you already paid for". Removed from storefront.
  "whatsapp_support",
  "job_alerts",
  "emergency_support",
  // 2026-09 (Tony: "remove the 149 completely"): the standalone KES 149
  // Cover Letter (upload-a-CV, we tailor a letter) service was confusingly
  // priced right next to the KES 300 Write-from-Scratch cover letter
  // (no upload needed, written from nothing) — same product name, two
  // prices, on the same page. Retired in favour of the single KES 300
  // option inside Write from Scratch.
  "cover_letter",
  // 2026-11-29 (Tony: "get rid of the services we are not using") —
  // single source of truth in shared/retired-services.ts.
  ...RETIRED_SERVICE_SLUGS,
];

export async function ensureServicesDeactivated(): Promise<void> {
  try {
    // 2026-09 (bug found during "cover_letter keeps reactivating" fix):
    // the `services` table has no `updated_at` column. This UPDATE was
    // throwing on every single boot and landing in the catch below, which
    // logged it as a harmless "skipped" — so this function has never
    // actually deactivated anything since it was written. Dropped the
    // nonexistent column so the UPDATE actually runs.
    const result = await pool.query(
      `UPDATE services SET is_active = false
        WHERE slug = ANY($1::text[]) AND is_active = true`,
      [DEACTIVATED_SLUGS],
    );
    if (result.rowCount) {
      console.warn(
        `[ensureServicesDeactivated] Deactivated ${result.rowCount} storefront service(s): ${DEACTIVATED_SLUGS.join(", ")}`,
      );
    } else {
      console.log(`[ensureServicesDeactivated] ✓ ${DEACTIVATED_SLUGS.length} slug(s) already inactive`);
    }
  } catch (err: any) {
    // Non-fatal — services table might not exist yet during first boot on
    // a fresh DB. seedDatabase() below will create it.
    console.warn(`[ensureServicesDeactivated] skipped: ${err?.message}`);
  }
}
