/**
 * @purpose Phase 9 follow-on, Issue #1636 (plan docs/plans/PLAN_PHASE9_CS_DESTRUCTION.md, *Testing Plan*): once every child-safety case on an item has destroyed its evidence and no open matter claims it, reports upkeep destroys the item's copies, original and row, once, under lock; every condition that keeps it is tested as a negative. Synthetic items only.
 * @subsystem community
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Request } from "express";

import { db } from "@workspace/db";
import {
  adminActionsTable, contentReportsTable, factsTable, handlingCopiesTable, overhypesTable, ncmecReportsTable,
  pictureEnlargementsTable, preservationClaimsTable, quarantinedOverhypesTable, uploadImageMetadataTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { and, eq, inArray, isNull, like, sql } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { submitReport, type ReportSubmission } from "../lib/reports/intake.js";
import { confirmChildSafety } from "../lib/reports/actions.js";
import { isRestricted, placeRestriction } from "../lib/reports/restrictions.js";
import { recoverMissingCaseRows } from "../lib/moderation/safetyCases.js";
import { disposeChildSafetyMaterial, type Remover } from "../lib/reports/childSafetyDisposal.js";
import { contentRowOfObject } from "../lib/objectAccess.js";
import { judgeJobResult } from "../lib/maintenance.js";

const PREFIX = "t-csdisp-";
const RUN = randomUUID().slice(0, 6);
const photos = photoBackgrounds();
const storage = new ObjectStorageService();
const factIds: number[] = [];
let factId = 0;
let admin = "";

async function user(opts: { isAdmin?: boolean } = {}): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Someone", pronouns: "they/them", isAdmin: opts.isAdmin ?? false,
    membershipTier: opts.isAdmin ? "legendary" : "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

async function overhype(ownerId: string): Promise<{ id: number; slug: string; filePath: string }> {
  const slug = `cs${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const filePath = await storage.uploadObjectBuffer({ subPath: `memes/${slug}.jpg`, buffer: solidJpeg(64, 64), contentType: "image/jpeg" });
  const [row] = await db.insert(overhypesTable).values({
    factId, createdById: ownerId, templateId: "legacy", renderedFactText: `Someone lifts ${RUN}`, imageUrl: `/api/overhypes/${slug}/image`,
    permalinkSlug: slug, isPublic: true,
  } as never).returning({ id: overhypesTable.id });
  return { id: row!.id, slug, filePath };
}

const asReq = (userId: string | null) => ({ user: userId ? { id: userId, isRealAdmin: false } : undefined }) as unknown as Request;

function legal(over: Partial<ReportSubmission>): ReportSubmission {
  return {
    kind: "overhype", key: "", category: "minor", intimate: false, details: null, form: {}, intake: "legal",
    reporterUserId: null, reporterName: "A Person", reporterEmail: `p-${randomUUID()}@test.local`, addressHash: `addr-${randomUUID()}`, networkHash: null,
    ...over,
  };
}

async function resetLimits(): Promise<void> {
  await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%reports.%'`);
}

/** A fake remover: records deletes, optionally failing on a path or waiting on a gate first. */
function remover(opts: { failOn?: (p: string) => boolean; gate?: Promise<void>; onReached?: () => void } = {}): Remover & { deleted: string[] } {
  const deleted: string[] = [];
  return {
    deleted,
    async deleteObject(p: string) {
      opts.onReached?.();
      if (opts.gate) await opts.gate;
      if (opts.failOn?.(p)) throw new Error(`storage refused ${p}`);
      deleted.push(p);
    },
  } as Remover & { deleted: string[] };
}

/** Phase 14's purge, simulated on the test database: the case's evidence is destroyed. */
async function evidenceDestroyed(quarantineId: number): Promise<void> {
  await db.update(ncmecReportsTable).set({ evidenceDeletedAt: new Date() }).where(eq(ncmecReportsTable.quarantineId, quarantineId));
}

/** An Overhype reported as involving a minor and handed to child safety, with a copy an earlier report made. */
async function governedOverhype(): Promise<{ owner: string; m: { id: number; slug: string; filePath: string }; quarantineId: number; reportId: number; copyPath: string }> {
  await resetLimits();
  const owner = await user();
  const m = await overhype(owner);
  await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
  const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
  const { quarantineId } = await confirmChildSafety(r!.id, admin, null);
  // A copy without the governed marker (made after the decision): still governed.
  const [claim] = await db.insert(preservationClaimsTable).values({ targetKind: "overhype", targetKey: String(m.id), kind: "copy", material: {}, satisfiedAt: new Date() }).returning();
  const copyPath = `/objects/restricted/handling/${RUN}-${randomUUID()}.jpg`;
  await db.insert(handlingCopiesTable).values({ claimId: claim!.id, targetKind: "overhype", targetKey: String(m.id), objectPath: copyPath });
  return { owner, m, quarantineId: quarantineId!, reportId: r!.id, copyPath };
}

const only = (id: number) => [{ kind: "overhype" as const, key: String(id) }];

async function audits(kind: string, key: string): Promise<number> {
  const r = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM admin_actions WHERE action = 'child_safety_disposal' AND detail->>'kind' = ${kind} AND detail->>'key' = ${key}`);
  return r.rows[0]!.n;
}

async function holdOpen(kind: string, key: string): Promise<boolean> {
  const rows = await db.select({ id: preservationClaimsTable.id }).from(preservationClaimsTable).where(and(
    eq(preservationClaimsTable.targetKind, kind as never), eq(preservationClaimsTable.targetKey, key), eq(preservationClaimsTable.kind, "hold"), isNull(preservationClaimsTable.releasedAt)));
  return rows.length > 0;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("reports.childSafetyDisposal", () => {
before(async () => {
  await resetLimits();
  photos.setUp();
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} disposes ${RUN}.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factId = f.id;
  factIds.push(f.id);
  admin = await user({ isAdmin: true });
});

after(async () => {
  await db.execute(sql`DELETE FROM overhypes WHERE created_by_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM user_ai_images WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM upload_image_metadata WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)).catch(() => undefined);
  await db.delete(factsTable).where(inArray(factsTable.id, factIds)).catch(() => undefined);
  await photos.tearDown();
});

describe("child-safety disposal", () => {
  it("an eligible item loses its copies, its original and its row, once; it stays restricted and its hold is released", async () => {
    const { m, quarantineId, copyPath } = await governedOverhype();
    const before = await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) });
    assert.equal(before.destroyed, 0, "nothing while the case still holds its evidence");

    await evidenceDestroyed(quarantineId);
    const rm = remover();
    const out = await disposeChildSafetyMaterial({ storage: rm, only: only(m.id) });
    assert.deepEqual(out, { destroyed: 1, failed: 0 });
    assert.ok(rm.deleted.includes(copyPath), "the unmarked handling copy is destroyed");
    assert.ok(rm.deleted.includes(m.filePath), "the original's file is destroyed");
    assert.equal((await db.select().from(overhypesTable).where(eq(overhypesTable.id, m.id))).length, 0, "the row is gone");
    const copies = await db.select().from(handlingCopiesTable).where(and(eq(handlingCopiesTable.targetKind, "overhype"), eq(handlingCopiesTable.targetKey, String(m.id))));
    assert.ok(copies.length > 0 && copies.every((c) => c.destroyedAt !== null));
    assert.equal(await holdOpen("overhype", String(m.id)), false);
    assert.equal(await isRestricted("overhype", m.id), true, "the child-safety restriction is never lifted");
    assert.equal(await audits("overhype", String(m.id)), 1);
    const [entry] = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.action, "child_safety_disposal"), sql`${adminActionsTable.detail}->>'key' = ${String(m.id)}`));
    assert.deepEqual((entry!.detail as { cases: number[] }).cases, [quarantineId]);
    const [c] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.quarantineId, quarantineId));
    assert.ok(c!.evidenceDeletedAt, "the case is untouched");

    const again = await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) });
    assert.deepEqual(again, { destroyed: 0, failed: 0 }, "a completed item is never selected again");
    assert.equal(await audits("overhype", String(m.id)), 1);

    // A report after completion finds nothing: no claim protects material, no copy is made.
    await resetLimits();
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "about_me" }), asReq(null));
    const blocking = await db.select().from(preservationClaimsTable).where(and(
      eq(preservationClaimsTable.targetKind, "overhype"), eq(preservationClaimsTable.targetKey, String(m.id)),
      isNull(preservationClaimsTable.releasedAt), isNull(preservationClaimsTable.satisfiedAt), isNull(preservationClaimsTable.unavailableAt)));
    assert.equal(blocking.length, 0);
  });

  it("an item deleted by its owner and still restorable is disposed of too", async () => {
    const { m, quarantineId } = await governedOverhype();
    await db.update(overhypesTable).set({ deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) } as never).where(eq(overhypesTable.id, m.id));
    await evidenceDestroyed(quarantineId);
    const out = await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) });
    assert.equal(out.destroyed, 1);
    assert.equal((await db.select().from(overhypesTable).where(eq(overhypesTable.id, m.id))).length, 0, "nothing for a cancelled deletion to bring back");
  });

  it("a second case without its evidence destroyed keeps the item", async () => {
    const { m, quarantineId } = await governedOverhype();
    await evidenceDestroyed(quarantineId);
    const [q2] = await db.insert(quarantinedOverhypesTable).values({
      evidenceObjectPath: `/objects/restricted/quarantine/${RUN}-${randomUUID()}.jpg`, source: "human_report", reportIntent: true,
      requestMetadata: { targetKind: "overhype", targetKey: String(m.id) },
    } as never).returning({ id: quarantinedOverhypesTable.id });
    // No case row yet: the missing case keeps it.
    assert.equal((await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) })).destroyed, 0);
    await recoverMissingCaseRows();
    // A case row without the mark keeps it.
    assert.equal((await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) })).destroyed, 0);
    assert.equal(await holdOpen("overhype", String(m.id)), true);
    await evidenceDestroyed(q2!.id);
    assert.equal((await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) })).destroyed, 1, "both cases destroyed: now it goes");
  });

  it("an open report of any category, or another report's unsatisfied claim, keeps the item", async () => {
    const { m, quarantineId } = await governedOverhype();
    await evidenceDestroyed(quarantineId);
    // An open copyright-style report whose copy claim is already satisfied.
    await resetLimits();
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "about_me" }), asReq(null));
    assert.deepEqual(await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) }), { destroyed: 0, failed: 0 }, "an open report keeps it");
    await db.update(contentReportsTable).set({ status: "closed", closedAt: new Date() })
      .where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    // Another report's claim, not yet satisfied.
    await db.insert(preservationClaimsTable).values({ targetKind: "overhype", targetKey: String(m.id), kind: "copy", material: { objectPaths: [m.filePath] } });
    assert.deepEqual(await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) }), { destroyed: 0, failed: 0 }, "an unsatisfied claim keeps it, never a failure to retry");
    assert.equal((await db.select().from(overhypesTable).where(eq(overhypesTable.id, m.id))).length, 1);
  });

  it("a fact handed to child safety has no case, so it is never disposed of", async () => {
    await resetLimits();
    const f = await insertLiveFact({ text: `${PREFIX}{NAME} text ${randomUUID()}.`, canonicalText: "y", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
    factIds.push(f.id);
    await submitReport(legal({ kind: "fact", key: String(f.id), category: "minor" }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "fact"), eq(contentReportsTable.targetKey, String(f.id))));
    await confirmChildSafety(r!.id, admin, null);
    await disposeChildSafetyMaterial({ storage: remover() });
    assert.equal(await holdOpen("fact", String(f.id)), true);
  });

  it("a storage failure leaves the database obligations in place, fails loudly, and the next run completes", async () => {
    const { m, quarantineId, copyPath } = await governedOverhype();
    await evidenceDestroyed(quarantineId);
    const failing = remover({ failOn: (p) => p === m.filePath });
    const out = await disposeChildSafetyMaterial({ storage: failing, only: only(m.id) });
    assert.deepEqual(out, { destroyed: 0, failed: 1 });
    assert.ok(failing.deleted.includes(copyPath), "the copy deleted before the failure stays deleted");
    assert.equal(await holdOpen("overhype", String(m.id)), true, "the hold stays");
    assert.equal((await db.select().from(overhypesTable).where(eq(overhypesTable.id, m.id))).length, 1, "the row stays");
    const copies = await db.select().from(handlingCopiesTable).where(and(eq(handlingCopiesTable.targetKind, "overhype"), eq(handlingCopiesTable.targetKey, String(m.id))));
    assert.ok(copies.some((c) => c.destroyedAt === null), "the copy rows roll back");
    assert.equal(await audits("overhype", String(m.id)), 0);
    assert.equal((await disposeChildSafetyMaterial({ storage: remover(), only: only(m.id) })).destroyed, 1);
  });

  it("items that keep failing never hold back the ones after them (#1655)", async () => {
    const items = [];
    for (let i = 0; i < 3; i++) items.push(await governedOverhype());
    for (const it of items) await evidenceDestroyed(it.quarantineId);
    const scope = items.map((it) => ({ kind: "overhype" as const, key: String(it.m.id) }));
    // Pages of one, in the order a run takes them: the first two fail on every run.
    const order = [...items].sort((a, b) => (String(a.m.id) < String(b.m.id) ? -1 : 1));
    const stuck = new Set(order.slice(0, 2).map((it) => it.copyPath));
    const failing = remover({ failOn: (p) => stuck.has(p) });
    assert.deepEqual(await disposeChildSafetyMaterial({ storage: failing, only: scope, pageSize: 1 }), { destroyed: 1, failed: 2 }, "every item is attempted once in the run");
    assert.equal(await holdOpen("overhype", String(order[2]!.m.id)), false, "the one after them is finished");
    assert.equal(await holdOpen("overhype", String(order[0]!.m.id)), true);
    assert.deepEqual(await disposeChildSafetyMaterial({ storage: remover(), only: scope, pageSize: 1 }), { destroyed: 2, failed: 0 }, "the next run starts again from the first and completes them");
  });

  it("legal intake during a disposal waits for it, then finds the material gone", async () => {
    const { m, quarantineId } = await governedOverhype();
    await evidenceDestroyed(quarantineId);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    await resetLimits();
    let deleting!: () => void;
    const reached = new Promise<void>((resolve) => { deleting = resolve; });
    const disposal = disposeChildSafetyMaterial({ storage: remover({ gate, onReached: deleting }), only: only(m.id) });
    await reached;
    const intake = submitReport(legal({ kind: "overhype", key: m.slug, category: "about_me" }), asReq(null));
    await waitForLockWaiters(1).finally(open);
    const [out] = await Promise.all([disposal, intake]);
    assert.equal(out.destroyed, 1);
    const late = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.category, "about_me"), sql`${contentReportsTable.targetSnapshot}->>'slug' = ${m.slug} OR ${contentReportsTable.targetKey} = ${m.slug}`));
    const blocking = await db.select().from(preservationClaimsTable).where(and(
      eq(preservationClaimsTable.targetKind, "overhype"), eq(preservationClaimsTable.targetKey, String(m.id)),
      isNull(preservationClaimsTable.releasedAt), isNull(preservationClaimsTable.satisfiedAt), isNull(preservationClaimsTable.unavailableAt)));
    assert.equal(blocking.length, 0, "no claim names material that was destroyed under it");
    assert.ok(late.length <= 1);
  });

  it("a governed file another row still names is not disposed of, stays refused, and fails loudly", async () => {
    const owner = await user();
    const path = await storage.uploadObjectBuffer({ subPath: `uploads/${RUN}-${randomUUID()}.png`, buffer: solidJpeg(32, 32), contentType: "image/png" });
    const [a] = await db.insert(userAiImagesTable).values({ userId: owner, factId, gender: "neutral", storagePath: path, imageType: "member_picture", permalinkSlug: `cs${randomUUID().slice(0, 8)}` } as never).returning({ id: userAiImagesTable.id });
    await db.insert(userAiImagesTable).values({ userId: owner, factId, gender: "neutral", storagePath: path, imageType: "reference" } as never);
    const key = String(a!.id);
    await db.insert(preservationClaimsTable).values({ targetKind: "ai_image", targetKey: key, kind: "hold", material: { objectPaths: [path], ownerId: owner } });
    await db.transaction((tx) => placeRestriction(tx, { kind: "ai_image", key, cause: "child_safety", reportId: null, placedBy: admin }));
    const [q] = await db.insert(quarantinedOverhypesTable).values({
      evidenceObjectPath: `/objects/restricted/quarantine/${RUN}-${randomUUID()}.jpg`, source: "human_report", reportIntent: true,
      requestMetadata: { targetKind: "ai_image", targetKey: key },
    } as never).returning({ id: quarantinedOverhypesTable.id });
    await recoverMissingCaseRows();
    await evidenceDestroyed(q!.id);

    const rm = remover();
    const out = await disposeChildSafetyMaterial({ storage: rm, only: [{ kind: "ai_image", key }] });
    assert.deepEqual(out, { destroyed: 0, failed: 1 });
    assert.equal(rm.deleted.length, 0, "nothing is deleted");
    assert.equal(await holdOpen("ai_image", key), true);
    const served = await contentRowOfObject(path);
    assert.ok(served && served.kind === "other" && served.restricted, "the serving path still refuses the file");
    assert.equal(await audits("ai_image", key), 0);
  });

  it("a governed photo that was maxed loses its photo, its larger copy and its row; its run keeps its place (PLAN_PHASE17_MEME_MAXIT.md D4)", async () => {
    const owner = await user();
    const path = await storage.uploadObjectBuffer({ subPath: `uploads/${RUN}-${randomUUID()}.jpg`, buffer: solidJpeg(32, 32), contentType: "image/jpeg" });
    const larger = await storage.uploadObjectBuffer({ subPath: `photo-maxed/${RUN}-${randomUUID()}.png`, buffer: solidJpeg(96, 96), contentType: "image/png" });
    await db.insert(uploadImageMetadataTable).values({ objectPath: path, width: 32, height: 32, fileSizeBytes: 100, userId: owner } as never);
    // A done photo run: its own run names the larger copy, and has no picture by its source check.
    const [run] = await db.insert(pictureEnlargementsTable).values({
      sourceKind: "photo", photoPath: path, userId: owner, requestId: randomUUID(), state: "done", periodRef: "day:2026-12-18", factor: 3,
      enlargedPath: larger, outputWidth: 96, outputHeight: 96, finishedAt: new Date(),
    }).returning({ id: pictureEnlargementsTable.id });
    await db.insert(preservationClaimsTable).values({ targetKind: "photo", targetKey: path, kind: "hold", material: { objectPaths: [path, larger], ownerId: owner } });
    await db.transaction((tx) => placeRestriction(tx, { kind: "photo", key: path, cause: "child_safety", reportId: null, placedBy: admin }));
    const [q] = await db.insert(quarantinedOverhypesTable).values({
      evidenceObjectPath: `/objects/restricted/quarantine/${RUN}-${randomUUID()}.jpg`, source: "human_report", reportIntent: true,
      requestMetadata: { targetKind: "photo", targetKey: path },
    } as never).returning({ id: quarantinedOverhypesTable.id });
    await recoverMissingCaseRows();
    await evidenceDestroyed(q!.id);

    const rm = remover();
    const out = await disposeChildSafetyMaterial({ storage: rm, only: [{ kind: "photo", key: path }] });
    assert.deepEqual(out, { destroyed: 1, failed: 0 }, "its own run's larger copy is not another row naming the file");
    assert.ok(rm.deleted.includes(path) && rm.deleted.includes(larger), "both files are destroyed");
    assert.equal(await holdOpen("photo", path), false);
    assert.equal((await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, path))).length, 0, "the row is gone");
    const [after] = await db.select().from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.id, run!.id));
    assert.equal(after!.state, "done", "the run stays, and keeps its place in the allowance");
    assert.equal(after!.photoPath, null, "unnamed, by its foreign key");
  });

  it("a disposal failure fails the daily maintenance judgement", () => {
    const base = { realerted: 0, copiesMade: 0, copiesPending: 0, copiesExpired: 0, childSafetyDestroyed: 0, contactsCleared: 0 };
    assert.equal(judgeJobResult("reports-upkeep", { ...base, childSafetyFailed: 0 }), null);
    assert.match(judgeJobResult("reports-upkeep", { ...base, childSafetyFailed: 2 }) ?? "", /could not complete/);
  });
});
});
