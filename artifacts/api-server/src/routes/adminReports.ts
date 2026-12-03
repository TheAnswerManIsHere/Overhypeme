/**
 * @purpose The admin Reports page's API (launch Phase 9, increment 2): the queue with each report's category, age, deadline, target preview and history; its count for the admin nav; a picture preview through admin handling; and the actions in lib/reports/actions.ts. Every route is requireAdmin; nothing here destroys content, and no report about a minor is previewed: its one view is the audited "view to assess".
 * @subsystem community
 */
import { Router, type Request, type Response } from "express";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@workspace/db";
import { contentReportsTable, contentRestrictionsTable, handlingCopiesTable, preservationClaimsTable, type ContentReport, type PreservationClaim } from "@workspace/db/schema";
import { requireAdmin } from "./admin";
import type { AuthenticatedRequest } from "../middlewares/authMiddleware";
import { ObjectStorageService } from "../lib/objectStorage";
import { childSafetyHoldsTargetSql, childSafetyRefusesPath } from "../lib/reports/preservation";
import { referenceFor } from "../lib/reports/mail";
import { originalPaths } from "../lib/reports/targets";
import { counterNoticesWaiting, strikeStanding, type StrikeStanding } from "../lib/reports/copyright";
import {
  ReportActionError,
  assessMinorReport,
  confirmChildSafety,
  dismissReport,
  liftOneRestriction,
  notChildSafety,
  upholdReport,
} from "../lib/reports/actions";
import { logger } from "../lib/logger";

const router = Router();
const storage = new ObjectStorageService();

function adminId(req: Request): string {
  return (req as AuthenticatedRequest).user.id;
}

function idParam(req: Request): number | null {
  const raw = String(req.params["id"] ?? "");
  return /^\d{1,16}$/.test(raw) ? Number(raw) : null;
}

async function act(res: Response, fn: () => Promise<unknown>): Promise<void> {
  try {
    const out = await fn();
    res.json({ ok: true, ...(out && typeof out === "object" ? out : {}) });
  } catch (err) {
    if (err instanceof ReportActionError) { res.status(err.status).json({ error: err.message }); return; }
    throw err;
  }
}

const Note = z.object({ note: z.string().trim().max(2000).optional() });

/**
 * What the queue shows of a report: never a minor report's material, and no
 * preview of an item child safety holds, whatever the report's category
 * (Codex, PR #1517 round 2): its one view is the audited "view to assess".
 */
function queueRow(r: ContentReport, extra: { restrictions: Array<{ id: number; cause: string; reportId: number | null }>; preservation: "none" | "pending" | "kept" | "held" | "unavailable"; addressDismissed: number; itemReports: number; ownerReports: number; ownerStrikes: StrikeStanding | null }, childSafetyHolds: boolean) {
  const minor = r.category === "minor";
  const snap = r.targetSnapshot;
  return {
    id: r.id,
    reference: referenceFor(r.id),
    targetKind: r.targetKind,
    targetKey: r.targetKey,
    existed: snap.existed !== false,
    // The queue previews text and links; a minor report shows neither.
    preview: minor || childSafetyHolds ? null : { text: str(snap.text), slug: str(snap.slug), factId: snap.factId ?? null },
    category: r.category,
    intimate: r.intimate,
    intake: r.intake,
    details: minor ? null : r.details,
    form: minor ? null : r.form,
    reporter: r.intake === "legal" ? { name: r.reporterName, email: r.reporterEmail } : { memberId: r.reporterUserId },
    ownerId: str(snap.ownerId),
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    deadlineAt: r.deadlineAt?.toISOString() ?? null,
    knownCopies: r.knownCopies,
    assessed: r.assessedAt !== null,
    resolution: r.resolution,
    resolutionNote: r.resolutionNote,
    closedAt: r.closedAt?.toISOString() ?? null,
    quarantineId: r.quarantineId,
    ...extra,
  };
}

router.get("/admin/reports/count", requireAdmin, async (_req, res) => {
  const [{ n, urgent }] = await db.select({
    n: sql<number>`count(*)::int`,
    urgent: sql<number>`count(*) FILTER (WHERE ${contentReportsTable.category} = 'minor' OR (${contentReportsTable.category} = 'about_me' AND ${contentReportsTable.intimate}))::int`,
  }).from(contentReportsTable).where(ne(contentReportsTable.status, "closed"));
  // Counter-notices waiting on David arrive after their notice's report closed (launch Phase 9, increment 3).
  const counterNotices = await counterNoticesWaiting();
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ count: n + counterNotices, urgent, counterNotices });
});

/** How a report's material stands, from its claim. */
function preservationState(claim: PreservationClaim | undefined): "none" | "pending" | "kept" | "held" | "unavailable" {
  if (!claim || claim.releasedAt) return "none";
  if (claim.unavailableAt) return "unavailable";
  if (claim.kind === "hold") return "held";
  return claim.satisfiedAt ? "kept" : "pending";
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

router.get("/admin/reports", requireAdmin, async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const closed = req.query["status"] === "closed";
  const rows = await db.select().from(contentReportsTable)
    .where(closed ? eq(contentReportsTable.status, "closed") : ne(contentReportsTable.status, "closed"))
    // Urgent first (the nearest deadline first), then oldest first.
    .orderBy(...(closed
      ? [desc(contentReportsTable.closedAt)]
      : [sql`(${contentReportsTable.category} = 'minor' OR ${contentReportsTable.deadlineAt} IS NOT NULL) DESC`, sql`${contentReportsTable.deadlineAt} ASC NULLS LAST`, contentReportsTable.createdAt]))
    .limit(200);
  if (rows.length === 0) { res.json({ reports: [] }); return; }

  // Every count below is scoped to this page's items, addresses and owners.
  const ids = rows.map((r) => r.id);
  const targets = sql.join(rows.map((r) => sql`(${r.targetKind}, ${r.targetKey})`), sql`, `);
  const hashes = [...new Set(rows.map((r) => r.reporterAddressHash).filter((h): h is string => !!h))];
  const owners = [...new Set(rows.map((r) => str(r.targetSnapshot.ownerId)).filter((o): o is string => !!o))];
  const [restrictions, claims, addressCounts, itemCounts, ownerCounts, held, standing] = await Promise.all([
    db.select({ id: contentRestrictionsTable.id, cause: contentRestrictionsTable.cause, reportId: contentRestrictionsTable.reportId, kind: contentRestrictionsTable.targetKind, key: contentRestrictionsTable.targetKey })
      .from(contentRestrictionsTable).where(and(isNull(contentRestrictionsTable.liftedAt), sql`(${contentRestrictionsTable.targetKind}, ${contentRestrictionsTable.targetKey}) IN (${targets})`)),
    db.select().from(preservationClaimsTable).where(inArray(preservationClaimsTable.reportId, ids)),
    hashes.length === 0 ? [] : db.execute<{ h: string; n: number }>(sql`
      SELECT reporter_address_hash AS h, count(*)::int AS n FROM content_reports
      WHERE resolution = 'dismissed' AND reporter_address_hash IN (${sql.join(hashes.map((h) => sql`${h}`), sql`, `)}) GROUP BY 1`).then((r) => r.rows),
    db.execute<{ k: string; n: number }>(sql`
      SELECT target_kind || ':' || target_key AS k, count(*)::int AS n FROM content_reports
      WHERE (target_kind, target_key) IN (${targets}) GROUP BY 1`).then((r) => r.rows),
    owners.length === 0 ? [] : db.execute<{ o: string; n: number }>(sql`
      SELECT target_snapshot->>'ownerId' AS o, count(*)::int AS n FROM content_reports
      WHERE target_snapshot->>'ownerId' IN (${sql.join(owners.map((o) => sql`${o}`), sql`, `)}) GROUP BY 1`).then((r) => r.rows),
    db.execute<{ k: string }>(sql`
      SELECT t.kind || ':' || t.key AS k FROM (VALUES ${targets}) AS t(kind, key)
      WHERE ${childSafetyHoldsTargetSql(sql`t.kind`, sql`t.key`)}`).then((r) => r.rows),
    // The owner's copyright strikes: three in any twelve months shows "third strike" (launch Phase 9, increment 3).
    strikeStanding(owners),
  ]);
  const heldItems = new Set(held.map((h) => h.k));
  const byAddress = new Map(addressCounts.map((a) => [a.h, a.n]));
  const byItem = new Map(itemCounts.map((a) => [a.k, a.n]));
  const byOwner = new Map(ownerCounts.map((a) => [a.o, a.n]));
  const claimOf = new Map(claims.map((c) => [c.reportId, c]));
  const restrictionsOf = new Map<string, Array<{ id: number; cause: string; reportId: number | null }>>();
  for (const x of restrictions) {
    const k = `${x.kind}:${x.key}`;
    restrictionsOf.set(k, [...(restrictionsOf.get(k) ?? []), { id: x.id, cause: x.cause, reportId: x.reportId }]);
  }
  res.json({
    reports: rows.map((r) => {
      const item = `${r.targetKind}:${r.targetKey}`;
      const ownerId = str(r.targetSnapshot.ownerId);
      return queueRow(r, {
        restrictions: restrictionsOf.get(item) ?? [],
        preservation: preservationState(claimOf.get(r.id)),
        addressDismissed: r.reporterAddressHash ? (byAddress.get(r.reporterAddressHash) ?? 0) : 0,
        itemReports: byItem.get(item) ?? 0,
        ownerReports: ownerId ? (byOwner.get(ownerId) ?? 0) : 0,
        ownerStrikes: ownerId ? (standing.get(ownerId) ?? null) : null,
      }, heldItems.has(item));
    }),
  });
});

/**
 * A report's picture, through admin handling: its handling copy when one
 * exists, else the original. Never for a report about a minor, and never for
 * material child safety governs.
 */
router.get("/admin/reports/:id/image", requireAdmin, async (req, res) => {
  const id = idParam(req);
  if (id === null) { res.status(400).json({ error: "Invalid id" }); return; }
  const [r] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, id)).limit(1);
  if (!r || r.category === "minor") { res.status(404).json({ error: "image_not_found" }); return; }
  const copies = await db.select({ p: handlingCopiesTable.objectPath }).from(handlingCopiesTable)
    .where(and(eq(handlingCopiesTable.reportId, id), isNull(handlingCopiesTable.destroyedAt)));
  const [claim] = await db.select({ material: preservationClaimsTable.material }).from(preservationClaimsTable).where(eq(preservationClaimsTable.reportId, id)).limit(1);
  // A member's ordinary report has no claim and no copy: its preview is the
  // original's files, read through this admin path (Codex, PR #1517 round 1).
  const originals = claim ? [] : await originalPaths(r.targetKind, r.targetKey);
  const candidates = [...copies.map((c) => c.p).filter((p): p is string => !!p), ...(claim?.material.objectPaths ?? []), ...originals];
  res.setHeader("Cache-Control", "private, no-store");
  for (const path of candidates) {
    if (await childSafetyRefusesPath(path)) { res.status(404).json({ error: "image_not_found" }); return; }
    try {
      const response = await storage.downloadObject(await storage.getObjectEntityFile(path), 0);
      if (!response.ok) continue;
      res.setHeader("Content-Type", response.headers.get("content-type") || "image/png");
      if (response.body) await pipeline(Readable.fromWeb(response.body as never), res);
      else res.end();
      return;
    } catch (err) {
      if (res.headersSent) { res.destroy(); return; }
      logger.debug({ err, path }, "[reports] preview candidate unreadable");
    }
  }
  res.status(404).json({ error: "image_not_found" });
});

/** A report action that takes an optional recorded note. */
function noteAction(path: string, run: (id: number, adminId: string, note: string | null) => Promise<unknown>): void {
  router.post(`/admin/reports/:id/${path}`, requireAdmin, async (req, res) => {
    const id = idParam(req);
    const b = Note.safeParse(req.body ?? {});
    if (id === null || !b.success) { res.status(400).json({ error: "Invalid request" }); return; }
    await act(res, () => run(id, adminId(req), b.data.note ?? null));
  });
}

noteAction("uphold", upholdReport);
noteAction("dismiss", dismissReport);
noteAction("child-safety", confirmChildSafety);
noteAction("not-child-safety", notChildSafety);

router.post("/admin/reports/:id/assess", requireAdmin, async (req, res) => {
  const id = idParam(req);
  if (id === null) { res.status(400).json({ error: "Invalid request" }); return; }
  res.setHeader("Cache-Control", "private, no-store");
  await act(res, async () => ({ material: await assessMinorReport(id, adminId(req)) }));
});

router.post("/admin/restrictions/:id/lift", requireAdmin, async (req, res) => {
  const id = idParam(req);
  const b = z.object({ reason: z.string().trim().min(3).max(2000) }).safeParse(req.body ?? {});
  if (id === null || !b.success) { res.status(400).json({ error: "Say why you are lifting it." }); return; }
  await act(res, () => liftOneRestriction(id, adminId(req), b.data.reason));
});

export default router;
