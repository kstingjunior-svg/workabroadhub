/**
 * Visit Visa Assistance API (2026-12-17).
 *
 * Public (no login):
 *   GET  /api/visit-visas                 active destinations + PUBLISHED routes only
 *   GET  /api/visit-visas/kit-check       may the KES 999 kit be bought for ?country=
 *   GET  /api/visit-visas/:slug           one destination (published routes, checklist, service availability)
 *   POST /api/visit-visas/requests        free checklist / callback request (consent required, rate-limited)
 *
 * Admin (isAuthenticated + isAdmin, enforced server-side on every route):
 *   GET   /api/admin/visit-visas                       everything incl. drafts, rules, link checks, overdue flags
 *   POST  /api/admin/visit-visas/destinations          create destination (+ category)
 *   PATCH /api/admin/visit-visas/destinations/:id      edit / deactivate
 *   PATCH /api/admin/visit-visas/categories/:id
 *   POST  /api/admin/visit-visas/routes                add a route for another applicant profile
 *   PATCH /api/admin/visit-visas/routes/:id            edit URLs, conditions, status, verification
 *   POST  /api/admin/visit-visas/checklists            add item
 *   PATCH /api/admin/visit-visas/checklists/:id        edit / deactivate item
 *   PATCH /api/admin/visit-visas/service-rules/:id     compliance mode + approval metadata
 *   PATCH /api/admin/visit-visas/settings              review threshold (days)
 *   POST  /api/admin/visit-visas/link-check            check every official URL (background) — never edits routes
 *   GET   /api/admin/visit-visas/audit                 change history
 *   GET   /api/admin/visit-visas/requests              help requests
 *   PATCH /api/admin/visit-visas/requests/:id          status / assignee / note
 *
 * Every admin write runs in a transaction with a visit_visa_audit_log row
 * (old value, new value, actor, reason). No passports or financial documents
 * are accepted anywhere here, and applicant details are never logged.
 */
import type { Express, RequestHandler, Request } from "express";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { z } from "zod";
import {
  activeActionsOnly, DEFAULT_PACKAGES, effectiveLinkStatus, FACTS, VV_TERMS_VERSION, FACTS_SEED_VERSION, LINK_STATUSES, LINK_TYPES, OFFICIAL_CHECKLISTS, seedOfficialLinks,
  type OfficialLinkRec, type RouteFacts,
  isPublishedTermsVersion as isPublishedTermsVersionFn, LEGAL_REVIEW_FLAGS as LEGAL_FLAGS, VV_TERMS_HISTORY as TERMS_HISTORY,
} from "../../shared/visit-visa-facts";
import { pool } from "../db";
import {
  buildVisitVisaSeed, canCheckout, classifyLinkCheck, decideRoute, DEFAULT_PROFILE, DEFAULT_REVIEW_THRESHOLD_DAYS,
  isOverdue, isSafeHttpUrl, kitDecision, REQUEST_CONSENT_TEXT, ROUTE_STATUSES, SERVICE_MODES, validateAssistanceRequest,
  type VVDestination, type VVRoute, type VVServiceRule, type VisitVisaDataset, type ServiceType, PURPOSES,
  PAID_VISIT_VISA_SERVICES, SLUG_TO_SERVICE_TYPE, paidServiceDecision, type PaidVisitVisaSlug,
} from "../../shared/visit-visas";

// ─── Row mapping ────────────────────────────────────────────────────────────

const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);

function mapRoute(r: any, admin = false): VVRoute & { [k: string]: unknown } {
  const base: VVRoute = {
    id: r.id, categoryId: r.category_id, nationality: r.nationality, passportType: r.passport_type, residence: r.residence_country,
    routeType: r.route_type, applicationUrl: r.application_url, requirementsUrl: r.requirements_url, appointmentUrl: r.appointment_url,
    extraLinks: r.extra_links ?? [], applicantRoute: r.applicant_route, eligibilityNote: r.eligibility_note, extraCaveat: r.extra_caveat,
    steps: r.steps ?? [], actions: r.actions ?? [], status: r.status, lastVerifiedAt: iso(r.last_verified_at),
    verifiedBy: admin ? r.verified_by : null, sourceUrls: r.source_urls ?? [], checklist: [],
    facts: r.facts ?? {},
  } as VVRoute & { facts: RouteFacts };
  if (!admin) return base as VVRoute & { [k: string]: unknown };
  return {
    ...base, destinationId: r.destination_id, sponsorNotes: r.sponsor_notes, datasetStatus: r.dataset_status, reviewNote: r.review_note,
    approvedBy: r.approved_by, publishedAt: iso(r.published_at), updatedAt: iso(r.updated_at),
  };
}

function mapChecklist(c: any) {
  return { id: c.id, item: c.item, requirement: c.requirement, notes: c.notes, sourceUrl: c.source_url, lastVerifiedAt: iso(c.last_verified_at), active: c.active, displayOrder: c.display_order, routeId: c.route_id };
}

async function loadDirectory(admin: boolean): Promise<VVDestination[]> {
  const [d, c, r, cl] = await Promise.all([
    pool.query(`SELECT * FROM visit_visa_destinations ${admin ? "" : "WHERE active"} ORDER BY display_order, name`),
    pool.query(`SELECT * FROM visit_visa_categories ${admin ? "" : "WHERE active"} ORDER BY created_at`),
    pool.query(`SELECT * FROM visit_visa_routes ${admin ? "" : "WHERE status = 'published'"} ORDER BY created_at`),
    pool.query(`SELECT * FROM visit_visa_checklists ${admin ? "" : "WHERE active"} ORDER BY display_order, created_at`),
  ]);
  const checklistByRoute = new Map<string, any[]>();
  for (const x of cl.rows) (checklistByRoute.get(x.route_id) ?? checklistByRoute.set(x.route_id, []).get(x.route_id)!).push(mapChecklist(x));
  return d.rows.map((row: any) => {
    const cats = c.rows.filter((x: any) => x.destination_id === row.id);
    const cat = cats[0] ?? null;
    const routes = r.rows.filter((x: any) => x.destination_id === row.id).map((x: any) => ({ ...mapRoute(x, admin), checklist: checklistByRoute.get(x.id) ?? [] }));
    const dest: VVDestination & Record<string, unknown> = {
      id: row.id, code: row.country_code, name: row.name, slug: row.slug, region: row.region, flag: row.flag,
      isSchengen: row.is_schengen, active: row.active, displayOrder: row.display_order,
      category: cat ? { id: cat.id, name: cat.name, purposes: cat.purposes ?? [], staySummary: cat.stay_summary, conditionsSummary: cat.conditions_summary, schengenGroup: cat.schengen_group } : null,
      routes,
    };
    if (admin) (dest as any).categories = cats.map((x: any) => ({ id: x.id, name: x.name, purposes: x.purposes, staySummary: x.stay_summary, conditionsSummary: x.conditions_summary, schengenGroup: x.schengen_group, active: x.active }));
    return dest;
  });
}

let publicCache: { at: number; data: VVDestination[] } | null = null;
/** Public view: effective link status (stale/broken), inactive links removed from action buttons, staff names hidden. */
async function withLinkStatuses(dests: VVDestination[]): Promise<VVDestination[]> {
  const threshold = await reviewThresholdDays();
  let broken = new Set<string>();
  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (route_id, url) route_id, url, result FROM visit_visa_link_checks ORDER BY route_id, url, checked_at DESC`);
    broken = new Set(rows.filter((r: any) => r.result === "broken").map((r: any) => `${r.route_id} ${r.url}`));
  } catch { /* no checks yet */ }
  const hide = (x: any) => (x && typeof x === "object" ? { ...x, reviewedBy: x.reviewedBy ? "staff" : null } : x);
  return dests.map((d) => ({
    ...d,
    routes: d.routes.map((r: any) => {
      const facts: RouteFacts = r.facts ?? {};
      const links = (facts.links ?? []).map((l) => ({ ...hide(l), effective: effectiveLinkStatus(l, { thresholdDays: threshold, broken: broken.has(`${r.id} ${l.url}`) }) }));
      const publicFacts: RouteFacts = {
        ...facts, links,
        fees: facts.fees?.map(hide), kenyaRequirement: hide(facts.kenyaRequirement), biometrics: hide(facts.biometrics),
        visaCentre: hide(facts.visaCentre), appointment: hide(facts.appointment), maxStay: hide(facts.maxStay),
      };
      return { ...r, actions: activeActionsOnly(r.actions, links), facts: publicFacts };
    }),
  }));
}

async function publicDirectory(): Promise<VVDestination[]> {
  if (publicCache && Date.now() - publicCache.at < 60_000) return publicCache.data;
  const data = await withLinkStatuses(await loadDirectory(false));
  publicCache = { at: Date.now(), data };
  return data;
}
export function invalidateVisitVisaCache() { publicCache = null; rulesCache = null; }

let rulesCache: { at: number; data: VVServiceRule[] } | null = null;
export async function loadServiceRules(): Promise<VVServiceRule[]> {
  if (rulesCache && Date.now() - rulesCache.at < 60_000) return rulesCache.data;
  const { rows } = await pool.query(
    `SELECT d.country_code, s.service_type, s.mode, s.authorised_provider, s.approved_by, s.approved_at
       FROM visit_visa_service_rules s JOIN visit_visa_destinations d ON d.id = s.destination_id`,
  );
  const data = rows.map((x: any) => ({
    destinationCode: x.country_code, serviceType: x.service_type, mode: x.mode, authorisedProvider: x.authorised_provider,
    approvedBy: x.approved_by, approvedAt: iso(x.approved_at),
  }));
  rulesCache = { at: Date.now(), data };
  return data;
}

/** Used by the service-order flow before creating / paying a visit_visa_kit order. */
// ─── Packages (content in visit_visa_packages, price in services) ──────────
export interface PackageRow {
  slug: string; title: string; summary: string; inclusions: string[]; exclusions: string[]; regulatedNote: string | null;
  turnaround: string | null; termsVersion: string; sortOrder: number; active: boolean; price: number | null; currency: string; onSale: boolean;
}
export async function loadPackages(includeInactive = false): Promise<PackageRow[]> {
  const { rows } = await pool.query(
    `SELECT p.*, s.price, s.currency, s.is_active AS on_sale FROM visit_visa_packages p
       LEFT JOIN services s ON (s.slug = p.slug OR s.code = p.slug)
      ${includeInactive ? "" : "WHERE p.active"} ORDER BY p.sort_order, p.slug`);
  return rows.map((r: any) => ({
    slug: r.slug, title: r.title, summary: r.summary, inclusions: r.inclusions ?? [], exclusions: r.exclusions ?? [], regulatedNote: r.regulated_note,
    turnaround: r.turnaround, termsVersion: r.terms_version, sortOrder: r.sort_order, active: r.active,
    price: r.price == null ? null : Number(r.price), currency: r.currency || "KES", onSale: r.on_sale !== false && Number(r.price) > 0,
  }));
}
/** Terms version a customer must accept for a package (falls back to the code constant). */
export async function packageTermsVersion(slug: string): Promise<string> {
  try {
    const { rows } = await pool.query(`SELECT terms_version FROM visit_visa_packages WHERE slug = $1`, [slug]);
    return rows[0]?.terms_version ?? VV_TERMS_VERSION;
  } catch { return VV_TERMS_VERSION; }
}

/** Gate for either paid visit-visa service (kit or done-for-you), by order slug. */
export async function checkVisitVisaService(slug: PaidVisitVisaSlug, countryText: string | null | undefined) {
  let rules: VVServiceRule[] | null = null;
  try { rules = await loadServiceRules(); } catch (e: any) { console.warn("[visit-visas] rules unavailable, failing closed for regulated:", e?.message); }
  return paidServiceDecision(SLUG_TO_SERVICE_TYPE[slug], countryText, rules);
}

/** Price + on-sale state of a paid service, from the services table (the order flow charges this). */
export async function servicePrice(slug: PaidVisitVisaSlug): Promise<number | null> {
  const { rows } = await pool.query(`SELECT price, is_active FROM services WHERE slug = $1 OR code = $1 LIMIT 1`, [slug]).catch(() => ({ rows: [] as any[] }));
  return rows[0] && rows[0].is_active !== false && Number(rows[0].price) > 0 ? Number(rows[0].price) : null;
}

export async function checkVisitVisaKit(countryText: string | null | undefined) {
  let rules: VVServiceRule[] | null = null;
  try { rules = await loadServiceRules(); } catch (e: any) { console.warn("[visit-visas] rules unavailable, failing closed for regulated:", e?.message); }
  return kitDecision(countryText, rules);
}

// ─── Seed (idempotent, from the dataset file) ───────────────────────────────

export function datasetPath(): string {
  return path.resolve(process.cwd(), "shared/data/visit-visa-directory.json");
}

/** Inserts any of the 18 dataset destinations that are missing. Never overwrites existing rows. */
export async function ensureVisitVisaSeed(): Promise<{ inserted: number; skipped: number }> {
  const ds: VisitVisaDataset = JSON.parse(fs.readFileSync(datasetPath(), "utf8"));
  const seed = buildVisitVisaSeed(ds);
  const { rows } = await pool.query(`SELECT country_code FROM visit_visa_destinations`);
  const have = new Set(rows.map((r: any) => r.country_code));
  let inserted = 0;
  for (const d of seed) {
    if (have.has(d.code)) continue;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const dest = await client.query(
        `INSERT INTO visit_visa_destinations (country_code, name, slug, region, flag, is_schengen, active, display_order)
         VALUES ($1,$2,$3,$4,$5,$6,true,$7) ON CONFLICT (country_code) DO NOTHING RETURNING id`,
        [d.code, d.name, d.slug, d.region, d.flag, d.isSchengen, d.displayOrder],
      );
      if (!dest.rows[0]) { await client.query("ROLLBACK"); continue; }
      const destId = dest.rows[0].id;
      const cat = await client.query(
        `INSERT INTO visit_visa_categories (destination_id, name, purposes, conditions_summary, schengen_group) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [destId, d.category.name, d.category.purposes, d.category.conditionsSummary, d.category.schengenGroup],
      );
      const r = d.route;
      const route = await client.query(
        `INSERT INTO visit_visa_routes (destination_id, category_id, nationality, passport_type, residence_country, route_type,
           application_url, requirements_url, appointment_url, extra_links, applicant_route, eligibility_note, extra_caveat,
           steps, actions, dataset_status, status, last_verified_at, verified_by, source_urls, approved_by, published_at, review_note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14::jsonb,$15::jsonb,$16,'published',$17,$18,$19::jsonb,$20,now(),$21)
         RETURNING id`,
        [destId, cat.rows[0].id, r.nationality, r.passportType, r.residence, r.routeType, r.applicationUrl, r.requirementsUrl, r.appointmentUrl,
         JSON.stringify(r.extraLinks), r.applicantRoute, r.eligibilityNote, r.extraCaveat, JSON.stringify(r.steps), JSON.stringify(r.actions),
         r.datasetStatus, r.lastVerifiedAt, r.verifiedBy, JSON.stringify(r.sourceUrls), `Seed import (dataset researched ${ds.last_researched_at})`,
         "Imported from the research dataset. Admin to re-verify within the review window."],
      );
      for (const [i, c] of d.checklist.entries()) {
        await client.query(
          `INSERT INTO visit_visa_checklists (route_id, item, requirement, source_url, last_verified_at, display_order) VALUES ($1,$2,$3,$4,$5,$6)`,
          [route.rows[0].id, c.item, c.requirement, c.sourceUrl, r.lastVerifiedAt, i + 1],
        );
      }
      for (const s of d.serviceRules) {
        await client.query(
          `INSERT INTO visit_visa_service_rules (destination_id, service_type, mode, legal_basis, source_url, approved_by, approved_at, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (destination_id, service_type) DO NOTHING`,
          [destId, s.serviceType, s.mode, s.legalBasis, s.sourceUrl, s.approvedBy, s.approvedAt, s.note],
        );
      }
      await client.query(
        `INSERT INTO visit_visa_audit_log (entity, entity_id, action, new_value, actor_id, reason) VALUES ('destination',$1,'seed_import',$2::jsonb,'seed','Initial import from research dataset')`,
        [destId, JSON.stringify({ code: d.code, routeStatus: "published", datasetStatus: r.datasetStatus })],
      );
      await client.query("COMMIT");
      inserted++;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
  // Service rules added after a destination was first seeded (e.g. done_for_you) — insert if missing, never overwrite.
  const { rows: dests } = await pool.query(`SELECT id, country_code FROM visit_visa_destinations`);
  for (const d of seed) {
    const destId = dests.find((x: any) => x.country_code === d.code)?.id;
    if (!destId) continue;
    for (const s of d.serviceRules) {
      const r = await pool.query(
        `INSERT INTO visit_visa_service_rules (destination_id, service_type, mode, legal_basis, source_url, approved_by, approved_at, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (destination_id, service_type) DO NOTHING RETURNING id`,
        [destId, s.serviceType, s.mode, s.legalBasis, s.sourceUrl, s.approvedBy, s.approvedAt, s.note],
      );
      if (r.rows[0]) inserted++;
    }
  }
  // Paid services (prices approved 17 Dec 2026). Inserted only when missing — an admin price change is never overwritten.
  for (const svc of Object.values(PAID_VISIT_VISA_SERVICES)) {
    await pool.query(
      `INSERT INTO services (name, description, price, currency, is_active, "order", category, badge, features, slug, code)
       SELECT $1, $2, $3, 'KES', true, 15, 'Visas', 'New', $4::jsonb, $5::varchar, $6::text
        WHERE NOT EXISTS (SELECT 1 FROM services WHERE slug = $5::varchar OR code = $6::text)`,
      [svc.name, svc.description, svc.price, JSON.stringify(svc.features), svc.slug, svc.slug],
    );
  }
  // 2026-12-18 next phase: package content (inserted once; admin-edited afterwards).
  try {
    for (const pk of DEFAULT_PACKAGES) {
      const r = await pool.query(
        `INSERT INTO visit_visa_packages (slug, title, summary, inclusions, exclusions, regulated_note, turnaround, terms_version, sort_order, active, updated_by)
         VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,$10,'seed') ON CONFLICT (slug) DO NOTHING RETURNING slug`,
        [pk.slug, pk.title, pk.summary, JSON.stringify(pk.inclusions), JSON.stringify(pk.exclusions), pk.regulatedNote, pk.turnaround, pk.termsVersion, pk.sortOrder, pk.active],
      );
      if (r.rows[0]) inserted++;
    }
  } catch (e: any) { console.warn("[visit-visas] packages seed skipped (run migration 0080?):", e?.message); }

  // 2026-12-18: official facts (fees, biometrics, visa centre…) — only into routes whose facts are still empty.
  // Official checklist items are added once each (seed_key), never duplicated or overwritten.
  try {
    for (const [code, facts] of Object.entries(FACTS)) {
      const raw = ds.destinations.find((x) => x.country_code === code) ?? {};
      const links = seedOfficialLinks(code, raw, "2026-12-18");
      const { rows: rs } = await pool.query(
        `SELECT r.id FROM visit_visa_routes r JOIN visit_visa_destinations d ON d.id = r.destination_id
          WHERE d.country_code = $1 AND r.nationality = 'KEN' AND r.passport_type = 'ordinary' AND r.residence_country = 'KEN'`,
        [code],
      );
      for (const r of rs) {
        const u = await pool.query(`UPDATE visit_visa_routes SET facts = $2::jsonb, updated_at = now() WHERE id = $1 AND facts = '{}'::jsonb RETURNING id`,
          [r.id, JSON.stringify({ ...facts, links, seedVersion: FACTS_SEED_VERSION })]);
        // Routes seeded before links existed get their link records once (never overwritten).
        await pool.query(`UPDATE visit_visa_routes SET facts = facts || jsonb_build_object('links', $2::jsonb), updated_at = now() WHERE id = $1 AND NOT (facts ? 'links')`,
          [r.id, JSON.stringify(links)]);
        if (u.rows[0]) {
          inserted++;
          await pool.query(
            `INSERT INTO visit_visa_audit_log (entity, entity_id, action, new_value, actor_id, reason) VALUES ('route',$1,'facts_seed',$2::jsonb,'seed','Official facts researched 18 Dec 2026')`,
            [r.id, JSON.stringify({ code, version: FACTS_SEED_VERSION })],
          );
        }
        for (const [i, c] of (OFFICIAL_CHECKLISTS[code] ?? []).entries()) {
          const ins = await pool.query(
            `INSERT INTO visit_visa_checklists (route_id, item, requirement, source_url, last_verified_at, display_order, seed_key)
             VALUES ($1,$2,$3,$4,'2026-12-18T00:00:00+03:00',$5,$6) ON CONFLICT (seed_key) WHERE seed_key IS NOT NULL DO NOTHING RETURNING id`,
            [r.id, c.item, c.requirement, c.sourceUrl, 50 + i, `official:${code}:${i}`],
          );
          if (ins.rows[0]) inserted++;
        }
      }
    }
  } catch (e: any) {
    console.warn("[visit-visas] facts seed skipped (run migration 0079?):", e?.message);
  }
  if (inserted) invalidateVisitVisaCache();
  return { inserted, skipped: seed.length - inserted };
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function actorOf(req: any): { id: string | null; email: string | null } {
  return { id: String(req.user?.claims?.sub ?? req.user?.id ?? "") || null, email: req.user?.claims?.email ?? req.user?.email ?? null };
}

async function audit(client: any, req: Request, entity: string, entityId: string | null, action: string, oldValue: unknown, newValue: unknown, reason: string | null) {
  const a = actorOf(req);
  await client.query(
    `INSERT INTO visit_visa_audit_log (entity, entity_id, action, old_value, new_value, actor_id, actor_email, reason) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8)`,
    [entity, entityId, action, oldValue == null ? null : JSON.stringify(oldValue), newValue == null ? null : JSON.stringify(newValue), a.id, a.email, reason],
  );
}

async function tx<T>(fn: (client: any) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    invalidateVisitVisaCache();
    return out;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

/** Generic audited UPDATE of whitelisted columns. */
async function auditedUpdate(req: Request, table: string, entity: string, id: string, patch: Record<string, unknown>, reason: string) {
  const cols = Object.keys(patch);
  if (cols.length === 0) throw new HttpError(400, "Nothing to change.");
  return tx(async (client) => {
    const old = await client.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
    if (!old.rows[0]) throw new HttpError(404, "Not found.");
    const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(", ");
    const hasUpdatedAt = "updated_at" in old.rows[0];
    const upd = await client.query(
      `UPDATE ${table} SET ${sets}${hasUpdatedAt ? ", updated_at = now()" : ""} WHERE id = $1 RETURNING *`,
      [id, ...cols.map((c) => { const v = patch[c]; return v !== null && typeof v === "object" && !Array.isArray(v) || (Array.isArray(v) && table !== "visit_visa_categories") ? JSON.stringify(v) : v; })],
    );
    const before: Record<string, unknown> = {}; const after: Record<string, unknown> = {};
    for (const c of cols) { before[c] = old.rows[0][c]; after[c] = upd.rows[0][c]; }
    await audit(client, req, entity, id, "update", before, after, reason);
    return upd.rows[0];
  });
}

const url = z.string().trim().url().refine((u) => isSafeHttpUrl(u), "Must be an http(s) URL").nullable();
const reasonField = z.string().trim().min(3, "Give a short reason for the change.").max(500);
const linkSchema = z.object({ label: z.string().trim().min(1).max(120), url: z.string().trim().url() });
const reviewFields = {
  reviewedBy: z.string().nullable().optional(), reviewedAt: z.string().nullable().optional(),
  /** Admin ticks "I reviewed this against the official source" → server records who and when. */
  markReviewed: z.boolean().optional(),
};
const factSchema = z.object({
  ...reviewFields,
  text: z.string().trim().max(1000),
  status: z.enum(["verified", "awaiting_verification"]),
  sourceUrl: z.string().trim().url().nullable().optional(),
  verifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).refine((f) => f.status !== "verified" || (!!f.sourceUrl && !!f.verifiedAt), "A verified fact needs an official source URL and a verified date.");
const feeSchema = z.object({
  ...reviewFields,
  label: z.string().trim().min(2).max(160),
  text: z.string().trim().max(1000).default(""),
  status: z.enum(["verified", "awaiting_verification"]),
  amount: z.number().nonnegative().max(1_000_000).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Z]{3}$/).nullable().optional(),
  payTo: z.enum(["government", "visa_centre", "sponsor"]),
  sourceUrl: z.string().trim().url().nullable().optional(),
  verifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).refine((f) => f.status !== "verified" || (f.amount != null && !!f.currency && !!f.sourceUrl && !!f.verifiedAt),
  "A verified fee needs an amount, currency, official source URL and verified date.");
const linkSchema2 = z.object({
  type: z.enum(LINK_TYPES), label: z.string().trim().min(2).max(160), url: z.string().trim().url().refine((u) => u.startsWith("https://"), "Official links must use https."),
  provider: z.enum(["government", "visa_centre", "sponsor"]), status: z.enum(LINK_STATUSES),
  checkedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), notes: z.string().trim().max(1000).nullable().optional(),
  ...reviewFields,
});
const factsSchema = z.object({
  kenyaRequirement: factSchema.optional(), fees: z.array(feeSchema).max(8).optional(), biometrics: factSchema.optional(),
  visaCentre: factSchema.optional(), appointment: factSchema.optional(), maxStay: factSchema.optional(), seedVersion: z.number().int().optional(),
  links: z.array(linkSchema2).max(20).optional(),
});

/**
 * Staff review bookkeeping for a facts save. An item keeps its previous
 * reviewer only if its content is unchanged; "markReviewed" records the
 * current admin as reviewer today (and makes a link "verified"). Clients can
 * never set a reviewer name directly.
 */
export function applyStaffReview(oldF: any, newF: any, actor: string, today = new Date().toISOString().slice(0, 10)): any {
  const strip = (x: any) => { if (!x) return x; const { reviewedBy, reviewedAt, markReviewed, ...rest } = x; return JSON.stringify(rest); };
  const one = (o: any, n: any, isLink = false) => {
    if (!n) return n;
    const { markReviewed, ...clean } = n;
    if (markReviewed) {
      return { ...clean, reviewedBy: actor, reviewedAt: today, ...(isLink ? { status: "verified", checkedAt: today } : { status: "verified", verifiedAt: clean.verifiedAt || today }) };
    }
    const same = o && strip(o) === strip(n);
    return { ...clean, reviewedBy: same ? o.reviewedBy ?? null : null, reviewedAt: same ? o.reviewedAt ?? null : null,
      ...(isLink && !same && clean.status === "verified" ? { status: "pending_verification" } : {}) };
  };
  const out: any = { ...newF };
  for (const k of ["kenyaRequirement", "biometrics", "visaCentre", "appointment", "maxStay"]) if (newF[k]) out[k] = one(oldF?.[k], newF[k]);
  if (newF.fees) out.fees = newF.fees.map((f: any, i: number) => one(oldF?.fees?.[i], f));
  if (newF.links) out.links = newF.links.map((l: any) => one((oldF?.links ?? []).find((x: any) => x.url === l.url && x.type === l.type), l, true));
  return out;
}
const actionSchema = z.object({
  kind: z.enum(["apply_online", "check_eligibility", "visa_centre", "sponsor", "embassy", "requirements", "submission"]),
  label: z.string().trim().min(3).max(120).refine((l) => !/^apply now$/i.test(l), "Use a label that names the real channel, not 'Apply now'."),
  url: z.string().trim().url(),
});

function sendErr(res: any, e: any) {
  if (e instanceof HttpError) return res.status(e.status).json({ message: e.message });
  if (e instanceof z.ZodError) return res.status(400).json({ message: e.errors.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ") });
  console.error("[visit-visas]", e?.message);
  return res.status(500).json({ message: "Something went wrong." });
}

// Public request rate limit: 5 per IP per hour (in-memory, per instance).
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (arr.length >= 5) { hits.set(ip, arr); return true; }
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return false;
}

async function reviewThresholdDays(): Promise<number> {
  try {
    const { rows } = await pool.query(`SELECT value FROM visit_visa_settings WHERE key = 'review_threshold_days'`);
    const n = Number(rows[0]?.value);
    return Number.isFinite(n) && n >= 1 && n <= 365 ? n : DEFAULT_REVIEW_THRESHOLD_DAYS;
  } catch { return DEFAULT_REVIEW_THRESHOLD_DAYS; }
}

// ─── Link check (never edits routes) ────────────────────────────────────────

let linkCheckRunning = false;
const LINK_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 WorkAbroadHub-LinkCheck/1.0";

async function probe(u: string): Promise<{ http: number | null; finalUrl: string | null }> {
  const go = async (method: "HEAD" | "GET") => {
    const r = await fetch(u, { method, redirect: "follow", signal: AbortSignal.timeout(15_000), headers: { "User-Agent": LINK_UA, Accept: "text/html,*/*;q=0.8" } });
    try { await r.body?.cancel(); } catch { /* ignore */ }
    return { http: r.status, finalUrl: r.url || u };
  };
  try {
    let x = await go("HEAD");
    if (x.http >= 400) x = await go("GET");
    return x;
  } catch { return { http: null, finalUrl: null }; }
}

export function routeUrls(r: any): { field: string; url: string }[] {
  const out: { field: string; url: string }[] = [];
  const add = (field: string, u: unknown) => { if (typeof u === "string" && isSafeHttpUrl(u) && !out.some((o) => o.url === u)) out.push({ field, url: u }); };
  add("application_url", r.application_url); add("requirements_url", r.requirements_url); add("appointment_url", r.appointment_url);
  for (const l of r.extra_links ?? []) add("extra_link", l?.url);
  for (const a of r.actions ?? []) add("action", a?.url);
  return out;
}

export async function runVisitVisaLinkCheck(actorId: string | null): Promise<{ checked: number; warnings: number }> {
  if (linkCheckRunning) return { checked: 0, warnings: 0 };
  linkCheckRunning = true;
  try {
    const { rows } = await pool.query(`SELECT id, application_url, requirements_url, appointment_url, extra_links, actions FROM visit_visa_routes WHERE status <> 'disabled'`);
    const jobs = rows.flatMap((r: any) => routeUrls(r).map((u) => ({ routeId: r.id, ...u })));
    let warnings = 0, i = 0;
    const worker = async () => {
      while (i < jobs.length) {
        const j = jobs[i++];
        const p = await probe(j.url);
        const c = classifyLinkCheck(j.url, p.http, p.finalUrl);
        if (c.warning) warnings++;
        await pool.query(
          `INSERT INTO visit_visa_link_checks (route_id, field, url, http_status, result, final_url, warning, checked_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [j.routeId, j.field, j.url, p.http, c.result, p.finalUrl, c.warning, actorId],
        );
      }
    };
    await Promise.all(Array.from({ length: 5 }, worker));
    return { checked: jobs.length, warnings };
  } finally {
    linkCheckRunning = false;
  }
}

// ─── Routes ─────────────────────────────────────────────────────────────────

export function registerVisitVisaRoutes(app: Express, isAuthenticated: RequestHandler, isAdmin: RequestHandler): void {
  // Seed on boot (idempotent; never overwrites admin edits).
  setTimeout(() => {
    ensureVisitVisaSeed()
      .then((r) => { if (r.inserted) console.log(`[visit-visas] seeded ${r.inserted} destination(s)`); })
      .catch((e) => console.warn("[visit-visas] seed skipped:", e?.message));
  }, 5_000);

  // ── Public ────────────────────────────────────────────────────────────────
  app.get("/api/visit-visas", async (_req, res) => {
    try {
      const destinations = await publicDirectory();
      res.set("Cache-Control", "public, max-age=60");
      res.json({ destinations, defaultProfile: DEFAULT_PROFILE });
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/visit-visas/packages", async (_req, res) => {
    try {
      const pk = await loadPackages();
      res.set("Cache-Control", "public, max-age=60");
      res.json(pk.filter((p) => p.onSale));
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/admin/visit-visas/packages", isAuthenticated, isAdmin, async (_req, res) => {
    try { res.json(await loadPackages(true)); } catch (e) { sendErr(res, e); }
  });

  // 2026-12-18: administrative record of the terms — published versions, which version
  // each package requires, and how many customers accepted each version. Accepted
  // records are never edited (stored once on the case at order time).
  app.get("/api/admin/visit-visas/terms", isAuthenticated, isAdmin, async (_req, res) => {
    try {
      const pk = await pool.query(`SELECT slug, terms_version FROM visit_visa_packages ORDER BY sort_order, slug`);
      const acc = await pool.query(
        `SELECT consent->>'termsVersion' AS version, COUNT(*)::int AS accepted, MIN(consent->>'acceptedAt') AS first_at, MAX(consent->>'acceptedAt') AS last_at
           FROM visit_visa_cases WHERE consent ? 'termsVersion' GROUP BY 1 ORDER BY 1`);
      const noConsent = await pool.query(`SELECT COUNT(*)::int AS n FROM visit_visa_cases WHERE NOT (consent ? 'termsVersion')`);
      res.json({
        current: TERMS_HISTORY[0], history: TERMS_HISTORY,
        packages: pk.rows.map((r: any) => ({ slug: r.slug, termsVersion: r.terms_version, published: isPublishedTermsVersionFn(r.terms_version), legal: LEGAL_FLAGS[r.slug] ?? null })),
        acceptances: acc.rows.map((r: any) => ({ version: r.version, accepted: r.accepted, firstAt: r.first_at, lastAt: r.last_at })),
        casesWithoutConsent: noConsent.rows[0]?.n ?? 0,
      });
    } catch (e) { sendErr(res, e); }
  });

  app.patch("/api/admin/visit-visas/packages/:slug", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        title: z.string().trim().min(3).max(120).optional(), summary: z.string().trim().min(10).max(600).optional(),
        inclusions: z.array(z.string().trim().min(3).max(240)).min(1).max(12).optional(), exclusions: z.array(z.string().trim().min(3).max(240)).min(1).max(12).optional(),
        regulatedNote: z.string().trim().max(600).nullable().optional(), turnaround: z.string().trim().max(120).nullable().optional(),
        termsVersion: z.string().trim().regex(/^[a-z0-9-]{6,60}$/).optional(), sortOrder: z.number().int().min(0).max(1000).optional(),
        active: z.boolean().optional(), price: z.number().int().min(1).max(1_000_000).optional(), reason: reasonField,
      }).parse(req.body);
      const slug = req.params.slug;
      // Only a PUBLISHED terms version can be required, so customers always accept the text they can read.
      if (b.termsVersion !== undefined && !isPublishedTermsVersionFn(b.termsVersion)) {
        throw new HttpError(400, "That terms version isn't published. Publish the new terms text first, then switch packages to it.");
      }
      const out = await tx(async (client) => {
        const old = await client.query(`SELECT * FROM visit_visa_packages WHERE slug = $1 FOR UPDATE`, [slug]);
        if (!old.rows[0]) throw new HttpError(404, "Package not found.");
        const map: Record<string, string> = { title: "title", summary: "summary", inclusions: "inclusions", exclusions: "exclusions", regulatedNote: "regulated_note", turnaround: "turnaround", termsVersion: "terms_version", sortOrder: "sort_order", active: "active" };
        const cols = Object.entries(b).filter(([k, v]) => k in map && v !== undefined);
        if (cols.length) {
          const sets = cols.map(([k], i) => `${map[k]} = $${i + 2}${k === "inclusions" || k === "exclusions" ? "::jsonb" : ""}`).join(", ");
          await client.query(`UPDATE visit_visa_packages SET ${sets}, updated_by = $${cols.length + 2}, updated_at = now() WHERE slug = $1`,
            [slug, ...cols.map(([k, v]) => (k === "inclusions" || k === "exclusions" ? JSON.stringify(v) : v)), actorOf(req).email ?? actorOf(req).id]);
        }
        let oldPrice: number | null = null;
        if (b.price !== undefined) {
          const sp = await client.query(`SELECT price FROM services WHERE slug = $1 OR code = $1 LIMIT 1 FOR UPDATE`, [slug]);
          if (!sp.rows[0]) throw new HttpError(404, "No services row for this package — it isn't on sale.");
          oldPrice = Number(sp.rows[0].price);
          await client.query(`UPDATE services SET price = $2 WHERE slug = $1 OR code = $1`, [slug, b.price]);
        }
        const { reason, ...newVals } = b;
        await audit(client, req, "package", slug, "update", { ...old.rows[0], price: oldPrice }, newVals, reason);
        return (await client.query(`SELECT * FROM visit_visa_packages WHERE slug = $1`, [slug])).rows[0];
      });
      res.json(out);
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/visit-visas/kit-check", async (req, res) => {
    const d = await checkVisitVisaKit(String(req.query.country ?? ""));
    res.json(d);
  });

  app.get("/api/visit-visas/:slug", async (req, res) => {
    try {
      const slug = String(req.params.slug).toLowerCase();
      const dest = (await publicDirectory()).find((d) => d.slug === slug);
      if (!dest) return res.status(404).json({ message: "Destination not found." });
      let rules: VVServiceRule[] | null = null;
      try { rules = await loadServiceRules(); } catch { /* fail closed below */ }
      const ruleFor = (t: ServiceType) => rules?.find((r) => r.destinationCode === dest.code && r.serviceType === t) ?? null;
      let pkgs: PackageRow[] = [];
      try { pkgs = await loadPackages(); } catch { /* table not migrated yet */ }
      const offer = async (slug: PaidVisitVisaSlug) => {
        const g = rules ? canCheckout(ruleFor(SLUG_TO_SERVICE_TYPE[slug])) : paidServiceDecision(SLUG_TO_SERVICE_TYPE[slug], dest.name, null);
        const pkg = pkgs.find((p) => p.slug === slug) ?? null;
        if (!g.allowed) return { allowed: false, price: null, reason: g.reason, package: pkg };
        if (pkgs.length && !pkg) return { allowed: false, price: null, reason: "This package is not offered right now.", package: null };
        const price = await servicePrice(slug);
        return price ? { allowed: true, price, currency: "KES", reason: "", package: pkg } : { allowed: false, price: null, reason: "Paid help is not on sale right now.", package: pkg };
      };
      const [kit, dfy, assessment, review] = await Promise.all([
        offer("visit_visa_kit"), offer("visit_visa_done_for_you"), offer("visit_visa_assessment"), offer("visit_visa_document_review"),
      ]);
      const cb = ruleFor("checklist_callback");
      res.set("Cache-Control", "public, max-age=60");
      res.json({
        destination: dest,
        services: {
          visitVisaKit: kit,
          doneForYou: dfy,
          assessment,
          documentReview: review,
          checklistCallback: { allowed: !cb || cb.mode !== "directory_only" },
        },
      });
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/visit-visas/requests", async (req: any, res) => {
    try {
      if (rateLimited(String(req.ip ?? "unknown"))) return res.status(429).json({ message: "Too many requests. Please try again in an hour." });
      const v = validateAssistanceRequest(req.body);
      if ("error" in v) return res.status(400).json({ message: v.error });
      const input = v.value;
      const { rows } = await pool.query(`SELECT id, name FROM visit_visa_destinations WHERE slug = $1 AND active`, [input.destinationSlug]);
      if (!rows[0]) return res.status(400).json({ message: "Choose a destination." });
      const reference = "VV-" + crypto.randomBytes(4).toString("hex").toUpperCase();
      const userId = String(req.user?.claims?.sub ?? req.user?.id ?? "") || null;
      await pool.query(
        `INSERT INTO visit_visa_assistance_requests (reference, user_id, nationality, passport_type, residence_country, destination_id, purpose,
           support_type, contact_name, contact_phone, contact_email, preferred_channel, message, consent_contact, consent_text, consented_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true,$14,now())`,
        [reference, userId, input.profile.nationality, input.profile.passportType, input.profile.residence, rows[0].id, input.purpose,
         input.supportType, input.contactName, input.contactPhone, input.contactEmail, input.preferredChannel, input.message, REQUEST_CONSENT_TEXT],
      );
      console.log(`[visit-visas] help request ${reference} for ${input.destinationSlug}`); // no personal data
      res.status(201).json({ ok: true, reference });
    } catch (e) { sendErr(res, e); }
  });

  // ── Admin ─────────────────────────────────────────────────────────────────

  app.get("/api/admin/visit-visas", isAuthenticated, isAdmin, async (_req, res) => {
    try {
      const threshold = await reviewThresholdDays();
      const [destinations, rules, checks, requests] = await Promise.all([
        loadDirectory(true),
        pool.query(`SELECT s.*, d.country_code FROM visit_visa_service_rules s JOIN visit_visa_destinations d ON d.id = s.destination_id ORDER BY d.display_order, s.service_type`),
        pool.query(`SELECT DISTINCT ON (route_id, url) * FROM visit_visa_link_checks ORDER BY route_id, url, checked_at DESC`),
        pool.query(`SELECT status, COUNT(*)::int AS n FROM visit_visa_assistance_requests GROUP BY status`),
      ]);
      const now = new Date();
      const withFlags = destinations.map((d) => ({
        ...d,
        routes: d.routes.map((r) => ({
          ...r,
          overdue: isOverdue(r.lastVerifiedAt, threshold, now),
          linkWarnings: checks.rows.filter((c: any) => c.route_id === r.id && c.warning).map((c: any) => ({ url: c.url, result: c.result, warning: c.warning, finalUrl: c.final_url, checkedAt: iso(c.checked_at) })),
        })),
      }));
      res.json({
        thresholdDays: threshold,
        destinations: withFlags,
        serviceRules: rules.rows.map((s: any) => ({
          id: s.id, destinationId: s.destination_id, destinationCode: s.country_code, serviceType: s.service_type, mode: s.mode,
          legalBasis: s.legal_basis, sourceUrl: s.source_url, authorisedProvider: s.authorised_provider, approvedBy: s.approved_by,
          approvedAt: iso(s.approved_at), note: s.note, checkoutAllowed: canCheckout({ destinationCode: s.country_code, serviceType: s.service_type, mode: s.mode, authorisedProvider: s.authorised_provider, approvedBy: s.approved_by, approvedAt: iso(s.approved_at) }).allowed,
        })),
        linkChecks: checks.rows.map((c: any) => ({ routeId: c.route_id, field: c.field, url: c.url, httpStatus: c.http_status, result: c.result, finalUrl: c.final_url, warning: c.warning, checkedAt: iso(c.checked_at) })),
        linkCheckRunning,
        requestCounts: Object.fromEntries(requests.rows.map((r: any) => [r.status, r.n])),
      });
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/admin/visit-visas/destinations", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        code: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), name: z.string().trim().min(2).max(80),
        slug: z.string().trim().regex(/^[a-z0-9-]{2,80}$/), region: z.string().trim().min(2).max(60), flag: z.string().trim().max(16).default(""),
        isSchengen: z.boolean().default(false), displayOrder: z.number().int().min(0).max(1000).default(100),
        categoryName: z.string().trim().min(3).max(160), purposes: z.array(z.enum(PURPOSES.map((p) => p.value) as [string, ...string[]])).min(1),
        reason: reasonField,
      }).parse(req.body);
      const out = await tx(async (client) => {
        const d = await client.query(
          `INSERT INTO visit_visa_destinations (country_code, name, slug, region, flag, is_schengen, active, display_order) VALUES ($1,$2,$3,$4,$5,$6,true,$7) RETURNING *`,
          [b.code, b.name, b.slug, b.region, b.flag, b.isSchengen, b.displayOrder],
        );
        const c = await client.query(
          `INSERT INTO visit_visa_categories (destination_id, name, purposes, schengen_group) VALUES ($1,$2,$3,$4) RETURNING *`,
          [d.rows[0].id, b.categoryName, b.purposes, b.isSchengen ? "schengen_c" : null],
        );
        for (const t of ["visit_visa_kit", "done_for_you", "application_preparation", "representation", "checklist_callback"]) {
          await client.query(`INSERT INTO visit_visa_service_rules (destination_id, service_type, mode) VALUES ($1,$2,'directory_only')`, [d.rows[0].id, t]);
        }
        await audit(client, req, "destination", d.rows[0].id, "create", null, { destination: d.rows[0], category: c.rows[0] }, b.reason);
        return d.rows[0];
      });
      res.status(201).json(out);
    } catch (e: any) {
      if (e?.code === "23505") return res.status(409).json({ message: "That country code or slug already exists." });
      sendErr(res, e);
    }
  });

  app.patch("/api/admin/visit-visas/destinations/:id", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        name: z.string().trim().min(2).max(80).optional(), region: z.string().trim().min(2).max(60).optional(), flag: z.string().trim().max(16).optional(),
        isSchengen: z.boolean().optional(), active: z.boolean().optional(), displayOrder: z.number().int().min(0).max(1000).optional(), reason: reasonField,
      }).parse(req.body);
      const map: Record<string, string> = { name: "name", region: "region", flag: "flag", isSchengen: "is_schengen", active: "active", displayOrder: "display_order" };
      const patch = Object.fromEntries(Object.entries(b).filter(([k, v]) => k in map && v !== undefined).map(([k, v]) => [map[k], v]));
      res.json(await auditedUpdate(req, "visit_visa_destinations", "destination", req.params.id, patch, b.reason));
    } catch (e) { sendErr(res, e); }
  });

  app.patch("/api/admin/visit-visas/categories/:id", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        name: z.string().trim().min(3).max(160).optional(), purposes: z.array(z.enum(PURPOSES.map((p) => p.value) as [string, ...string[]])).min(1).optional(),
        staySummary: z.string().trim().max(500).nullable().optional(), conditionsSummary: z.string().trim().max(2000).nullable().optional(),
        active: z.boolean().optional(), reason: reasonField,
      }).parse(req.body);
      const map: Record<string, string> = { name: "name", purposes: "purposes", staySummary: "stay_summary", conditionsSummary: "conditions_summary", active: "active" };
      const patch = Object.fromEntries(Object.entries(b).filter(([k, v]) => k in map && v !== undefined).map(([k, v]) => [map[k], v]));
      res.json(await auditedUpdate(req, "visit_visa_categories", "category", req.params.id, patch, b.reason));
    } catch (e) { sendErr(res, e); }
  });

  const routeFields = {
    nationality: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), passportType: z.enum(["ordinary", "diplomatic", "official", "service", "special", "other"]),
    residence: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/), routeType: z.string().trim().min(3).max(80),
    applicationUrl: url, requirementsUrl: url, appointmentUrl: url, extraLinks: z.array(linkSchema).max(12),
    applicantRoute: z.string().trim().min(10).max(4000), eligibilityNote: z.string().trim().max(4000).nullable(), extraCaveat: z.string().trim().max(2000).nullable(),
    sponsorNotes: z.string().trim().max(2000).nullable(), steps: z.array(z.string().trim().min(3).max(600)).max(12), actions: z.array(actionSchema).max(6),
    sourceUrls: z.array(z.string().trim().url()).max(20),
    facts: factsSchema.optional(),
  };
  const routeCol: Record<string, string> = {
    nationality: "nationality", passportType: "passport_type", residence: "residence_country", routeType: "route_type", applicationUrl: "application_url",
    requirementsUrl: "requirements_url", appointmentUrl: "appointment_url", extraLinks: "extra_links", applicantRoute: "applicant_route",
    eligibilityNote: "eligibility_note", extraCaveat: "extra_caveat", sponsorNotes: "sponsor_notes", steps: "steps", actions: "actions",
    sourceUrls: "source_urls", status: "status", lastVerifiedAt: "last_verified_at", verifiedBy: "verified_by", reviewNote: "review_note", facts: "facts",
  };

  app.post("/api/admin/visit-visas/routes", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({ destinationId: z.string().min(1), categoryId: z.string().min(1), ...routeFields, reason: reasonField }).parse(req.body);
      const out = await tx(async (client) => {
        const r = await client.query(
          `INSERT INTO visit_visa_routes (destination_id, category_id, nationality, passport_type, residence_country, route_type, application_url, requirements_url,
             appointment_url, extra_links, applicant_route, eligibility_note, extra_caveat, sponsor_notes, steps, actions, source_urls, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,'draft') RETURNING *`,
          [b.destinationId, b.categoryId, b.nationality, b.passportType, b.residence, b.routeType, b.applicationUrl, b.requirementsUrl, b.appointmentUrl,
           JSON.stringify(b.extraLinks), b.applicantRoute, b.eligibilityNote, b.extraCaveat, b.sponsorNotes, JSON.stringify(b.steps), JSON.stringify(b.actions), JSON.stringify(b.sourceUrls)],
        );
        await audit(client, req, "route", r.rows[0].id, "create", null, r.rows[0], b.reason);
        return r.rows[0];
      });
      res.status(201).json(mapRoute(out, true));
    } catch (e: any) {
      if (e?.code === "23505") return res.status(409).json({ message: "A route for this profile already exists." });
      sendErr(res, e);
    }
  });

  app.patch("/api/admin/visit-visas/routes/:id", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        ...Object.fromEntries(Object.entries(routeFields).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()])),
        status: z.enum(ROUTE_STATUSES).optional(),
        lastVerifiedAt: z.string().datetime({ offset: true }).nullable().optional(),
        verifiedBy: z.string().trim().max(200).nullable().optional(),
        reviewNote: z.string().trim().max(2000).nullable().optional(),
        reason: reasonField,
      }).parse(req.body) as Record<string, any>;
      const { rows } = await pool.query(`SELECT * FROM visit_visa_routes WHERE id = $1`, [req.params.id]);
      const cur = rows[0];
      if (!cur) return res.status(404).json({ message: "Not found." });
      // Verified / published needs a verification date, a verifier and at least one source.
      if (b.status === "verified" || b.status === "published") {
        const lv = b.lastVerifiedAt !== undefined ? b.lastVerifiedAt : cur.last_verified_at;
        const vb = b.verifiedBy !== undefined ? b.verifiedBy : cur.verified_by;
        const src = b.sourceUrls !== undefined ? b.sourceUrls : cur.source_urls;
        if (!lv || !vb || !Array.isArray(src) || src.length === 0) {
          return res.status(400).json({ message: "Set the verification date, who verified it and at least one official source URL before marking it verified or published." });
        }
      }
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(b)) if (k in routeCol && v !== undefined) patch[routeCol[k]] = v;
      if (b.status === "published" && cur.status !== "published") {
        patch.approved_by = actorOf(req).email ?? actorOf(req).id;
        patch.published_at = new Date().toISOString();
      }
      if (patch.facts) patch.facts = applyStaffReview(cur.facts ?? {}, patch.facts, actorOf(req).email ?? actorOf(req).id ?? "admin");
      const out = await auditedUpdate(req, "visit_visa_routes", "route", req.params.id, patch, b.reason);
      res.json(mapRoute(out, true));
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/admin/visit-visas/checklists", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        routeId: z.string().min(1), item: z.string().trim().min(2).max(300), requirement: z.enum(["required", "conditional"]),
        notes: z.string().trim().max(1000).nullable().default(null), sourceUrl: url.default(null), displayOrder: z.number().int().min(0).max(1000).default(100),
        reason: reasonField,
      }).parse(req.body);
      const out = await tx(async (client) => {
        const r = await client.query(
          `INSERT INTO visit_visa_checklists (route_id, item, requirement, notes, source_url, last_verified_at, display_order) VALUES ($1,$2,$3,$4,$5,now(),$6) RETURNING *`,
          [b.routeId, b.item, b.requirement, b.notes, b.sourceUrl, b.displayOrder],
        );
        await audit(client, req, "checklist", r.rows[0].id, "create", null, r.rows[0], b.reason);
        return r.rows[0];
      });
      res.status(201).json(mapChecklist(out));
    } catch (e) { sendErr(res, e); }
  });

  app.patch("/api/admin/visit-visas/checklists/:id", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        item: z.string().trim().min(2).max(300).optional(), requirement: z.enum(["required", "conditional"]).optional(),
        notes: z.string().trim().max(1000).nullable().optional(), sourceUrl: url.optional(), active: z.boolean().optional(),
        displayOrder: z.number().int().min(0).max(1000).optional(), markVerified: z.boolean().optional(), reason: reasonField,
      }).parse(req.body);
      const map: Record<string, string> = { item: "item", requirement: "requirement", notes: "notes", sourceUrl: "source_url", active: "active", displayOrder: "display_order" };
      const patch: Record<string, unknown> = Object.fromEntries(Object.entries(b).filter(([k, v]) => k in map && v !== undefined).map(([k, v]) => [map[k], v]));
      if (b.markVerified) patch.last_verified_at = new Date().toISOString();
      res.json(mapChecklist(await auditedUpdate(req, "visit_visa_checklists", "checklist", req.params.id, patch, b.reason)));
    } catch (e) { sendErr(res, e); }
  });

  app.patch("/api/admin/visit-visas/service-rules/:id", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        mode: z.enum(SERVICE_MODES).optional(), legalBasis: z.string().trim().max(2000).nullable().optional(), sourceUrl: url.optional(),
        authorisedProvider: z.string().trim().max(300).nullable().optional(), note: z.string().trim().max(2000).nullable().optional(), reason: reasonField,
      }).parse(req.body);
      const map: Record<string, string> = { mode: "mode", legalBasis: "legal_basis", sourceUrl: "source_url", authorisedProvider: "authorised_provider", note: "note" };
      const patch: Record<string, unknown> = Object.fromEntries(Object.entries(b).filter(([k, v]) => k in map && v !== undefined).map(([k, v]) => [map[k], v]));
      if (b.mode === "paid_support_approved") {
        if (!b.legalBasis && !(await pool.query(`SELECT legal_basis FROM visit_visa_service_rules WHERE id=$1`, [req.params.id])).rows[0]?.legal_basis) {
          return res.status(400).json({ message: "Record the legal basis / scope before approving a paid service." });
        }
        patch.approved_by = actorOf(req).email ?? actorOf(req).id;
        patch.approved_at = new Date().toISOString();
      } else if (b.mode) {
        patch.approved_by = null; patch.approved_at = null;
      }
      res.json(await auditedUpdate(req, "visit_visa_service_rules", "service_rule", req.params.id, patch, b.reason));
    } catch (e) { sendErr(res, e); }
  });

  app.patch("/api/admin/visit-visas/settings", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({ reviewThresholdDays: z.number().int().min(1).max(365), reason: reasonField }).parse(req.body);
      await tx(async (client) => {
        const old = await client.query(`SELECT value FROM visit_visa_settings WHERE key = 'review_threshold_days'`);
        await client.query(
          `INSERT INTO visit_visa_settings (key, value, updated_by, updated_at) VALUES ('review_threshold_days', $1::jsonb, $2, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [JSON.stringify(b.reviewThresholdDays), actorOf(req).email ?? actorOf(req).id],
        );
        await audit(client, req, "settings", "review_threshold_days", "update", old.rows[0]?.value ?? null, b.reviewThresholdDays, b.reason);
      });
      res.json({ ok: true, reviewThresholdDays: b.reviewThresholdDays });
    } catch (e) { sendErr(res, e); }
  });

  app.post("/api/admin/visit-visas/link-check", isAuthenticated, isAdmin, async (req: any, res) => {
    if (linkCheckRunning) return res.status(409).json({ started: false, message: "A link check is already running." });
    runVisitVisaLinkCheck(actorOf(req).id).catch((e) => console.error("[visit-visas] link check failed:", e?.message));
    res.status(202).json({ started: true, message: "Link check started. Results appear in a minute or two. Nothing is changed automatically." });
  });

  app.get("/api/admin/visit-visas/audit", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
      const entityId = req.query.entityId ? String(req.query.entityId) : null;
      const { rows } = await pool.query(
        `SELECT * FROM visit_visa_audit_log ${entityId ? "WHERE entity_id = $2" : ""} ORDER BY created_at DESC LIMIT $1`,
        entityId ? [limit, entityId] : [limit],
      );
      res.json(rows.map((r: any) => ({ id: r.id, entity: r.entity, entityId: r.entity_id, action: r.action, oldValue: r.old_value, newValue: r.new_value, actorId: r.actor_id, actorEmail: r.actor_email, reason: r.reason, createdAt: iso(r.created_at) })));
    } catch (e) { sendErr(res, e); }
  });

  app.get("/api/admin/visit-visas/requests", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const status = ["new", "contacted", "closed", "spam"].includes(String(req.query.status)) ? String(req.query.status) : null;
      const { rows } = await pool.query(
        `SELECT r.*, d.name AS destination_name FROM visit_visa_assistance_requests r JOIN visit_visa_destinations d ON d.id = r.destination_id
          ${status ? "WHERE r.status = $1" : ""} ORDER BY r.created_at DESC LIMIT 200`,
        status ? [status] : [],
      );
      res.set("Cache-Control", "no-store");
      res.json(rows.map((r: any) => ({
        id: r.id, reference: r.reference, destination: r.destination_name, purpose: r.purpose, supportType: r.support_type,
        profile: { nationality: r.nationality, passportType: r.passport_type, residence: r.residence_country },
        contactName: r.contact_name, contactPhone: r.contact_phone, contactEmail: r.contact_email, preferredChannel: r.preferred_channel,
        message: r.message, consentedAt: iso(r.consented_at), status: r.status, assignedTo: r.assigned_to, staffNote: r.staff_note, createdAt: iso(r.created_at),
      })));
    } catch (e) { sendErr(res, e); }
  });

  app.patch("/api/admin/visit-visas/requests/:id", isAuthenticated, isAdmin, async (req, res) => {
    try {
      const b = z.object({
        status: z.enum(["new", "contacted", "closed", "spam"]).optional(), assignedTo: z.string().trim().max(200).nullable().optional(),
        staffNote: z.string().trim().max(2000).nullable().optional(), reason: z.string().trim().max(500).default("Request handling"),
      }).parse(req.body);
      const map: Record<string, string> = { status: "status", assignedTo: "assigned_to", staffNote: "staff_note" };
      const patch = Object.fromEntries(Object.entries(b).filter(([k, v]) => k in map && v !== undefined).map(([k, v]) => [map[k], v]));
      const out = await auditedUpdate(req, "visit_visa_assistance_requests", "request", req.params.id, patch, b.reason);
      res.json({ id: out.id, status: out.status, assignedTo: out.assigned_to, staffNote: out.staff_note });
    } catch (e) { sendErr(res, e); }
  });
}

/** Exposed for tests. */
export const __test = { rateLimited, mapRoute, decideRoute };
