/**
 * @purpose Development only: keeps the browser's session cookie the same session as the dev admin shortcut's stored Bearer token. A request to an admin route, or to a read that hands out a member's own private pictures (DEV_ADMIN_COOKIE_PATHS), answered as an administrator by its Bearer token, beside a session cookie that is missing or another session's, gets that session's cookie back, so the pictures and links the page loads next (which can send only the cookie) are answered as the same administrator.
 * @subsystem accounts-auth
 *
 * Why (2026-12-22): the shortcut signs a browser in twice over, by cookie and
 * by a Bearer token the page's fetch calls send. A member sign-in in the same
 * browser replaces the cookie alone. The admin pages went on working by token
 * while every picture on them was refused.
 *
 * Off wherever the shortcut is off (isDevAdminLoginEnabled), so never in
 * production. Ordinary sign-ins store no token. It grants nothing: the caller
 * already presented this very session. Limited to the paths below, none of which
 * a page that is signing somebody else in (sign-in, the verify-email link)
 * reads, so its new cookie is never replaced by a request of its own. An embedded pane that drops the cookie is
 * not helped (Issue #1668).
 */
import type { NextFunction, Request, Response } from "express";
import { SESSION_COOKIE, SESSION_TTL } from "../lib/auth";
import { isDevAdminLoginEnabled } from "../lib/devAdminLogin";

/**
 * Where it is mounted: the admin API, and every member read whose answer names pictures only their owner may
 * fetch, so the cookie is right before the page asks for them (Issue #2078: the Facts page's own AI Image).
 * Never add a path that the sign-in or verify-email page reads.
 */
export const DEV_ADMIN_COOKIE_PATHS = [
  "/api/admin",
  "/api/facts/hero-pictures",
  "/api/member-pictures",
  "/api/overhypes",
  "/api/ai-images",
  "/api/users/me/ai-images",
  "/api/users/me/liked",
  "/api/users/me/overhypes",
  "/api/users/me/recently-deleted",
  "/api/users/me/uploads",
];

/** Mounted on DEV_ADMIN_COOKIE_PATHS, after authMiddleware. */
export function devAdminCookie(req: Request, res: Response, next: NextFunction): void {
  const sid = req.authSessionId;
  if (
    isDevAdminLoginEnabled() && sid && req.user?.isAdmin
    && req.headers["authorization"] === `Bearer ${sid}`
    && req.cookies?.[SESSION_COOKIE] !== sid
  ) {
    res.cookie(SESSION_COOKIE, sid, { httpOnly: true, secure: true, sameSite: "none", path: "/", maxAge: SESSION_TTL });
  }
  next();
}
