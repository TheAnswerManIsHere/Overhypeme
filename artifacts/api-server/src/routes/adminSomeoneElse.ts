/**
 * @purpose The admin member sheet's Someone Else abuse indication (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4, intent 9; Q46: 1): whether Someone Else is turned off for this account because a "that's me" report was upheld, with the date, who did it and the report; and David's audited restore, which switches it back on and changes nothing else. requireAdmin throughout.
 * @subsystem legal-safety
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { contentReportsTable } from "@workspace/db/schema";
import { requireAdmin } from "./admin";
import { bounded, text, textId } from "../lib/adminInputBounds";
import { referenceFor } from "../lib/reports/mail";
import { accountRestrictionOf, lastRestoreOf, restoreSomeoneElse } from "../lib/reports/someoneElse";
import { adminId } from "./reportRouteHelpers";

const router = Router();

/** Who an admin id names, for the indication; the id itself when the account is gone. */
async function nameOf(id: string | null): Promise<string | null> {
  if (!id) return null;
  const [u] = await db.select({ displayName: usersTable.displayName, email: usersTable.email }).from(usersTable).where(eq(usersTable.id, id)).limit(1);
  return u ? (u.displayName ?? u.email ?? id) : id;
}

export interface SomeoneElseAbuseView {
  /** Set while Someone Else is turned off for abuse on this account. */
  restricted: null | {
    placedAt: string;
    placedBy: string | null;
    report: null | { id: number; reference: string; receivedAt: string; targetKind: string };
  };
  /** The last restore, when there has been one. */
  lastRestored: null | { at: string; by: string | null; reason: string | null };
}

// GET /admin/users/:id/someone-else — the abuse indication.
router.get("/admin/users/:id/someone-else", requireAdmin, bounded({ params: z.strictObject({ id: textId }) }), async (req: Request, res: Response) => {
  const userId = String(req.params["id"] ?? "");
  const current = await accountRestrictionOf(userId, db);
  let report: NonNullable<SomeoneElseAbuseView["restricted"]>["report"] = null;
  if (current?.reportId) {
    const [r] = await db.select({ id: contentReportsTable.id, createdAt: contentReportsTable.createdAt, targetKind: contentReportsTable.targetKind })
      .from(contentReportsTable).where(eq(contentReportsTable.id, current.reportId)).limit(1);
    if (r) report = { id: r.id, reference: referenceFor(r.id), receivedAt: r.createdAt.toISOString(), targetKind: r.targetKind };
  }
  const last = await lastRestoreOf(userId, db);
  const [placedBy, restoredBy] = await Promise.all([nameOf(current?.placedBy ?? null), nameOf(last?.by ?? null)]);
  const view: SomeoneElseAbuseView = {
    restricted: current ? { placedAt: current.placedAt.toISOString(), placedBy, report } : null,
    lastRestored: last ? { at: last.at.toISOString(), by: restoredBy, reason: last.reason } : null,
  };
  res.json(view);
});

const Restore = z.object({ reason: z.string().trim().min(1).max(500) });

// POST /admin/users/:id/someone-else/restore — body { reason }. Switches Someone Else back on for this account, and nothing else.
router.post("/admin/users/:id/someone-else/restore", requireAdmin, bounded({
  params: z.strictObject({ id: textId }),
  body: z.strictObject({ reason: text(500).optional() }),
}), async (req: Request, res: Response) => {
  const parsed = Restore.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: "Say why Someone Else is restored. Only admins see it." }); return; }
  const userId = String(req.params["id"] ?? "");
  const restored = await db.transaction((tx) => restoreSomeoneElse(tx, userId, adminId(req), parsed.data.reason));
  if (!restored) { res.status(409).json({ error: "Someone Else is not turned off on this account." }); return; }
  res.json({ restored: true });
});

export default router;
