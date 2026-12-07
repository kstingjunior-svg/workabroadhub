# WorkAbroad Hub — Frontend UI/UX Audit & Fixes (7 Dec 2026)

Live site audited: https://workabroadhub.tech (production build).
Commits: `8b860e9e` (main pass) and `0535d572` (pass 2). Both deployed and verified live.
Screenshots: `docs/ui-audit/before/` and `docs/ui-audit/after/`.

No business logic, prices, payment flows, M-Pesa, subscriptions, job listings,
document analysis or Nanjila behaviour were changed. All statistics shown remain
the existing live database numbers.

---

## 1. Problems found

| # | Area | Problem (measured on the live site) | Severity |
|---|------|------------------------------------|----------|
| 1 | Homepage stats | The 4 statistics cards sat inside the narrow left hero column in a 4-column grid: ~45 px of text per card at 1024 px, one word per line, and at 768 px the cards **overlapped each other**. | High |
| 2 | Navigation | 10 links + language + 2 buttons + microcopy in one row from 1024 px. **All 10 labels wrapped to two lines**; at 1024 px the logo/brand was pushed off-screen. | High |
| 3 | Tablet layout | At 768 px the page scrolled sideways (40 px): the two-column hero used `1fr/1.2fr` columns that could not shrink below their content. A second stats grid ("Trusted by Job Seekers Across Kenya") also overflowed (the word "WhatsApp" at 36 px in a 103 px card). | High |
| 4 | Fonts / performance | `index.html` loaded a **26-family Google Fonts stylesheet** (the template list — Poppins, Roboto, Lora, Space Mono…) as a render-blocking CSS file. Only Fraunces, Manrope and Geist Mono are actually used. | High (perf) |
| 5 | Images / performance | The Nanjila avatar was a **1,034 KB PNG (1024×1024)** shown at 28–72 px on every page. | High (perf) |
| 6 | Design consistency | Two different heading serifs: design system uses Fraunces, but 20 headings across 9 pages hard-coded Crimson Pro; two pages hard-coded Inter. | Medium |
| 7 | Flag emojis | "🇺🇸 Green Card", "🇬🇧 English" render as plain letters "us"/"GB" on Windows. | Medium |
| 8 | Auth modal a11y | Not exposed as a dialog (no `role="dialog"`/`aria-modal`), close button and show-password button had no accessible name, eye button hit-area 16 px, errors not linked to fields (`aria-invalid`/`aria-describedby`), error text `red-500` on white (≈3.8:1, below AA for small text), Escape did not close it. | Medium |
| 9 | CV services cards | Titles of different length pushed prices to different heights; small low-contrast body text; CTAs were `<button>`s (no link semantics). | Medium |
| 10 | Mobile header | Brand truncated to "WorkAbroad …" at 390 px. Mobile menu was a plain list with no Sign Up action. | Low |
| 11 | Metadata | `theme-color` was template blue `#2563eb`; a placeholder `google-site-verification="REPLACE_WITH_YOUR_GOOGLE_VERIFICATION_CODE"` tag shipped; About/FAQ/Contact/Guides/ATS checker/Report-scam pages served the homepage title to crawlers. | Low–Medium |
| 12 | Copy formatting | "Recently Joined" showed "433h ago". | Low |

## 2. Improvements implemented

**Homepage statistics (1, 3)**: the cards were moved out of the hero column into a full-width row under the hero panel. Each card stacks icon, number (24–30 px), label (14 px, dark) and detail (12–13 px). Layout: 2 columns on phones and tablets, 4 on desktop. Measured: 152 px per card at 390 px, 320 px at 768 px, 264 px at 1440 px, with no wrapping or overlap. The second stats grid now also uses 2 columns below 1024 px. Same live numbers, same `data-testid`s.

**Navigation (2, 7, 10)**
- **Desktop:** five primary links (Countries, How it works, Pricing, Guides, AI Assistant) plus a **More** menu (Features, FAQ, About us, Contact, US Green Card guide). Labels never wrap, every item has a 44 px hit area, and hover and focus styles are consistent. The language button is compact ("EN") below 1280 px and there are no flag emojis.
- **Below 1024 px:** Login and Sign Up stay in the bar (your 2026-09 requirement). The menu panel has grouped links at least 48 px tall, a language row, and full-width Login and Sign Up buttons. Escape closes it. The brand name shows in full on two lines.
- All old link targets and test ids were kept.

**Tablet overflow (3)**: the hero columns now use `minmax(0,…)` and split at 1024 px. Tablets get a single, readable column. Horizontal overflow measured 0 px at 375 / 390 / 768 / 1024 / 1280 / 1440.

**Design consistency (6)**: every heading now uses the design-system serif (`var(--font-serif)` = Fraunces) and body text uses `var(--font-sans)`. Shared nav and menu-row styles were introduced (`NAV_LINK`, `MOBILE_LINK`).

**CV services, three cards kept (9)**
- Your exact wording and capitals are kept.
- Titles sit in a fixed two-line slot, so the prices line up (within 4 px) and all cards are the same height.
- Each price now has a "one-off" note, body text is brighter (`slate-200`) and the icons sit on a tinted tile.
- The CTAs are now real links with focus rings.

**Login and registration modal (8)**
- It is exposed to screen readers as a dialog, titled by its heading.
- Escape closes it wherever focus is, and the close button is 40 px with a "Close" label.
- The show-password button is 40 px and labelled ("Show password" / "Hide password").
- Field errors are linked to their inputs and announced with `role="alert"` in darker red (`red-700`, AA). The server error box is also announced.
- The title no longer breaks awkwardly ("Sign in to WorkAbroad Hub" on one line at 390 px), and the "reset my password" link is larger.
- No change to sign-in, sign-up or code logic.

**Performance (4, 5)**
- The font CSS is down from 26 families to 3. The removed sheet was render-blocking.
- The Nanjila avatar is now a 288 px WebP: **1,034 KB → 7.9 KB**, about 99% smaller, on every page.

**Metadata and SEO (11)**
- `theme-color` now matches the brand cream (`#FAF5EC`).
- The placeholder Google verification tag was removed. Add the real one once Search Console gives it to you.
- Seven more public pages get their own `<title>`, description and canonical URL in the HTML the server sends.

**Copy (12)**: times older than 48 hours now read "18 days ago".

## 3. Rendering architecture (SSR audit), kept separate from visual quality

- **Type:** a **client-side rendered SPA** (React + Vite + wouter), with a light server-side layer on top.
  - **Server side:** `server/lib/seo-shell.ts` rewrites `<title>`, description, OG/Twitter tags and `<link rel=canonical>` per URL before sending `index.html`.
  - **Initial HTML:** `index.html` ships a static, crawlable skeleton (header, real text, footer, a `<noscript>` message), about 2.7 KB of visible text. React replaces it on load.
  - **Not done on the server:** no React rendering, so no hydration of server markup.
- **Initial HTML delivery:** 32.5 KB of HTML, one entry script and seven `modulepreload` vendor chunks, including `firebase-vendor` (164 KB). Above-the-fold content waits on JavaScript; only the skeleton and metadata come before it.
- **Metadata and indexing:**
  - `robots: index, follow` and Organization schema (LD+JSON) are present.
  - Per-URL canonicals are correct.
  - Titles are now correct for /, /pricing, /services, /nea-agencies, /kazi-karibu/browse, /country/*, /about, /faq, /contact, /visa-guides, /green-card, /tools/ats-cv-checker and /report-scam.
  - Other routes fall back to the homepage title in the HTML; the app corrects it after load.
- **Hydration:** not applicable, because there is no server-rendered React markup. React mounts with `createRoot`, so hydration-mismatch bugs can't occur. The skeleton is replaced, which is a visible switch rather than a layout bug.
- **Recommendation (not done, larger change):**
  - Prerender the top marketing routes (/, /services, /pricing, /about, /country/*) to static HTML at build time, for example with `vite-plugin-ssr` or a small Puppeteer prerender step. That gives crawlers and slow phones real content before any JavaScript runs.
  - Stop preloading `firebase-vendor` on the landing page, or lazy-load it after first paint.

## 4. Tests completed

- **Automated:** server and client typecheck pass. Vitest: **49 files / 366 tests pass**, including a new test for the per-page SEO titles and the existing landing-order test (CV card wording and routes unchanged). The production build succeeds.
- **Live, after deploy:**
  - **Horizontal overflow at all six widths:** 0 px at 1440, 1280, 1024, 768, 390 and 375 px. Before: 40 px at 768 px.
  - **Nav labels wrapping:** 0 at 1440, 1280 and 1024 px. Before: all 10 at 1024 and 1440 px. At 1024 px the groups have 16 px gaps and the logo is fully visible.
  - **Stats cards:** measured widths as above, with no overlap.
  - **CV cards:** equal heights, prices aligned.
  - **Login modal:**
    - verified `role="dialog"`, `aria-labelledby`, `aria-invalid` and `aria-describedby` on errors;
    - close and show-password buttons are labelled;
    - Escape closes it (fixed in pass 2).
  - **Mobile menu:** opens, groups render, Login and Sign Up both work.
  - **Smoke checks:** `/api/public/stats` 200, CSRF 200, `/api/auth/user` 401 when logged out (as expected), Nanjila listen-status 200, avatar WebP 200. The live HTML shows the new page titles.
- **Screenshots:** before and after for the homepage (1440, 1024, 390), the stats row (1440, 768, 390), the CV services cards (1440), the login modal with errors (390) and the mobile menu (390).
  - Wide-screen captures are scaled to the browser panel.
  - 768 px has before shots only: the after state was verified by measurement (0 px overflow, 320 px stat cards) but not captured.
  - The 1024 px after shot is cropped to the panel's width.

## 5. Not changed / follow-ups (need your decision)

- A prerendering or SSR step for marketing pages (see §3).
- `firebase-vendor` and `supabase-vendor` loading on the landing page (perf).
- The floating "Someone checked their CV" pop-up covers page text on small phones. It shows real activity; consider showing it only on wider screens.
- The real Google Search Console verification code, which you need to provide.
- The landing page still uses some hard-coded hex colours (cream and slate palette) rather than theme tokens. They render consistently today, so they were left in place to avoid a risky sweep.
