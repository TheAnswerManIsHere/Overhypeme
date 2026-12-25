/**
 * @purpose The admin Reports page's API (launch Phase 9, increment 2): the queue with each report's category, age, deadline, target preview and history; its count for the admin nav; a picture preview through admin handling; and the actions in lib/reports/actions.ts. Every route is requireAdmin; nothing here destroys content, and no report about a minor is previewed: its one view is the audited "view to assess".
 * @subsystem community
 */
import { recordedVersions, versionPaths } from "../lib/reports/representation";
import { Router, type Request, type Response } from "express";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { bounded, text, idParams } from "../lib/adminInputBounds";
import { db } from "@workspace/db";
import { contentReportsTable, contentRestrictionsTable, handlingCopiesTable, overhypesTable, preservationClaimsTable, uploadImageMetadataTable, userAiImagesTable, usersTable, type ContentReport, type KnownCopy, type PreservationClaim } from "@workspace/db/schema";
import { requireAdmin } from "./admin";
import { ObjectStorageService } from "../lib/objectStorage";
import { childSafetyHoldsTargetSql, childSafetyRefusesPath } from "../lib/reports/preservation";
import { referenceFor } from "../lib/reports/reference";
import { openReportCounts } from "../lib/reports/counts";
import { originalPaths } from "../lib/reports/targets";
import { someoneElseOf } from "../lib/reports/someoneElse";
import { strikeStanding, type StrikeStanding } from "../lib/reports/copyright";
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
import { Note, act, adminId, idParam, str } from "./reportRouteHelpers";

const router = Router();
const storage = new ObjectStorageService();





/**
 * What the queue shows of a report: never a minor report's material, and no
 * preview of an item child safety holds, whatever the report's category
 * (Codex, PR #1517 round 2): its one view is the audited "view to assess".
 */
/** One known copy as the Reports page shows it (#1635, Product Intent 5). */
interface CopyRow {
  kind: KnownCopy["kind"];
  key: string;
  why: KnownCopy["why"];
  /** Entries from before #1635 read as found at receipt. */
  found: NonNullable<KnownCopy["found"]>;
  foundAt: string | null;
  /** This report's restriction on the copy, if it ever placed one. */
  restriction: { id: number; active: boolean } | null;
  /** Child safety governs it: shown as such, with no lift and no link. */
  childSafety: boolean;
  /**
   * What identifies the copy beside its Lift (Codex, PR #1661 round 1; plan,
   * Admin UX: "its kind and link"): its public page for an Overhype or AI Image
   * (whose own access rules decide what it shows while hidden), and its
   * owner. A photo has no page; its owner and found time tell it apart.
   */
  ref: { slug: string | null; owner: { id: string; label: string } | null };
}

/**
 * Each report's copies with their state: this report's own `known_copy`
 * restriction on each (in force or lifted), and whether child safety governs
 * the copy, in two batched reads.
 */
async function copyStates(rows: ContentReport[]): Promise<Map<number, CopyRow[]>> {
  const out = new Map<number, CopyRow[]>();
  const pairs = rows.flatMap((r) => r.knownCopies.map((c) => ({ reportId: r.id, c })));
  if (!pairs.length) return out;
  const unique = new Map(pairs.map((p) => [`${p.c.kind}:${p.c.key}`, p.c]));
  const items = sql.join([...unique.values()].map((c) => sql`(${c.kind}, ${c.key})`), sql`, `);
  const keysOf = (kind: KnownCopy["kind"]) => [...unique.values()].filter((c) => c.kind === kind).map((c) => c.key);
  const ids = (kind: KnownCopy["kind"]) => keysOf(kind).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0);
  const [overhypes, aiImages, photos] = await Promise.all([
    ids("overhype").length ? db.select({ id: overhypesTable.id, slug: overhypesTable.permalinkSlug, owner: overhypesTable.createdById }).from(overhypesTable).where(inArray(overhypesTable.id, ids("overhype"))) : [],
    ids("ai_image").length ? db.select({ id: userAiImagesTable.id, slug: userAiImagesTable.permalinkSlug, owner: userAiImagesTable.userId }).from(userAiImagesTable).where(inArray(userAiImagesTable.id, ids("ai_image"))) : [],
    keysOf("photo").length ? db.select({ key: uploadImageMetadataTable.objectPath, owner: uploadImageMetadataTable.userId }).from(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.objectPath, keysOf("photo"))) : [],
  ]);
  const item = new Map<string, { slug: string | null; owner: string | null }>([
    ...overhypes.map((m) => [`overhype:${m.id}`, { slug: m.slug, owner: m.owner }] as const),
    ...aiImages.map((o) => [`ai_image:${o.id}`, { slug: o.slug, owner: o.owner }] as const),
    ...photos.map((p) => [`photo:${p.key}`, { slug: null, owner: p.owner }] as const),
  ]);
  const ownerIds = [...new Set([...item.values()].map((i) => i.owner).filter((o): o is string => !!o))];
  const owners = new Map((ownerIds.length
    ? await db.select({ id: usersTable.id, displayName: usersTable.displayName, handle: usersTable.handle }).from(usersTable).where(inArray(usersTable.id, ownerIds))
    : []).map((u) => [u.id, u.handle ? `@${u.handle}` : (u.displayName ?? "a member")]));
  const [placed, held] = await Promise.all([
    db.select({ id: contentRestrictionsTable.id, reportId: contentRestrictionsTable.reportId, kind: contentRestrictionsTable.targetKind, key: contentRestrictionsTable.targetKey, liftedAt: contentRestrictionsTable.liftedAt })
      .from(contentRestrictionsTable)
      .where(and(eq(contentRestrictionsTable.cause, "known_copy"), inArray(contentRestrictionsTable.reportId, rows.map((r) => r.id)),
        sql`(${contentRestrictionsTable.targetKind}, ${contentRestrictionsTable.targetKey}) IN (${items})`))
      .orderBy(desc(contentRestrictionsTable.id)),
    db.execute<{ k: string }>(sql`
      SELECT t.kind || ':' || t.key AS k FROM (VALUES ${items}) AS t(kind, key)
      WHERE ${childSafetyHoldsTargetSql(sql`t.kind`, sql`t.key`)}`).then((r) => r.rows),
  ]);
  const heldSet = new Set(held.map((h) => h.k));
  const latest = new Map<string, { id: number; active: boolean }>();
  for (const x of placed) {
    const k = `${x.reportId}:${x.kind}:${x.key}`;
    if (!latest.has(k) || x.liftedAt === null) latest.set(k, { id: x.id, active: x.liftedAt === null });
  }
  for (const { reportId, c } of pairs) {
    out.set(reportId, [...(out.get(reportId) ?? []), {
      kind: c.kind, key: c.key, why: c.why, found: c.found ?? "receipt", foundAt: c.foundAt ?? null,
      restriction: latest.get(`${reportId}:${c.kind}:${c.key}`) ?? null,
      childSafety: heldSet.has(`${c.kind}:${c.key}`),
      ref: (() => {
        const found = item.get(`${c.kind}:${c.key}`);
        const owner = found?.owner ? { id: found.owner, label: owners.get(found.owner) ?? "a deleted account" } : null;
        return { slug: heldSet.has(`${c.kind}:${c.key}`) ? null : (found?.slug ?? null), owner };
      })(),
    }]);
  }
  return out;
}

function queueRow(r: ContentReport, extra: { copies: CopyRow[]; restrictions: Array<{ id: number; cause: string; reportId: number | null }>; preservation: "none" | "pending" | "kept" | "held" | "unavailable"; addressDismissed: number; itemReports: number; ownerReports: number; ownerStrikes: StrikeStanding | null }, childSafetyHolds: boolean) {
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
    // A "that's me" report on a Someone Else picture: upholding it does more (increment 4 of PLAN_FRIEND_PHOTO_PROTECTIONS.md).
    someoneElse: someoneElseOf(r) !== null,
    assessed: r.assessedAt !== null,
    resolution: r.resolution,
    resolutionNote: r.resolutionNote,
    closedAt: r.closedAt?.toISOString() ?? null,
    quarantineId: r.quarantineId,
    ...extra,
  };
}

router.get("/admin/reports/count", requireAdmin, bounded(), async (_req, res) => {
  const { urgent, other } = await openReportCounts();
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ count: urgent.count + other.count, urgent: urgent.count });
});

/** How a report's material stands, from its claim. */
function preservationState(claim: PreservationClaim | undefined): "none" | "pending" | "kept" | "held" | "unavailable" {
  if (!claim || claim.releasedAt) return "none";
  if (claim.unavailableAt) return "unavailable";
  if (claim.kind === "hold") return "held";
  return claim.satisfiedAt ? "kept" : "pending";
}


router.get("/admin/reports", requireAdmin, bounded({
  query: z.strictObject({ status: text(20).optional(), report: text(16).optional() }),
}), async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const closed = req.query["status"] === "closed";
  // One report by id, whatever its status (#1635): the "copy hidden on
  // arrival" alert links to a report that may be long closed and outside the
  // latest 200. The queue's own order and pages are unchanged.
  const one = typeof req.query["report"] === "string" ? Number(req.query["report"]) : null;
  if (one !== null && !(Number.isSafeInteger(one) && one > 0)) { res.status(400).json({ error: "Invalid report" }); return; }
  const rows = await db.select().from(contentReportsTable)
    .where(one !== null ? eq(contentReportsTable.id, one) : closed ? eq(contentReportsTable.status, "closed") : ne(contentReportsTable.status, "closed"))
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
  const copyState = await copyStates(rows);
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
        copies: copyState.get(r.id) ?? [],
      }, heldItems.has(item));
    }),
  });
});

/**
 * A report's picture, through admin handling: its handling copy when one
 * exists, else the original. Never for a report about a minor, and never for
 * material child safety governs.
 */
router.get("/admin/reports/:id/image", requireAdmin, bounded({ params: idParams }), async (req, res) => {
  const id = idParam(req);
  if (id === null) { res.status(400).json({ error: "Invalid id" }); return; }
  const [r] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, id)).limit(1);
  if (!r || r.category === "minor") { res.status(404).json({ error: "image_not_found" }); return; }
  const copies = await db.select({ p: handlingCopiesTable.objectPath, source: handlingCopiesTable.sourcePath }).from(handlingCopiesTable)
    .where(and(eq(handlingCopiesTable.reportId, id), isNull(handlingCopiesTable.destroyedAt)));
  const [claim] = await db.select({ material: preservationClaimsTable.material }).from(preservationClaimsTable).where(eq(preservationClaimsTable.reportId, id)).limit(1);
  // A member's ordinary report has no claim and no copy: its preview is the
  // original's files, read through this admin path (Codex, PR #1517 round 1).
  const originals = claim ? [] : await originalPaths(r.targetKind, r.targetKey);
  // An AI Image's or an Overhype's preview is the version recorded at intake, the larger one if it was maxed, its
  // own copy first, never another version standing in for it (Phase 17 plan 3, M6; #2032).
  const recorded = recordedVersions(r)?.[0];
  const candidates = recorded
    ? versionPaths(recorded).flatMap((path) => [...copies.filter((c) => c.source === path).map((c) => c.p).filter((p): p is string => !!p), path])
    : [...copies.map((c) => c.p).filter((p): p is string => !!p), ...(claim?.material.objectPaths ?? []), ...originals];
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
  router.post(`/admin/reports/:id/${path}`, requireAdmin, bounded({
    params: idParams,
    body: z.strictObject({ note: text(2000).optional() }),
  }), async (req, res) => {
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

router.post("/admin/reports/:id/assess", requireAdmin, bounded({ params: idParams }), async (req, res) => {
  const id = idParam(req);
  if (id === null) { res.status(400).json({ error: "Invalid request" }); return; }
  res.setHeader("Cache-Control", "private, no-store");
  await act(res, async () => ({ material: await assessMinorReport(id, adminId(req)) }));
});

router.post("/admin/restrictions/:id/lift", requireAdmin, bounded({
  params: idParams,
  body: z.strictObject({ reason: text(2000).optional() }),
}), async (req, res) => {
  const id = idParam(req);
  const b = z.object({ reason: z.string().trim().min(3).max(2000) }).safeParse(req.body ?? {});
  if (id === null || !b.success) { res.status(400).json({ error: "Say why you are lifting it." }); return; }
  await act(res, () => liftOneRestriction(id, adminId(req), b.data.reason));
});

export default router;
