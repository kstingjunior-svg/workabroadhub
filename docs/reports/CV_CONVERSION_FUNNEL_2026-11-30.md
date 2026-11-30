# CV Check → Revenue Funnel — Implementation Report (2026-11-30)

Deployed in commit `7e6d4039` (live 10:30 UTC, 30 Nov 2026).

## Features implemented

| Part | What | Where |
|---|---|---|
| 1 | Landing: "Get Your CV Professionally Prepared in 3 Minutes", 3 cards (Revamp 200 / Write CV 300 / Cover Letter 300), SoP removed from headline cards (still on /services) | `client/src/components/landing-career-services.tsx` |
| 2 | Six score bands with exact headlines, descriptions, CTAs and colours (red / orange / amber / blue / green) | `shared/cv-score-bands.ts` |
| 3 | "WHAT HAPPENS WHEN YOU REVAMP YOUR CV?" (3 benefits) + "LET'S MAKE YOUR CV BETTER." + "REVAMP MY CV NOW — KES 200" | `client/src/components/cv-assessment-conversion.tsx` |
| 4 | Findings grouped from the real analysis (summary, keywords, experience, formatting, missing sections). Nothing invented; 80–100 band never manufactures issues | `categorizeFindings()` in `shared/cv-score-bands.ts` |
| 5 | One-click revamp: uploaded CV stored 7 days behind a secret `cvRef` (only sha256 stored, timing-safe compare, RLS on). Order page shows "Using the CV you just checked"; no re-upload | `server/lib/cv-funnel.ts`, `server/tools-routes.ts`, `server/service-order-routes.ts`, `client/src/pages/service-order-flow.tsx` |
| 6 | After a CV Revamp is delivered: "COMPLETE YOUR JOB APPLICATION PACKAGE" → cover letter pre-filled from the revamped CV (ownership-checked, paid orders only); purchases tagged `source_order_id` | `CoverLetterCrossSell`, `/api/cv-funnel/cover-letter-prefill`, `write-from-scratch` |
| 7 | Admin "CV Check → Revenue" dashboard: checks, unique checkers, completed, recommendations shown, clicks, checkouts, paid, abandoned, generated, delivered, revenue (revamp, cover letter, attributed), revenue per unique checker, payment + delivery failure rates, per band, per A/B variant, daily/weekly/monthly, date filter | `/admin/cv-funnel`, `GET /api/admin/cv-funnel` |
| 8 | Consent-based reminders: opt-in box (unticked), max 3 (now / 24 h / 3 days), stop on purchase or opt-out, one-tap unsubscribe. Email live; WhatsApp behind `CV_REMINDER_WHATSAPP=on` | `optInReminders`, `runReminderSweep` |
| 9 | Mobile: score, band and first CTA visible in the first screen at 390 px; no horizontal scroll | verified live |
| 10 | Existing M-Pesa / PayPal flows untouched; revamp still goes through the standard order + payment pipeline | — |
| 11 | A/B: variant A (brief copy) vs B ("We found N things holding your CV back" / "FIX ALL N FOR ME — KES 200"), 50/50, judged on paid purchases. `CV_AB_TEST=off` forces A | `assignVariant`, `copyFor` |

## Database changes
Migration `migrations/0072_cv_conversion_funnel.sql` (applied):
- `cv_checks` (one row per free check; file bytes wiped after 7 days by the 15-minute sweep)
- `cv_funnel_events`
- `write_from_scratch_drafts.source_order_id`
- RLS enabled on both new tables (no policies → not readable via Supabase API)

## Also fixed
- The old "Optimise" button linked to the retired `cv_rewrite` service.
- Free users no longer see a blurred "upgrade your plan" gate instead of their problems.
- FAQ / upload text said "not stored"; now states the 7-day storage honestly.

## Live verification (30 Nov)
- Real check on the live site: 45/100 → CRITICAL, red, 6 issues with real findings, both CTAs, benefits section.
- Revamp click → order page with the stored CV → order created from the stored file (629 chars extracted) → KES 200 payment screen. **Stopped before paying.**
- Events recorded in order: check_completed, recommendation_shown, benefits_viewed, revamp_click, checkout_started.
- Security: wrong secret 404, id-only 404, wrong ref on order → upload required, fake event rejected, reminders without consent rejected, prefill for unpaid order 404, admin report 403 for non-admin.
- Test data removed afterwards (2 checks deleted, test order cancelled).
- 320 automated tests pass (15 new); client + server typecheck clean; production build OK.

## Not tested by me (needs Tony)
1. A real M-Pesa payment (KES 200) through the new flow, then download Word + PDF.
2. PayPal — still 0 completed payments since August (see health sweep); check the PayPal account.
3. Cover-letter cross-sell after a paid revamp (needs a paid order).
4. Admin dashboard in an admin session.
5. Reminder emails (not sent to avoid emailing a real address during testing).

## Outstanding
- **WhatsApp:** production uses Twilio's sandbox number (+1 415 523 8886), which cannot reach normal customers. Reminders go by email until a WhatsApp Business sender with approved message templates is connected; then set `CV_REMINDER_WHATSAPP=on`.
- The old `cv-fix-lite-instant-pay.tsx` modal is no longer used (kept; can be deleted).
