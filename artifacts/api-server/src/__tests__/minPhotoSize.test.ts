/**
 * The minimum photo size (plan docs/plans/PLAN_MIN_PHOTO_SIZE.md, workstream
 * #2018): no photo under 512 px on its shorter side is stored by an upload,
 * becomes a profile photo (uploaded or picked from the library, David's Q3: 1),
 * or reaches the subject check or the image engine. Exactly 512 passes. A
 * refusal stores nothing and uses none of the daily allowance. An older photo
 * recorded as 0 × 0 is measured, provenance first: written when a member uses
 * it, never by the listing (support's look-only read, C9), and by the
 * backfill only on rows still 0 × 0.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import express from "express";
import { eq, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import { imageProvenanceTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";
import { PHOTO_TOO_SMALL_CODE, PHOTO_TOO_SMALL_MESSAGE, PHOTO_SIZE_UNREADABLE_CODE } from "@workspace/api-zod";

import storageRouter from "../routes/storage.js";
import usersRouter from "../routes/users.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { PHOTO_CONFIRMATION, PHOTO_CONFIRMATION_HEADER, recordPhotoConfirmation } from "../lib/photoConfirmation.js";
import { __setTier3ForTest } from "../lib/sourceImageAnalysis/index.js";
import { analyzeMemberPhoto, assertPhotoBigEnoughForAi, MemberPictureError } from "../lib/memberPictures/command.js";
import { backfillUploadSizes, __setStoredBytesReaderForTest } from "../lib/photoSize.js";
import { listUploadsPage } from "../lib/myContent.js";
import { logger } from "../lib/logger.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";

const memberId = `t-minps-${randomUUID().slice(0, 6)}`;
const t = uploadImageMetadataTable;
let n = 0;
const nextPath = () => `/objects/uploads/${memberId}-${++n}.jpg`;

/** A stored photo of the given size, its row recorded as `recorded` (default: the real size). */
async function storedPhoto(width: number, height: number, recorded?: { width: number; height: number }): Promise<string> {
  const objectPath = nextPath();
  const bytes = solidJpeg(width, height);
  await new ObjectStorageService().uploadObjectBuffer({ subPath: objectPath.replace(/^\/objects\//, ""), buffer: bytes, contentType: "image/jpeg" });
  await db.insert(t).values({ objectPath, userId: memberId, width: recorded?.width ?? width, height: recorded?.height ?? height, fileSizeBytes: bytes.length });
  await recordPhotoConfirmation(memberId, objectPath, "photo");
  return objectPath;
}

const sizeOf = async (objectPath: string) =>
  (await db.select({ w: t.width, h: t.height, low: t.isLowRes }).from(t).where(eq(t.objectPath, objectPath)))[0];

const uploadsKept = async () => (await db.select().from(t).where(eq(t.userId, memberId))).length;
const uploadsCounted = async (): Promise<number> => {
  const rows = await db.execute(sql`
    SELECT coalesce(sum(count), 0)::int AS n FROM rate_limit_counters
    WHERE key_raw LIKE ${"rl|upload-photo-daily|%|uid:" + memberId.toLowerCase() + "|%"}
  `);
  return (rows.rows[0] as { n: number }).n;
};

describe("the minimum photo size: 512 px on the shorter side (PLAN_MIN_PHOTO_SIZE.md)", () => {
  const photos = photoBackgrounds();
  const saved: Record<string, string | undefined> = {};

  const app = () => {
    const a = express();
    a.use((req, _res, next) => { (req as unknown as { log: typeof logger }).log = logger; next(); });
    const both = express.Router();
    both.use(storageRouter);
    both.use(usersRouter);
    a.use(buildTestApp({ kind: "authenticated", userId: memberId }, both));
    return a;
  };
  const upload = (route: "upload-overhype" | "upload-avatar", contentType: string, body: Buffer) =>
    request(app()).post(`/api/storage/${route}`).set("Content-Type", contentType).set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(body);
  const jpeg = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#336699" } }).jpeg().toBuffer();

  before(async () => {
    for (const k of ["FAL_AI_API_KEY", "FAL_KEY"]) { saved[k] = process.env[k]; delete process.env[k]; }
    photos.setUp();
    __setTier3ForTest(async () => { throw new Error("no vision call is expected"); });
    const now = new Date();
    await db.insert(usersTable).values({
      id: memberId, email: `${memberId}@test.local`, membershipTier: "legendary",
      emailVerifiedAt: now, onboardingCompletedAt: now, dateOfBirth: "1990-05-05",
    });
    await acceptCurrentLegal(memberId);
  });

  after(async () => {
    __setTier3ForTest(null);
    __setStoredBytesReaderForTest(null);
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE ${"%uid:" + memberId.toLowerCase() + "|%"}`);
    await db.delete(imageProvenanceTable).where(eq(imageProvenanceTable.actorUserId, memberId));
    await db.execute(sql`DELETE FROM image_provenance WHERE object_path LIKE ${"/objects/uploads/" + memberId + "-%"}`);
    await db.update(usersTable).set({ profileImageUrl: null }).where(eq(usersTable.id, memberId));
    await db.delete(t).where(eq(t.userId, memberId));
    await db.delete(usersTable).where(eq(usersTable.id, memberId));
    await photos.tearDown();
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  it("an upload under the minimum is refused on either route, in landscape and portrait, storing and counting nothing", async () => {
    const kept = await uploadsKept();
    const counted = await uploadsCounted();
    for (const route of ["upload-overhype", "upload-avatar"] as const) {
      for (const [w, h] of [[2000, 511], [511, 2000]]) {
        const res = await upload(route, "image/jpeg", await jpeg(w, h));
        assert.equal(res.status, 422, `${route} ${w}x${h}`);
        assert.equal(res.body.code, PHOTO_TOO_SMALL_CODE);
        assert.equal(res.body.memberMessage, PHOTO_TOO_SMALL_MESSAGE);
      }
    }
    // A PNG, converted on the server, is held to the same minimum before conversion.
    const png = await sharp({ create: { width: 700, height: 300, channels: 3, background: "#225588" } }).png().toBuffer();
    assert.equal((await upload("upload-overhype", "image/png", png)).body.code, PHOTO_TOO_SMALL_CODE);
    assert.equal(await uploadsKept(), kept, "nothing is stored");
    assert.equal(await uploadsCounted(), counted, "no daily allowance is used");
  });

  it("exactly 512 on the shorter side passes on either route; a profile photo records its real size and no low-resolution flag", async () => {
    const overhype = await upload("upload-overhype", "image/jpeg", await jpeg(512, 900));
    assert.equal(overhype.status, 200, JSON.stringify(overhype.body));
    assert.deepEqual([(await sizeOf(overhype.body.objectPath))!.w, (await sizeOf(overhype.body.objectPath))!.h], [512, 900]);
    const avatar = await upload("upload-avatar", "image/jpeg", await jpeg(900, 512));
    assert.equal(avatar.status, 200, JSON.stringify(avatar.body));
    const row = (await sizeOf(avatar.body.objectPath))!;
    assert.deepEqual([row.w, row.h, row.low], [900, 512, false]);
  });

  it("an animated GIF is measured by its canvas, not its stacked frames", async () => {
    const frames = await Promise.all([0, 1, 2].map((i) =>
      sharp({ create: { width: 600, height: 400, channels: 3, background: { r: i * 80, g: 40, b: 90 } } }).png().toBuffer()));
    const small = await sharp(frames, { join: { animated: true } }).gif({ loop: 0, delay: [50, 50, 50] }).toBuffer();
    assert.equal((await sharp(small, { animated: true }).metadata()).height, 1200, "the frames stack past 512");
    assert.equal((await upload("upload-avatar", "image/gif", small)).body.code, PHOTO_TOO_SMALL_CODE);
    const bigFrames = await Promise.all([0, 1].map((i) =>
      sharp({ create: { width: 600, height: 520, channels: 3, background: { r: i * 80, g: 40, b: 90 } } }).png().toBuffer()));
    const ok = await upload("upload-avatar", "image/gif", await sharp(bigFrames, { join: { animated: true } }).gif({ loop: 0, delay: [50, 50] }).toBuffer());
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const row = (await sizeOf(ok.body.objectPath))!;
    assert.deepEqual([row.w, row.h], [600, 520], "the canvas is recorded");
  });

  it("picking a small library photo as the profile photo is refused (Q3: 1); one that meets the minimum is not", async () => {
    const small = await storedPhoto(800, 500);
    const res = await request(app()).post("/api/users/me/profile-image").send({ objectPath: small });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, PHOTO_TOO_SMALL_CODE);
    const fine = await storedPhoto(800, 512);
    const ok = await request(app()).post("/api/users/me/profile-image").send({ objectPath: fine });
    assert.notEqual(ok.body.code, PHOTO_TOO_SMALL_CODE, JSON.stringify(ok.body));
  });

  it("a small stored photo is refused for the subject check, the AI Image command boundary and the analysis boundary, before anything is copied or paid", async () => {
    const small = await storedPhoto(700, 400);
    const res = await request(app()).post("/api/users/me/uploads/subject-check").send({ path: small });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, PHOTO_TOO_SMALL_CODE);
    const row = (await db.select({ s: t.subjectCheckState }).from(t).where(eq(t.objectPath, small)))[0]!;
    assert.equal(row.s, null, "no check was queued");
    await assert.rejects(assertPhotoBigEnoughForAi(small), (e: unknown) => e instanceof MemberPictureError && e.code === PHOTO_TOO_SMALL_CODE);
    await assert.rejects(analyzeMemberPhoto(memberId, small), (e: unknown) => e instanceof MemberPictureError && e.code === PHOTO_TOO_SMALL_CODE);
    await assertPhotoBigEnoughForAi(await storedPhoto(512, 512));
  });

  it("a photo recorded as 0 × 0 is measured, provenance first: the listing writes nothing, a member's use records it", async () => {
    const path = await storedPhoto(1000, 700, { width: 0, height: 0 });
    await db.insert(imageProvenanceTable).values({
      id: Math.floor(Math.random() * 2 ** 50) + 1, kind: "upload", actorKind: "member", actorUserId: memberId, objectPath: path, sha256: "0".repeat(64),
      mime: "image/jpeg", byteSize: 1, width: 640, height: 640, snapshot: {},
    } as never);
    const page = await listUploadsPage(memberId, { factId: null, limit: 100 });
    const listed = page.items.find((r) => r.objectPath === path)!;
    assert.deepEqual([listed.width, listed.height], [640, 640], "the provenance record's size is listed");
    assert.deepEqual([(await sizeOf(path))!.w, (await sizeOf(path))!.h], [0, 0], "the listing wrote nothing");
    await assertPhotoBigEnoughForAi(path);
    assert.deepEqual([(await sizeOf(path))!.w, (await sizeOf(path))!.h], [640, 640], "the member's use recorded it");
  });

  it("a photo whose size cannot be read is refused as retryable, never as too small", async () => {
    const path = await storedPhoto(1000, 700, { width: 0, height: 0 });
    __setStoredBytesReaderForTest(async () => Buffer.from("not an image"));
    try {
      await assert.rejects(assertPhotoBigEnoughForAi(path), (e: unknown) => e instanceof MemberPictureError && e.code === PHOTO_SIZE_UNREADABLE_CODE);
      const res = await request(app()).post("/api/users/me/uploads/subject-check").send({ path });
      assert.equal(res.body.code, PHOTO_SIZE_UNREADABLE_CODE);
    } finally {
      __setStoredBytesReaderForTest(null);
    }
  });

  it("the backfill: a dry run writes nothing; an apply writes only rows still 0 × 0; a second run writes nothing; an unreadable row is skipped", async () => {
    const a = await storedPhoto(900, 600, { width: 0, height: 0 });
    const b = await storedPhoto(400, 300, { width: 0, height: 0 });
    const unreadable = nextPath();
    await db.insert(t).values({ objectPath: unreadable, userId: memberId, width: 0, height: 0, fileSizeBytes: 1 });
    const ours = async () => (await db.execute(sql`SELECT count(*)::int AS n FROM upload_image_metadata WHERE width <= 0 AND object_path LIKE ${"/objects/uploads/" + memberId + "-%"}`)).rows[0] as { n: number };

    const before0 = (await ours()).n;
    const dry = await backfillUploadSizes({ apply: false });
    assert.ok(dry.wouldWrite >= 2 && dry.skipped >= 1 && dry.written === 0, JSON.stringify(dry));
    assert.equal((await ours()).n, before0, "the dry run wrote nothing");

    const applied = await backfillUploadSizes({ apply: true });
    assert.ok(applied.written >= 2, JSON.stringify(applied));
    assert.deepEqual([(await sizeOf(a))!.w, (await sizeOf(a))!.h, (await sizeOf(a))!.low], [900, 600, false], "is_low_res left as it was");
    assert.deepEqual([(await sizeOf(b))!.w, (await sizeOf(b))!.h], [400, 300]);
    assert.deepEqual([(await sizeOf(unreadable))!.w, (await sizeOf(unreadable))!.h], [0, 0], "the unreadable row stays unknown");

    const again = await backfillUploadSizes({ apply: true });
    assert.equal(again.written, 0, "a second run writes nothing");
  });
});
