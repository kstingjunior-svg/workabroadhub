// ─────────────────────────────────────────────────────────────────────────────
// Nanjila's price catalogue — EVERY charge on the platform, in one place.
//
// 2026-12-07 (Tony: "she is totally unaware of our current prices on the
// documents, the offer letter and such services"). Her prompt used to read
// only the `services` and `plans` tables, but many live charges are not rows
// there: the KES 300 verification checks (tool-pay.ts), Write from Scratch
// (KES 300 / KES 100 re-tailor), Assisted Apply packs (application_packs),
// Job Scout listings and Kazi Karibu posts. So she told people the offer and
// visa checks were FREE, and the price sanitizer even rewrote correct figures
// (KES 300, KES 4,500) because they weren't on its whitelist.
//
// This module reads every price from the code / table that actually charges
// it — nothing is typed in twice, so when a price changes there, Nanjila
// knows within 5 minutes. It does NOT set or change any price.
// ─────────────────────────────────────────────────────────────────────────────

import { pool } from "../db";

export interface CatalogueItem {
  /** Stable key — also used by the price sanitizer's keyword routing. */
  key: string;
  group: string;
  name: string;
  price: number;
  /** "per check", "per document", "/ 30 days" … */
  unit?: string;
  note?: string;
  link?: string;
}

export interface PriceCatalogue {
  items: CatalogueItem[];
  /** Plain-English list of things that cost nothing. */
  free: string[];
  /** Extra numbers that are legitimately quotable (e.g. the Yearly saving). */
  derived: Array<{ key: string; name: string; price: number }>;
  fetchedAt: number;
}

let CACHE: PriceCatalogue | null = null;
const TTL_MS = 5 * 60 * 1000;

export function invalidatePriceCatalogue(): void { CACHE = null; }

const SERVICE_LINKS: Record<string, string> = {
  cv_fix_lite: "/services/order/cv_fix_lite",
};

export async function getPriceCatalogue(): Promise<PriceCatalogue> {
  if (CACHE && Date.now() - CACHE.fetchedAt < TTL_MS) return CACHE;

  const items: CatalogueItem[] = [];
  const derived: PriceCatalogue["derived"] = [];
  const free: string[] = [
    "Recruitment agency licence check (NEA register) — /nea-agencies, and the Bulk Agency Verifier",
    "Scam Wall and reporting a scam — /report-scam",
    "Browsing jobs (overseas listings, Kenyan jobs, Kazi Karibu) and employer contacts on local jobs",
    "Chatting with me (Nanjila), country guides previews, dashboard and application tracker",
  ];

  // ── 1. Plans (DB) ──────────────────────────────────────────────────────────
  let monthly: number | null = null;
  let yearly: number | null = null;
  try {
    const { rows } = await pool.query<{ plan_id: string; plan_name: string; price: number; billing_period: string }>(
      `SELECT plan_id, plan_name, price, billing_period FROM plans
        WHERE is_active = true AND price > 0 ORDER BY price ASC`,
    );
    const seen = new Set<string>();
    for (const r of rows) {
      const id = r.plan_id;
      const price = Number(r.price);
      if (id === "monthly") monthly = price;
      if (id === "yearly" || id === "pro") yearly = price;
      const dedupe = `${r.plan_name}|${price}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      const isReferral = /referral/i.test(id);
      items.push({
        key: id,
        group: "Subscription plans (M-Pesa or PayPal)",
        name: isReferral ? "Yearly Access with a friend's referral code" : r.plan_name,
        price,
        unit: r.billing_period === "monthly" ? "/ 30 days" : r.billing_period === "yearly" || r.billing_period === "annual" ? "/ year" : r.billing_period,
        note: isReferral ? "only when signing up / paying with a valid referral code" : undefined,
        link: "/pricing",
      });
    }
  } catch (err: any) {
    console.warn("[nanjila-catalogue] plans:", err?.message);
  }
  if (monthly && yearly && monthly * 12 > yearly) {
    derived.push({ key: "yearly_saving", name: "Yearly saving vs 12 months of Monthly", price: monthly * 12 - yearly });
  }

  // ── 2. CV & document services (DB `services`) ──────────────────────────────
  try {
    const { rows } = await pool.query<{ slug: string; name: string; price: number }>(
      `SELECT slug, name, price FROM services WHERE is_active = true AND price > 0 ORDER BY price ASC`,
    );
    for (const r of rows) {
      items.push({
        key: r.slug,
        group: "CV & document services",
        name: r.name,
        price: Number(r.price),
        note: r.slug === "cv_fix_lite" ? "our CV Revamp — improves the CV you already have" : undefined,
        link: SERVICE_LINKS[r.slug] ?? "/services",
      });
    }
  } catch (err: any) {
    console.warn("[nanjila-catalogue] services:", err?.message);
  }

  // ── 3. Write from Scratch (server/routes/write-from-scratch.ts) ────────────
  try {
    const wfs = await import("../routes/write-from-scratch");
    items.push(
      { key: "write_cv", group: "CV & document services", name: "Write My CV (from scratch, no CV needed)", price: wfs.PRICE_KES, unit: "per document", link: "/tools/write-from-scratch" },
      { key: "write_cover_letter", group: "CV & document services", name: "Cover Letter (written from scratch)", price: wfs.PRICE_KES, unit: "per document", link: "/tools/write-from-scratch" },
      { key: "write_other", group: "CV & document services", name: "Recruitment CV or Reference Letter (from scratch)", price: wfs.PRICE_KES, unit: "per document", link: "/tools/write-from-scratch" },
      { key: "write_retailor", group: "CV & document services", name: "Tailor a written CV / cover letter for another job", price: wfs.RETAILOR_PRICE_KES, unit: "per job", note: "only for a document already written with Write from Scratch", link: "/tools/write-from-scratch" },
    );
  } catch (err: any) {
    console.warn("[nanjila-catalogue] write-from-scratch:", err?.message);
  }

  // ── 4. Verification checks (server/tools/tool-pay.ts) ──────────────────────
  try {
    const tp = await import("../tools/tool-pay");
    const links: Record<string, string> = {
      offer_check: "/tools/offer-check",
      visa_check: "/tools/visa-check",
      ielts_verify: "/tools/ielts-verify",
      job_scam_check: "/tools/job-scam-checker",
      ats_check: "/tools/ats-cv-checker",
    };
    for (const [id, name] of Object.entries(tp.PAID_TOOLS)) {
      items.push({
        key: `tool_${id}`,
        group: "Document & scam checks (pay per check, M-Pesa or PayPal)",
        name: id === "ats_check" ? "ATS CV Check (score + full report of what to fix)" : name,
        price: tp.toolPriceKes(id),
        unit: "per check",
        note: "one payment = one check; NOT included in Monthly/Yearly plans",
        link: links[id],
      });
    }
  } catch (err: any) {
    console.warn("[nanjila-catalogue] tool-pay:", err?.message);
  }

  // ── 5. Assisted Apply packs (DB `application_packs`) ───────────────────────
  try {
    const { rows } = await pool.query<{ name: string; price: number; application_count: number; pack_type: string | null }>(
      `SELECT name, price, application_count, pack_type FROM application_packs
        WHERE is_active = true AND price > 0 ORDER BY "order" ASC, price ASC`,
    );
    for (const r of rows) {
      const student = r.pack_type === "student";
      items.push({
        key: `pack_${r.name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
        group: "Assisted Apply — we prepare applications for you",
        name: `${r.name} (${r.application_count} ${student ? "university" : "job"} applications)`,
        price: Number(r.price),
        link: "/assisted-apply",
      });
    }
  } catch (err: any) {
    console.warn("[nanjila-catalogue] application_packs:", err?.message);
  }

  // ── 6. Listings (Job Scout, Kazi Karibu) ───────────────────────────────────
  try {
    const scout = await import("../routes/scout-jobs");
    items.push({ key: "scout_job", group: "Posting jobs", name: "Job Scout listing (someone abroad sharing a real opening)", price: scout.PRICE_KES, unit: "per listing", link: "/scout-jobs/post" });
  } catch (err: any) {
    console.warn("[nanjila-catalogue] scout-jobs:", err?.message);
  }
  try {
    const kk = await import("../../shared/kazi-karibu");
    const { NanjilaFlags } = await import("../nanjila/feature-flags");
    items.push({
      key: "kazi_karibu_post",
      group: "Posting jobs",
      name: "Kazi Karibu local job post",
      price: kk.KAZI_KARIBU_STANDARD_POST_PRICE_KES,
      unit: "per post",
      note: NanjilaFlags.kaziKaribuFirstPostFreeEnabled ? "the poster's FIRST post is free" : undefined,
      link: "/kazi-karibu",
    });
    if (NanjilaFlags.kaziKaribuBoostEnabled) {
      items.push({ key: "kazi_karibu_boost", group: "Posting jobs", name: "Kazi Karibu boost / featured post", price: kk.KAZI_KARIBU_BOOST_PRICE_KES, link: "/kazi-karibu" });
    }
    if (NanjilaFlags.kaziKaribuVerifiedBadgeEnabled) {
      items.push({ key: "kazi_karibu_badge", group: "Posting jobs", name: "Kazi Karibu verified poster badge (one-time)", price: kk.KAZI_KARIBU_VERIFIED_BADGE_PRICE_KES, link: "/kazi-karibu" });
    }
  } catch (err: any) {
    console.warn("[nanjila-catalogue] kazi-karibu:", err?.message);
  }

  CACHE = { items, free, derived, fetchedAt: Date.now() };
  return CACHE;
}

function kes(n: number): string {
  return `KES ${n.toLocaleString("en-KE")}`;
}

/** The block injected into Nanjila's system prompt. */
export function formatCatalogueForPrompt(c: PriceCatalogue): string {
  if (!c.items.length) return "Prices are temporarily unavailable — send people to /pricing and /services.";
  const groups = new Map<string, CatalogueItem[]>();
  for (const it of c.items) {
    if (!groups.has(it.group)) groups.set(it.group, []);
    groups.get(it.group)!.push(it);
  }
  const out: string[] = [];
  for (const [g, list] of groups) {
    out.push(`▸ ${g}`);
    for (const it of list) {
      const unit = it.unit ? ` ${it.unit}` : "";
      const note = it.note ? ` — ${it.note}` : "";
      const link = it.link ? ` (${it.link})` : "";
      out.push(`   • ${it.name}: ${kes(it.price)}${unit}${note}${link}`);
    }
  }
  for (const d of c.derived) out.push(`▸ ${d.name}: ${kes(d.price)}`);
  out.push("▸ FREE (never say these cost money)");
  for (const f of c.free) out.push(`   • ${f}`);
  return out.join("\n");
}
