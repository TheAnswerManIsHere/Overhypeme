/**
 * @purpose Development only: keeps the browser's session cookie the same session as the dev admin shortcut's stored Bearer token. An /api/admin request answered as an administrator by its Bearer token, beside a session cookie that is missing or another session's, gets that session's cookie back, so the pictures and links the page loads next (which can send only the cookie) are answered as the same administrator.
 * @subsystem accounts-auth
 *
 * Why (2026-12-22): the shortcut signs a browser in twice over, by cookie and
 * by a Bearer token the page's fetch calls send. A member sign-in in the same
 * browser replaces the cookie alone. The admin pages went on working by token
 * while every picture on them was refused.
 *
 * Off wherever the shortcut is off (isDevAdminLoginEnabled), so never in
 * production. Ordinary sign-ins store no token. It grants nothing: the caller
 * already presented this very session. Limited to /api/admin so a page that is
 * signing somebody else in (the verify-email link) never has its new cookie
 * replaced by a request of its own. An embedded pane that drops the cookie is
 * not helped (Issue #1668).
 */
import type { NextFunction, Request, Response } from "express";
import { SESSION_COOKIE, SESSION_TTL } from "../lib/auth";
import { isDevAdminLoginEnabled } from "../lib/devAdminLogin";

/** Mounted on /api/admin, after authMiddleware. */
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
