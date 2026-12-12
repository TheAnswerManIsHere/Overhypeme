/**
 * @purpose The Seed invites API (launch Phase 13, increment 4; plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md): the admin's send, list, resend, revoke, admitting an account registered before the invite gate (issue #1828), and the dashboard tile's counts, and the public step a followed link takes.
 * @subsystem accounts-auth
 *
 *   GET  /admin/invites              — every invite, newest send first
 *   GET  /admin/invites/summary      — the dashboard's Seed tile
 *   POST /admin/invites              — { addresses }: one address or a pasted list, at most 50
 *   POST /admin/invites/admit        — { address }: admit an existing, uninvited account; sends nothing
 *   POST /admin/invites/:id/resend   — a new link and a new 30 days; the old link stops working
 *   POST /admin/invites/:id/revoke   — the link stops working at once
 *   POST /invite/open                — { token }: what a followed link shows; records the open and
 *                                      keeps the token for the sign-up, never consumes it
 *
 * Every admin write is requireAdmin and bounded; send and resend share a
 * per-admin limit, admit has its own, and every write is
 * logged with the admin and the action; the row itself keeps who last sent
 * and who revoked.
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { requireAdmin } from "./admin";
import { bounded, text } from "../lib/adminInputBounds";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { isReadOnly } from "../lib/readOnlyMode";
import { logger } from "../lib/logger";
import {
  SEED_INVITE_BATCH_MAX,
  admitExistingAccount,
  type AdmitOutcome,
  listSeedInvites,
  openSeedInvite,
  parseAddressList,
  resendSeedInvite,
  revokeSeedInvite,
  seedInviteSummary,
  sendSeedInvite,
  setInviteCookie,
  inviteTokenFrom,
  type SendResult,
} from "../lib/seedInvites";

const router: IRouter = Router();

/** Per admin: sends and resends together. Generous for a person, a stop for a runaway script. */
const ADMIN_SEND_RATE = { limit: 30, windowMs: 60 * 60 * 1000 };
/** A pasted list of 50 addresses with their separators fits well inside this. */
const ADDRESSES_MAX_CHARS = 20_000;

async function sendRateLimited(res: Response, adminId: string): Promise<boolean> {
  const r = await checkSharedRateLimit({ endpoint: "admin.invites.send", userId: adminId }, ADMIN_SEND_RATE);
  if (r.allowed) return false;
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil((r.resetAt - Date.now()) / 1000))));
  res.status(429).json({ error: "Too many invite sends this hour. Try again later.", code: "RATE_LIMITED" });
  return true;
}

function inviteId(req: Request, res: Response): number | null {
  const raw = req.params.id;
  const id = typeof raw === "string" && /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id) || id > 2_147_483_647) {
    res.status(400).json({ error: "Invalid invite id", code: "INVALID_ID" });
    return null;
  }
  return id;
}

router.get("/admin/invites", requireAdmin, bounded(), async (_req: Request, res: Response): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ invites: await listSeedInvites() });
});

router.get("/admin/invites/summary", requireAdmin, bounded(), async (_req: Request, res: Response): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  res.json(await seedInviteSummary());
});

router.post("/admin/invites", requireAdmin, bounded({
  body: z.strictObject({ addresses: text(ADDRESSES_MAX_CHARS).optional() }),
}), async (req: Request, res: Response): Promise<void> => {
  const adminId = req.user!.id;
  const raw = (req.body as { addresses?: unknown } | null)?.addresses;
  if (typeof raw !== "string" || raw.length > ADDRESSES_MAX_CHARS) {
    res.status(400).json({ error: "Give one address, or a list separated by commas or new lines.", code: "INVALID_ADDRESSES" });
    return;
  }
  const addresses = parseAddressList(raw);
  if (addresses.length === 0) {
    res.status(400).json({ error: "Give at least one address.", code: "NO_ADDRESSES" });
    return;
  }
  if (addresses.length > SEED_INVITE_BATCH_MAX) {
    res.status(400).json({ error: `At most ${SEED_INVITE_BATCH_MAX} addresses at a time; this list has ${addresses.length}.`, code: "TOO_MANY_ADDRESSES" });
    return;
  }
  if (await sendRateLimited(res, adminId)) return;
  // One at a time, so a list naming an address twice reads "already invited"
  // the second time, and one failure leaves the others' outcomes standing.
  const results: Array<SendResult | { address: string; outcome: "failed" }> = [];
  for (const address of addresses) {
    try {
      results.push(await sendSeedInvite(adminId, address));
    } catch (err) {
      logger.error({ err, adminId }, "[invites] an invite could not be sent");
      results.push({ address, outcome: "failed" });
    }
  }
  const sent = results.filter((r) => r.outcome === "sent").length;
  logger.info({ adminId, action: "invites.send", requested: addresses.length, sent }, "[invites] invites sent");
  res.json({ results });
});

/** Per admin: admissions, on their own counter so admitting never spends Send's allowance. */
const ADMIN_ADMIT_RATE = { limit: 30, windowMs: 60 * 60 * 1000 };
/** The longest address an admission takes (the address column's width). */
const ADMIT_ADDRESS_MAX = 320;

const ADMIT_REFUSALS: Record<Exclude<AdmitOutcome, "admitted">, { status: number; code: string; error: string }> = {
  invalid: { status: 400, code: "INVALID_ADDRESS", error: "Not a valid email address." },
  no_account: { status: 404, code: "NO_ACCOUNT", error: "No account uses this address. Send an invite instead." },
  ambiguous: { status: 409, code: "AMBIGUOUS_ADDRESS", error: "More than one account uses this address. Find the right one in Admin → Users." },
  admin: { status: 409, code: "ADMIN_ACCOUNT", error: "This is an admin account. It doesn't need an invite." },
  already_in: { status: 409, code: "ALREADY_INVITED", error: "This account already has an invite recorded." },
  leaving: { status: 409, code: "ACCOUNT_LEAVING", error: "This account is being deleted." },
};

/**
 * Admit an account registered before the invite gate (issue #1828): records a
 * joined invite naming it and a History row, and sends nothing.
 */
router.post("/admin/invites/admit", requireAdmin, bounded({
  body: z.strictObject({ address: text(ADMIT_ADDRESS_MAX) }),
}), async (req: Request, res: Response): Promise<void> => {
  const adminId = req.user!.id;
  const raw = (req.body as { address?: unknown } | null)?.address;
  if (typeof raw !== "string" || raw.trim() === "") {
    res.status(400).json({ error: "Give the account's email address.", code: "NO_ADDRESS" });
    return;
  }
  const limited = await checkSharedRateLimit({ endpoint: "admin.invites.admit", userId: adminId }, ADMIN_ADMIT_RATE);
  if (!limited.allowed) {
    res.setHeader("Retry-After", String(Math.max(1, Math.ceil((limited.resetAt - Date.now()) / 1000))));
    res.status(429).json({ error: "Too many admissions this hour. Try again later.", code: "RATE_LIMITED" });
    return;
  }
  const result = await admitExistingAccount(adminId, raw);
  if (result.outcome !== "admitted") {
    const r = ADMIT_REFUSALS[result.outcome];
    res.status(r.status).json({ error: r.error, code: r.code, outcome: result.outcome });
    return;
  }
  logger.info({ adminId, action: "invites.admit", inviteId: result.inviteId }, "[invites] existing account admitted");
  res.json({ admitted: true, inviteId: result.inviteId });
});

router.post("/admin/invites/:id/resend", requireAdmin, bounded({ params: z.strictObject({ id: text(20) }) }), async (req: Request, res: Response): Promise<void> => {
  const id = inviteId(req, res);
  if (id == null) return;
  const adminId = req.user!.id;
  if (await sendRateLimited(res, adminId)) return;
  const result = await resendSeedInvite(adminId, id);
  if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return; }
  logger.info({ adminId, action: "invites.resend", inviteId: id }, "[invites] invite resent");
  res.json({ resent: true });
});

router.post("/admin/invites/:id/revoke", requireAdmin, bounded({ params: z.strictObject({ id: text(20) }) }), async (req: Request, res: Response): Promise<void> => {
  const id = inviteId(req, res);
  if (id == null) return;
  const adminId = req.user!.id;
  const result = await revokeSeedInvite(adminId, id);
  if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return; }
  logger.info({ adminId, action: "invites.revoke", inviteId: id }, "[invites] invite revoked");
  res.json({ revoked: true });
});

/**
 * The invite page's first call. The token comes in the body, never the path,
 * so it stays out of request logs. Records the open (not in read-only mode)
 * and, for a working invite, keeps the token in this browser for the sign-up.
 * Says nothing about whom it was sent to.
 */
router.post("/invite/open", async (req: Request, res: Response): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const token = (req.body as { token?: unknown } | null)?.token;
  const state = await openSeedInvite(token, { record: !(await isReadOnly()) });
  if (state === "valid") setInviteCookie(res, token as string);
  res.json({ state });
});

/**
 * Whether this browser holds a working invite (launch Phase 18): the sign-up
 * page says joining is by invite when it does not. Read-only — it records no
 * open — and says nothing about the invite but that it works. The server's
 * admission decision is made at sign-up, never from this.
 */
router.get("/invite/held", async (req: Request, res: Response): Promise<void> => {
  res.setHeader("Cache-Control", "no-store");
  const state = await openSeedInvite(inviteTokenFrom(req), { record: false });
  res.json({ held: state === "valid" });
});

export default router;
