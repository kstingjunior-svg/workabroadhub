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
// Compiled copy of shared/scam-wall.ts (same search/filter/paging code as the
// server) — lets staging preview the new Scam Wall API before production has it.
import { queryScamWall, scamWallStats, scamWallCountries, toCard } from "./scam-wall.mjs";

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
// Published reports via the live PUBLIC read endpoint (public fields only).
let previewCache = null;
async function previewRows() {
  if (previewCache && Date.now() - previewCache.at < 60000) return previewCache.rows;
  const all = [];
  for (let page = 1; page <= 40; page++) {
    const j = await upstreamGetJson(`/api/scam-reports?limit=50&page=${page}`);
    for (const r of j.reports || []) all.push({
      id: String(r.id), agencyName: r.agencyName || "", description: r.description || "",
      country: r.country ?? null, destinationCountry: r.destinationCountry ?? null, jobApplied: r.jobApplied ?? null,
      employerName: null, amountLost: r.amountLost == null ? null : Number(r.amountLost), currency: r.currency ?? null,
      incidentDate: r.incidentDate ?? null, createdAt: r.createdAt, viewsCount: Number(r.viewsCount) || 0,
      status: "approved", hasOpenDispute: false, evidenceCount: 0,
    });
    if (!j.pages || page >= j.pages) break;
  }
  previewCache = { at: Date.now(), rows: all };
  return all;
}
async function scamWallPreview(req, res, p) {
  try {
    const rows = await previewRows();
    if (p === "/api/scam-wall/reports") {
      const q = Object.fromEntries(new URL(req.url, "http://x").searchParams);
      return json(res, 200, { ok: true, ...queryScamWall(rows, q), stats: scamWallStats(rows), countries: scamWallCountries(rows), _staging: true });
    }
    const id = decodeURIComponent(p.slice("/api/scam-wall/reports/".length));
    const row = rows.find((r) => r.id === id);
    if (!row) return json(res, 404, { ok: false, message: "Report not found." });
    return json(res, 200, { ok: true, report: { ...toCard(row), description: row.description, jobApplied: row.jobApplied, employerName: row.employerName, evidenceCount: row.evidenceCount }, _staging: true });
  } catch (e) {
    return json(res, 502, { ok: false, message: "Staging preview could not read reports." });
  }
}

const server = http.createServer((req, res) => {
  const p = (req.url || "/").split("?")[0];
  if (p === "/__staging/health") { res.writeHead(200, { "content-type": "text/plain" }); return res.end("ok"); }
  if (req.method === "GET" && (p === "/api/scam-wall/reports" || p.startsWith("/api/scam-wall/reports/"))) return scamWallPreview(req, res, p);
  if (shouldProxy(p) && READ_ONLY && !["GET", "HEAD", "OPTIONS"].includes(req.method || "GET")) {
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
