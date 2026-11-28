import type { Request } from "express";

/** Signs the user into this session (all sign-in paths use this). */
export function setSessionUserId(req: Request, userId: string): Promise<void> {
  // 2026-11-29 audit (session fixation): issue a NEW session id at sign-in so a
  // session id planted before login can never become an authenticated one.
  // Everything else already in the session (CSRF secret, redirect target,
  // referral code…) is carried across. If regenerate is unavailable or fails,
  // fall back to the previous behaviour so sign-in never breaks.
  return new Promise((resolve) => {
    const finish = () => {
      (req.session as any).customUserId = userId;
      if (typeof req.session?.save === "function") req.session.save(() => resolve());
      else resolve();
    };
    const sess: any = req.session;
    if (!sess || typeof sess.regenerate !== "function") return finish();
    const carry: Record<string, unknown> = {};
    for (const k of Object.keys(sess)) if (k !== "cookie" && k !== "id") carry[k] = sess[k];
    sess.regenerate((err: any) => {
      if (err) {
        console.warn("[auth] session regenerate failed, keeping current session:", err?.message);
        return finish();
      }
      Object.assign(req.session as any, carry);
      finish();
    });
  });
}
