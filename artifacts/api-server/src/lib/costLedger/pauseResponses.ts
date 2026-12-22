/**
 * @purpose Say so when paid AI work is paused: a request that met the pause and is about to answer with a server error answers 503 with the pause's own message instead
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 4 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *What a pause does to each kind of caller*: "An admin action is refused with
 * the same message an admin can act on"; *Admin/User UX Impact*: the member's
 * message "wherever a paid action is refused"). Many routes catch a failure
 * and answer a generic 500 or 502, so the pause cannot rely on reaching the
 * error handler. Every request runs under a pause witness instead; when a
 * request that met the pause answers with a status of 500 or more, the answer
 * becomes a 503 carrying `AI_PAUSED` and words the reader can act on: the
 * reason and the Costs page for an admin, the member's message for anyone
 * else, whose words are their own account's when that is what was refused
 * (Issue #2071). A route that already answered the pause in its own shape (its code is
 * `AI_PAUSED`, `ai_paused` or an account's) is left as it is, and so is any answer below 500:
 * a request that met the pause and still succeeded, or refused for its own
 * reason, says what it would have said anyway.
 */
import type { NextFunction, Request, Response } from "express";
import { isAiAccountRefusal } from "@workspace/api-zod";
import { AI_PAUSED_CODE, adminPauseMessage, memberRefusalFor, runWithPauseWitness } from "./pause";

function answeredAlready(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const b = body as { code?: unknown; error?: unknown };
  return b.code === AI_PAUSED_CODE || b.error === "ai_paused" || isAiAccountRefusal(b.code) || isAiAccountRefusal(b.error);
}

function isAdminRequest(req: Request): boolean {
  return (req.user as { isAdmin?: unknown } | undefined)?.isAdmin === true || /\/admin(\/|$|\?)/.test(req.originalUrl);
}

export function aiPauseResponseMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    let witness: ReturnType<typeof runWithPauseWitness> | null = null;
    const json = res.json.bind(res);
    res.json = ((body?: unknown) => {
      if (witness?.met && res.statusCode >= 500 && !answeredAlready(body)) {
        const refusal = memberRefusalFor(witness.reason);
        const text = isAdminRequest(req) ? adminPauseMessage(witness.reason ?? "stop") : refusal.message;
        res.status(503);
        return json({ error: text, message: text, code: refusal.code });
      }
      return json(body);
    }) as Response["json"];
    witness = runWithPauseWitness(() => next());
  };
}
