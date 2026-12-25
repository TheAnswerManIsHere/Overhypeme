/**
 * @purpose "Max it" for Overhypes, step 2 (PLAN_PHASE17_MEME_MAXIT.md D5, D6, D7; Testing Plan "Redraw", "Serving", "Reports", "Lifecycle and identification", "Size"): a maxed source's Overhypes, earlier and later, each get one larger file drawn with the Overhype's frozen caption runs, framing, ratio and recorded watermark choice after the fact and the name change; an Overhype without a recorded choice is never redrawn; a deletion during a redraw publishes nothing; a failed redraw is retried free and then left; the larger file is served only by the full representation, to the Overhype's own audience; it carries its own provenance and watermark chained to the enlarged source; it follows the Overhype through purge and reports; a 512 px photo's Overhypes are each larger than their canvas and a 6,000 × 3,375 photo's Overhype is larger than 6,000 px wide; and every file the Overhype inventory oracle prints is classified.
 * @subsystem studio
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import sharp from "sharp";
import request from "supertest";
import { eq, inArray, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  asyncJobsTable, factsTable, imageProvenanceTable, legalAcceptancesTable, overhypeEnlargementsTable, overhypesTable, membershipEntitlementsTable,
  membershipHistoryTable, pictureEnlargementsTable, storedFileDeletionsTable, uploadImageMetadataTable, usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import overhypesRouter from "../routes/overhypes.js";
import { recomputeMembership } from "../lib/membershipSources.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { contentRowOfObject } from "../lib/objectAccess.js";
import { originalPaths, resolveTarget } from "../lib/reports/targets.js";
import { recordedVersions } from "../lib/reports/representation.js";
import { createOverhypeRecord, type OverhypeAuthorizationDecisions } from "../lib/createOverhypeRecord.js";
import { enlargementAllowance } from "../lib/enlargements/allowance.js";
import {
  OVERHYPE_ENLARGEMENT_FAILURES, OVERHYPE_ENLARGEMENT_QUEUE, OVERHYPE_REDRAW_MAX_FAILURES, overhypeEnlargementHandler, runOverhypeEnlargementPass, scheduleOverhypeRedraws,
} from "../lib/enlargements/overhypes.js";
import { plannedEnlargement } from "../lib/enlargements/recipe.js";
import { seedvrUpscale } from "./helpers/upscalerDouble.js";
import { finishAndStore } from "../lib/provenance/records.js";
import { readWatermark } from "../lib/provenance/watermark.js";
import { overhypeEnlargedKey, overhypeKey, overhypeSlugOfObjectPath } from "../lib/storageKeys.js";
import { queueStoredFileDeletions, runStoredFileCleanup } from "../lib/storedFileDeletions.js";
import { JobInvocation, JobOwnershipLostError, runAsInvocation } from "../lib/jobFence.js";
import { runContentPurger } from "../jobs/contentPurger.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { markedPictures, unmarkedPictures } from "./helpers/unmarkedPictures.js";

const photos = photoBackgrounds();
const PREFIX = `t-mmaxdraw-${randomUUID().slice(0, 6)}-`;
const storage = new ObjectStorageService();
const DECISIONS: OverhypeAuthorizationDecisions = { overhype_private_visibility: true, overhype_rate_limit_high: true, remove_watermark: true };
const factIds: number[] = [];
let factId = 0;

const token = async () => Number((await db.execute<{ t: string }>(sql`SELECT nextval('membership_source_state_seq') AS t`)).rows[0]!.t);

async function legendary(name = "Alex"): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: name, pronouns: "they/them",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  await db.insert(membershipEntitlementsTable).values({
    userId: id, sourceType: "admin_grant", lifecycleStatus: "active", grantedByAdminLabel: "test admin", grantReason: "Overhype redraw test",
    sourceStateAsOf: await token(),
  });
  await db.transaction((tx) => recomputeMembership(tx, id, { asOf: new Date() }));
  return id;
}

/** A photo with texture, so an Overhype of it is not a flat colour (a red block `block` px high, top left); confirmed by its member, with its own provenance record. */
async function photo(userId: string, size: { width: number; height: number }, block = Math.round(size.height / 2)): Promise<string> {
  const bytes = await sharp({ create: { ...size, channels: 3, background: "#4a7" } })
    .composite([{ input: await sharp({ create: { width: Math.round(size.width / 2), height: block, channels: 3, background: "#c52" } }).png().toBuffer(), top: 0, left: 0 }])
    .jpeg().toBuffer();
  const { objectPath } = await finishAndStore({
    store: storage, subPathFor: () => `uploads/test-${randomUUID()}`, aclPolicy: { owner: userId, visibility: "private" },
    bytes, kind: "upload", actor: { kind: "member", userId, email: null }, stamp: false, snapshot: { variant: "test" },
  });
  await db.insert(uploadImageMetadataTable).values({ objectPath, width: size.width, height: size.height, fileSizeBytes: bytes.length, userId } as never);
  await db.insert(legalAcceptancesTable).values({ userId, document: "photo", version: "2026-11-30", uploadObjectPath: objectPath } as never);
  return objectPath;
}

async function overhype(userId: string, uploadKey: string, opts: { aspectRatio?: "landscape" | "square" | "portrait"; watermark?: boolean; isPublic?: boolean; framingTransform?: { offsetX: number; offsetY: number } } = {}) {
  const saved = await createOverhypeRecord({
    userId, factId, imageSource: { type: "upload", uploadKey }, aspectRatio: opts.aspectRatio ?? "landscape",
    watermark: opts.watermark ?? true, isPublic: opts.isPublic ?? true, decisions: DECISIONS, framingTransform: opts.framingTransform,
  });
  const [row] = await db.select().from(overhypesTable).where(eq(overhypesTable.id, saved.overhypeId));
  return row!;
}

/** A done photo run of `photoPath`: the larger original stored with its record, as the job publishes it. */
async function maxedPhoto(userId: string, photoPath: string, size: { width: number; height: number }) {
  const { factor, output } = plannedEnlargement(size);
  const original = await bytesAt(photoPath);
  const { bytes: big, size: back } = await seedvrUpscale(original!, size, factor);
  const [src] = await db.select({ id: imageProvenanceTable.id }).from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, photoPath));
  const { objectPath } = await finishAndStore({
    store: storage, subPathFor: (e) => `photo-maxed/test-${randomUUID()}.${e}`, bytes: big, kind: "ai_enlarged",
    actor: { kind: "member", userId, email: null }, stamp: false, sourceProvenanceId: src!.id, snapshot: { test: true },
  });
  const [run] = await db.transaction(async (tx) => {
    const r = await tx.insert(pictureEnlargementsTable).values({
      sourceKind: "photo", photoPath, userId, requestId: randomUUID(), state: "done", periodRef: (await enlargementAllowance(userId)).periodRef,
      factor, sourceWidth: size.width, sourceHeight: size.height, intendedWidth: output.width, intendedHeight: output.height,
      outputWidth: back.width, outputHeight: back.height, enlargedPath: objectPath, finishedAt: new Date(),
    }).returning();
    // As the job does with the run's done (D5).
    await scheduleOverhypeRedraws(tx, { runId: r[0]!.id });
    return r;
  });
  return run!;
}

const rowsOf = (overhypeId: number) => db.select().from(overhypeEnlargementsTable).where(eq(overhypeEnlargementsTable.overhypeId, overhypeId)).orderBy(overhypeEnlargementsTable.id);
const runRedraw = (rowId: number) => overhypeEnlargementHandler.run({ overhypeEnlargementId: rowId }, {} as never);

async function bytesAt(objectPath: string): Promise<Buffer | null> {
  try {
    const res = await storage.downloadObject(await storage.getObjectEntityFile(storage.normalizeObjectEntityPath(objectPath)));
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

const binary = (res: request.Test) => res.buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on("data", (d: Buffer) => c.push(d)); r.on("end", () => cb(null, Buffer.concat(c))); });
const app = (userId: string | null) => buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, overhypesRouter);

describe('"Max it" for Overhypes, step 2: the larger Overhype', () => {
  unmarkedPictures();
  before(async () => {
    photos.setUp();
    const f = await insertLiveFact({ text: `${PREFIX} {NAME} {outruns|outrun} the sunrise.`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: `${PREFIX} They outrun the sunrise.` }, buildPlaceholderGag());
    factIds.push(f!.id);
    factId = f!.id;
  });
  after(async () => {
    await photos.tearDown();
    const users = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`))).map((u) => u.id);
    if (users.length) {
      const rows = await db.select({ id: overhypeEnlargementsTable.id }).from(overhypeEnlargementsTable)
        .innerJoin(overhypesTable, eq(overhypesTable.id, overhypeEnlargementsTable.overhypeId)).where(inArray(overhypesTable.createdById, users));
      if (rows.length) await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, rows.map((r) => `overhype-enlargement:${r.id}`)));
      await db.delete(overhypesTable).where(inArray(overhypesTable.createdById, users));
      await db.delete(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.userId, users));
    }
    await db.delete(membershipHistoryTable).where(like(membershipHistoryTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  });

  it("records the watermark choice on save (D6)", async () => {
    const id = await legendary();
    const p = await photo(id, { width: 700, height: 600 });
    assert.equal((await overhype(id, p, { watermark: false })).watermark, false);
    assert.equal((await overhype(id, p)).watermark, true);
  });

  it("redraws an earlier Overhype with its frozen words and marks after the name changes, larger, traced and watermarked", async () => {
    const id = await legendary("Alex");
    const p = await photo(id, { width: 700, height: 600 });
    const m = await overhype(id, p, { watermark: false });
    const [bake] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, `/objects/${overhypeKey(m.permalinkSlug, "jpg")}`));
    const before = await bytesAt(`/objects/${overhypeKey(m.permalinkSlug, "jpg")}`);
    // The creator's name today is never read again (D5, Risks). A fact's wording cannot change once it
    // exists (migration 0141), so the name is the part of a caption that can.
    await db.update(usersTable).set({ displayName: "Renamed" }).where(eq(usersTable.id, id));
    {
      const run = await maxedPhoto(id, p, { width: 700, height: 600 });
      const [row] = await rowsOf(m.id);
      assert.ok(row, "the run's completion scheduled the earlier Overhype");
      assert.equal(row!.enlargementId, run.id);
      const result = await markedPictures(() => runRedraw(row!.id));
      assert.equal(result.ok, true, JSON.stringify(result));
      const [done] = await rowsOf(m.id);
      assert.equal(done!.state, "done");
      assert.match(done!.path!, new RegExp(`/${m.permalinkSlug}-max-${done!.id}-\\d+\\.jpg$`));
      assert.equal(overhypeSlugOfObjectPath(done!.path!), m.permalinkSlug, "the larger file is recognised as the Overhype's");
      const larger = await bytesAt(done!.path!);
      const [b, l] = [await sharp(before!).metadata(), await sharp(larger!).metadata()];
      assert.ok(l.width! > b.width!, `larger: ${l.width} > ${b.width}`);
      assert.ok(l.width! * l.height! <= 36_000_000);
      assert.ok(Math.abs(l.width! / l.height! - 16 / 9) < 0.01, "the same ratio");
      assert.deepEqual([done!.width, done!.height], [l.width, l.height]);
      const [rec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, done!.path!));
      const [enlargedRec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, run.enlargedPath!));
      assert.equal(rec!.sourceProvenanceId, enlargedRec!.id, "chained to the enlarged photo's record");
      assert.equal(rec!.overhypeSlug, m.permalinkSlug);
      const snap = rec!.snapshot as Record<string, unknown>;
      const bakeSnap = bake!.snapshot as Record<string, unknown>;
      assert.deepEqual(snap["captionRuns"], bakeSnap["captionRuns"], "the frozen caption runs, not today's name");
      assert.match(String(snap["caption"]), /Alex outrun the sunrise/);
      assert.equal(snap["watermark"], false, "the recorded choice");
      assert.deepEqual(snap["framingTransform"], bakeSnap["framingTransform"]);
      assert.equal((await readWatermark(larger!))?.id, rec!.id, "a new invisible watermark naming its own record");
      assert.ok((await bytesAt(`/objects/${overhypeKey(m.permalinkSlug, "jpg")}`))!.equals(before!), "the Overhype's own file is never rewritten");
      assert.equal((await enlargementAllowance(id)).used, 1, "the redraw takes no place");
    }
  });

  it("schedules an Overhype saved after its source was maxed, and never an Overhype without a recorded choice (Q2: 1)", async () => {
    const id = await legendary();
    const p = await photo(id, { width: 700, height: 600 });
    const legacy = await overhype(id, p);
    await db.update(overhypesTable).set({ watermark: null }).where(eq(overhypesTable.id, legacy.id));
    await maxedPhoto(id, p, { width: 700, height: 600 });
    assert.equal((await rowsOf(legacy.id)).length, 0);
    const later = await overhype(id, p, { aspectRatio: "portrait" });
    const [row] = await rowsOf(later.id);
    assert.ok(row, "the save scheduled it");
    assert.equal((await runRedraw(row!.id)).ok, true);
    await runOverhypeEnlargementPass();
    assert.equal((await rowsOf(legacy.id)).length, 0, "the pass never redraws it either");
  });

  it("serves the larger file only at the full representation, to the Overhype's own audience", async () => {
    const id = await legendary();
    const other = await legendary("Other");
    const p = await photo(id, { width: 700, height: 600 });
    const m = await overhype(id, p, { isPublic: false });
    const own = `/objects/${overhypeKey(m.permalinkSlug, "jpg")}`;
    const unmaxed = await binary(request(app(id)).get(`/api/overhypes/${m.permalinkSlug}/full`));
    assert.equal(unmaxed.status, 200);
    assert.ok((unmaxed.body as Buffer).equals((await bytesAt(own))!), "before: the Overhype's own file");
    assert.match(String(unmaxed.headers["cache-control"]), /no-store/);
    await maxedPhoto(id, p, { width: 700, height: 600 });
    const [row] = await rowsOf(m.id);
    await runRedraw(row!.id);
    const [done] = await rowsOf(m.id);
    const full = await binary(request(app(id)).get(`/api/overhypes/${m.permalinkSlug}/full`));
    assert.equal(full.status, 200);
    assert.ok((full.body as Buffer).equals((await bytesAt(done!.path!))!), "after: the larger file");
    assert.match(String(full.headers["cache-control"]), /no-store/, "a private Overhype's is never cached");
    const image = await binary(request(app(id)).get(`/api/overhypes/${m.permalinkSlug}/image`));
    assert.ok((image.body as Buffer).equals((await bytesAt(own))!), "inline display unchanged, byte for byte");
    assert.equal((await request(app(other)).get(`/api/overhypes/${m.permalinkSlug}/full`)).status, 404, "a private Overhype's larger file is its owner's only");
    assert.equal((await request(app(null)).get(`/api/overhypes/${m.permalinkSlug}/full`)).status, 404);
    await db.update(overhypesTable).set({ isPublic: true }).where(eq(overhypesTable.id, m.id));
    const pub = await request(app(null)).get(`/api/overhypes/${m.permalinkSlug}/full`);
    assert.equal(pub.status, 200);
    assert.ok(String(pub.headers["etag"]).includes(`overhype-${m.permalinkSlug}-full-${done!.id}`), "its own cache identity, naming the row");
    assert.deepEqual(await contentRowOfObject(done!.path!), await contentRowOfObject(own), "the Overhype's file, live and private with it");
  });

  it("an Overhype deleted during its redraw publishes nothing; the pass schedules it again once restored", async () => {
    const id = await legendary();
    const p = await photo(id, { width: 700, height: 600 });
    const m = await overhype(id, p);
    await maxedPhoto(id, p, { width: 700, height: 600 });
    const [row] = await rowsOf(m.id);
    await db.update(overhypesTable).set({ deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) }).where(eq(overhypesTable.id, m.id));
    await runRedraw(row!.id);
    const [failed] = await rowsOf(m.id);
    assert.equal(failed!.state, "failed");
    assert.equal(failed!.failureCode, OVERHYPE_ENLARGEMENT_FAILURES.gone);
    await runOverhypeEnlargementPass();
    assert.equal((await rowsOf(m.id)).length, 1, "a deleted Overhype is owed nothing");
    await db.update(overhypesTable).set({ deletedAt: null, purgeAfter: null }).where(eq(overhypesTable.id, m.id));
    await runOverhypeEnlargementPass();
    const rows = await rowsOf(m.id);
    assert.equal(rows.length, 2, "restored from Recently deleted, it is owed its larger file again");
    assert.equal((await runRedraw(rows[1]!.id)).ok, true);
  });

  it("a failed redraw is retried free, and left after its failures run out", async () => {
    const id = await legendary();
    const p = await photo(id, { width: 700, height: 600 });
    const m = await overhype(id, p);
    await maxedPhoto(id, p, { width: 700, height: 600 });
    for (let i = 0; i < OVERHYPE_REDRAW_MAX_FAILURES; i++) {
      const [open] = (await rowsOf(m.id)).filter((r) => r.state === "queued");
      assert.ok(open, `attempt ${i + 1} scheduled`);
      await db.update(overhypeEnlargementsTable).set({ state: "failed", failureCode: OVERHYPE_ENLARGEMENT_FAILURES.stranded, updatedAt: new Date(Date.now() - 3_600_000) })
        .where(eq(overhypeEnlargementsTable.id, open!.id));
      await runOverhypeEnlargementPass();
    }
    assert.equal((await rowsOf(m.id)).filter((r) => r.state === "queued").length, 0, "no fourth attempt on its own");
    assert.equal((await enlargementAllowance(id)).used, 1, "no place spent by any retry");
  });

  it("follows the Overhype through reports and its purge", async () => {
    const id = await legendary();
    const p = await photo(id, { width: 700, height: 600 });
    const m = await overhype(id, p);
    const own = `/objects/${overhypeKey(m.permalinkSlug, "jpg")}`;
    const early = await resolveTarget("overhype", m.permalinkSlug);
    assert.deepEqual((early.snapshot as { served: unknown }).served, { screen: own, full: null }, "a report before publication keeps the version it saw");
    assert.deepEqual(recordedVersions({ targetKind: "overhype", targetSnapshot: early.snapshot } as never)?.map((v) => v.path), [own],
      "the page version alone: a larger file being made, or published later, never stands in for it (D7)");
    await maxedPhoto(id, p, { width: 700, height: 600 });
    const [row] = await rowsOf(m.id);
    await runRedraw(row!.id);
    const [done] = await rowsOf(m.id);
    const target = await resolveTarget("overhype", m.permalinkSlug);
    assert.ok(target.material.objectPaths!.includes(done!.path!), "its larger file is preserved with it");
    assert.deepEqual((target.snapshot as { served: unknown }).served, { screen: own, full: done!.path });
    const versions = recordedVersions({ targetKind: "overhype", targetSnapshot: target.snapshot } as never);
    assert.deepEqual(versions?.map((v) => v.path), [done!.path, own], "both recorded, the larger first");
    assert.ok((await originalPaths("overhype", String(m.id))).includes(done!.path!));
    await db.update(overhypesTable).set({ deletedAt: new Date(Date.now() - 60_000), purgeAfter: new Date(Date.now() - 1000) }).where(eq(overhypesTable.id, m.id));
    await runContentPurger({ overhypeIds: [m.id] });
    assert.equal(await bytesAt(done!.path!), null, "the purge removes the larger file with the Overhype");
    assert.equal((await rowsOf(m.id)).length, 0);
    assert.ok(await bytesAt(p), "never the photo it was made from (S14)");
  });

  it("every attempt at a redraw names its own file: a retry after a stored-but-unpublished attempt publishes a new one, and the earlier name's cleanup never touches it (Codex round 1)", async () => {
    const id = await legendary();
    const size = { width: 900, height: 600 };
    const p = await photo(id, size);
    const m = await overhype(id, p);
    await maxedPhoto(id, p, size);
    const [row] = await rowsOf(m.id);
    // An earlier attempt stored its file and stopped before publishing; its removal failed, so its name waits in the queue.
    const earlier = `/objects/${overhypeEnlargedKey(m.permalinkSlug, row!.id, 1)}`;
    await storage.uploadObjectBuffer({ subPath: earlier.replace(/^\/objects\//, ""), buffer: Buffer.from("earlier attempt"), contentType: "image/jpeg" });
    await db.update(overhypeEnlargementsTable).set({ state: "running", path: earlier }).where(eq(overhypeEnlargementsTable.id, row!.id));
    await db.transaction((tx) => queueStoredFileDeletions(tx, [earlier], "enlargement_unpublished"));
    const result = await runRedraw(row!.id);
    assert.equal(result.ok, true, JSON.stringify(result));
    const [done] = await rowsOf(m.id);
    assert.equal(done!.state, "done");
    assert.notEqual(done!.path, earlier, "a new name, not the earlier attempt's");
    await runStoredFileCleanup({ paths: [earlier, done!.path!] });
    assert.equal(await bytesAt(earlier), null, "the earlier attempt's file is cleaned up");
    assert.ok(await bytesAt(done!.path!), "the published file survives the cleanup");
    const res = await request(app(id)).get(`/api/overhypes/${m.permalinkSlug}/full`);
    assert.equal(res.status, 200);
    assert.equal((await enlargementAllowance(id)).used, 1, "the run's one place, and none for the redraw");
  });

  it("a worker that lost its job after storing its file queues that file for deletion, and its successor's stands (Astra round 1)", async () => {
    const id = await legendary();
    const size = { width: 900, height: 600 };
    const p = await photo(id, size);
    const m = await overhype(id, p);
    await maxedPhoto(id, p, size);
    const [row] = await rowsOf(m.id);
    const [job] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, `overhype-enlargement:${row!.id}`));
    await db.update(asyncJobsTable).set({ status: "processing", leaseToken: "first", leaseExpiresAt: new Date(Date.now() + 60_000) } as never).where(eq(asyncJobsTable.id, job!.id));
    // Its upload lands after its job was given to a successor.
    const upload = ObjectStorageService.prototype.uploadObjectBuffer;
    let stored: string | null = null;
    ObjectStorageService.prototype.uploadObjectBuffer = async function (this: ObjectStorageService, args: Parameters<typeof upload>[0]) {
      const r = await upload.call(this, args);
      stored = `/objects/${args.subPath}`;
      await db.update(asyncJobsTable).set({ leaseToken: "successor" } as never).where(eq(asyncJobsTable.id, job!.id));
      return r;
    } as typeof upload;
    try {
      await assert.rejects(runAsInvocation(new JobInvocation(job!.id, OVERHYPE_ENLARGEMENT_QUEUE, "first"), () => runRedraw(row!.id)), JobOwnershipLostError);
    } finally {
      ObjectStorageService.prototype.uploadObjectBuffer = upload;
    }
    assert.ok(stored, "it stored a file");
    const [queued] = await db.select().from(storedFileDeletionsTable).where(eq(storedFileDeletionsTable.path, stored!));
    assert.ok(queued, "its file is queued for deletion");
    assert.equal(await bytesAt(stored!), null, "and removed");
    const [still] = await rowsOf(m.id);
    assert.equal(still!.state, "running", "nothing published; the successor's run decides");
    // The successor publishes under its own name, which the earlier cleanup never touched.
    await db.update(asyncJobsTable).set({ status: "pending", leaseToken: null } as never).where(eq(asyncJobsTable.id, job!.id));
    assert.equal((await runRedraw(row!.id)).ok, true);
    const [done] = await rowsOf(m.id);
    assert.equal(done!.state, "done");
    assert.notEqual(done!.path, stored);
    assert.ok(await bytesAt(done!.path!));
  });

  it("a larger file's name is recognised only in its exact shape", () => {
    const real = `/objects/${overhypeEnlargedKey("abc123", 7, 1766030000000)}`;
    assert.equal(overhypeSlugOfObjectPath(real), "abc123");
    assert.equal(overhypeSlugOfObjectPath(real.replace("-max-7-", "-max-7")), null);
    const prefix = /overhypes\/([0-9a-f]{2})\//.exec(real)![1]!;
    assert.equal(overhypeSlugOfObjectPath(real.replace(`overhypes/${prefix}/`, `overhypes/${prefix === "00" ? "01" : "00"}/`)), null, "another file's hash prefix");
    assert.equal(overhypeSlugOfObjectPath(real.replace(".jpg", ".png")), null);
  });

  it("a 512 px photo's square, landscape and portrait Overhypes are each larger than their canvas", async () => {
    const id = await legendary();
    const p = await photo(id, { width: 512, height: 512 });
    const overhypes = await Promise.all((["square", "landscape", "portrait"] as const).map((aspectRatio) => overhype(id, p, { aspectRatio })));
    await maxedPhoto(id, p, { width: 512, height: 512 });
    for (const m of overhypes) {
      const [row] = await rowsOf(m.id);
      const r = await runRedraw(row!.id);
      assert.equal(r.ok, true, `${m.aspectRatio}: ${JSON.stringify(r)}`);
      const [done] = await rowsOf(m.id);
      const canvas = { landscape: 1280, square: 1080, portrait: 720 }[m.aspectRatio as "landscape"];
      assert.ok(done!.width! > canvas, `${m.aspectRatio}: ${done!.width} > ${canvas}`);
    }
  });

  it("the redraw keeps the Overhype's framing when the upscaler stretched the picture (Issue #2073)", async () => {
    // 1,024 × 683 comes back 3,072 × 2,064, not 2,049: drawn at that ratio, the picture would sit up to 6 px off.
    const id = await legendary();
    const size = { width: 1024, height: 683 };
    const p = await photo(id, size, 68);
    /** The row, in fractions of the height, where the red block ends near the left edge. */
    const blockEnd = async (bytes: Buffer) => {
      const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const x = Math.round(info.width * 0.01);
      for (let y = 0; y < info.height; y++) {
        const i = (y * info.width + x) * info.channels;
        if (data[i + 1]! > data[i]!) return { y, height: info.height };
      }
      throw new Error("no edge");
    };
    for (const framingTransform of [undefined, { offsetX: 0, offsetY: 60 }, { offsetX: 0, offsetY: 999 }]) {
      const m = await overhype(id, p, { framingTransform });
      if (!framingTransform) await maxedPhoto(id, p, size);
      const [row] = await rowsOf(m.id);
      assert.equal((await runRedraw(row!.id)).ok, true);
      const [done] = await rowsOf(m.id);
      const own = await blockEnd((await bytesAt(`/objects/${overhypeKey(m.permalinkSlug, "jpg")}`))!);
      const larger = await blockEnd((await bytesAt(done!.path!))!);
      const expected = own.y * (larger.height / own.height);
      assert.ok(Math.abs(larger.y - expected) <= larger.height / own.height + 1, `offset ${framingTransform?.offsetY}: the block ends at row ${larger.y}, not ${expected.toFixed(1)} of ${larger.height}`);
    }
  });

  it("a 6,000 × 3,375 photo's Overhype is larger than 6,000 px wide and at most 36 MP", async () => {
    const id = await legendary();
    const size = { width: 6000, height: 3375 };
    const p = await photo(id, size);
    const m = await overhype(id, p);
    const before = await sharp((await bytesAt(`/objects/${overhypeKey(m.permalinkSlug, "jpg")}`))!).metadata();
    assert.equal(before.width, 6000, "today's cap");
    await maxedPhoto(id, p, size);
    const [row] = await rowsOf(m.id);
    assert.equal((await runRedraw(row!.id)).ok, true);
    const [done] = await rowsOf(m.id);
    assert.ok(done!.width! > 6000, `${done!.width}`);
    assert.ok(done!.width! * done!.height! <= 36_000_000);
  });

  describe("the Overhype inventory oracle (Testing Plan, Lifecycle and identification)", () => {
    // Every file that finds or handles an Overhype's stored file handles the larger one (it names one of the
    // larger-overhype helpers), or is recorded here as not needing to, with why.
    const HANDLES = /overhypeEnlargedPathsSql|overhypeFilePaths|overhypeEnlargedKey|publishedLargerOverhypeSql/;
    const DOES_NOT_TOUCH_FILES: Record<string, string> = {
      "lib/overhypeBake.ts": "bakes an Overhype's own file; the larger one is the redraw's",
      "lib/objectAccess.ts": "maps a path to its Overhype through `overhypeSlugOfObjectPath`, which recognises the larger file's key",
      // Screen-size copies (PLAN_SCREEN_SIZE_COPIES.md, *Sequencing with other plans*): copies are made of the
      // Overhype's own baked file only; the larger file is a download and full-view file and is never copied.
      "lib/createOverhypeRecord.ts": "requests the screen-size copies of the Overhype's own baked file, never of the larger one",
      "lib/pictureCopies/maker.ts": "a copy source is the Overhype's own file: `sourceOf` refuses the larger file's key",
      "lib/pictureCopies/work.ts": "names the Overhype's own baked key in SQL for the copy sweep; the larger file is never copied",
      "lib/pictureCopies/overhypeFile.ts": "answers which file is the Overhype's own, for its copies and its preview; the larger file is never one of them",
      "testing/legacyFixture/export.ts": "the fixture predates the larger Overhype",
      "testing/legacyFixture/load.ts": "the fixture predates the larger Overhype",
      "testing/legacyFixture/media.ts": "the fixture predates the larger Overhype",
    };
    it("classifies every file the oracle prints", () => {
      const root = join(import.meta.dirname, "..");
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) { if (name !== "__tests__") walk(p); continue; }
          if (!/\.tsx?$/.test(name) || /\.test\./.test(name)) continue;
          if (/overhypeObjectPaths|overhypeKey\(|overhypeSlugOfObjectPath/.test(readFileSync(p, "utf8"))) files.push(relative(root, p));
        }
      };
      walk(root);
      const unclassified = files.filter((f) => !HANDLES.test(readFileSync(join(root, f), "utf8")) && !(f in DOES_NOT_TOUCH_FILES));
      assert.deepEqual(unclassified, [], "a new file handling an Overhype's file: handle the larger one, or record why not");
      for (const f of ["jobs/contentPurger.ts", "lib/accountDeletion.ts", "lib/storageKeys.ts", "lib/reports/targets.ts", "routes/overhypes.ts"]) {
        assert.match(readFileSync(join(root, f), "utf8"), HANDLES, `${f} handles the larger file`);
      }
    });
  });
});
