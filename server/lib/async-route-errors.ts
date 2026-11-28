/**
 * Express 4 does not catch errors thrown inside `async` handlers: the promise
 * rejects, nobody calls next(err), and the request HANGS until the 30 s gateway
 * timeout (seen live on /api/track: 54 × 502 in two days). The 2026-11-28 audit
 * found 69 such handlers. Instead of editing each, every route handler and
 * middleware registered on the app (and on express.Router()s) is wrapped so a
 * rejected promise goes to next(err) → the global error handler in index.ts,
 * which logs it with a reference and answers 500 JSON.
 *
 * Error-handling middleware (4 parameters) is left untouched — Express tells
 * them apart by function length.
 */
import express from "express";

const METHODS = ["get", "post", "put", "patch", "delete", "all", "use"] as const;
const WRAPPED = Symbol.for("wah.asyncWrapped");

function wrap(fn: any): any {
  if (typeof fn !== "function" || fn.length === 4 || fn[WRAPPED]) return fn;
  // Leave routers and sub-apps alone — Express recognises them by `.handle`
  // (sub-apps also need it for mount events / mountpath).
  if (typeof (fn as any).handle === "function") return fn;
  const wrapped = function (this: any, req: any, res: any, next: any) {
    try {
      const out = fn.call(this, req, res, next);
      if (out && typeof out.then === "function") {
        out.then(undefined, (err: any) => next(err ?? new Error("Async handler rejected")));
      }
      return out;
    } catch (err) {
      next(err);
    }
  };
  (wrapped as any)[WRAPPED] = true;
  return wrapped;
}

function wrapArgs(args: any[]): any[] {
  return args.map((a) => (Array.isArray(a) ? a.map(wrap) : wrap(a)));
}

function patch(target: any): void {
  for (const m of METHODS) {
    const orig = target[m];
    if (typeof orig !== "function" || orig[WRAPPED]) continue;
    const patched = function (this: any, ...args: any[]) {
      // app.get("setting") is the settings getter — not a route.
      if (m === "get" && args.length === 1 && typeof args[0] === "string") return orig.apply(this, args);
      return orig.apply(this, wrapArgs(args));
    };
    (patched as any)[WRAPPED] = true;
    target[m] = patched;
  }
}

/** Call once, right after `const app = express()`. */
export function installAsyncRouteErrors(app: any): void {
  patch(app);
  const origRouter = (express as any).Router;
  if (!origRouter[WRAPPED]) {
    const R = function (this: any, ...a: any[]) {
      const r = origRouter.apply(this, a);
      patch(r);
      return r;
    };
    (R as any)[WRAPPED] = true;
    Object.assign(R, origRouter);
    (express as any).Router = R;
  }
}

export const __test = { wrap };
