/**
 * @purpose The support viewing's two checkpoints (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5, rules 1 and 2): `supportAllowListGate`, mounted where requests are first received, ahead of every route including those mounted before ordinary authentication, refuses any request presenting a support credential to a route off the allow-list of verified reads, whatever its method; `resolveSupportRequest`, called by the auth middleware in place of session lookup, resolves a presented credential as the member with no admin standing, or refuses it, never falling through to a cookie or Bearer beside it.
 * @subsystem accounts-auth
 */
import type { NextFunction, Request, Response } from "express";
import { apiPath, matcher, type RouteKey } from "./requireEligibleActor";
import { recordEnd, SUPPORT_VIEWING_HEADER, viewingByCredential, whyNotLive } from "../lib/supportViewing";
import { requestUserOf, loadRequestUserRow } from "../lib/authUser";
import { logger } from "../lib/logger";

/**
 * The verified read operations a support request is served, whatever their
 * method (rule 2). Each was checked to answer a real member's read without
 * writing anything about the member, under the conditional-write fixtures of
 * `supportViewing.test.ts` (rule 3); a route joins this list only
 * with that test passing for it. Matched as Express routes them
 * (case-insensitive, an optional trailing slash), relative to `/api`.
 */
export const SUPPORT_ALLOW_LIST: readonly RouteKey[] = [
  // Who the member is, and their account.
  "GET /auth/user",
  "GET /auth/sign-in-methods",
  "GET /auth/email-status",
  "GET /users/me",
  "GET /users/me/handle",
  "GET /users/me/deletion",
  "GET /users/me/legal-acceptance",
  "GET /users/me/email-choices",
  "GET /entitlements/version",
  // Their Library, pictures, credits and activity.
  "GET /users/me/ai-images",
  "GET /users/me/memes",
  "GET /users/me/uploads",
  "GET /users/me/liked",
  "GET /users/me/submissions",
  "GET /users/me/submissions/counts",
  "GET /users/me/recently-deleted",
  "GET /users/me/spend",
  "GET /member-pictures",
  "GET /member-pictures/typical-time",
  "GET /member-pictures/:attemptId",
  // The member's own AI pictures (their Overhypes and reference backgrounds),
  // fetched by the Library with the credential; an ownership-checked read
  // (PR #1671 round 2).
  "GET /memes/ai-user/image",
  "GET /me/credits",
  "GET /activity-feed",
  // Their membership and billing, as they see it.
  "GET /stripe/config",
  "GET /stripe/plans",
  "GET /stripe/membership",
  "GET /stripe/subscription",
  "GET /stripe/payment-history",
  "GET /stripe/access-revocation-notice",
  // The site as they see it, so the pages around their account render.
  "GET /config",
  "GET /config/public",
  "GET /facts",
  "GET /facts/opening-tab",
  "GET /facts/:factId",
  "GET /facts/:factId/comments",
  "GET /facts/:factId/memes",
  "GET /facts/:factId/related",
  "GET /hashtags",
  "GET /look-styles",
  "GET /memes/:slug",
  "GET /overhypes/:slug",
  "GET /creators/:handle",
  "GET /creators/:handle/:kind",
  "GET /search",
  "GET /fact-views/last-visit",
  // A lookup that reads by POST, keeping its own token requirement; the
  // counter-notice submission beside it is refused (rule 2).
  "POST /copyright/counter-notice/lookup",
];

/**
 * The two non-read exceptions (rule 2): the viewing's state for the bar, and
 * ending it. Confirming is the first request answered as the member, the
 * entry transition ("Confirmed before entering").
 */
export const SUPPORT_VIEWING_ROUTES: readonly RouteKey[] = [
  "GET /support-viewing",
  "POST /support-viewing/confirm",
  "POST /support-viewing/exit",
];

const isAllowListed = matcher(SUPPORT_ALLOW_LIST);
const isViewingRoute = matcher(SUPPORT_VIEWING_ROUTES);

/** True when the request presents a support credential: the header's presence is the marker (rule 1). */
export function presentsSupportCredential(req: Request): boolean {
  return req.headers[SUPPORT_VIEWING_HEADER] !== undefined;
}

/** True for a request served under a support viewing: the handler answers it without writing about the member (rule 3). */
export function isSupportRequest(req: Request): boolean {
  return req.supportViewing !== undefined || presentsSupportCredential(req);
}

function methodOf(req: Request): string {
  const m = req.method.toUpperCase();
  return m === "HEAD" ? "GET" : m;
}

export function supportAllowListGate(req: Request, res: Response, next: NextFunction): void {
  if (!presentsSupportCredential(req)) return next();
  const path = apiPath(req);
  const method = methodOf(req);
  if (path !== null && (isAllowListed(method, path) || isViewingRoute(method, path))) return next();
  res.status(403).json({ error: "Not available while viewing as a member.", code: "SUPPORT_VIEWING_NOT_ALLOWED" });
}

const INVALID = { code: "SUPPORT_VIEWING_INVALID", error: "This viewing isn't valid." } as const;
const ENDED = { code: "SUPPORT_VIEWING_ENDED", error: "This viewing has ended." } as const;

type Refusal = typeof INVALID | typeof ENDED;

/**
 * Marks a support request refused. The auth middleware writes no response
 * (it authenticates, nothing more); `refuseSupportRequest`, mounted right
 * after it in app.ts, answers 401. A refused request has no user either way,
 * so it is never the cookie's or Bearer's account.
 */
function refuse(req: Request, next: NextFunction, why: Refusal): void {
  req.supportRefusal = why;
  next();
}

/** Answers a support request the auth middleware refused (rule 1): 401, never served. */
export function refuseSupportRequest(req: Request, res: Response, next: NextFunction): void {
  if (req.supportRefusal) { res.status(401).json(req.supportRefusal); return; }
  next();
}

/** The presented support credential, or null when the header is absent, repeated or empty. */
export function credentialFromRequest(req: Request): string | null {
  const v = req.headers[SUPPORT_VIEWING_HEADER];
  return typeof v === "string" && v ? v : null;
}

/**
 * Resolves a support request (rule 1). Never reads the session cookie or a
 * Bearer token. The viewing's own routes receive `req.supportViewing` in any
 * state and decide for themselves; every other route requires it live.
 */
export async function resolveSupportRequest(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const presented = credentialFromRequest(req);
  if (!presented) return refuse(req, next, INVALID);
  const v = await viewingByCredential(presented);
  if (!v) return refuse(req, next, INVALID);
  req.supportViewing = v;
  const path = apiPath(req);
  if (path !== null && isViewingRoute(methodOf(req), path)) return next();
  const why = await whyNotLive(v);
  if (why) {
    // A viewing not yet confirmed is not ended by a stray request from the
    // page that is starting it; only its own confirmation decides it.
    if (!v.endedAt && v.startedAt) await recordEnd(v, why);
    return refuse(req, next, ENDED);
  }
  const row = await loadRequestUserRow(v.memberId);
  if (!row) {
    await recordEnd(v, "member_gone");
    return refuse(req, next, ENDED);
  }
  req.user = requestUserOf(row, { asSupport: true });
  logger.debug({ viewingId: v.id }, "[support] request served as the member");
  next();
}
