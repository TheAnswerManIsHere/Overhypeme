/**
 * @purpose The self-service account deletion routes (launch Phase 5, plan S14, David's answers 2 and 7): request deletion after re-authenticating — the password for an account that has one, a sign-in from the last ten minutes for a Google- or Apple-only account — read the pending request, and keep the account. The admin deletion panel reads every request in progress here, and an admin can keep an account on its owner's behalf. Every transition is the engine's (`lib/accountDeletion.ts`); these routes only authenticate, rate-limit and answer.
 * @subsystem accounts-auth
 */
import { Router, type IRouter, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

import { acceptAccountDeletion, adminPurgeNow, cancelAccountDeletion, listDeletionRequestsForAdmin, pendingDeletion, purgeNowBody } from "../lib/accountDeletion";
import { assertNotSelfDemotion, respondToGuardError } from "../lib/adminLockoutGuard";
import { logger } from "../lib/logger";
import { FRESH_SIGN_IN_MS, getSession } from "../lib/auth";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { requireAdmin } from "./admin";
import { z } from "zod";
import { bounded, userIdParams } from "../lib/adminInputBounds";
import { unspentPaidCredits } from "../lib/credits/reversals";

const router: IRouter = Router();

// How recent a provider sign-in must be to stand in for a password; its home is
// lib/auth.ts, shared with connecting a sign-in method (Issue #846).
export { FRESH_SIGN_IN_MS };

/** Per account: deleting and keeping are rare acts; a burst is a mistake or a script. */
const DELETION_RATE = { limit: 5, windowMs: 60 * 60 * 1000 };

async function rateLimited(req: Request, res: Response, endpoint: string): Promise<boolean> {
  const result = await checkSharedRateLimit({ endpoint, userId: req.user!.id }, DELETION_RATE);
  if (result.allowed) return false;
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))));
  res.status(429).json({ error: "Too many attempts. Please try again later." });
  return true;
}

// GET /users/me/deletion — the pending request, for the "Keep my account"
// screen, and how this account confirms a request (a password, or a fresh
// Google or Apple sign-in): the one read an under-age account's deletion
// journey needs, since it reads nothing else as itself (launch Phase 14).
router.get("/users/me/deletion", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const [pending, [signIn], unspentPaid] = await Promise.all([
    pendingDeletion(req.user.id),
    db
      .select({ passwordHash: usersTable.passwordHash, googleLinked: usersTable.googleLinked, appleLinked: usersTable.appleLinked })
      .from(usersTable)
      .where(eq(usersTable.id, req.user.id))
      .limit(1),
    // What deleting loses, shown before the member confirms (launch Phase 7, plan §5, Q8: 1).
    unspentPaidCredits(req.user.id, db),
  ]);
  const confirmWith = {
    hasPassword: !!signIn?.passwordHash,
    linkedProviders: [signIn?.googleLinked ? "google" : null, signIn?.appleLinked ? "apple" : null].filter((p): p is string => p != null),
  };
  res.setHeader("Cache-Control", "no-store");
  res.json(pending
    ? { pending: true, requestedAt: pending.requestedAt.toISOString(), purgeAfter: pending.purgeAfter.toISOString(), cancellable: pending.stage !== "purging", confirmWith, unspentPaidCredits: unspentPaid }
    : { pending: false, confirmWith, unspentPaidCredits: unspentPaid });
});

// POST /users/me/deletion — body { password? }. Schedules the account's
// deletion 14 days out; signs it out everywhere and hides its content now.
router.post("/users/me/deletion", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const userId = req.user.id;
  if (await rateLimited(req, res, "users.deletion.request")) return;

  const [user] = await db
    .select({ passwordHash: usersTable.passwordHash, googleLinked: usersTable.googleLinked, appleLinked: usersTable.appleLinked })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }

  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (user.passwordHash) {
    if (!password || !(await bcrypt.compare(password, user.passwordHash))) {
      res.status(401).json({ error: "That password is not right.", code: "REAUTH_FAILED" });
      return;
    }
  } else {
    // No password to ask for: a sign-in this recent is the proof.
    const session = req.authSessionId ? await getSession(req.authSessionId) : null;
    const signedInAt = session?.signedInAt ?? 0;
    if (Date.now() - signedInAt > FRESH_SIGN_IN_MS) {
      res.status(401).json({
        error: "Sign in again to confirm it's you, then delete your account.",
        memberMessage: "Sign in again to confirm it's you, then delete your account.",
        code: "REAUTH_REQUIRED",
        providers: [user.googleLinked ? "google" : null, user.appleLinked ? "apple" : null].filter(Boolean),
      });
      return;
    }
  }

  try {
    const outcome = await acceptAccountDeletion(userId, { requestedBy: "self" });
    if (outcome.status === "not_found") { res.status(401).json({ error: "Unauthorized" }); return; }
    res.json({ scheduled: true, purgeAfter: outcome.purgeAfter.toISOString(), alreadyPending: outcome.status === "already_pending" });
  } catch (err) {
    if (respondToGuardError(err, res)) return;
    throw err;
  }
});

// POST /users/me/deletion/cancel — "Keep my account": the one write a pending deletion allows.
router.post("/users/me/deletion/cancel", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (await rateLimited(req, res, "users.deletion.cancel")) return;
  const outcome = await cancelAccountDeletion(req.user.id);
  if (outcome === "cancelled") { res.json({ cancelled: true }); return; }
  if (outcome === "too_late") {
    res.status(409).json({ error: "This account is already being deleted and can no longer be kept.", code: "DELETION_IN_PROGRESS" });
    return;
  }
  res.status(404).json({ error: "This account has no deletion pending.", memberMessage: "This account has no deletion pending." });
});

// ── The admin deletion panel (plan, Admin/User UX Impact) ─────────────
// "Purge now" brings a pending request's date forward and runs the engine,
// keeping who asked (a member's own request keeps their contributions); on a
// purge that failed part-way it is also the retry. The user editor's
// permanent delete (`DELETE /admin/users/:id?hard=true`) is the admin's
// removal instead, and takes a member's request over.

// GET /admin/account-deletions — every request in progress, and every kept
// account whose billing clean-up is unfinished.
router.get("/admin/account-deletions", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  const rows = await listDeletionRequestsForAdmin();
  res.setHeader("Cache-Control", "no-store");
  res.json({ requests: rows });
});

// POST /admin/users/:id/deletion/purge-now — the panel's Purge now.
router.post("/admin/users/:id/deletion/purge-now", requireAdmin, bounded({ params: userIdParams }), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  try {
    assertNotSelfDemotion(req.user?.id, id);
    const outcome = await adminPurgeNow(id, { takeOver: false, actorId: req.user?.id ?? null });
    if (outcome.status === "not_found") { res.status(404).json({ error: "User not found" }); return; }
    res.json(purgeNowBody(outcome.stage));
  } catch (err) {
    if (respondToGuardError(err, res)) return;
    logger.error({ err, userId: id }, "[purge-now] engine stage failed; the worker retries it");
    const pending = await pendingDeletion(id).catch(() => null);
    res.status(500).json({ error: err instanceof Error ? err.message : "Deletion failed", stage: pending?.stage ?? "unknown" });
  }
});

// POST /admin/users/:id/deletion/cancel — keep the account on its owner's
// behalf (they are emailed, as when they keep it themselves).
router.post("/admin/users/:id/deletion/cancel", requireAdmin, bounded({ params: userIdParams }), async (req: Request, res: Response) => {
  const outcome = await cancelAccountDeletion(String(req.params["id"] ?? ""), { audit: { actorId: req.user?.id ?? null } });
  if (outcome === "cancelled") { res.json({ cancelled: true }); return; }
  if (outcome === "too_late") {
    res.status(409).json({ error: "This account is already being deleted and can no longer be kept.", code: "DELETION_IN_PROGRESS" });
    return;
  }
  res.status(404).json({ error: "This account has no deletion pending." });
});

export default router;
