/**
 * @purpose The member sheet's Account, Sign-in, Email and support, and Content and safety tabs and its History on Admin → Users (plan PLAN_ADMIN_USERS_SUPPORT.md, increments 3 and 4): each tab's read, the member's live pictures through an admin-authorized read, every paged list by name, and the sign-in and email tools — send a password-reset or verification email (the member flows' own emails; the console never sees a link), sign out everywhere, clear the sign-in throttle for their address, and switch an email choice off (never on). Every change records itself in History in its own transaction and answers with the member as stored.
 * @subsystem accounts-auth
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { MEMBER_LIST_PAGE, MEMBER_LISTS, readMemberAccount, readMemberEmail, readMemberSignIn } from "../lib/adminMemberSupport";
import { loadAdminMember } from "../lib/adminMemberView";
import { isContentKind, itemIsLiveFor, readMemberContent } from "../lib/adminMemberContent";
import { ObjectStorageService } from "../lib/objectStorage";
import { childSafetyRefusesPath } from "../lib/reports/preservation";
import { originalPaths } from "../lib/reports/targets";
import { queuePasswordResetEmail, sendVerificationEmail } from "../lib/accountEmails";
import { revokeUserSessions, type DbTransaction as Tx } from "../lib/auth";
import { isListTopic, readChoicesBackfilled, setChoice } from "../lib/emailChoices";
import { recordMemberAction } from "../lib/memberAudit";
import { pageParams } from "../lib/pageParams";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { clearSignInThrottle } from "../lib/signInThrottle";
import { logger } from "../lib/logger";
import { requestAccess, startViewing, SupportRefusal } from "../lib/supportViewing";
import { requireAdmin } from "./admin";
import { bounded, pageQuery, text, textId, userIdParams } from "../lib/adminInputBounds";
import { z } from "zod";
import { parseSizeParam } from "../lib/pictureCopies/sizes";
import { answerConditional, chooseRepresentation } from "../lib/pictureCopies/serve";

const router: IRouter = Router();

/** Sends and switches by one admin, a minute at a time: enough for any support case, not for a loop. */
const ADMIN_TOOL_RATE = { limit: 30, windowMs: 60_000 };

const NOT_FOUND = "No member has this id.";

/** A refusal said to the admin in words; nothing was changed. */
class Refusal extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

async function memberEmail(id: string): Promise<{ exists: boolean; email: string | null }> {
  const [row] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, id)).limit(1);
  return { exists: !!row, email: row?.email ?? null };
}

/** One tab read: 404 for no member, the tab's data otherwise. */
function tabRead(name: string, read: (id: string, email: string | null) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    const id = String(req.params["id"] ?? "");
    try {
      const member = await memberEmail(id);
      if (!member.exists) { res.status(404).json({ error: NOT_FOUND }); return; }
      res.setHeader("Cache-Control", "no-store");
      res.json(await read(id, member.email));
    } catch (err) {
      logger.error({ err, userId: id }, `[admin] member ${name} read failed`);
      res.status(500).json({ error: `Couldn't load ${name}.` });
    }
  };
}

router.get("/admin/users/:id/account", requireAdmin, bounded({ params: userIdParams }), tabRead("the account", (id) => readMemberAccount(id)));
router.get("/admin/users/:id/sign-in", requireAdmin, bounded({ params: userIdParams }), tabRead("sign-in", readMemberSignIn));
router.get("/admin/users/:id/email", requireAdmin, bounded({ params: userIdParams }), tabRead("email and support", readMemberEmail));
router.get("/admin/users/:id/content", requireAdmin, bounded({ params: userIdParams }), tabRead("content and safety", (id) => readMemberContent(id)));

const storage = new ObjectStorageService();

/**
 * One of the member's live pictures, uploads or Overhypes, read for the console
 * (plan, increment 4: "an image reaches the admin's browser only through an
 * admin-authorized read, never by loosening an object's access"). Served only
 * while the item is this member's and its state is live, decided by the same
 * expression the listing uses; quarantined, held, preserved and restricted
 * content is a 404, as is any file child safety governs.
 */
router.get("/admin/users/:id/content/image", requireAdmin, bounded({
  params: userIdParams,
  query: z.strictObject({ kind: text(40).optional(), key: text(1000).optional(), size: text(8).optional() }),
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const kind = String(req.query["kind"] ?? "");
  const key = String(req.query["key"] ?? "");
  res.setHeader("Cache-Control", "private, no-store");
  // A thumbnail asks for a screen-size copy (Issue #2017): validated before any read; the decision below is
  // the source's, unchanged, and only then is the copy chosen.
  const sized = parseSizeParam(req.query["size"]);
  if (!sized.ok) { res.status(400).json({ error: "Unknown size" }); return; }
  try {
    if (!isContentKind(kind) || key === "" || !(await itemIsLiveFor(id, kind, key))) { res.status(404).json({ error: "image_not_found" }); return; }
    for (const path of await originalPaths(kind, key)) {
      if (await childSafetyRefusesPath(path)) { res.status(404).json({ error: "image_not_found" }); return; }
      try {
        const source = await storage.getObjectEntityFile(path);
        // A copy arrives with its download prepared; a failure preparing it has already fallen back to the source.
        const representation = sized.size ? await chooseRepresentation(path, sized.size, 0) : null;
        if (representation && answerConditional(req, res, representation)) return;
        const response = representation?.kind === "copy" ? representation.download : await storage.downloadObject(source, 0);
        if (!response.ok) continue;
        res.setHeader("Content-Type", response.headers.get("content-type") || "image/png");
        if (response.body) await pipeline(Readable.fromWeb(response.body as never), res);
        else res.end();
        return;
      } catch (err) {
        if (res.headersSent) { res.destroy(); return; }
        logger.debug({ err, path }, "[admin] member picture candidate unreadable");
      }
    }
    res.status(404).json({ error: "image_not_found" });
  } catch (err) {
    logger.error({ err, userId: id }, "[admin] member picture read failed");
    if (!res.headersSent) res.status(500).json({ error: "Couldn't load the picture." });
  }
});

/** One page of a named list (MEMBER_LISTS: the Account, Sign-in, Email and support, and Content and safety lists, and History). */
router.get("/admin/users/:id/lists/:list", requireAdmin, bounded({
  params: z.strictObject({ id: textId, list: text(64) }),
  query: z.strictObject(pageQuery()),
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const reader = Object.hasOwn(MEMBER_LISTS, String(req.params["list"])) ? MEMBER_LISTS[String(req.params["list"])] : undefined;
  if (!reader) { res.status(404).json({ error: "No such list." }); return; }
  const { offset, limit } = pageParams(req.query, MEMBER_LIST_PAGE);
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json(await reader(id, offset, limit));
  } catch (err) {
    logger.error({ err, userId: id, list: req.params["list"] }, "[admin] member list read failed");
    res.status(500).json({ error: "Couldn't load more." });
  }
});

/**
 * One sign-in or email tool: the admin's rate limit, then `act` in one
 * transaction with the member's row locked, answering what to say. `act`
 * records the change through recordMemberAction in that transaction, or
 * throws a Refusal. The answer carries the member as stored now.
 */
async function runTool(req: Request, res: Response, name: string, act: (tx: Tx, member: typeof usersTable.$inferSelect, adminId: string) => Promise<string>) {
  const id = String(req.params["id"] ?? "");
  const adminId = req.user!.id;
  try {
    const limit = await checkSharedRateLimit({ endpoint: `admin.member.${name}`, userId: adminId }, ADMIN_TOOL_RATE);
    if (!limit.allowed) { res.status(429).json({ error: "Too many at once. Wait a minute and try again." }); return; }
    const message = await db.transaction(async (tx) => {
      const [member] = await tx.select().from(usersTable).where(eq(usersTable.id, id)).for("update");
      if (!member) throw new Refusal(NOT_FOUND, 404);
      return act(tx, member, adminId);
    });
    res.json({ message, user: await loadAdminMember(id) });
  } catch (err) {
    if (err instanceof Refusal) { res.status(err.status).json({ error: err.message }); return; }
    logger.error({ err, userId: id }, `[admin] member ${name} failed`);
    res.status(500).json({ error: "That didn't work. Nothing was changed." });
  }
}

/**
 * Queue the member flow's own password-reset email to the address on the
 * account. Refused while suspended: recovery is closed then, as at
 * forgot-password. An account with no password yet gets it too, as there.
 */
router.post("/admin/users/:id/send-password-reset", requireAdmin, bounded({ params: userIdParams }), (req, res) => runTool(req, res, "send-password-reset", async (tx, member, adminId) => {
  if (!member.email) throw new Refusal("They have no email address to send it to.");
  if (member.suspendedAt) throw new Refusal("They are suspended, and recovery is closed while an account is suspended. Unsuspend them first.");
  await queuePasswordResetEmail(tx, member.id, member.email);
  await recordMemberAction(tx, { memberId: member.id, actorId: adminId, action: "member_password_reset_sent", detail: { to: member.email, queued: true } });
  return `A password-reset email is queued to ${member.email}. Its link works for an hour.`;
}));

/**
 * Queue the member flow's own verification email: to a pending change of
 * address when there is one (it confirms the change), else to the address on
 * the account while it is unverified.
 */
router.post("/admin/users/:id/send-verification", requireAdmin, bounded({ params: userIdParams }), (req, res) => runTool(req, res, "send-verification", async (tx, member, adminId) => {
  const pending = member.pendingEmail ?? null;
  const to = pending ?? member.email;
  if (!to) throw new Refusal("They have no email address to send it to.");
  if (!pending && member.emailVerifiedAt) throw new Refusal("Their email is already verified.");
  const outcome = await sendVerificationEmail(member.id, to, pending ?? undefined, tx);
  if (outcome !== "sent") throw new Refusal(outcome === "verified" ? "Their email is already verified." : "Their email address just changed. Look at it again, then send.");
  await recordMemberAction(tx, { memberId: member.id, actorId: adminId, action: "member_verification_sent", detail: { to, pendingChange: pending !== null, queued: true } });
  return pending ? `A verification email is queued to ${to}, the new address they asked for. Its link works for 24 hours.` : `A verification email is queued to ${to}. Its link works for 24 hours.`;
}));

/** End every sign-in the member has, on every device. Not for the admin's own account: that would end this console. */
router.post("/admin/users/:id/sign-out-everywhere", requireAdmin, bounded({ params: userIdParams }), (req, res) => runTool(req, res, "sign-out-everywhere", async (tx, member, adminId) => {
  if (member.id === adminId) throw new Refusal("That's you. Sign yourself out from your own Profile instead.");
  const ended = await revokeUserSessions(tx, member.id);
  if (ended === 0) return "They had no live sign-ins. Nothing to end.";
  await recordMemberAction(tx, { memberId: member.id, actorId: adminId, action: "member_signed_out_everywhere", detail: { sessionsEnded: ended } });
  return `Signed out everywhere: ${ended} ${ended === 1 ? "sign-in" : "sign-ins"} ended.`;
}));

/** Remove the sign-in counter for the member's address, so they can try again now. Other limits are untouched. */
router.post("/admin/users/:id/clear-sign-in-throttle", requireAdmin, bounded({ params: userIdParams }), (req, res) => runTool(req, res, "clear-sign-in-throttle", async (tx, member, adminId) => {
  if (!member.email) throw new Refusal("They have no email address, so no sign-in is counted against one.");
  const attempts = await clearSignInThrottle(tx, member.email);
  if (attempts === 0) return "No sign-in attempts were being counted. Nothing to clear.";
  await recordMemberAction(tx, { memberId: member.id, actorId: adminId, action: "member_sign_in_throttle_cleared", detail: { attempts } });
  return `Cleared: ${attempts} counted ${attempts === 1 ? "attempt" : "attempts"} removed. They can sign in now.`;
}));

/**
 * Switch one of the member's email choices off. Never on: an opt-in is the
 * member's own act, so this route has no way to say "on".
 */
router.post("/admin/users/:id/email-choices/:topic/off", requireAdmin, bounded({ params: z.strictObject({ id: textId, topic: text(64) }) }), (req, res) => runTool(req, res, "email-choice-off", async (tx, member, adminId) => {
  const topic = String(req.params["topic"] ?? "");
  if (!isListTopic(topic)) throw new Refusal("No such email list.", 400);
  // A list with no row yet may be a sign-up answer not yet copied: read as the member's own screen does.
  if (!(await readChoicesBackfilled(tx, member.id))[topic]) return "Already off.";
  const { changed } = await setChoice(tx, member.id, topic, false, "admin");
  if (!changed) return "Already off.";
  await recordMemberAction(tx, { memberId: member.id, actorId: adminId, action: "member_email_choice_off", detail: { topic, changes: { subscribed: { from: true, to: false } } } });
  return "Switched off.";
}));

// ── Sign in as a member (increment 5) ───────────────────────────────────────

/** An ask or a start: the admin's rate limit, then the step, answering in words or refusing. */
async function supportStep(req: Request, res: Response, name: string, step: (adminId: string, memberId: string) => Promise<Record<string, unknown>>) {
  const id = String(req.params["id"] ?? "");
  const adminId = req.user!.id;
  try {
    const limit = await checkSharedRateLimit({ endpoint: `admin.member.${name}`, userId: adminId }, ADMIN_TOOL_RATE);
    if (!limit.allowed) { res.status(429).json({ error: "Too many at once. Wait a minute and try again." }); return; }
    res.setHeader("Cache-Control", "no-store");
    res.json(await step(adminId, id));
  } catch (err) {
    if (err instanceof SupportRefusal) { res.status(err.status).json({ error: err.message }); return; }
    logger.error({ err, userId: id }, `[admin] member ${name} failed`);
    res.status(500).json({ error: "That didn't work. Nothing was changed." });
  }
}

/**
 * Ask the member's permission to view their account as them: they are
 * emailed a link whose page asks them to Allow. A newer ask replaces an older
 * unanswered one. The grant row is History's record of the ask.
 */
router.post("/admin/users/:id/support-access", requireAdmin, bounded({ params: userIdParams }), (req, res) => supportStep(req, res, "support-access", async (adminId, memberId) => {
  const { requestExpiresAt } = await requestAccess(adminId, memberId);
  return { message: `Asked. They've been emailed a link to allow it; the request stays open until ${requestExpiresAt.toUTCString()}.` };
}));

/**
 * Start a viewing under the admin's own live permission. Answers the support
 * credential once; the page holds it for itself and confirms with it, which
 * is when the viewing goes live and this admin session is parked.
 */
router.post("/admin/users/:id/viewings", requireAdmin, bounded({ params: userIdParams }), (req, res) => supportStep(req, res, "viewing-start", async (adminId, memberId) => {
  const sid = req.authSessionId;
  if (!sid) throw new SupportRefusal("Your own sign-in couldn't be read. Sign in again.", 401);
  const { credential } = await startViewing(adminId, sid, memberId);
  return { credential };
}));

export default router;
