/**
 * @purpose Handles and creator pages over HTTP (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): the availability check and suggestion the onboarding and profile fields call as a member types, a member's change and its allowance, an admin's reassignment, and the public creator page's data (`/creators/:handle`, never edge-cached, so an item made private leaves it on the next load).
 * @subsystem accounts-auth
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { db, usersTable } from "@workspace/db";
import { eq, inArray } from "drizzle-orm";
import { factsTable } from "@workspace/db/schema";
import { buildFactSummaries } from "./facts";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { claimHandle, handleAllowance, judgeHandle, reassignHandle, resolveHandle, suggestHandle } from "../lib/handles";
import { isPageShown, listCreatorItems, loadCreatorHeader, parseCursor, type CreatorListKind } from "../lib/creators";
import { requireAdmin } from "./admin";

const router: IRouter = Router();

/** Checks and suggestions per member per ten minutes: plenty for typing, too few to enumerate taken names. */
const CHECK_LIMIT = { limit: 120, windowMs: 10 * 60 * 1000 };
/** Change attempts per member per hour, beyond the two changes per 14 days. */
const CHANGE_LIMIT = { limit: 10, windowMs: 60 * 60 * 1000 };

/**
 * A signed-in, verified member: the only callers of the check, the
 * suggestion and the change. An un-onboarded one is admitted, since the
 * onboarding screen calls the first two.
 */
function requireMember(req: Request, res: Response): req is Request & { user: NonNullable<Request["user"]> } {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Not authenticated" }); return false; }
  if (!req.user.emailVerified) { res.status(403).json({ error: "Verify your email address to continue.", code: "EMAIL_VERIFICATION_REQUIRED" }); return false; }
  return true;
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
  res.setHeader("Cache-Control", "private, no-store");
  res.json(verdict.ok ? { available: true, handle: verdict.handle } : { available: false, reason: verdict.reason, message: verdict.message });
});

// GET /handles/suggest?name= — a free handle from a display name, for the
// onboarding field to start from and to follow the name as it is typed.
router.get("/handles/suggest", async (req: Request, res: Response) => {
  if (!requireMember(req, res)) return;
  if (!(await withinLimit(req, res, "handles:check", CHECK_LIMIT))) return;
  const name = typeof req.query["name"] === "string" ? req.query["name"].slice(0, 200) : "";
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ handle: await suggestHandle(name, req.user.id) });
});

// GET /users/me/handle — the member's handle and how many changes they have left.
router.get("/users/me/handle", async (req: Request, res: Response) => {
  if (!requireMember(req, res)) return;
  const [me] = await db.select({ handle: usersTable.handle }).from(usersTable).where(eq(usersTable.id, req.user.id)).limit(1);
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ handle: me?.handle ?? null, ...(await handleAllowance(req.user.id)) });
});

// PUT /users/me/handle { handle } — a member's change. Behind the
// verified-actor gate (an unsafe method), so only an onboarded, eligible
// member reaches it.
router.put("/users/me/handle", async (req: Request, res: Response) => {
  if (!requireMember(req, res)) return;
  if (!(await withinLimit(req, res, "handles:change", CHANGE_LIMIT))) return;
  const [me] = await db.select({ handle: usersTable.handle }).from(usersTable).where(eq(usersTable.id, req.user.id)).limit(1);
  if (!me?.handle) { res.status(409).json({ error: "Finish setting up your account first.", code: "NO_HANDLE" }); return; }
  const result = await claimHandle(req.user.id, req.body?.handle, { mode: "change" });
  if (!result.ok) {
    res.status(result.reason === "limit" ? 429 : 400).json({
      error: result.message, code: `HANDLE_${result.reason.toUpperCase()}`, field: "handle", nextChangeAt: result.nextChangeAt ?? null,
    });
    return;
  }
  res.json({ handle: result.handle, changed: result.changed, ...(await handleAllowance(req.user.id)) });
});

// POST /admin/users/:id/handle/reassign — the remedy for a handle that should
// not stand: a system-assigned one, the old one held redirecting nowhere, the
// admin named on the history row. Not one of the member's two changes.
router.post("/admin/users/:id/handle/reassign", requireAdmin, async (req: Request, res: Response) => {
  const result = await reassignHandle(String(req.params["id"] ?? ""), req.user!.id);
  if (result.outcome === "not_found") { res.status(404).json({ error: "User not found" }); return; }
  res.json(result);
});

const KINDS: readonly CreatorListKind[] = ["memes", "overhypes", "facts"];

/**
 * Resolves `:handle` for the creator routes: the account when its page is
 * shown, a redirect for an old handle in its hold, else not found — for an
 * unknown handle, a suspended account, one being deleted and a purged one alike.
 */
async function creatorOf(req: Request, res: Response): Promise<string | null> {
  // Never edge- or browser-cached: an item made private, or an account
  // suspended, leaves the page on the next load.
  res.setHeader("Cache-Control", "private, no-store");
  const resolved = await resolveHandle(String(req.params["handle"] ?? ""));
  if (resolved.kind === "redirect") { res.status(200).json({ redirectTo: resolved.handle }); return null; }
  if (resolved.kind === "none") { res.status(404).json({ error: "Not found" }); return null; }
  return resolved.userId;
}

// GET /creators/:handle — the page's header.
router.get("/creators/:handle", async (req: Request, res: Response) => {
  const userId = await creatorOf(req, res);
  if (!userId) return;
  const header = await loadCreatorHeader(userId);
  if (!header) { res.status(404).json({ error: "Not found" }); return; }
  const { userId: _omit, ...pub } = header;
  res.json({ creator: { ...pub, isYou: req.user?.id === userId } });
});

// GET /creators/:handle/:kind?before= — one page of public memes, public
// Overhypes or approved facts, newest first; `next` is null at the end.
router.get("/creators/:handle/:kind", async (req: Request, res: Response) => {
  const kind = req.params["kind"] as CreatorListKind;
  if (!KINDS.includes(kind)) { res.status(404).json({ error: "Not found" }); return; }
  const userId = await creatorOf(req, res);
  if (!userId) return;
  if (!(await isPageShown(userId))) { res.status(404).json({ error: "Not found" }); return; }
  const list = await listCreatorItems(userId, kind, parseCursor(req.query["before"]));
  if (list.kind !== "facts") { res.json(list); return; }
  // Facts go out as the summaries every fact list sends, so the page draws
  // them with the same card, reactions and comments as the feed.
  const rows = list.items.length ? await db.select().from(factsTable).where(inArray(factsTable.id, list.items.map((i) => i.id))) : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ordered = list.items.map((i) => byId.get(i.id)).filter((r): r is NonNullable<typeof r> => !!r);
  res.json({ kind: "facts", items: await buildFactSummaries(ordered, req.user?.id), next: list.next });
});

export default router;
