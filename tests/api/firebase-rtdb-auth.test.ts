/**
 * 2026-12-06 — Firebase RTDB server mirror.
 *  1. Every write (incl. multi-path PATCH and revenue transactions) sends the
 *     database secret — two paths used to omit it and always got 401.
 *  2. If Firebase rejects the secret, public feeds (e.g. signups) still get
 *     written unauthenticated instead of the whole mirror pausing for 6 h.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const calls: { url: string; method: string }[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.resetModules();
  process.env.VITE_FIREBASE_DATABASE_URL = "https://example-rtdb.test";
  process.env.FIREBASE_DATABASE_SECRET = "a".repeat(40);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("firebaseRtdb auth", () => {
  it("public write still lands when the secret is rejected", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      const authed = /[?&]auth=/.test(url);
      if (authed) return new Response('{"error":"Permission denied"}', { status: 401 });
      return new Response('{"name":"-abc"}', { status: 200 });
    }));
    const m = await import("../../server/services/firebaseRtdb");
    await m.fbPost("signups", { joined: Date.now() });
    expect(calls.length).toBe(2);
    expect(calls[0].url).toContain("auth=");
    expect(calls[1].url).not.toContain("auth=");
    expect(calls[1].url).toContain("/signups.json");
  }, 120_000);

  it("sends the secret on every write when it is accepted", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" });
      return new Response("null", { status: 200 });
    }));
    const m = await import("../../server/services/firebaseRtdb");
    await m.fbPut("users/u1/subscriptions", { plan: "pro" });
    await m.fbPost("signups", { joined: 1 });
    expect(calls.length).toBe(2);
    for (const c of calls) expect(c.url).toContain("auth=");
  }, 120_000);
});
