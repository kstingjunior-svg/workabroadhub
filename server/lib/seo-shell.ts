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
// 2026-12-14 audit: blog posts carry their own SEO title/description — reuse
// them here so crawlers that don't run JavaScript (Bing/Edge) see them too.
import { POSTS } from "../../client/src/pages/blog/posts";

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
  const b = /^\/blog\/([a-z0-9-]+)$/.exec(path);
  if (b) {
    const post = POSTS.find((x) => x.slug === b[1]);
    if (post) return { title: post.metaTitle || post.title, description: post.description };
  }
  return STATIC_META[path] ?? EXTRA_META[path] ?? null;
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

// 2026-12-14 audit: 56 of 82 sitemap pages still shipped the homepage title
// to crawlers. Titles below are the pages' own (as each page sets them in the
// browser), plus plain titles for pages that never set one.
const EXTRA_META: Record<string, { title: string; description: string }> = {
  "/agencies": { title: "Kenya Recruitment Agency Directory — Verified NEA Licences | WorkAbroad Hub", description: "Browse Kenya's recruitment-agency directory. Filter by country served and licence status, and check complaints before you pay anyone." },
  "/agencies-reported": { title: "Reported Fraudulent Recruitment Agencies in Kenya — Community Fraud Wall | WorkAbroad Hub", description: "Community-reported recruitment fraud incidents in Kenya. Search by agency name before you pay any agency." },
  "/birth-certificate": { title: "Kenya Birth Certificate — 2026 Replacement, Late Registration & eCitizen Guide", description: "How to apply for or replace a Kenyan Birth Certificate via eCitizen: late registration, corrections and fees." },
  "/blog": { title: "WorkAbroad Hub Blog — Career, Visa & Overseas Job Guides for Kenyans", description: "Practical guides for Kenyans working abroad: CV writing, visa applications, scam protection and country pathways." },
  "/good-conduct": { title: "Certificate of Good Conduct Kenya — 2026 Application Guide, DCI Fees & eCitizen Portal", description: "Step-by-step guide to the Kenyan Police Clearance Certificate via DCI and eCitizen: fees, biometrics and processing time." },
  "/helb-clearance": { title: "HELB Compliance Certificate Kenya — 2026 Application Steps, Fees & Portal Link", description: "How to get your HELB Compliance / Clearance Certificate, needed for overseas jobs and government employment." },
  "/kazi-karibu": { title: "Kazi Karibu — Local Jobs Near You in Kenya | WorkAbroad Hub", description: "Local small-business, casual and skilled jobs across Kenya's 47 counties. Free to browse." },
  "/passport-application": { title: "Kenya Passport Application 2026 — eCitizen Steps, Fees & Booklet Types", description: "Complete Kenya passport guide via eCitizen: fees, booklet sizes, biometrics, processing times, renewal and replacement." },
  "/student-visas": { title: "Student Visas for Kenyans (2026) — Study in Canada, UK, USA, Australia & Europe", description: "Student-visa guide for Kenyans: requirements, tuition estimates, scholarships, IELTS/TOEFL scores and university choice by country." },
  "/tools": { title: "Career Tools for Kenyans — ATS CV Checker, Job Scam Detector, Visa Screening | WorkAbroad Hub", description: "An ATS CV score for KES 50, plus KES 300-per-check verification tools: job-scam detector, visa screening, offer letter and IELTS checks." },
  "/tools/cv-templates": { title: "Free CV Templates for Kenyans — ATS-Optimised Word & PDF | WorkAbroad Hub", description: "Download free ATS-optimised CV templates for overseas jobs: UK, Canada, USA, Australia and Gulf formats." },
  "/tools/ielts-verify": { title: "IELTS Verification (KES 300/check) — Verify Any TRF Report | WorkAbroad Hub", description: "Upload your IELTS Test Report Form and screen it for forged certificates, wrong band formats and invalid centre codes." },
  "/tools/job-application-assistant": { title: "AI Job Application Assistant — Cover Letter, CV & Answers | WorkAbroad Hub", description: "Generate tailored cover letters, ATS-optimised CVs and strong application answers for overseas jobs." },
  "/tools/job-scam-checker": { title: "Job Scam Checker (KES 300/check) — Spot Fake Overseas Job Offers | WorkAbroad Hub", description: "Paste a suspicious job post or agency message and get the red flags: fake salaries, upfront-fee scams and phishing signs." },
  "/tools/linkedin-optimize": { title: "LinkedIn Profile Optimiser for Kenyans | WorkAbroad Hub", description: "Rewrite your LinkedIn headline, About and Experience sections so overseas recruiters find you." },
  "/tools/offer-check": { title: "Offer Letter Check (KES 300) — Employer & Offer Screening | WorkAbroad Hub", description: "Upload an overseas job offer for an evidence-based report: employer checks, sender-domain checks and fee warning signs." },
  "/tools/visa-check": { title: "Visa & Work-Permit Check (KES 300) — Evidence-Based Screening | WorkAbroad Hub", description: "Upload a visa or work permit: date and machine-readable-zone checks plus the official service to confirm it yourself." },
  "/tools/write-from-scratch": { title: "Write a CV or Cover Letter From Scratch (KES 300) | WorkAbroad Hub", description: "Generate a professional CV, cover letter, recruitment CV or reference letter from a short description. Word + PDF." },
  "/tools/bulk-agency-verify": { title: "Bulk Agency Licence Verifier — Check Many NEA Licences at Once | WorkAbroad Hub", description: "Paste a list of recruitment-agency licence numbers and see which are valid, expired or not found." },
  "/tools/interview-practice": { title: "Interview Practice for Overseas Jobs | WorkAbroad Hub", description: "Practise common overseas job interview questions and get feedback on your answers." },
  "/trust": { title: "Is WorkAbroad Hub Legit? Trust, Verification & Founder Details | WorkAbroad Hub", description: "Founder identity, Nairobi office details, business registration, and what we are: a career service, not a recruitment agency." },
  "/verify": { title: "Verify a Recruitment Agency or Document | WorkAbroad Hub", description: "Check a recruitment agency's NEA licence or screen a job offer before you pay anyone." },
  "/visit-visas": { title: "Visit Visa Assistance for Kenyans (2026) — Official Routes for 18 Countries", description: "How Kenyans apply for visit and tourist visas to the UK, USA, Canada, Australia, UAE, Schengen countries, the Gulf and Türkiye — official government links and Nairobi visa centres." },
  "/visa/uk": { title: "UK Work Visa Guide for Kenyans — Skilled Worker Route | WorkAbroad Hub", description: "How Kenyans get a UK work visa: the Skilled Worker route, sponsorship, official links and scam warnings." },
  "/visa/canada": { title: "Canada Work Visa Guide for Kenyans — Permits & Express Entry | WorkAbroad Hub", description: "How Kenyans get Canadian work permits and Express Entry: LMIA, official links and scam warnings." },
  "/visa/uae": { title: "UAE Work Visa Guide for Kenyans — Employment Visa Steps | WorkAbroad Hub", description: "How the UAE employment visa works for Kenyans: employer work permit, entry permit, medical and Emirates ID." },
  "/visa/usa": { title: "USA Work Visa Guide for Kenyans — H-1B, Green Card & More | WorkAbroad Hub", description: "US work visa options for Kenyans, the DV lottery and official links, with scam warnings." },
  "/visa/germany": { title: "Germany Work Visa Guide for Kenyans — Job Seeker & Skilled Routes | WorkAbroad Hub", description: "Germany's work routes for Kenyans: Opportunity Card, skilled-worker visa and official links." },
  "/scam-wall": { title: "Scam Wall — Reported Job Scams in Kenya | WorkAbroad Hub", description: "Recruitment scams reported by the community. Check before you pay any agency." },
  "/scam-lookup": { title: "Scam Lookup — Search Reported Agencies & Numbers | WorkAbroad Hub", description: "Search reported recruitment agencies, phone numbers and websites before you pay anyone." },
  "/report-fraud": { title: "Report Recruitment Fraud | WorkAbroad Hub", description: "Report a fake recruitment agency or job offer to protect other Kenyans." },
  "/agency-map": { title: "Recruitment Agency Map — Licensed Agencies Near You | WorkAbroad Hub", description: "Find licensed Kenyan recruitment agencies on a map and check their NEA licence status." },
  "/compliance-index": { title: "Recruitment Agency Compliance Index — Kenya | WorkAbroad Hub", description: "How Kenyan recruitment agencies rank on licence status and complaints." },
  "/career-match": { title: "Career Match — Find Overseas Jobs That Fit You | WorkAbroad Hub", description: "Answer a few questions and see overseas roles and countries that fit your skills." },
  "/autoapply": { title: "AI Auto-Apply for Overseas Jobs | WorkAbroad Hub", description: "Let AI prepare and track overseas job applications for you." },
  "/community": { title: "Community — Kenyans Working Abroad | WorkAbroad Hub", description: "Questions, tips and experiences from Kenyans working or applying abroad." },
  "/referrals": { title: "Refer a Friend & Earn — WorkAbroad Hub Referral Programme", description: "Share your link and earn commission when friends upgrade." },
  "/referral-terms": { title: "Referral Programme Terms | WorkAbroad Hub", description: "Terms of the WorkAbroad Hub referral programme." },
  "/tax-compliance-certificate": { title: "KRA Tax Compliance Certificate — How to Apply (2026) | WorkAbroad Hub", description: "How to get a KRA Tax Compliance Certificate on iTax, often needed for jobs and travel." },
  "/privacy-policy": { title: "Privacy Policy | WorkAbroad Hub", description: "How WorkAbroad Hub collects, uses and protects your personal data." },
  "/terms-of-service": { title: "Terms of Service | WorkAbroad Hub", description: "The terms for using WorkAbroad Hub's career consultation services." },
  "/refund-policy": { title: "Refund Policy — 7-Day Refunds | WorkAbroad Hub", description: "When and how you can get a refund from WorkAbroad Hub." },
  "/legal-disclaimer": { title: "Legal Disclaimer | WorkAbroad Hub", description: "WorkAbroad Hub is a career consultation service, not a recruitment agency." },
  "/data-safety": { title: "Data Safety | WorkAbroad Hub", description: "How your documents and personal data are stored, protected and deleted." },
};
