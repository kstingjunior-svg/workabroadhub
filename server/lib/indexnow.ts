// ─────────────────────────────────────────────────────────────────────────────
// IndexNow — tell Bing (and Yandex, Seznam, Naver) about our pages directly.
//
// 2026-12-07 (Tony: searching "workabroadhub.tech" in Microsoft Edge showed
// other sites, never ours). Google has us indexed, but Bing had ZERO pages —
// and Edge, Yahoo, DuckDuckGo and ChatGPT search all use Bing's index.
// IndexNow is the free, account-less way to push our URLs to Bing: we host a
// key file at /<key>.txt and POST the sitemap's URLs once after each deploy.
// The key is public by design (it only proves we own the host).
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs";
import path from "node:path";

export const INDEXNOW_KEY = "201d4adfc621fa786dd129d53df93bd6";
const HOST = "workabroadhub.tech";

/** Pull <loc> URLs for our host out of a sitemap. Pure — exported for tests. */
export function sitemapUrls(xml: string, host = HOST): string[] {
  const out = new Set<string>();
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    try {
      const u = new URL(m[1]);
      if (u.hostname === host) out.add(u.toString());
    } catch { /* skip malformed */ }
  }
  return [...out].slice(0, 10_000);
}

function readSitemap(): string | null {
  for (const p of [
    path.resolve(process.cwd(), "dist/public/sitemap.xml"),
    path.resolve(process.cwd(), "client/public/sitemap.xml"),
  ]) {
    try { return fs.readFileSync(p, "utf8"); } catch { /* try next */ }
  }
  return null;
}

export async function submitToIndexNow(): Promise<{ ok: boolean; status?: number; count: number }> {
  const xml = readSitemap();
  const urlList = xml ? sitemapUrls(xml) : [];
  if (!urlList.length) return { ok: false, count: 0 };
  try {
    const r = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host: HOST, key: INDEXNOW_KEY, keyLocation: `https://${HOST}/${INDEXNOW_KEY}.txt`, urlList }),
      signal: AbortSignal.timeout(20_000),
    });
    console.log(`[indexnow] submitted ${urlList.length} URLs → HTTP ${r.status}`);
    return { ok: r.status === 200 || r.status === 202, status: r.status, count: urlList.length };
  } catch (e: any) {
    console.warn("[indexnow] submit failed:", e?.message);
    return { ok: false, count: urlList.length };
  }
}

/** Once per deploy, a couple of minutes after start (so the key file is live). */
export function scheduleIndexNow(delayMs = 120_000): void {
  const t = setTimeout(() => { void submitToIndexNow(); }, delayMs);
  (t as any).unref?.();
}
