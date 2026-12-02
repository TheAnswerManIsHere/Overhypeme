/**
 * @purpose The unsubscribe token endpoints (launch Phase 12, increment 1; plan *Unsubscribing without signing in*): the standalone /unsubscribe page reads and changes a member's list choices with the token its link carries, and a mail client's one-click button (RFC 8058) turns one topic off. The token is the whole authority, so these are mounted outside sessions, cookies, CSRF, the verified-actor gate and the read-only gate: a member held at a sign-in step, suspended, or reading during a pause can still stop email.
 * @subsystem accounts-auth
 */
import express, { type Request, type Response, type Router } from "express";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { db } from "@workspace/db";
import { BoundedMemoryStore, MAX_TRACKED_KEYS } from "../lib/globalRateLimitStore";
import { ipFromRequest } from "../lib/transientRenderLog";
import { isListTopic, readChoices, resolveMemberListToken, setChoice } from "../lib/emailChoices";
import { logger } from "../lib/logger";
import type { EmailListTopic } from "@workspace/db/schema";

/** Requests a minute, per address. Generous for a person; a ceiling for a guesser. */
export const UNSUBSCRIBE_MAX_PER_MINUTE = 30;
/** Requests a minute, per token: a person presses a switch a few times. */
export const UNSUBSCRIBE_MAX_PER_TOKEN_PER_MINUTE = 10;

/** The one answer to a token that speaks for no one, whatever the reason (plan: indistinguishable). */
const INVALID = { error: "invalid_link" } as const;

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
   * subscribed }` sets one (an unsubscribe, or its Undo). Answers the same
   * choices either way, so a repeat reads exactly like the first time.
   */
  router.post("/email/unsubscribe", perAddress, json, perToken, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { token?: unknown; topic?: unknown; subscribed?: unknown };
    const token = body.token;
    // The request logger writes the body when the response finishes.
    req.body = undefined;
    res.set("cache-control", "no-store");
    const change = body.topic !== undefined || body.subscribed !== undefined;
    if (change && (!isListTopic(body.topic) || typeof body.subscribed !== "boolean")) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    try {
      // The token's authority and what it does are one transaction, with the
      // member's row held FOR SHARE: an address change cannot land between
      // them (PR #1453 round 1).
      const choices = await db.transaction(async (tx) => {
        const member = await resolveMemberListToken(tx, token, true);
        if (!member) return null;
        if (change) await setChoice(tx, member.userId, body.topic as EmailListTopic, body.subscribed as boolean, "unsubscribe_link");
        return readChoices(tx, member.userId);
      });
      if (!choices) { res.status(404).json(INVALID); return; }
      res.json({ choices });
    } catch (err) {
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

  return router;
}
