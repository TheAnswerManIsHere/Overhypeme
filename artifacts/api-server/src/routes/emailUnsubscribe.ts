/**
 * @purpose The unsubscribe token endpoints (launch Phase 12, increment 1; plan *Unsubscribing without signing in*): the standalone /unsubscribe page reads and changes a member's list choices with the token its link carries, and a mail client's one-click button (RFC 8058) turns one topic off. The token is the whole authority, so these are mounted outside sessions, cookies, CSRF, the verified-actor gate and the read-only gate: a member held at a sign-in step, suspended, or reading during a pause can still stop email.
 * @subsystem accounts-auth
 */
import express, { type Request, type Response, type Router } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { db } from "@workspace/db";
import { BoundedMemoryStore, MAX_TRACKED_KEYS } from "../lib/globalRateLimitStore";
import { ipFromRequest } from "../lib/transientRenderLog";
import { ChoiceBlockedError, isListTopic, liftSuppression, readChoices, resolveInviteToken, resolveMemberListToken, setChoice, setChoices, suppressAddress, suppressionsFor, type ListChoices } from "../lib/emailChoices";
import { logger } from "../lib/logger";

/** Requests a minute, per address. Generous for a person; a ceiling for a guesser. */
export const UNSUBSCRIBE_MAX_PER_MINUTE = 30;
/** Requests a minute, per token: a person presses a switch a few times. */
export const UNSUBSCRIBE_MAX_PER_TOKEN_PER_MINUTE = 10;

/** The one answer to a token that speaks for no one, whatever the reason (plan: indistinguishable). */
const INVALID = { error: "invalid_link" } as const;

/**
 * A bulk assignment (`choices`): a plain object naming one or more list
 * topics, each with a boolean. Anything else is not one.
 */
function bulkAssignment(value: unknown): Partial<ListChoices> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) return null;
  const assignment: Partial<ListChoices> = {};
  for (const [topic, subscribed] of entries) {
    if (!isListTopic(topic) || typeof subscribed !== "boolean") return null;
    assignment[topic] = subscribed;
  }
  return assignment;
}

function tokenFrom(req: Request): unknown {
  const fromBody = (req.body as { token?: unknown } | undefined)?.token;
  return fromBody ?? req.query["token"];
}

/**
 * The router, mounted at `/api` before the cookie parser (its paths are
 * UNSUBSCRIBE_API_PATH in lib/emailLinks.ts, written literally so the
 * read-only gate's route inventory sees them). A fresh
 * limiter per call, so each app built in a test starts with an empty count.
 */
export function emailUnsubscribeRouter(): Router {
  const router = express.Router();

  const limiter = (limit: number, keyGenerator: (req: Request) => string) => rateLimit({
    windowMs: 60_000,
    limit,
    store: new BoundedMemoryStore(MAX_TRACKED_KEYS),
    keyGenerator,
    standardHeaders: false,
    legacyHeaders: false,
    handler: (_req, res) => { res.status(429).json({ error: "rate_limited" }); },
  });
  const perAddress = limiter(UNSUBSCRIBE_MAX_PER_MINUTE, (req) => ipKeyGenerator(ipFromRequest(req)));
  const perToken = limiter(UNSUBSCRIBE_MAX_PER_TOKEN_PER_MINUTE, (req) => `t:${String(tokenFrom(req) ?? "").slice(0, 64)}`);

  const json = express.json({ limit: "2kb" });
  // RFC 8058: the client POSTs `List-Unsubscribe=One-Click` as a form.
  const form = express.urlencoded({ extended: false, limit: "2kb" });

  /**
   * The page's one endpoint. `{ token }` reads the choices; `{ token, topic,
   * subscribed }` sets one (an unsubscribe, or its Oops); `{ token, choices }`
   * sets several in one transaction ("Unsubscribe from all" and its Oops) and
   * also answers `previous`, the state it replaced. Every success answers the
   * choices and the member's current address (David, 2026-12-02: the page
   * shows which address it acts for), so a repeat reads exactly like the
   * first time. A failure answers neither.
   */
  router.post("/email/unsubscribe", perAddress, json, perToken, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { token?: unknown; topic?: unknown; subscribed?: unknown; choices?: unknown };
    const token = body.token;
    // The request logger writes the body when the response finishes.
    req.body = undefined;
    res.set("cache-control", "no-store");
    // Exactly one of: a read, one choice, or a bulk assignment. The single
    // shape is the bulk one with one topic; only the bulk shape answers `previous`.
    const single = body.topic !== undefined || body.subscribed !== undefined;
    const bulk = body.choices !== undefined;
    let assignment: Partial<ListChoices> | null = null;
    if (bulk) assignment = single ? null : bulkAssignment(body.choices);
    else if (single) assignment = isListTopic(body.topic) && typeof body.subscribed === "boolean" ? { [body.topic]: body.subscribed } : null;
    if ((bulk || single) && !assignment) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    try {
      // The token's authority and what it does are one transaction, with the
      // member's row held FOR SHARE: an address change cannot land between
      // them (PR #1453 round 1).
      const answer = await db.transaction(async (tx) => {
        const member = await resolveMemberListToken(tx, token, true);
        if (!member) return null;
        const previous = assignment ? (await setChoices(tx, member.userId, assignment, "unsubscribe_link")).previous : undefined;
        const choices = await readChoices(tx, member.userId);
        return { choices, address: member.email, ...(bulk ? { previous } : {}) };
      });
      if (!answer) { res.status(404).json(INVALID); return; }
      res.json(answer);
    } catch (err) {
      // Turning a list email back on while a complaint or bounce stands for
      // the address (launch Phase 12, increment 4): refused, nothing changed.
      if (err instanceof ChoiceBlockedError) { res.status(409).json({ error: "blocked", reason: err.reason }); return; }
      logger.error({ err }, "[unsubscribe] request failed");
      res.status(500).json({ error: "try_again" });
    }
  });

  /**
   * The mail client's button (RFC 8058): turns the named topic off and answers
   * 200 with nothing, whether or not the token speaks for anyone. Never a GET:
   * scanners follow links.
   */
  router.post("/email/unsubscribe/one-click", perAddress, form, perToken, async (req: Request, res: Response) => {
    const token = req.query["token"];
    const topic = req.query["topic"];
    req.body = undefined;
    res.set("cache-control", "no-store");
    try {
      if (isListTopic(topic)) {
        await db.transaction(async (tx) => {
          const member = await resolveMemberListToken(tx, token, true);
          if (member) await setChoice(tx, member.userId, topic, false, "mail_client_one_click");
        });
      }
      res.status(200).end();
    } catch (err) {
      logger.error({ err }, "[unsubscribe] one-click request failed");
      res.status(500).end();
    }
  });

  /**
   * The /stop-invites page's one endpoint (launch Phase 12, increment 4): an
   * invite's token, issued for a bare address, reads whether invites to it are
   * blocked (`{ token }`) or sets it (`{ token, blocked }`). It answers the
   * address and the state; it never reads or changes any member's list
   * choices, even when the address belongs to a member.
   */
  router.post("/email/unsubscribe/invites", perAddress, json, perToken, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { token?: unknown; blocked?: unknown };
    req.body = undefined;
    res.set("cache-control", "no-store");
    if (body.blocked !== undefined && typeof body.blocked !== "boolean") {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    try {
      const answer = await db.transaction(async (tx) => {
        const address = await resolveInviteToken(tx, body.token);
        if (!address) return null;
        if (body.blocked === true) await suppressAddress(tx, address, "invite_block");
        else if (body.blocked === false) await liftSuppression(tx, address, "invite_block");
        const blocked = typeof body.blocked === "boolean" ? body.blocked : (await suppressionsFor(tx, address)).includes("invite_block");
        return { address, blocked };
      });
      if (!answer) { res.status(404).json(INVALID); return; }
      res.json(answer);
    } catch (err) {
      logger.error({ err }, "[unsubscribe] invite block request failed");
      res.status(500).json({ error: "try_again" });
    }
  });

  return router;
}
