/**
 * Services retired from the storefront on 2026-11-29 (Tony: "get rid of the
 * services we are not using — keep the ones we advertise and that bring in
 * revenue"). Zero or near-zero paid orders since launch.
 *
 * Hidden, NOT deleted: rows stay in the `services` table (is_active=false),
 * old orders and payments are untouched. To bring one back, remove it here
 * and set isActive: true in CANONICAL_SERVICES (server/seed.ts).
 *
 * Kept on the storefront: cv_check (free), cv_fix_lite, ats_cover_bundle,
 * motivation_letter, sop_writing — plus Write My CV / Cover Letter (KES 300,
 * Write-from-Scratch tool).
 */
export const RETIRED_SERVICE_SLUGS: readonly string[] = [
  "visa_guidance",
  "linkedin_optimization",
  "interview_coaching",
  "interview_prep_pack",
  "job_pack_5",
  "application_tracking",
  "assisted_apply_lite",
  "deadline_alerts",
  "guided_apply",
  "contract_review",
  "employer_verification",
  "pre_departure_pack",
  "ielts_prep",
  ...["uk", "uae", "saudi", "canada", "qatar"].flatMap((c) =>
    ["light", "mid", "pro"].map((t) => `work_permit_${c}_${t}`),
  ),
];

export function isRetiredService(slug: string | null | undefined): boolean {
  return !!slug && RETIRED_SERVICE_SLUGS.includes(slug.toLowerCase());
}
