/**
 * Per-URL SEO shell (2026-11-29 audit).
 *
 * The SPA's index.html shipped the SAME <title> and a canonical pointing at the
 * HOMEPAGE for every URL. Crawlers read that before any JavaScript runs, so
 * /country/qatar, /services, /nea-agencies … all declared themselves duplicates
 * of "/" and were folded into it. This rewrites, per request:
 *   - <link rel="canonical"> and og:url → the page's own clean URL
 *   - <title>, description and og/twitter titles for routes we know
 * The page still renders client-side exactly as before.
 */
import fs from "fs";

const ORIGIN = "https://workabroadhub.tech";

const COUNTRY_NAMES: Record<string, string> = {
  uk: "UK", uae: "UAE", canada: "Canada", australia: "Australia", "saudi-arabia": "Saudi Arabia",
  europe: "Europe & Germany", usa: "USA", qatar: "Qatar", bahrain: "Bahrain", luxembourg: "Luxembourg",
  turkey: "Turkey", ireland: "Ireland", netherlands: "Netherlands", "new-zealand": "New Zealand",
  poland: "Poland", kuwait: "Kuwait", oman: "Oman", malta: "Malta", lithuania: "Lithuania",
};

const STATIC_META: Record<string, { title: string; description: string }> = {
  "/pricing": {
    title: "Plans & Pricing — Monthly KES 1,000 or Yearly KES 4,500 | WorkAbroad Hub",
    description: "Verified overseas job portals for every destination, application guides and a personal career advisor. Pay by M-Pesa or card. One payment, no auto-renewal.",
  },
  "/services": {
    title: "CV, Cover Letter & Career Services for Kenyans — Pay by M-Pesa | WorkAbroad Hub",
    description: "ATS CV revamp from KES 200, cover letters, motivation letters and interview prep for overseas jobs. Delivered fast, pay by M-Pesa.",
  },
  "/nea-agencies": {
    title: "Check a Recruitment Agency's NEA Licence — Kenya | WorkAbroad Hub",
    description: "Search the NEA register of licensed Kenyan recruitment agencies before you pay anyone for an overseas job. Spot expired licences and scams.",
  },
  // 2026-12-07 UI/SEO audit: these public pages all shipped the homepage title.
  "/about": {
    title: "About WorkAbroad Hub — Career Guidance for Kenyans Working Abroad",
    description: "Who we are and how we help Kenyans find overseas work safely: verified job portals, recruitment-agency licence checks, CV services and scam screening.",
  },
  "/faq": {
    title: "Frequently Asked Questions | WorkAbroad Hub",
    description: "Answers about plans, payments by M-Pesa or card, CV services, agency licence checks and how WorkAbroad Hub works. We are not a recruitment agency.",
  },
  "/contact": {
    title: "Contact WorkAbroad Hub — WhatsApp, Phone & Email",
    description: "Talk to the WorkAbroad Hub team in Kenya by WhatsApp, phone or email. Office in Kahawa Wendani, Nairobi.",
  },
  "/visa-guides": {
    title: "Work Visa Guides for Kenyans — Country by Country | WorkAbroad Hub",
    description: "Step-by-step work visa and job-search guides for Kenyans going abroad, with official links and scam warnings.",
  },
  "/green-card": {
    title: "US Green Card (DV Lottery) Guide for Kenyans | WorkAbroad Hub",
    description: "How the US Diversity Visa lottery works, the official entry site, deadlines and the scams to avoid.",
  },
  "/tools/ats-cv-checker": {
    title: "ATS CV Checker — See Your CV Score | WorkAbroad Hub",
    description: "Upload your CV and get your ATS score with the exact fixes it needs before you apply for jobs abroad — KES 50 per check.",
  },
  "/report-scam": {
    title: "Report a Fake Recruitment Agency or Job Scam | WorkAbroad Hub",
    description: "Report a fraudulent agency or fake overseas job offer to protect other Kenyans. Anonymous reports accepted.",
  },
  "/kazi-karibu/browse": {
    title: "Kazi Karibu — Local Shop, Hotel & Casual Jobs Near You in Kenya | WorkAbroad Hub",
    description: "Moderated local jobs near you in Kenya — shops, hotels, restaurants and casual work. Free to apply with a free account.",
  },
};

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Clean canonical path: no query/hash, no trailing slash (except root), safe chars only. */
export function canonicalPath(rawPath: string): string {
  let p = String(rawPath || "/").split(/[?#]/)[0];
  if (!/^\/[A-Za-z0-9\-._~/%]*$/.test(p)) return "/";
  if (p.length > 1) p = p.replace(/\/+$/, "");
  return p || "/";
}

export function metaFor(path: string): { title: string; description: string } | null {
  const m = /^\/country\/([a-z-]+)$/.exec(path);
  if (m && COUNTRY_NAMES[m[1]]) {
    const n = COUNTRY_NAMES[m[1]];
    return {
      title: `${n} Jobs for Kenyans — Verified Portals, Visa Guide & Salary Info | WorkAbroad Hub`,
      description: `How Kenyans get work in ${n}: verified job portals, the work visa route, CV tips and scam warnings — checked by our team.`,
    };
  }
  return STATIC_META[path] ?? null;
}

export function renderShell(html: string, rawPath: string): string {
  const path = canonicalPath(rawPath);
  const url = ORIGIN + (path === "/" ? "/" : path);
  let out = html
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${esc(url)}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${esc(url)}" />`);
  const meta = metaFor(path);
  if (meta) {
    const t = esc(meta.title), d = esc(meta.description);
    out = out
      .replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`)
      .replace(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${d}" />`)
      .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${t}" />`)
      .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${d}" />`)
      .replace(/<meta property="twitter:title" content="[^"]*"\s*\/?>/, `<meta property="twitter:title" content="${t}" />`);
  }
  return out;
}

let cache: { file: string; mtime: number; html: string } | null = null;
/** Read index.html once per build (re-read if the file changes). */
export function sendShell(res: any, indexHtmlPath: string, reqPath: string): void {
  try {
    const st = fs.statSync(indexHtmlPath);
    if (!cache || cache.file !== indexHtmlPath || cache.mtime !== st.mtimeMs) {
      cache = { file: indexHtmlPath, mtime: st.mtimeMs, html: fs.readFileSync(indexHtmlPath, "utf8") };
    }
    res.type("html").send(renderShell(cache.html, reqPath));
  } catch {
    res.sendFile(indexHtmlPath); // never fail to serve the app
  }
}
