# Visit Visa — Next Phase: QA evidence and rollout notes

Branch `feature/visit-visa-next` (commits C1 6b461384, C2–C4 b36fc819, C5 f5256516) on top of main 946e5471.
Raw output: `test-output.txt` in this folder.

## Results (18 Dec 2026)
| Check | Result |
|---|---|
| Type check (`tsc --noEmit`) | clean |
| API tests (`tests/api`, 60 files) | 505 / 505 pass |
| Visit-visa tests (3 files) | 94 / 94 pass |
| Client build (`vite build`) | success |
| Server compile (`tsconfig.server.json`) | success |

Known unrelated baseline: ~20 older failures in `tests/unit` security/compliance/payment suites exist identically on main; a timing test in `tests/unit/sync/performance.test.ts` is flaky.

## What each commit covers (QA checklist mapping)
- **C1 Official links** — typed links (requirements / application / appointment / fees / contact), provider (government vs visa centre), status (draft, pending verification, verified, stale, broken, disabled). Only verified or pending links render as buttons; stale/broken/disabled are struck through. "Verified" only after a named staff review recorded server-side; staff names never leave the admin API. Türkiye and Saudi application links disabled with notes.
- **C2 Packages** — 4 admin-editable packages (title, summary, included, not included, regulated note, turnaround, terms version, active, price). Price stays in `services`; country availability stays in per-destination service rules. Every edit audited with a reason.
- **C3 Terms + consent** — `/visit-visas/terms` (draft v1, `vv-assistance-terms-2026-12-18-v1`). Checkout needs 4 boxes (scope, terms, privacy, refund) and the current terms version, enforced on the server (`400 CONSENT_REQUIRED`). Consent, price and time stored on the case.
- **C4 Cases** — payment state only from the server order (pending, paid, failed, cancelled, expired, refunded); statuses Received / Under review / Awaiting your information / Guidance delivered / Completed / Refunded; disclaimer that this is not the embassy application status; receipt; upload consent required before any upload (`409 UPLOAD_CONSENT_REQUIRED`), document purpose, "Delete all my uploads".
- **C5 Checker** — six result states, rules source + date, "Something else" purpose → manual review, change answers, ask a person to review; answers are not stored unless the user asks for help.

## Rollout (needs Tony's approval)
1. Apply `migrations/0080_visit_visa_packages_consent.sql` to production **before** merging — the new code writes the new columns.
2. Merge `feature/visit-visa-next` into `main` (Render auto-deploys).
3. Check: `/visit-visas/germany` (links panel, packages), `/visit-visas/terms`, `/visit-visas/check`, admin → Visit visas → Assistance packages; one signed-in order attempt without ticking boxes must return CONSENT_REQUIRED.
4. Staff: review facts and links per country in admin (tick "I checked this against the official source today") — until then pages say "awaiting staff review".

## Rollback
1. Revert the merge on `main` (or redeploy 946e5471 in Render) — the old code ignores the new columns, so it runs fine with 0080 still applied.
2. Only if the schema must go too: move any `guidance_delivered`/`refunded` cases and `suggestion` checklist rows to old values, then run `0080_visit_visa_packages_consent.down.sql`. This drops recorded consent — export `visit_visa_cases.consent` first.

## Open items before selling
- Tony/legal review of terms v1 (not legal advice; drafted for review).
- Advocate / licensing check for paid immigration help in Kenya.
- Staff review of all 18 countries' facts and links.
- Türkiye (visa.gov.tr redirects to evisa.gov.tr) and Qatar (portal.moi.gov.qa errored) links need a person to check.
- Turnaround times left blank on purpose — set only when the team can keep them.
