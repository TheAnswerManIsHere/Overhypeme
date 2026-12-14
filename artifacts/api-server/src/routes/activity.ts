/**
 * @purpose The Activity page's API (Phase 17 plan 1, increment 6): a signed-in member's own entries, worded by the one formatter (lib/activityFormat.ts), newest first, with the retired kinds left out of the list, its total and the unread count; a filter matches exactly the words each card shows; and mark-all-read.
 * @subsystem community
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { and, count, desc, eq, notInArray } from "drizzle-orm";
import { db, activityFeedTable, type ActivityFeedEntry } from "@workspace/db";
import { matchesAllWords } from "@workspace/api-zod";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { parseFilterParam } from "../lib/textMatch";
import { RETIRED_ACTIVITY_KINDS } from "../lib/activity";
import { activityWords, formatActivity, type ActivityView } from "../lib/activityFormat";
import { resolveTarget } from "../lib/reports/targets";
import { REPORT_TARGET_KINDS, type ReportTargetKind } from "@workspace/db/schema";

const router: IRouter = Router();

function requireAuth(req: Request, res: Response, next: () => void): void {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Authentication required" }); return; }
  next();
}
const e = activityFeedTable;

const isReportEntry = (r: Pick<ActivityFeedEntry, "actionType" | "message">) =>
  r.message === null && (r.actionType === "report_received" || r.actionType === "report_outcome");

/**
 * Whether the item a report entry is about may still be opened by this member, by the same rule its own page
 * uses (lib/reports/targets.ts); a report entry opens nothing otherwise.
 */
async function viewsFor(rows: ActivityFeedEntry[], req: AuthenticatedRequest): Promise<ActivityView[]> {
  // One lookup per reported item on the page, however many entries name it.
  const openable = new Map<string, Promise<boolean>>();
  const openableFor = (row: ActivityFeedEntry): Promise<boolean> => {
    const d = row.metadata ?? {};
    const kind = d["itemKind"];
    const lookup = d["lookup"];
    if (typeof kind !== "string" || typeof lookup !== "string" || !(REPORT_TARGET_KINDS as readonly string[]).includes(kind)) return Promise.resolve(false);
    const k = `${kind}:${lookup}`;
    if (!openable.has(k)) openable.set(k, resolveTarget(kind as ReportTargetKind, lookup).then((t) => t.exists && t.viewableBy(req)));
    return openable.get(k)!;
  };
  return Promise.all(rows.map(async (r) => formatActivity(r, isReportEntry(r) ? await openableFor(r) : undefined)));
}

// GET /activity-feed?page&limit&q — `q` narrows the entries and their total by the words each card shows,
// before paging; the unread count is the whole feed's.
router.get("/activity-feed", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const filter = parseFilterParam(req.query["q"]);
  if (!filter.ok) { res.status(400).json({ error: "Invalid filter" }); return; }
  const page = Math.max(1, parseInt(String(req.query["page"] ?? "1"), 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(String(req.query["limit"] ?? "20"), 10) || 20));
  const offset = (page - 1) * limit;
  const mine = and(eq(e.userId, req.user.id), notInArray(e.actionType, [...RETIRED_ACTIVITY_KINDS]));
  const order = [desc(e.createdAt), desc(e.id)] as const;

  const unreadCount = () => db.select({ unread: count() }).from(e).where(and(mine, eq(e.read, false))).then(([r]) => r!.unread);

  let entries: ActivityView[];
  let total: number;
  let unread: number;
  if (filter.q === undefined) {
    const [rows, [{ n }], u] = await Promise.all([
      db.select().from(e).where(mine).orderBy(...order).limit(limit).offset(offset),
      db.select({ n: count() }).from(e).where(mine),
      unreadCount(),
    ]);
    unread = u;
    entries = await viewsFor(rows, req);
    total = n;
  } else {
    // The words are the formatter's, so the match is made on the worded entries; a report entry's link is
    // not among its words, so its openability is resolved only for the page sent.
    const [rows, u] = await Promise.all([db.select().from(e).where(mine).orderBy(...order), unreadCount()]);
    unread = u;
    const q = filter.q;
    const hits = rows.filter((r) => matchesAllWords(q, activityWords(formatActivity(r))));
    total = hits.length;
    entries = await viewsFor(hits.slice(offset, offset + limit), req);
  }

  res.json({ entries, total, unread, page, limit });
});

// POST /activity-feed/mark-read — every entry read, the retired ones included.
router.post("/activity-feed/mark-read", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  await db.update(e).set({ read: true }).where(and(eq(e.userId, req.user.id), eq(e.read, false)));
  res.json({ success: true });
});

export default router;
