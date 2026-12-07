/**
 * @purpose Sign in as a member's routes outside the console (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5): the member's Allow and Stop link pages' one endpoint each (the token is the whole authority; reading a link changes nothing, only the page's submitted button acts), mounted ahead of the auth chain like the unsubscribe links and rate-limited, answering nothing about whether an account exists; and the viewing's own three requests: its state for the bar, the confirmation that takes it live, and Exit, which restores the operator.
 * @subsystem accounts-auth
 */
import express, { Router, type IRouter, type Request, type Response } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { BoundedMemoryStore, MAX_TRACKED_KEYS } from "../lib/globalRateLimitStore";
import { ipFromRequest } from "../lib/transientRenderLog";
import { isReadOnly, READ_ONLY_CODE, READ_ONLY_MESSAGE } from "../lib/readOnlyMode";
import { SESSION_COOKIE, SESSION_TTL } from "../lib/auth";
import {
  allowAccess, confirmViewing, exitViewing, readAllowLink, readStopLink, recordEnd, stopAccess, SupportRefusal,
  whyNotLive,
} from "../lib/supportViewing";
import { logger } from "../lib/logger";
import { credentialFromRequest } from "../middlewares/supportGate";

/** Requests a minute per address, and per token: a person presses a button a few times; a guesser stops here. */
export const SUPPORT_LINK_MAX_PER_MINUTE = 20;
export const SUPPORT_LINK_MAX_PER_TOKEN_PER_MINUTE = 10;

const UNAVAILABLE = { state: "unavailable" } as const;

function tokenOf(req: Request): string | null {
  const t = (req.body as { token?: unknown } | undefined)?.token;
  return typeof t === "string" && t.length > 0 && t.length <= 128 ? t : null;
}

/**
 * The Allow and Stop link pages' endpoints, mounted ahead of the cookie
 * parser, the CSRF and origin checks and the auth chain (app.ts): the token
 * is the authority, and a suspended member can still answer. `{ token }`
 * reads what the page shows; `{ token, approve: true }` or
 * `{ token, stop: true }` acts. Every token that speaks for nothing answers
 * the same `unavailable`.
 */
export function supportAccessLinkRouter(): Router {
  const router = express.Router();
  const limiter = (limit: number, keyGenerator: (req: Request) => string) => rateLimit({
    windowMs: 60_000, limit, store: new BoundedMemoryStore(MAX_TRACKED_KEYS), keyGenerator,
    standardHeaders: false, legacyHeaders: false,
    handler: (_req, res) => { res.status(429).json({ error: "rate_limited" }); },
  });
  const perAddress = limiter(SUPPORT_LINK_MAX_PER_MINUTE, (req) => ipKeyGenerator(ipFromRequest(req)));
  const perToken = limiter(SUPPORT_LINK_MAX_PER_TOKEN_PER_MINUTE, (req) => `s:${String(tokenOf(req) ?? "").slice(0, 64)}`);
  const json = express.json({ limit: "2kb" });

  router.post("/support-access/allow", perAddress, json, perToken, async (req: Request, res: Response) => {
    const token = tokenOf(req);
    const approve = (req.body as { approve?: unknown } | undefined)?.approve === true;
    req.body = undefined;
    res.set("cache-control", "no-store");
    if (!token) { res.json(UNAVAILABLE); return; }
    try {
      if (!approve) { res.json(await readAllowLink(token)); return; }
      if (await isReadOnly()) { res.status(503).json({ error: READ_ONLY_MESSAGE, code: READ_ONLY_CODE }); return; }
      const done = await allowAccess(token);
      if (!done) { res.json(await readAllowLink(token)); return; }
      res.json({ state: "allowed", accessExpiresAt: done.accessExpiresAt.toISOString() });
    } catch (err) {
      logger.error({ err }, "[support] allow link failed");
      res.status(500).json({ error: "Something went wrong. Try again." });
    }
  });

  // Stop works whatever the site's state: ending access is never paused.
  router.post("/support-access/stop", perAddress, json, perToken, async (req: Request, res: Response) => {
    const token = tokenOf(req);
    const stop = (req.body as { stop?: unknown } | undefined)?.stop === true;
    req.body = undefined;
    res.set("cache-control", "no-store");
    if (!token) { res.json(UNAVAILABLE); return; }
    try {
      if (!stop) { res.json(await readStopLink(token)); return; }
      if (await stopAccess(token)) { res.json({ state: "stopped" }); return; }
      res.json(await readStopLink(token));
    } catch (err) {
      logger.error({ err }, "[support] stop link failed");
      res.status(500).json({ error: "Something went wrong. Try again." });
    }
  });

  return router;
}

// ── The viewing's own requests (in the main router, after authentication) ────

const router: IRouter = Router();

function refusal(res: Response, err: unknown, what: string): void {
  if (err instanceof SupportRefusal) { res.status(err.status).json({ error: err.message, code: err.code }); return; }
  logger.error({ err }, `[support] ${what} failed`);
  res.status(500).json({ error: "Something went wrong. Try again." });
}

async function memberName(id: string): Promise<{ name: string; handle: string | null }> {
  const [m] = await db.select({ displayName: usersTable.displayName, firstName: usersTable.firstName, email: usersTable.email, handle: usersTable.handle })
    .from(usersTable).where(eq(usersTable.id, id));
  return { name: m?.displayName ?? m?.firstName ?? m?.email ?? "this member", handle: m?.handle ?? null };
}

/**
 * The viewing's state, read from the server on every page for the bar (rule
 * 8): live with its end, or ended with how. A viewing whose end nobody wrote
 * yet (its 30 minutes passed) is written ended here.
 */
router.get("/support-viewing", async (req: Request, res: Response) => {
  const v = req.supportViewing;
  res.set("cache-control", "no-store");
  if (!v) { res.status(401).json({ error: "Not viewing as a member.", code: "SUPPORT_VIEWING_INVALID" }); return; }
  try {
    const [why, member] = await Promise.all([whyNotLive(v), memberName(v.memberId)]);
    if (why && !v.endedAt && v.startedAt) await recordEnd(v, why);
    res.json({
      state: why ? "ended" : "live",
      member,
      endsAt: v.hardEndAt?.toISOString() ?? null,
      endReason: why,
      now: new Date().toISOString(),
    });
  } catch (err) { refusal(res, err, "viewing state"); }
});

/** The first request answered as the member: the viewing goes live and the operator's session is parked. */
router.post("/support-viewing/confirm", async (req: Request, res: Response) => {
  const raw = credentialFromRequest(req);
  if (!raw) { res.status(401).json({ error: "This viewing isn't valid.", code: "SUPPORT_VIEWING_INVALID" }); return; }
  try {
    const { hardEndAt, memberId } = await confirmViewing(raw);
    // The viewing is live once confirmViewing commits; a failure to read the
    // name for this answer must not turn that into a refusal (PR #1671 round 1).
    const member = await memberName(memberId).catch(() => ({ name: "this member", handle: null }));
    res.json({ state: "live", member, endsAt: hardEndAt.toISOString() });
  } catch (err) { refusal(res, err, "viewing confirm"); }
});

/**
 * Exit: ends the viewing and, while the operator's restoration exists,
 * signs them back in with a fresh session (cookie, and the Bearer token
 * when the page asks for one because that is how it signs in).
 */
router.post("/support-viewing/exit", async (req: Request, res: Response) => {
  const raw = credentialFromRequest(req);
  if (!raw) { res.status(401).json({ error: "This viewing isn't valid.", code: "SUPPORT_VIEWING_INVALID" }); return; }
  const wantsBearer = (req.body as { bearer?: unknown } | undefined)?.bearer === true;
  try {
    const { sid } = await exitViewing(raw);
    res.set("cache-control", "no-store");
    if (!sid) { res.json({ restored: false }); return; }
    res.cookie(SESSION_COOKIE, sid, { httpOnly: true, secure: true, sameSite: "none", path: "/", maxAge: SESSION_TTL });
    res.json({ restored: true, ...(wantsBearer ? { token: sid } : {}) });
  } catch (err) { refusal(res, err, "viewing exit"); }
});

export default router;
