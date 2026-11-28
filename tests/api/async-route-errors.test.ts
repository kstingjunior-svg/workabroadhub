// 2026-11-28 audit: a failing async handler must answer (500 via the error
// handler) instead of hanging until the gateway times out.
import { describe, it, expect } from "vitest";
import express from "express";
import http from "http";
import { installAsyncRouteErrors } from "../../server/lib/async-route-errors";

async function call(app: any, path: string, method = "GET") {
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as any).port;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 3000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, signal: ctl.signal });
    return { status: res.status, body: await res.text() };
  } finally { clearTimeout(t); server.close(); }
}

describe("async route errors", () => {
  const app = express();
  installAsyncRouteErrors(app);
  app.get("/boom", async () => { await Promise.resolve(); throw new Error("db down"); });
  app.post("/mw", async (_req, _res, next) => { next(); }, async () => { throw new Error("second fails"); });
  app.get("/ok", async (_req, res) => { res.json({ ok: true }); });
  app.get("/sync", () => { throw new Error("sync"); });
  const sub = express(); sub.get("/hi", (_req, res) => { res.send("sub"); });
  app.use("/sub", sub);
  app.set("x-test", 1);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ caught: err.message }));

  it("rejected async handler → 500 from the error handler (not a hang)", async () => {
    expect(await call(app, "/boom")).toEqual({ status: 500, body: JSON.stringify({ caught: "db down" }) });
  });
  it("works through middleware chains and sync throws", async () => {
    expect((await call(app, "/mw", "POST")).status).toBe(500);
    expect((await call(app, "/sync")).status).toBe(500);
  });
  it("normal handlers, sub-apps and settings are unaffected", async () => {
    expect(await call(app, "/ok")).toEqual({ status: 200, body: JSON.stringify({ ok: true }) });
    expect(await call(app, "/sub/hi")).toEqual({ status: 200, body: "sub" });
    expect(app.get("x-test")).toBe(1);
  });
});
