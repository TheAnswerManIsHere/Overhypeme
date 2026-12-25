/**
 * @purpose "Max it" for Overhypes, step 3 (PLAN_PHASE17_MEME_MAXIT.md D2, D3, D8; Testing Plan "Starting from an Overhype", "Size", "Who sees what"): the Overhype page's answer about Max it for its owner (idle with the allowance, working, preparing, done, a failed redraw that tries again free) and for everyone else (whether the Overhype is maxed, nothing about its source or the allowance); a press from a photo Overhype reserves one photo run and one place, a resend and a second press answer it; a press from an AI Image Overhype and the AI Image's own press make one run between them, even pressed together; each refusal (not the owner, not Legendary, no recorded watermark choice, an unconfirmed or a friend's photo, too small, not needed, not needed with no override) reserves nothing; "Max it anyway" lifts only "not needed"; and the AI Image page's own answer carries the size rule and its override.
 * @subsystem studio
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import { eq, inArray, like, or, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  asyncJobsTable, factsTable, legalAcceptancesTable, overhypeEnlargementsTable, overhypesTable, membershipEntitlementsTable, membershipHistoryTable,
  pictureEnlargementsTable, uploadImageMetadataTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import overhypesRouter from "../routes/overhypes.js";
import aiImagesRouter from "../routes/aiImages.js";
import { recomputeMembership } from "../lib/membershipSources.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { createOverhypeRecord, type OverhypeAuthorizationDecisions } from "../lib/createOverhypeRecord.js";
import { enlargementAllowance } from "../lib/enlargements/allowance.js";
import { OVERHYPE_ENLARGEMENT_FAILURES, OVERHYPE_REDRAW_MAX_FAILURES, overhypeEnlargementHandler, scheduleOverhypeRedraws } from "../lib/enlargements/overhypes.js";
import { SEEDVR_ENDPOINT, plannedEnlargement } from "../lib/enlargements/recipe.js";
import { upscalerReturns } from "./helpers/upscalerDouble.js";
import { finishAndStore } from "../lib/provenance/records.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { unmarkedPictures } from "./helpers/unmarkedPictures.js";

const photos = photoBackgrounds();
const PREFIX = `t-mmaxpage-${randomUUID().slice(0, 6)}-`;
const storage = new ObjectStorageService();
const DECISIONS: OverhypeAuthorizationDecisions = { overhype_private_visibility: true, overhype_rate_limit_high: true, remove_watermark: true };
const factIds: number[] = [];
let factId = 0;

const token = async () => Number((await db.execute<{ t: string }>(sql`SELECT nextval('membership_source_state_seq') AS t`)).rows[0]!.t);

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Alex", pronouns: "they/them",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  return id;
}

async function legendary(): Promise<string> {
  const id = await member();
  await db.insert(membershipEntitlementsTable).values({
    userId: id, sourceType: "admin_grant", lifecycleStatus: "active", grantedByAdminLabel: "test admin", grantReason: "Overhype max it page test",
    sourceStateAsOf: await token(),
  });
  await db.transaction((tx) => recomputeMembership(tx, id, { asOf: new Date() }));
  return id;
}

/** An uploaded photo of `size`, stored with its record; confirmed by its member unless `confirmed` is false. */
async function photo(userId: string, size: { width: number; height: number }, opts: { confirmed?: boolean; friend?: boolean } = {}): Promise<string> {
  const bytes = await sharp({ create: { ...size, channels: 3, background: "#4a7" } }).jpeg().toBuffer();
  const { objectPath } = await finishAndStore({
    store: storage, subPathFor: () => `uploads/test-${randomUUID()}`, aclPolicy: { owner: userId, visibility: "private" },
    bytes, kind: "upload", actor: { kind: "member", userId, email: null }, stamp: false, snapshot: { variant: "test" },
  });
  await db.insert(uploadImageMetadataTable).values({ objectPath, width: size.width, height: size.height, fileSizeBytes: bytes.length, userId } as never);
  if (opts.confirmed !== false) await db.insert(legalAcceptancesTable).values({ userId, document: "photo", version: "2026-11-30", uploadObjectPath: objectPath } as never);
  return objectPath;
}

/** An Overhype of a photo, saved as a member saves one; `watermark: null` stands for an Overhype saved before PR #2019. */
async function overhype(userId: string, uploadKey: string, opts: { watermark?: boolean | null; aspectRatio?: "landscape" | "portrait" | "square" } = {}) {
  const saved = await createOverhypeRecord({
    userId, factId, imageSource: { type: "upload", uploadKey }, aspectRatio: opts.aspectRatio ?? "landscape",
    watermark: opts.watermark ?? true, isPublic: true, decisions: DECISIONS,
  });
  if (opts.watermark === null) await db.update(overhypesTable).set({ watermark: null }).where(eq(overhypesTable.id, saved.overhypeId));
  const [row] = await db.select().from(overhypesTable).where(eq(overhypesTable.id, saved.overhypeId));
  return row!;
}

/** A delivered AI Image of `userId`, 1,024 × 1,024, and an Overhype of it (its source recorded as the AI Image). */
async function aiImageOverhype(userId: string, size = { width: 1024, height: 1024 }) {
  const png = await sharp({ create: { ...size, channels: 3, background: "#468" } }).png().toBuffer();
  const storagePath = await storage.uploadObjectBuffer({ subPath: `ai-bg-v2/test/${randomUUID()}.png`, buffer: png, contentType: "image/png" });
  const markedPath = await storage.uploadObjectBuffer({ subPath: `ai-bg-v2/test/${randomUUID()}.jpg`, buffer: await sharp(png).jpeg().toBuffer(), contentType: "image/jpeg" });
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const [o] = await db.insert(userAiImagesTable).values({
    userId, factId, gender: "neutral", storagePath, markedPath, imageType: "member_picture", permalinkSlug: slug, isPublic: true,
  } as never).returning({ id: userAiImagesTable.id });
  // An Overhype of it: saved from a photo, then recorded as made from the AI Image, as the builder records one.
  const m = await overhype(userId, await photo(userId, { width: 800, height: 600 }));
  await db.update(overhypesTable).set({ imageSource: { type: "ai_picture", aiImageId: o!.id } }).where(eq(overhypesTable.id, m.id));
  return { aiImage: { id: o!.id, slug }, overhype: m };
}

/** A done photo run of `photoPath`, as the job publishes one, with its Overhypes' redraws scheduled. */
async function maxedPhoto(userId: string, photoPath: string, size: { width: number; height: number }) {
  const { factor, output } = plannedEnlargement(size);
  const back = upscalerReturns(SEEDVR_ENDPOINT, size, factor);
  const big = await sharp({ create: { ...back, channels: 3, background: "#4a7" } }).png().toBuffer();
  const { objectPath } = await finishAndStore({
    store: storage, subPathFor: (e) => `photo-maxed/test-${randomUUID()}.${e}`, bytes: big, kind: "ai_enlarged",
    actor: { kind: "member", userId, email: null }, stamp: false, snapshot: { test: true },
  });
  return db.transaction(async (tx) => {
    const [r] = await tx.insert(pictureEnlargementsTable).values({
      sourceKind: "photo", photoPath, userId, requestId: randomUUID(), state: "done", periodRef: (await enlargementAllowance(userId)).periodRef,
      factor, sourceWidth: size.width, sourceHeight: size.height, intendedWidth: output.width, intendedHeight: output.height,
      outputWidth: back.width, outputHeight: back.height, enlargedPath: objectPath, finishedAt: new Date(),
    }).returning();
    await scheduleOverhypeRedraws(tx, { runId: r!.id });
    return r!;
  });
}

const overhypes = (userId: string | null) => buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, overhypesRouter);
const aiImages = (userId: string | null) => buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, aiImagesRouter);
const view = async (userId: string | null, slug: string) => (await request(overhypes(userId)).get(`/api/overhypes/${slug}`).expect(200)).body;
const press = (userId: string, slug: string, body: Record<string, unknown> = {}) =>
  request(overhypes(userId)).post(`/api/overhypes/${slug}/max`).send({ requestId: randomUUID(), ...body });
const runsOf = (photoPath: string) => db.select().from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.photoPath, photoPath));
const runsOfAiImage = (imageId: number) => db.select().from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.imageId, imageId));

describe('"Max it" for Overhypes, step 3: the Overhype page and the press', () => {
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
      const runs = await db.select({ id: pictureEnlargementsTable.id }).from(pictureEnlargementsTable).where(inArray(pictureEnlargementsTable.userId, users));
      const rows = await db.select({ id: overhypeEnlargementsTable.id }).from(overhypeEnlargementsTable)
        .innerJoin(overhypesTable, eq(overhypesTable.id, overhypeEnlargementsTable.overhypeId)).where(inArray(overhypesTable.createdById, users));
      const keys = [...runs.map((r) => `enlargement:${r.id}`), ...rows.map((r) => `overhype-enlargement:${r.id}`)];
      if (keys.length) await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, keys));
      await db.delete(overhypesTable).where(inArray(overhypesTable.createdById, users));
      await db.delete(pictureEnlargementsTable).where(inArray(pictureEnlargementsTable.userId, users));
      await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.userId, users));
      await db.delete(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.userId, users));
    }
    await db.delete(membershipHistoryTable).where(like(membershipHistoryTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  });

  it("tells its owner it can start, with the allowance; tells everyone else only whether it is maxed (D8, D9)", async () => {
    const owner = await legendary();
    const other = await legendary();
    const m = await overhype(owner, await photo(owner, { width: 1024, height: 768 }));
    const mine = await view(owner, m.permalinkSlug);
    assert.equal(mine.maxed, false);
    assert.equal(mine.fullImageUrl, `/api/overhypes/${m.permalinkSlug}/full`);
    assert.deepEqual(
      { mine: mine.maxIt.mine, state: mine.maxIt.state, available: mine.maxIt.available, reason: mine.maxIt.reason, sourceKind: mine.maxIt.sourceKind, entitled: mine.maxIt.entitled },
      { mine: true, state: "idle", available: true, reason: null, sourceKind: "photo", entitled: true },
    );
    assert.equal(mine.maxIt.allowance.used, 0);
    for (const viewer of [other, null]) {
      const theirs = (await view(viewer, m.permalinkSlug)).maxIt;
      assert.deepEqual(theirs, { maxed: false, mine: false, state: null, sourceKind: null, failure: null, available: false, reason: null, canOverride: false, entitled: false, allowance: null });
    }
  });

  it("a press from a photo Overhype reserves one photo run and one place; a resend and a second press answer it", async () => {
    const owner = await legendary();
    const path = await photo(owner, { width: 1024, height: 768 });
    const m = await overhype(owner, path);
    const requestId = randomUUID();
    const first = await press(owner, m.permalinkSlug, { requestId }).expect(202);
    const again = await press(owner, m.permalinkSlug, { requestId }).expect(202);
    const second = await press(owner, m.permalinkSlug).expect(202);
    assert.equal(again.body.run.id, first.body.run.id);
    assert.equal(second.body.run.id, first.body.run.id);
    const runs = await runsOf(path);
    assert.equal(runs.length, 1);
    assert.deepEqual({ kind: runs[0]!.sourceKind, state: runs[0]!.state, imageId: runs[0]!.imageId, factId: runs[0]!.factId }, { kind: "photo", state: "queued", imageId: null, factId });
    assert.deepEqual({ w: runs[0]!.intendedWidth, h: runs[0]!.intendedHeight }, { w: 3072, h: 2304 });
    const [job] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, `enlargement:${runs[0]!.id}`));
    assert.ok(job, "the run's job is enqueued with it");
    assert.equal((await enlargementAllowance(owner)).used, 1);
    assert.equal((await view(owner, m.permalinkSlug)).maxIt.state, "working");
  });

  it("refuses, reserving nothing: another member, a member without Legendary, an Overhype saved before Max it for Overhypes, an unconfirmed or a friend's photo", async () => {
    const owner = await legendary();
    const other = await legendary();
    const path = await photo(owner, { width: 1024, height: 768 });
    const m = await overhype(owner, path);
    await press(other, m.permalinkSlug).expect(404);

    const free = await member();
    const freePath = await photo(free, { width: 1024, height: 768 });
    const freeOverhype = await overhype(free, freePath);
    const refused = await press(free, freeOverhype.permalinkSlug).expect(403);
    assert.deepEqual({ reason: refused.body.reason, upgrade: refused.body.upgradeRequired }, { reason: "not_entitled", upgrade: true });
    assert.equal((await view(free, freeOverhype.permalinkSlug)).maxIt.reason, "not_entitled");

    const oldPath = await photo(owner, { width: 1024, height: 768 });
    const old = await overhype(owner, oldPath, { watermark: null });
    assert.equal((await press(owner, old.permalinkSlug).expect(403)).body.reason, "before_max_it");
    assert.equal((await view(owner, old.permalinkSlug)).maxIt.reason, "before_max_it");

    const unconfirmed = await photo(owner, { width: 1024, height: 768 });
    const u = await overhype(owner, unconfirmed);
    await db.delete(legalAcceptancesTable).where(eq(legalAcceptancesTable.uploadObjectPath, unconfirmed));
    assert.equal((await press(owner, u.permalinkSlug).expect(403)).body.reason, "not_available");

    const friendPath = await photo(owner, { width: 1024, height: 768 });
    const f = await overhype(owner, friendPath);
    await db.update(uploadImageMetadataTable).set({ purpose: "friend" }).where(eq(uploadImageMetadataTable.objectPath, friendPath));
    assert.equal((await press(owner, f.permalinkSlug).expect(403)).body.reason, "not_available");

    // An Overhype moderation holds (quarantined, rejected) is not maxable, read as `itemAccess` reads it (D2).
    const heldPaths: string[] = [];
    for (const status of ["quarantined", "rejected"] as const) {
      const heldPath = await photo(owner, { width: 1024, height: 768 });
      heldPaths.push(heldPath);
      const held = await overhype(owner, heldPath);
      await db.update(overhypesTable).set({ status }).where(eq(overhypesTable.id, held.id));
      assert.equal((await press(owner, held.permalinkSlug).expect(403)).body.reason, "not_available", status);
    }

    const reserved = await db.select().from(pictureEnlargementsTable)
      .where(or(inArray(pictureEnlargementsTable.photoPath, [path, freePath, oldPath, unconfirmed, friendPath, ...heldPaths])));
    assert.equal(reserved.length, 0);
    assert.equal((await enlargementAllowance(owner)).used, 0);
  });

  it("the size rule: too small, not needed with \"Max it anyway\", and not needed with no override (D3; Q5: 2, Q101: 1, Q108: 1)", async () => {
    const owner = await legendary();
    const small = await overhype(owner, await photo(owner, { width: 511, height: 900 }));
    assert.equal((await view(owner, small.permalinkSlug)).maxIt.reason, "too_small");
    assert.equal((await press(owner, small.permalinkSlug, { override: true }).expect(403)).body.reason, "too_small");

    const largePath = await photo(owner, { width: 3000, height: 3000 });
    const large = await overhype(owner, largePath);
    const answer = (await view(owner, large.permalinkSlug)).maxIt;
    assert.deepEqual({ reason: answer.reason, canOverride: answer.canOverride, available: answer.available }, { reason: "not_needed", canOverride: true, available: false });
    assert.equal((await press(owner, large.permalinkSlug).expect(403)).body.reason, "not_needed");
    await press(owner, large.permalinkSlug, { override: true }).expect(202);
    const [run] = await runsOf(largePath);
    assert.deepEqual({ w: run!.intendedWidth, h: run!.intendedHeight }, { w: 6000, h: 6000 });

    const hugePath = await photo(owner, { width: 6000, height: 4000 });
    const huge = await overhype(owner, hugePath);
    const hugeAnswer = (await view(owner, huge.permalinkSlug)).maxIt;
    assert.deepEqual({ reason: hugeAnswer.reason, canOverride: hugeAnswer.canOverride }, { reason: "not_needed_final", canOverride: false });
    assert.equal((await press(owner, huge.permalinkSlug, { override: true }).expect(403)).body.reason, "not_needed_final");
    assert.equal((await runsOf(hugePath)).length, 0);
  });

  it("an Overhype its photo's enlargement could not make larger is greyed, before and after the photo is maxed, and nothing is reserved for it (Q1: 1)", async () => {
    const owner = await legendary();
    // About 25:1: the 36 MP ceiling holds its enlargement to 1.5×, still under a portrait frame's height.
    const size = { width: 20_000, height: 800 };
    const path = await photo(owner, size);
    const strip = await overhype(owner, path, { aspectRatio: "portrait" });
    const answer = (await view(owner, strip.permalinkSlug)).maxIt;
    assert.deepEqual({ reason: answer.reason, available: answer.available, canOverride: answer.canOverride }, { reason: "already_largest", available: false, canOverride: false });
    assert.equal((await press(owner, strip.permalinkSlug).expect(403)).body.reason, "already_largest");
    assert.equal((await runsOf(path)).length, 0, "no run reserved for it");
    assert.equal((await enlargementAllowance(owner)).used, 0);
    // The same photo's landscape Overhype does grow, and is offered.
    const wide = await overhype(owner, path, { aspectRatio: "landscape" });
    assert.equal((await view(owner, wide.permalinkSlug)).maxIt.available, true);
    // Once the photo is maxed (from the landscape Overhype), the portrait one says the same, never "try again".
    await maxedPhoto(owner, path, size);
    const after = (await view(owner, strip.permalinkSlug)).maxIt;
    assert.deepEqual({ state: after.state, reason: after.reason, available: after.available }, { state: "idle", reason: "already_largest", available: false });
    assert.equal((await press(owner, strip.permalinkSlug).expect(403)).body.reason, "already_largest");
  });

  it("an Overhype of an AI Image maxes the AI Image: its press and the AI Image's own make one run between them, pressed together (D1, D2)", async () => {
    const owner = await legendary();
    const { aiImage, overhype: m } = await aiImageOverhype(owner);
    assert.equal((await view(owner, m.permalinkSlug)).maxIt.sourceKind, "ai_image");
    const [fromOverhype, fromAiImage] = await Promise.all([
      press(owner, m.permalinkSlug),
      request(aiImages(owner)).post(`/api/ai-images/${aiImage.slug}/max`).send({ requestId: randomUUID() }),
    ]);
    assert.equal(fromOverhype.status, 202);
    assert.equal(fromAiImage.status, 202);
    assert.equal(fromOverhype.body.run.id, fromAiImage.body.run.id);
    assert.equal((await runsOfAiImage(aiImage.id)).length, 1);
    assert.equal((await enlargementAllowance(owner)).used, 1);
  });

  it("once the source is maxed: preparing, then Maxed for everyone; a redraw that ran out of free retries tries again free (D8)", async () => {
    const owner = await legendary();
    const other = await legendary();
    const size = { width: 1024, height: 768 };
    const path = await photo(owner, size);
    const m = await overhype(owner, path);
    await maxedPhoto(owner, path, size);
    assert.equal((await view(owner, m.permalinkSlug)).maxIt.state, "preparing");
    const [row] = await db.select().from(overhypeEnlargementsTable).where(eq(overhypeEnlargementsTable.overhypeId, m.id));
    assert.equal((await overhypeEnlargementHandler.run({ overhypeEnlargementId: row!.id }, {} as never)).ok, true);
    const done = await view(owner, m.permalinkSlug);
    assert.deepEqual({ maxed: done.maxed, state: done.maxIt.state }, { maxed: true, state: "done" });
    assert.equal((await view(other, m.permalinkSlug)).maxed, true);
    assert.equal((await view(null, m.permalinkSlug)).maxIt.maxed, true);

    // Another Overhype of the same photo, whose redraw fails until its free retries run out.
    const second = await overhype(owner, path);
    const rows = await db.select().from(overhypeEnlargementsTable).where(eq(overhypeEnlargementsTable.overhypeId, second.id));
    assert.equal(rows.length, 1, "an Overhype saved after its source was maxed is scheduled");
    await db.update(overhypeEnlargementsTable).set({ state: "failed", failureCode: OVERHYPE_ENLARGEMENT_FAILURES.notLarger, finishedAt: new Date() }).where(eq(overhypeEnlargementsTable.id, rows[0]!.id));
    for (let i = 1; i < OVERHYPE_REDRAW_MAX_FAILURES; i++) {
      await db.insert(overhypeEnlargementsTable).values({ overhypeId: second.id, enlargementId: rows[0]!.enlargementId, state: "failed", failureCode: OVERHYPE_ENLARGEMENT_FAILURES.notLarger, finishedAt: new Date() });
    }
    const failed = (await view(owner, second.permalinkSlug)).maxIt;
    assert.deepEqual({ state: failed.state, available: failed.available }, { state: "redraw_failed", available: true });
    const allowanceBefore = (await enlargementAllowance(owner)).used;
    assert.deepEqual((await press(owner, second.permalinkSlug).expect(202)).body, { redraw: "scheduled" });
    assert.equal((await view(owner, second.permalinkSlug)).maxIt.state, "preparing");
    assert.equal((await enlargementAllowance(owner)).used, allowanceBefore, "a redraw takes no place");
    assert.equal((await runsOf(path)).length, 1, "and starts no second run");
  });

  it("an owner without Legendary sees the locked offer and no progress while a run is under way or done, and cannot schedule a redraw (D9)", async () => {
    const free = await member();
    const size = { width: 1024, height: 768 };
    const path = await photo(free, size);
    const m = await overhype(free, path);
    const run = await maxedPhoto(free, path, size);
    await db.update(pictureEnlargementsTable).set({ state: "running", finishedAt: null }).where(eq(pictureEnlargementsTable.id, run.id));
    const working = (await view(free, m.permalinkSlug)).maxIt;
    assert.deepEqual({ state: working.state, reason: working.reason, failure: working.failure, allowance: working.allowance }, { state: "idle", reason: "not_entitled", failure: null, allowance: null });
    await db.update(pictureEnlargementsTable).set({ state: "done", finishedAt: new Date() }).where(eq(pictureEnlargementsTable.id, run.id));
    assert.equal((await view(free, m.permalinkSlug)).maxIt.reason, "not_entitled");
    assert.equal((await press(free, m.permalinkSlug).expect(403)).body.reason, "not_entitled");
  });

  it("the AI Image page's own answer carries the size rule and \"Max it anyway\" (Q108: 1; recorded from PR #2019, round 1)", async () => {
    const owner = await legendary();
    const normal = await aiImageOverhype(owner);
    const normalView = (await request(aiImages(owner)).get(`/api/ai-images/${normal.aiImage.slug}`).expect(200)).body.maxIt;
    assert.deepEqual({ available: normalView.available, reason: normalView.reason, canOverride: normalView.canOverride }, { available: true, reason: null, canOverride: false });
    const large = await aiImageOverhype(owner, { width: 3000, height: 3000 });
    const largeView = (await request(aiImages(owner)).get(`/api/ai-images/${large.aiImage.slug}`).expect(200)).body.maxIt;
    assert.deepEqual({ available: largeView.available, reason: largeView.reason, canOverride: largeView.canOverride }, { available: false, reason: "not_needed", canOverride: true });
  });
});
