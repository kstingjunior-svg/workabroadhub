# WorkAbroad Hub — Frontend Transformation
## Phase 1–2: Codebase audit & functionality preservation checklist (7 Dec 2026)

**Safety set-up:**
- **Backup:** tag `pre-redesign-2026-12-07` marks the current production version.
- **Branch:** all redesign work happens on branch `redesign`.
- **Staging:** https://workabroadhub-staging.onrender.com (Render free plan, $0).
  - It serves this branch's frontend and forwards every `/api`, `/ws`, `/socket.io` and `/audio` request to the live backend.
  - There is no second backend: no duplicate crons, emails, WhatsApp messages or M-Pesa callbacks.
  - It holds no secrets; its only environment variables are the public client keys that already ship in the live JavaScript.
- **Production:** `main` and workabroadhub.tech are untouched by the redesign until you approve a merge.

---

### 1. Architecture (what exists today)

| Layer | Technology | Notes |
|---|---|---|
| Frontend | React 18 + Vite, wouter (routing), TanStack Query, Tailwind + shadcn/Radix (48 primitives), i18next (en/sw/fr/ar) | **203 page files (63 admin), 171 components, 376 `<Route>`s.** Client-side rendered SPA. |
| Rendering | CSR with a server-side SEO shell | `server/lib/seo-shell.ts` sets per-URL title, description and canonical; `index.html` has a static crawlable skeleton; no React SSR or hydration. |
| Backend | Express + TypeScript (`server/`, 367 files) | **962 `/api` endpoints**. Helmet with a custom CSP, CORS allow-list, CSRF (`X-CSRF-Token`), rate limits. |
| Database | Supabase Postgres (`pvsxecrqfexgwspuqvlp`) via Drizzle + `pg` pool | 75 SQL migrations; RLS on server-only tables. **The redesign touches no schema.** |
| Cache / realtime | Redis (presence, counters), WebSockets `/ws/*`, Socket.IO (community chat), Firebase RTDB (public feeds) | |
| Auth | Session cookie (`connect.sid`, secure, SameSite=None) + passport | Email/phone + password; email sign-in codes; signup OTP; forgot/reset password; admin role via `isAdmin` |
| Payments | M-Pesa Daraja: STK push, C2B paybill, callbacks, reconcile. PayPal: create/capture, webhook, reconcile | Prices and activation are server-authoritative; subscriptions are monthly/yearly plans. |
| AI | OpenAI (Nanjila chat, CV tools, screening tools); ElevenLabs (Nanjila voice and listening) | Keys server-side only |
| Comms | Resend (email), Twilio WhatsApp (account currently inactive), web push (VAPID) | |
| Files | multer uploads: CV parsing (PDF/DOCX), document screening, receipts | |
| Monitoring | Sentry, silent-failure monitor, admin analytics | |
| Deploy | Render `workabroadhub` (standard plan) auto-deploys `main`; `scripts/auto-push.ps1` pushes every 5 min | Staging: `workabroadhub-staging` (free), branch `redesign` |

### 2. Frontend problems found (prioritised)

| P | Problem | Evidence |
|---|---|---|
| P0 | **Three visual languages in one product**: warm cream "Savanna" tokens, hard-coded landing palette (`#F4F2EE`, `#1A2530`, `#E2DDD5`…) and dark-navy feature blocks | **1,186 hard-coded hex colours** and **330 inline `style={{}}`** across pages and components |
| P0 | Primary CTA colour inconsistent: orange Sign Up, emerald hero CTAs, blue AI links | Header vs landing vs toolkit |
| P1 | Typography mixes an editorial serif (Fraunces) for headings with the UI sans. Heading colour was forced globally, so headings in dark bands rendered dark (the invisible-headline bug) | `index.css` base layer |
| P1 | Over-rounded, inconsistent cards (`rounded-3xl`/`rounded-2xl`/`rounded-xl` mixed) and many shadow styles | Landing and toolkit sections |
| P1 | Admin and dashboard shells use the old cream sidebar and look like a different product from the marketing site | `admin-layout.tsx`, dashboard header |
| P2 | Tables: plain headers with weak hierarchy; small row padding | `ui/table.tsx` |
| P2 | Dialog overlay pure black at 80%; close target small | `ui/dialog.tsx` |
| P2 | Several sections carry decorative blobs and gradients (noise) | Landing sections |

### 3. Redesign plan (phases)

1. **Design system (done in this commit set):** Navy & Emerald tokens (light and dark) and one sans family. Restyled primitives: button (+ `navy` variant), card, input, textarea, select, badge, table, tabs, dialog, sheet.
2. **Public pages:** header and footer, landing sections, services, pricing, tools, auth and sign-up. Hard-coded palette swept to tokens.
3. **User app:** dashboard, my-account, tool result pages, bottom navigation.
4. **Admin:** navy sidebar shell, page headers, stat cards and tables across the 63 admin pages.
5. **Responsive check** at 1920, 1440, 1280, 1024, 768, 430, 390 and 375 px on staging.
6. **Performance and SSR review.**
7. **Regression testing on staging**, then the final report and a merge only on your approval.

### 4. Functionality preservation checklist

Each item is checked on **staging** before the merge, and again on production after it. ✅ = verified, ⏳ = pending.

| # | Area | How it's verified (without changing it) | Status |
|---|---|---|---|
| 1 | Registration: `/api/auth/signup/start`, `/signup/verify`, `/register` | Sign-up page renders; start step sends code (test inbox); verify step accepts code | ⏳ |
| 2 | Login / logout: `/api/auth/login`, `/logout`, `/user` | Login modal and `/login` page; session persists across reload; logout clears it | ⏳ |
| 3 | Password recovery and OTP: `/forgot-password`, `/reset-password`, `/login-code/*`, `verify-email`, `verify-phone` | Forgot-password page submits; email-code login flow renders and validates | ⏳ |
| 4 | Profile and account: my-account page, change email, delete account (UI only, not executed) | Pages render with real data; forms validate | ⏳ |
| 5 | Dashboards: user dashboard and all widgets | Renders signed-in, no console errors | ⏳ |
| 6 | Admin and permissions: `isAuthenticated` / `isAdmin` server checks | Non-admin gets 401/403 from admin APIs; admin pages render for an admin | ⏳ |
| 7 | Payments: `/api/payments/initiate`, `/create`, `/status`, receipts | Checkout UI reaches the M-Pesa prompt step; **no real charge without your go-ahead** | ⏳ |
| 8 | M-Pesa: STK, callback, C2B, reconcile | Server code untouched (diff check); callbacks still hit production | ⏳ |
| 9 | PayPal: create/capture, webhook | PayPal button renders (`/api/paypal/config`) | ⏳ |
| 10 | Subscriptions and access gating: `/api/plans`, `/api/subscription`, `requireFeature` / `useFeatureGate` | Locked features still show the upgrade modal; Pro features still open for Pro | ⏳ |
| 11 | APIs and DB: 962 endpoints, Drizzle / pg | No `server/` behaviour changes in the redesign diff, except staging tooling | ⏳ |
| 12 | AI: Nanjila chat, voice and listening, ATS checker, screening tools | Nanjila greets and replies; ATS check returns a score; tools upload | ⏳ |
| 13 | Uploads: CV and document upload | Upload a test file to the ATS checker and screening tool | ⏳ |
| 14 | Jobs: Kazi Karibu, local jobs, country portals, search and filters | Lists render; filters change results; contact paywall still enforced | ⏳ |
| 15 | Forms and workflows: report scam, contact, service orders | Forms validate and submit (test data) | ⏳ |
| 16 | Notifications: toasts, push prompt, emails | Toasts render; no change to email or push sending | ⏳ |
| 17 | Analytics and reporting: visitor analytics, admin reports | Admin analytics pages render with data | ⏳ |
| 18 | Integrations: Firebase feeds, WebSockets, Redis counters, Sentry | Live counters update on staging; WebSocket connects through the proxy | ⏳ |
| 19 | Automated tests | `vitest` suite (366 tests) green on the branch | ⏳ |
| 20 | Security | No secrets in the client; CSP, CORS and CSRF unchanged; staging is noindex | ⏳ |

**Rule for the whole redesign:** only presentation files change (`client/src/**` styles and markup, `client/index.html` fonts and meta). Any server change must be listed here with a reason. So far the only one is the new `staging/proxy.mjs`, which is never run by production.
