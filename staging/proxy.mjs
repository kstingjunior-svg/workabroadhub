/**
 * WorkAbroad Hub — STAGING front door (redesign preview). 2026-12-07.
 *
 * Serves the frontend built from THIS branch (dist/public) and forwards every
 * backend request (/api, /socket.io, /ws, /audio, sitemap/robots) to the LIVE
 * backend at https://workabroadhub.tech. So staging shows real data and real
 * logins, but:
 *   • no second backend → no duplicate emails, WhatsApp, cron jobs or M-Pesa
 *     callbacks; payments/callbacks keep going to production as normal;
 *   • no secrets are needed here — this file has none.
 *
 * Requests are rewritten so the live backend accepts them (Host / Origin /
 * Referer = production) and the session cookie comes back host-only for the
 * staging domain. Search engines are told not to index staging.
 *
 * Zero dependencies (Node core only). Start: `node staging/proxy.mjs`.
 */
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// Compiled copy of shared/visit-visas.ts (esbuild) — the same seed + rules code
// the server uses — so staging can preview the Visit Visa module before
// production has its API. Rebuild after changing shared/visit-visas.ts:
//   npx esbuild shared/visit-visas.ts --bundle --platform=node --format=esm --outfile=staging/visit-visas.mjs
import { buildVisitVisaSeed, canCheckout, PAID_VISIT_VISA_SERVICES, FACTS, FACTS_SEED_VERSION, OFFICIAL_CHECKLISTS, classifyLinkCheck, seedOfficialLinks, effectiveLinkStatus, activeActionsOnly, DEFAULT_PACKAGES, VV_TERMS_VERSION } from "./visit-visas.mjs";

const UPSTREAM = new URL(process.env.UPSTREAM_ORIGIN || "https://workabroadhub.tech");
const PORT = Number(process.env.PORT || 10000);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist/public");
const PROXY_PREFIXES = ["/api/", "/api", "/socket.io/", "/ws/", "/audio/"];
const PROXY_EXACT = new Set(["/sitemap.xml"]);

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml", ".map": "application/json", ".mp3": "audio/mpeg", ".pdf": "application/pdf",
};

// Visible ribbon so nobody mistakes staging for the live site.
const RIBBON = `<div id="staging-ribbon" style="position:fixed;z-index:2147483647;left:50%;bottom:8px;transform:translateX(-50%);background:#0b1b33;color:#fff;font:600 12px/1 system-ui,sans-serif;padding:7px 12px;border-radius:999px;box-shadow:0 4px 14px rgba(0,0,0,.25);pointer-events:none;opacity:.92">STAGING · redesign preview · live data</div>`;
let indexHtml = null;
function getIndex() {
  if (!indexHtml) {
    indexHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8")
      .replace(/<meta name="robots"[^>]*>/gi, "")
      .replace("</head>", `<meta name="robots" content="noindex, nofollow" /></head>`)
      .replace("</body>", `${RIBBON}</body>`);
  }
  return indexHtml;
}

function shouldProxy(p) {
  return PROXY_EXACT.has(p) || PROXY_PREFIXES.some((x) => (x.endsWith("/") ? p.startsWith(x) : p === x));
}

function upstreamHeaders(req) {
  const h = { ...req.headers };
  h.host = UPSTREAM.host;
  if (h.origin) h.origin = UPSTREAM.origin;
  if (h.referer) {
    try { const r = new URL(h.referer); h.referer = UPSTREAM.origin + r.pathname + r.search; } catch { delete h.referer; }
  }
  delete h["x-forwarded-host"];
  h["x-forwarded-proto"] = "https";
  return h;
}

function fixSetCookie(v) {
  const arr = Array.isArray(v) ? v : [v];
  return arr.map((c) => c.replace(/;\s*Domain=[^;]*/gi, ""));
}

function proxyHttp(req, res) {
  const opts = {
    protocol: UPSTREAM.protocol, hostname: UPSTREAM.hostname, port: UPSTREAM.port || 443,
    method: req.method, path: req.url, headers: upstreamHeaders(req), servername: UPSTREAM.hostname,
  };
  const up = https.request(opts, (ur) => {
    const headers = { ...ur.headers };
    if (headers["set-cookie"]) headers["set-cookie"] = fixSetCookie(headers["set-cookie"]);
    if (headers.location) headers.location = String(headers.location).replace(UPSTREAM.origin, "");
    delete headers["strict-transport-security"];
    res.writeHead(ur.statusCode || 502, headers);
    ur.pipe(res);
  });
  up.on("error", (e) => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
    res.end(JSON.stringify({ message: "Staging could not reach the live backend", error: e.message }));
  });
  req.pipe(up);
}

function serveStatic(req, res) {
  const url = new URL(req.url, "http://x");
  let p = decodeURIComponent(url.pathname);
  if (p === "/robots.txt") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("User-agent: *\nDisallow: /\n"); }
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(400); return res.end(); }
  fs.stat(file, (err, st) => {
    if (!err && st.isFile() && !file.endsWith("index.html")) {
      const ext = path.extname(file).toLowerCase();
      const cache = p.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
      res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream", "cache-control": cache, "x-robots-tag": "noindex" });
      return fs.createReadStream(file).pipe(res);
    }
    if (path.extname(p) && p.startsWith("/assets/")) { res.writeHead(404); return res.end("Not found"); }
    // SPA fallback
    res.writeHead(200, { "content-type": MIME[".html"], "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" });
    res.end(getIndex());
  });
}

// ── 2026-12-15 Scam Wall redesign review: READ-ONLY staging ────────────────
// Tony: "Do not connect staging to production write operations." Every
// request that could change something on the live site (POST/PUT/PATCH/
// DELETE) is refused here; reading still works so the preview shows real data.
const READ_ONLY = process.env.STAGING_READ_ONLY !== "0";
function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" });
  res.end(JSON.stringify(body));
}
function upstreamGetJson(pathname) {
  return new Promise((resolve, reject) => {
    const r = https.request({ protocol: UPSTREAM.protocol, hostname: UPSTREAM.hostname, port: UPSTREAM.port || 443, method: "GET", path: pathname, headers: { host: UPSTREAM.host, accept: "application/json", "user-agent": "workabroadhub-staging" }, servername: UPSTREAM.hostname }, (up) => {
      let b = ""; up.setEncoding("utf8"); up.on("data", (c) => (b += c));
      up.on("end", () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    r.on("error", reject); r.setTimeout(15000, () => r.destroy(new Error("timeout"))); r.end();
  });
}
// ── 2026-12-17 Visit Visa preview (read-only, from the seed dataset) ───────
// Production doesn't have /api/visit-visas yet, so staging answers those GETs
// itself from shared/data/visit-visa-directory.json via the same seed code the
// server runs on first boot. Admin GETs are answered only for a signed-in
// admin (checked against the live /api/auth/user with the visitor's cookie).
const DATASET = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../shared/data/visit-visa-directory.json");
let vvCache = null;
function vvData() {
  if (vvCache) return vvCache;
  const ds = JSON.parse(fs.readFileSync(DATASET, "utf8"));
  const seed = buildVisitVisaSeed(ds);
  const rec = (code) => ds.destinations.find((x) => x.country_code === code) || {};
  const linksFor = (code) => seedOfficialLinks(code, rec(code), "2026-12-18").map((l) => ({ ...l, effective: effectiveLinkStatus(l, { thresholdDays: 30, broken: false }) }));
  const destinations = seed.map((d) => ({
    id: d.code, code: d.code, name: d.name, slug: d.slug, region: d.region, flag: d.flag, isSchengen: d.isSchengen, active: true, displayOrder: d.displayOrder,
    category: { id: d.code + "-c", name: d.category.name, purposes: d.category.purposes, staySummary: null, conditionsSummary: d.category.conditionsSummary, schengenGroup: d.category.schengenGroup },
    routes: [{
      id: d.code + "-r", categoryId: d.code + "-c", nationality: d.route.nationality, passportType: d.route.passportType, residence: d.route.residence,
      routeType: d.route.routeType, applicationUrl: d.route.applicationUrl, requirementsUrl: d.route.requirementsUrl, appointmentUrl: d.route.appointmentUrl,
      extraLinks: d.route.extraLinks, applicantRoute: d.route.applicantRoute, eligibilityNote: d.route.eligibilityNote, extraCaveat: d.route.extraCaveat,
      steps: d.route.steps, actions: activeActionsOnly(d.route.actions, linksFor(d.code)), status: "published", lastVerifiedAt: d.route.lastVerifiedAt, verifiedBy: null, sourceUrls: d.route.sourceUrls,
      checklist: [
        ...d.checklist.map((c, i) => ({ id: d.code + "-k" + i, item: c.item, requirement: c.requirement, notes: null, sourceUrl: c.sourceUrl, lastVerifiedAt: d.route.lastVerifiedAt })),
        ...(OFFICIAL_CHECKLISTS[d.code] || []).map((c, i) => ({ id: d.code + "-o" + i, item: c.item, requirement: c.requirement, notes: null, sourceUrl: c.sourceUrl, lastVerifiedAt: "2026-12-18T00:00:00+03:00" })),
      ],
      facts: { ...(FACTS[d.code] || {}), seedVersion: FACTS_SEED_VERSION, links: linksFor(d.code) },
    }],
  }));
  const rules = seed.flatMap((d) => d.serviceRules.map((s) => ({ id: d.code + "-" + s.serviceType, destinationId: d.code, destinationCode: d.code, serviceType: s.serviceType, mode: s.mode, legalBasis: s.legalBasis, sourceUrl: s.sourceUrl, authorisedProvider: null, approvedBy: s.approvedBy, approvedAt: s.approvedAt, note: s.note })));
  vvCache = { seed, destinations, rules };
  return vvCache;
}
const packagesPreview = () => DEFAULT_PACKAGES.map((p) => ({ ...p, price: PAID_VISIT_VISA_SERVICES[p.slug]?.price ?? null, currency: "KES", onSale: true }));
function upstreamUser(req) {
  return new Promise((resolve) => {
    const r = https.request({ protocol: UPSTREAM.protocol, hostname: UPSTREAM.hostname, port: UPSTREAM.port || 443, method: "GET", path: "/api/auth/user", headers: { host: UPSTREAM.host, accept: "application/json", cookie: req.headers.cookie || "", "user-agent": "workabroadhub-staging" }, servername: UPSTREAM.hostname }, (up) => {
      let b = ""; up.setEncoding("utf8"); up.on("data", (c) => (b += c));
      up.on("end", () => { try { resolve(up.statusCode === 200 ? JSON.parse(b) : null); } catch { resolve(null); } });
    });
    r.on("error", () => resolve(null)); r.setTimeout(10000, () => r.destroy()); r.end();
  });
}
// Staging-only official link check (read-only GET/HEAD to the official sites; no secrets, no writes).
let linkCheckCache = null;
async function stagingLinkCheck(res) {
  if (linkCheckCache && Date.now() - linkCheckCache.at < 10 * 60_000) return json(res, 200, linkCheckCache.body);
  const { seed } = vvData();
  const urls = new Set();
  for (const d of seed) { const r = d.route; [r.applicationUrl, r.requirementsUrl, r.appointmentUrl, ...r.extraLinks.map((l) => l.url), ...r.actions.map((a) => a.url), ...r.sourceUrls].forEach((u) => u && urls.add(u)); }
  for (const f of Object.values(FACTS)) [...(f.fees || []), f.kenyaRequirement, f.biometrics, f.visaCentre, f.appointment, f.maxStay].forEach((x) => x && x.sourceUrl && urls.add(x.sourceUrl));
  for (const l of Object.values(OFFICIAL_CHECKLISTS)) l.forEach((i) => urls.add(i.sourceUrl));
  const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 WorkAbroadHub-LinkCheck/1.0";
  const probe = async (u) => {
    const go = async (method) => { const r = await fetch(u, { method, redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "User-Agent": UA, Accept: "text/html,*/*;q=0.8" } }); try { await r.body?.cancel(); } catch {} return { http: r.status, finalUrl: r.url || u }; };
    try { let x = await go("HEAD"); if (x.http >= 400) x = await go("GET"); return x; } catch { return { http: null, finalUrl: null }; }
  };
  const list = [...urls].sort(); const results = []; let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (i < list.length) { const u = list[i++]; const p = await probe(u); const c = classifyLinkCheck(u, p.http, p.finalUrl); results.push({ url: u, http: p.http, result: c.result, warning: c.warning, finalUrl: p.finalUrl !== u ? p.finalUrl : undefined }); } }));
  results.sort((a, b) => (a.warning ? 0 : 1) - (b.warning ? 0 : 1) || a.url.localeCompare(b.url));
  const body = { checkedAt: new Date().toISOString(), total: results.length, warnings: results.filter((r) => r.warning).length, results };
  linkCheckCache = { at: Date.now(), body };
  return json(res, 200, body);
}

// Read-only demo case so the customer dashboard and admin queue can be reviewed on staging.
function demoCase(admin) {
  const now = new Date().toISOString();
  return {
    id: "staging-demo", reference: "VC-DEMO0001", serviceSlug: "visit_visa_document_review", serviceName: "Visit Visa Supporting-Document Review",
    destination: { name: "Germany", slug: "germany", flag: "🇩🇪" }, status: "in_review", purpose: "tourism", durationDays: 14,
    profile: { nationality: "KEN", passportType: "ordinary", residence: "KEN" },
    payment: { orderId: "demo-order", amount: 999, currency: "KES", status: "paid", state: "successful", method: "mpesa", paidAt: now, paid: true, ...(admin ? { providerRef: "DEMO-REF" } : {}) },
    consent: { termsVersion: VV_TERMS_VERSION, acceptedAt: now }, uploadConsentAt: null,
    guidanceReady: false, assignedTo: admin ? "Staff member" : undefined, answers: admin ? { schengenMain: "yes", refusedBefore: "no" } : undefined,
    createdAt: now, updatedAt: now, closedAt: null, filesPurgedAt: null, unreadMessages: 1,
    messages: [
      { id: "1", author: "system", body: "Your request is open. Once payment is confirmed, our team will start and post updates here.", createdAt: now, read: true },
      { id: "2", author: "staff", body: "STAGING DEMO — Thanks! Please upload your last 3 months of bank statements stamped by the bank.", createdAt: now, read: false },
    ],
    documents: [{ id: "d1", kind: "supporting", uploadedBy: "customer", label: "Passport data page (demo)", purpose: "identity", mimeType: "application/pdf", sizeBytes: 182000, createdAt: now }],
    _staging: true,
  };
}

async function visitVisaPreview(req, res, p) {
  try {
    const { destinations, rules } = vvData();
    if (p === "/api/visit-visas") return json(res, 200, { destinations, _staging: true });
    if (p === "/api/visit-visas/packages") return json(res, 200, packagesPreview());
    if (p === "/api/visit-visas/kit-check") return json(res, 200, { allowed: false, code: null, reason: "Paid help is not on sale right now." });
    if (p.startsWith("/api/visit-visas/")) {
      const slug = decodeURIComponent(p.slice("/api/visit-visas/".length));
      const destination = destinations.find((d) => d.slug === slug);
      if (!destination) return json(res, 404, { message: "Destination not found." });
      const offer = (type, slug) => {
        const g = canCheckout(rules.find((r) => r.destinationCode === destination.code && r.serviceType === type));
        const pkg = packagesPreview().find((x) => x.slug === slug) || null;
        return g.allowed ? { allowed: true, price: PAID_VISIT_VISA_SERVICES[slug].price, currency: "KES", reason: "", package: pkg } : { allowed: false, price: null, reason: g.reason, package: pkg };
      };
      return json(res, 200, { destination, services: {
        visitVisaKit: offer("visit_visa_kit", "visit_visa_kit"), doneForYou: offer("done_for_you", "visit_visa_done_for_you"),
        assessment: offer("document_assessment", "visit_visa_assessment"), documentReview: offer("document_review", "visit_visa_document_review"),
        checklistCallback: { allowed: true } }, _staging: true });
    }
    if (p === "/api/visit-visa-cases" || p.startsWith("/api/visit-visa-cases/")) {
      const cu = await upstreamUser(req);
      if (!cu) return json(res, 401, { message: "Unauthorized" });
      if (p === "/api/visit-visa-cases") return json(res, 200, [demoCase(false)]);
      if (p.endsWith("/link")) return json(res, 404, { message: "Staging demo has no real files." });
      return json(res, 200, demoCase(false));
    }
    // Admin preview
    const u = await upstreamUser(req);
    const isAdmin = !!u && (u.isAdminBypass === true || u.isAdmin === true || u.role === "ADMIN" || u.role === "SUPER_ADMIN");
    if (!u) return json(res, 401, { message: "Unauthorized" });
    if (!isAdmin) return json(res, 403, { message: "Admin access required" });
    if (p === "/api/admin/visit-visas") {
      const now = Date.now();
      return json(res, 200, {
        thresholdDays: 30,
        destinations: destinations.map((d) => ({ ...d, categories: [{ ...d.category, active: true }], routes: d.routes.map((r) => ({ ...r, verifiedBy: "WorkAbroadHub research dataset v1", reviewNote: "Imported from the research dataset.", approvedBy: "Seed import", datasetStatus: "seed", overdue: now - Date.parse(r.lastVerifiedAt) > 30 * 86400000, linkWarnings: [] })) })),
        serviceRules: rules.map((r) => ({ ...r, checkoutAllowed: canCheckout(r).allowed })),
        linkChecks: [], linkCheckRunning: false, requestCounts: {}, _staging: true,
      });
    }
    if (p === "/api/admin/visit-visas/packages") return json(res, 200, packagesPreview());
    if (p === "/api/admin/visit-visas/audit" || p === "/api/admin/visit-visas/requests") return json(res, 200, []);
    if (p === "/api/admin/visit-visa-cases/payments/summary") return json(res, 200, [{ service_slug: "visit_visa_document_review", cases: 1, paid: 1, kes: 999 }]);
    if (p === "/api/admin/visit-visa-cases") return json(res, 200, [{ ...demoCase(true), customer: { name: "Staging demo customer", email: "demo@example.com", phone: null } }]);
    if (p.startsWith("/api/admin/visit-visa-cases/")) return json(res, 200, demoCase(true));
    return json(res, 404, { message: "Not found." });
  } catch (e) {
    return json(res, 502, { message: "Staging preview could not build the visit visa data." });
  }
}

const server = http.createServer((req, res) => {
  const p = (req.url || "/").split("?")[0];
  if (p === "/__staging/health") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("ok"); }
  if (p === "/__staging/linkcheck" && req.method === "GET") return stagingLinkCheck(res);
  if (req.method === "GET" && (p === "/api/visit-visas" || p.startsWith("/api/visit-visas/") || p === "/api/admin/visit-visas" || p.startsWith("/api/admin/visit-visas/")
      || p === "/api/visit-visa-cases" || p.startsWith("/api/visit-visa-cases/") || p === "/api/admin/visit-visa-cases" || p.startsWith("/api/admin/visit-visa-cases/"))) return visitVisaPreview(req, res, p);
  // 2026-12-22: the JD-CV "Analyse this job" call stores nothing on the live
  // site (it only reads the advert + the typed details and returns an analysis),
  // so it may pass through for the review. Orders, payments and saves stay blocked.
  const READ_ONLY_SAFE_POSTS = new Set(["/api/write-from-scratch/analyze"]);
  if (shouldProxy(p) && READ_ONLY && !["GET", "HEAD", "OPTIONS"].includes(req.method || "GET") && !(req.method === "POST" && READ_ONLY_SAFE_POSTS.has(p))) {
    return json(res, 403, { ok: false, message: "This is the staging preview — it is read-only, so nothing was sent to the live site." });
  }
  if (shouldProxy(p)) return proxyHttp(req, res);
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
  return serveStatic(req, res);
});

// WebSockets (/ws/*, /socket.io/*) → tunnel to the live backend.
server.on("upgrade", (req, socket, head) => {
  const p = (req.url || "/").split("?")[0];
  if (!shouldProxy(p)) return socket.destroy();
  const up = tls.connect({ host: UPSTREAM.hostname, port: Number(UPSTREAM.port || 443), servername: UPSTREAM.hostname }, () => {
    const h = upstreamHeaders(req);
    let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (const [k, v] of Object.entries(h)) {
      if (v == null) continue;
      for (const vv of Array.isArray(v) ? v : [v]) raw += `${k}: ${vv}\r\n`;
    }
    up.write(raw + "\r\n");
    if (head && head.length) up.write(head);
    up.pipe(socket); socket.pipe(up);
  });
  const kill = () => { try { up.destroy(); } catch {} try { socket.destroy(); } catch {} };
  up.on("error", kill); socket.on("error", kill);
});

server.listen(PORT, () => console.log(`[staging] serving ${ROOT} on :${PORT}, backend → ${UPSTREAM.origin}`));
