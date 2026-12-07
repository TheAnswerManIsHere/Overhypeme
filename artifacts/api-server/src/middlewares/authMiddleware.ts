/**
 * @purpose Resolves the session (Bearer token, then cookie), records the id of the session that authenticated as req.authSessionId, and rebuilds req.user from the active user row (lib/authUser.ts): effective tier, admin over all three grants with the view-as-user toggle applied to isAdmin only, eligibility to act (verified, onboarded, 18+ and the current Terms accepted) and the 18+ threshold derived from the row; a session that is expired or whose user is missing or inactive is deleted, and with none valid, the request proceeds unauthenticated. A request presenting a support credential is resolved by middlewares/supportGate.ts instead, and its cookie and Bearer are never read.
 * @subsystem accounts-auth
 */
import { type Request, type Response, type NextFunction } from "express";
import type { AuthUser } from "@workspace/api-zod";
import {
  clearSession,
  deleteSession,
  SESSION_COOKIE,
  getSession,
} from "../lib/auth";
import type { SessionData } from "../lib/auth";
import type { ViewingRow } from "../lib/supportViewing";
import { resolveSupportRequest, presentsSupportCredential } from "./supportGate";
import { requestUserOf, loadRequestUserRow } from "../lib/authUser";

declare global {
  namespace Express {
    interface User extends AuthUser {}

    interface Request {
      isAuthenticated(): this is AuthedRequest;

      user?: User | undefined;

      /**
       * The session id that produced `req.user` — the Bearer token or the
       * cookie, whichever the loop below accepted. Set only alongside
       * `req.user`. An operation meaning "this signed-in session" reads it,
       * never `getSessionId(req)`, which returns the Bearer header even when
       * that token is stale and the cookie is what authenticated.
       */
      authSessionId?: string | undefined;

      /** The session row's data as this request read it, set alongside `authSessionId`. */
      authSession?: SessionData | undefined;

      /**
       * The support viewing this request presented a credential for (plan
       * PLAN_ADMIN_USERS_SUPPORT.md, increment 5). Set by
       * `resolveSupportRequest`; such a request never has `authSessionId`.
       */
      supportViewing?: ViewingRow | undefined;

      /** Set when a presented support credential was refused; `refuseSupportRequest` answers it with 401. */
      supportRefusal?: { code: string; error: string } | undefined;
    }

    export interface AuthedRequest {
      user: User;
    }
  }
}

export interface AuthenticatedRequest extends Request {
  user: AuthUser;
}

// The 7-day session DB TTL is the only expiry that matters. If a session is
// expired, the user simply re-authenticates — there is no OIDC refresh-token
// dance for the social providers we use.
//
// On every authenticated request we re-fetch the user row by primary key and
// rebuild `req.user` from it, so downstream code never sees stale profile data
// (membershipTier, displayName, pronouns, isAdmin, etc.). The session blob's
// embedded `user` field is no longer trusted — we only read `user.id` from it
// to look up the canonical row in the database.
//
// This is intentionally the single source of truth for "who is the user on
// this request". Routes and downstream middlewares MUST read `req.user.*`
// instead of doing their own user lookups.
//
// Session resolution order: Bearer token → cookie.
// A stale Bearer token (e.g. expired dev-admin-login stored in localStorage)
// falls through to the cookie rather than blocking a valid new cookie session.
// Cookie-clearance only happens for cookie sessions — Bearer tokens live in
// client-side localStorage and cannot be evicted via Set-Cookie.
export async function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  req.isAuthenticated = function (this: Request) {
    return this.user != null;
  } as Request["isAuthenticated"];

  // A request presenting a support credential is a support request and
  // nothing else (increment 5, rule 1): it is the member or it is refused,
  // and the cookie or Bearer beside it is never read.
  if (presentsSupportCredential(req)) {
    await resolveSupportRequest(req, res, next);
    return;
  }

  const bearerSid = req.headers["authorization"]?.startsWith("Bearer ")
    ? req.headers["authorization"].slice(7)
    : undefined;
  const cookieSid = req.cookies?.[SESSION_COOKIE] as string | undefined;

  const candidates: Array<{ sid: string; isCookie: boolean }> = [];
  if (bearerSid) candidates.push({ sid: bearerSid, isCookie: false });
  if (cookieSid) candidates.push({ sid: cookieSid, isCookie: true });

  for (const { sid, isCookie } of candidates) {
    const session = await getSession(sid);
    if (!session?.user?.id) {
      // Stale/expired session: always delete the DB row for cleanup, but
      // only clear the cookie for cookie sessions — a stale Bearer token
      // (from localStorage) must not evict a valid concurrent cookie session.
      if (isCookie) {
        await clearSession(res, sid);
      } else {
        await deleteSession(sid);
      }
      continue;
    }

    const userId = session.user.id;

    const dbUser = await loadRequestUserRow(userId);

    if (!dbUser) {
      if (isCookie) {
        await clearSession(res, sid);
      } else {
        await deleteSession(sid);
      }
      continue;
    }

    req.user = requestUserOf(dbUser, { adminModeDisabled: !!session.adminModeDisabled });
    req.authSessionId = sid;
    req.authSession = session;

    next();
    return;
  }

  next();
}
