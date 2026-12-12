/**
 * @purpose Handles and creator pages over HTTP (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): the availability check and suggestion the onboarding and profile fields call as a member types, a member's change and its allowance, an admin's reassignment, and the public creator page's data (`/creators/:handle`, never cached, so an item made private leaves it on the next load).
 * @subsystem accounts-auth
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { setNoStore } from "../lib/cacheHeaders";
import { requireVerifiedAccount } from "../lib/verifiedAccount";
import { claimHandle, handleAllowance, judgeHandle, reassignHandle, resolveHandle, suggestHandle } from "../lib/handles";
import { listCreatorFacts, listCreatorMemes, listCreatorOverhypes, loadCreatorHeader, parseCursor } from "../lib/creators";
import { buildFactSummaries } from "../lib/factSummaries";
import { parseFilterParam } from "../lib/textMatch";
import { requireAdmin } from "./admin";
import { z } from "zod";
import { bounded, userIdParams } from "../lib/adminInputBounds";

const router: IRouter = Router();

/** Checks and suggestions per member per ten minutes: plenty for typing, too few to enumerate taken names. */
const CHECK_LIMIT = { limit: 120, windowMs: 10 * 60 * 1000 };
/** Change attempts per member per hour, beyond the two changes per 14 days. */
const CHANGE_LIMIT = { limit: 10, windowMs: 60 * 60 * 1000 };

/**
 * A signed-in, verified, eligible account: the only callers of the check, the
 * suggestion and the change. One that has not finished set-up is admitted,
 * since the onboarding screen calls the first two.
 */
function requireMember(req: Request, res: Response): req is Request & { user: NonNullable<Request["user"]> } {
  setNoStore(res);
  return requireVerifiedAccount(req, res, "This account cannot change its handle now.");
}

async function withinLimit(req: Request & { user: NonNullable<Request["user"]> }, res: Response, endpoint: string, config: { limit: number; windowMs: number }): Promise<boolean> {
  const r = await checkSharedRateLimit({ endpoint, userId: req.user.id }, config);
  if (r.allowed) return true;
  res.setHeader("Retry-After", String(Math.max(1, Math.ceil((r.resetAt - Date.now()) / 1000))));
  res.status(429).json({ error: "Too many tries. Wait a few minutes and try again.", code: "RATE_LIMITED" });
  return false;
}

// GET /handles/check?handle= — whether this member may take it. "Taken" is
// the answer for a current handle and a held one alike.
router.get("/handles/check", async (req: Request, res: Response) => {
  if (!requireMember(req, res)) return;
  if (!(await withinLimit(req, res, "handles:check", CHECK_LIMIT))) return;
  const verdict = await judgeHandle(req.query["handle"], req.user.id);
  res.json(verdict.ok ? { available: true, handle: verdict.handle } : { available: false, reason: verdict.reason, message: verdict.message });
});

// GET /handles/suggest?name= — a free handle from a display name, for the
// onboarding field to start from and to follow the name as it is typed.
router.get("/handles/suggest", async (req: Request, res: Response) => {
  if (!requireMember(req, res)) return;
  if (!(await withinLimit(req, res, "handles:check", CHECK_LIMIT))) return;
  const name = typeof req.query["name"] === "string" ? req.query["name"].slice(0, 200) : "";
  res.json({ handle: await suggestHandle(name, req.user.id) });
});

// GET /users/me/handle — the member's handle and how many changes they have left.
router.get("/users/me/handle", async (req: Request, res: Response) => {
  if (!requireMember(req, res)) return;
  const [me] = await db.select({ handle: usersTable.handle }).from(usersTable).where(eq(usersTable.id, req.user.id)).limit(1);
  res.json({ handle: me?.handle ?? null, ...(await handleAllowance(req.user.id)) });
});

// PUT /users/me/handle { handle } — a member's change. Behind the
// verified-actor gate (an unsafe method), so only an onboarded, eligible
// member reaches it.
router.put("/users/me/handle", async (req: Request, res: Response) => {
  if (!requireMember(req, res)) return;
  if (!(await withinLimit(req, res, "handles:change", CHANGE_LIMIT))) return;
  const result = await claimHandle(req.user.id, req.body?.handle, { mode: "change" });
  if (!result.ok) {
    res.status(result.reason === "limit" ? 429 : result.reason === "no_handle" ? 409 : 400).json({
      error: result.message, memberMessage: result.message, code: `HANDLE_${result.reason.toUpperCase()}`, field: "handle", nextChangeAt: result.nextChangeAt ?? null,
    });
    return;
  }
  res.json({ handle: result.handle, changed: result.changed, ...(await handleAllowance(req.user.id)) });
});

// POST /admin/users/:id/handle/reassign — the remedy for a handle that should
// not stand: a system-assigned one, the old one held redirecting nowhere, the
// admin named on the history row. Not one of the member's two changes.
router.post("/admin/users/:id/handle/reassign", requireAdmin, bounded({ params: userIdParams }), async (req: Request, res: Response) => {
  const result = await reassignHandle(String(req.params["id"] ?? ""), req.user!.id);
  if (result.outcome === "not_found") { res.status(404).json({ error: "User not found" }); return; }
  res.json(result);
});

/**
 * Resolves `:handle` for the creator routes: the account when its page is
 * shown, a redirect for an old handle in its hold, else not found — for an
 * unknown handle, a suspended account, one being deleted and a purged one
 * alike. Never cached: an item made private, or an account suspended, leaves
 * the page on the next load.
 */
async function creatorOf(req: Request, res: Response, opts: { followRedirect: boolean }): Promise<string | null> {
  setNoStore(res);
  const resolved = await resolveHandle(String(req.params["handle"] ?? ""));
  if (resolved.kind === "account" || (resolved.kind === "redirect" && opts.followRedirect)) return resolved.userId;
  if (resolved.kind === "redirect") res.json({ redirectTo: resolved.handle });
  else res.status(404).json({ error: "Not found" });
  return null;
}

// GET /creators/:handle — the page's header.
router.get("/creators/:handle", async (req: Request, res: Response) => {
  // The header answers an old handle with where it went, so the page moves its address.
  const userId = await creatorOf(req, res, { followRedirect: false });
  if (!userId) return;
  const header = await loadCreatorHeader(userId);
  if (!header) { res.status(404).json({ error: "Not found" }); return; }
  res.json({ creator: { ...header, isYou: req.user?.id === userId } });
});

// GET /creators/:handle/:kind?before=&q= — one page of public memes, public
// Overhypes or approved facts, newest first; `next` is null at the end. Facts
// go out as the summaries every fact list sends, so the page draws them with
// the feed's card, reactions and comments.
router.get("/creators/:handle/:kind", async (req: Request, res: Response) => {
  const kind = req.params["kind"];
  if (kind !== "memes" && kind !== "overhypes" && kind !== "facts") { res.status(404).json({ error: "Not found" }); return; }
  // A list under an old handle still in its hold is the account's list, as the
  // preview card is: a page opened before a rename keeps working (PR #1543 round 1).
  const userId = await creatorOf(req, res, { followRedirect: true });
  if (!userId) return;
  const filter = parseFilterParam(req.query["q"]);
  if (!filter.ok) { res.status(400).json({ error: "Invalid filter" }); return; }
  const before = parseCursor(req.query["before"]);
  if (kind === "memes") { res.json({ kind, ...(await listCreatorMemes(userId, before, filter.q)) }); return; }
  if (kind === "overhypes") { res.json({ kind, ...(await listCreatorOverhypes(userId, before, filter.q)) }); return; }
  const facts = await listCreatorFacts(userId, before, filter.q);
  res.json({ kind, items: await buildFactSummaries(facts.items, req.user?.id), next: facts.next, matches: facts.matches });
});

export default router;
