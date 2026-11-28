// 2026-11-29 audit: sign-in must issue a new session id (session fixation),
// keep the rest of the session, and never break sign-in if regenerate fails.
import { describe, it, expect } from "vitest";
import express from "express";
import session from "express-session";
import http from "http";


import { setSessionUserId } from "../../server/lib/session-login";

function makeApp(failRegenerate = false) {
  const app = express();
  app.use(session({ secret: "t", resave: false, saveUninitialized: true, cookie: { secure: false } }));
  if (failRegenerate) app.use((req: any, _res, next) => { req.session.regenerate = (cb: any) => cb(new Error("store down")); next(); });
  app.get("/pre", (req: any, res) => { req.session.csrfSecret = "abc"; req.session.redirect = "/country/qatar"; res.json({ sid: req.sessionID }); });
  app.post("/login", async (req: any, res) => { await setSessionUserId(req, "user-1"); res.json({ sid: req.sessionID }); });
  app.get("/me", (req: any, res) => res.json({ uid: req.session.customUserId ?? null, csrf: req.session.csrfSecret ?? null, redirect: req.session.redirect ?? null }));
  return app;
}

async function flow(app: any) {
  const server = http.createServer(app); await new Promise<void>((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  let cookie = "";
  const req = async (m: string, p: string) => {
    const r = await fetch(base + p, { method: m, headers: cookie ? { cookie } : {} });
    const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    return r.json();
  };
  try {
    const pre = await req("GET", "/pre");
    const login = await req("POST", "/login");
    const me = await req("GET", "/me");
    return { pre, login, me };
  } finally { server.close(); }
}

describe("session fixation", () => {
  it("issues a new session id at sign-in and keeps other session data", async () => {
    const { pre, login, me } = await flow(makeApp());
    expect(login.sid).not.toBe(pre.sid);
    expect(me).toEqual({ uid: "user-1", csrf: "abc", redirect: "/country/qatar" });
  });
  it("still signs the user in if regenerate fails", async () => {
    const { me } = await flow(makeApp(true));
    expect(me.uid).toBe("user-1");
  });
});
