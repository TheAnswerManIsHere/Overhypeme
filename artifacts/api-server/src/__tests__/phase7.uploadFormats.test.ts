/**
 * Launch Phase 7, increment 7 (plan PLAN_PHASE7_IMAGE_OFFERING.md §7): the
 * photo upload takes PNG and HEIC as well as JPEG and stores JPEG, through the
 * real route, the local storage double and the database. A file whose bytes
 * are not what its type claims is still refused, and nothing of it is kept.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import express from "express";

import { db } from "@workspace/db";
import { imageProvenanceTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";

import storageRouter from "../routes/storage.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { PHOTO_CONFIRMATION, PHOTO_CONFIRMATION_HEADER } from "../lib/photoConfirmation.js";
import { logger } from "../lib/logger.js";
import { reserveHeicSlot } from "../lib/heicToJpeg.js";
import { stripJpegEmbeddedData } from "../lib/jpegEmbeddedData.js";
import { CODE_SETTINGS } from "../lib/codeSettings.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const memberId = `t-p7up-${randomUUID().slice(0, 6)}`;
const FACE_JPEG = fs.readFileSync(new URL("../assets/test-face.jpg", import.meta.url));
/**
 * A real HEVC-coded HEIC, as a phone writes it, made from test-face.jpg with
 * libheif's x265 encoder (pillow-heif). Its pixels are stored on their side
 * (800 × 600) with a rotation the viewer must apply, so the upright photo is
 * 600 × 800.
 */
const PHONE_HEIC = fs.readFileSync(new URL("./fixtures/phone-photo.heic", import.meta.url));

describe("Phase 7 upkeep: a PNG or HEIC photo uploads and is stored as JPEG", () => {
  const photos = photoBackgrounds();
  const storage = new ObjectStorageService();
  let png: Buffer;
  // The route skips the fal NSFW classifier when no fal key is set (see imageTracingOverhypes.test.ts).
  let falKey: string | undefined;
  let falKeyAlt: string | undefined;

  const app = () => {
    const a = express();
    a.use((req, _res, next) => { (req as unknown as { log: typeof logger }).log = logger; next(); });
    a.use(buildTestApp({ kind: "authenticated", userId: memberId }, storageRouter));
    return a;
  };
  const upload = (contentType: string, body: Buffer) =>
    request(app())
      .post("/api/storage/upload-overhype")
      .set("Content-Type", contentType)
      .set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version)
      .send(body);
  const stored = async (objectPath: string): Promise<Buffer> =>
    Buffer.from(await (await storage.downloadObject(await storage.getObjectEntityFile(objectPath))).arrayBuffer());
  const uploadsKept = async () =>
    (await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, memberId))).length;

  before(async () => {
    falKey = process.env["FAL_AI_API_KEY"];
    falKeyAlt = process.env["FAL_KEY"];
    delete process.env["FAL_AI_API_KEY"];
    delete process.env["FAL_KEY"];
    photos.setUp();
    await db.insert(usersTable).values({ id: memberId, email: `${memberId}@test.local`, membershipTier: "legendary" });
    png = await sharp(FACE_JPEG).rotate().resize({ width: 1600 }).png().toBuffer();
  });

  /** The member's daily upload count. */
  const uploadsCounted = async (): Promise<number> => {
    const rows = await db.execute(sql`
      SELECT coalesce(sum(count), 0)::int AS n FROM rate_limit_counters
      WHERE key_raw LIKE ${"rl|upload-photo-daily|%|uid:" + memberId.toLowerCase() + "|%"}
    `);
    return (rows.rows[0] as { n: number }).n;
  };

  after(async () => {
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE ${"rl|upload-photo-daily|%|uid:" + memberId.toLowerCase() + "|%"}`);
    await db.delete(imageProvenanceTable).where(eq(imageProvenanceTable.actorUserId, memberId));
    await db.delete(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, memberId));
    await db.delete(usersTable).where(eq(usersTable.id, memberId));
    await photos.tearDown();
    if (falKey === undefined) delete process.env["FAL_AI_API_KEY"]; else process.env["FAL_AI_API_KEY"] = falKey;
    if (falKeyAlt === undefined) delete process.env["FAL_KEY"]; else process.env["FAL_KEY"] = falKeyAlt;
  });

  it("a PNG is stored as a JPEG of the same size, and its record says it was converted", async () => {
    const res = await upload("image/png", png);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const bytes = await stored(res.body.objectPath);
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.format, "jpeg");
    assert.match(res.body.objectPath, /\.jpg$/);
    const src = await sharp(png).metadata();
    assert.deepEqual([meta.width, meta.height], [src.width, src.height]);
    assert.deepEqual([res.body.width, res.body.height], [src.width, src.height]);
    assert.equal(res.body.fileSizeBytes, bytes.length, "the recorded size is the stored JPEG's");
    const [rec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, res.body.objectPath));
    assert.ok(rec, "the upload has a record");
    const snap = rec!.snapshot as Record<string, unknown>;
    assert.equal(snap["declaredContentType"], "image/png");
    assert.equal(snap["convertedToJpeg"], true);
  });

  it("a transparent area comes out black, as it does from the browser's conversion", async () => {
    // Transparent white: a converter that ignored the alpha would keep the white.
    const clear = await sharp({ create: { width: 1600, height: 1200, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } }).png().toBuffer();
    const res = await upload("image/png", clear);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { data } = await sharp(await stored(res.body.objectPath)).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[0]! < 10 && data[1]! < 10 && data[2]! < 10, `expected black, got ${data[0]},${data[1]},${data[2]}`);
  });

  it("a phone's HEIC is stored as an upright JPEG", async () => {
    const res = await upload("image/heic", PHONE_HEIC);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const meta = await sharp(await stored(res.body.objectPath)).metadata();
    assert.equal(meta.format, "jpeg");
    // The rotation is applied to the pixels, so nothing downstream has to read a tag for it.
    assert.deepEqual([meta.width, meta.height], [600, 800]);
    assert.equal(meta.orientation, undefined);
    assert.deepEqual([res.body.width, res.body.height, res.body.isLowRes], [600, 800, true]);
  });

  it("image/heif is the same as image/heic", async () => {
    const res = await upload("image/heif", PHONE_HEIC);
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  it("a JPEG keeps its picture data as it was sent, with only its embedded data cut out (#1744)", async () => {
    const res = await upload("image/jpeg", FACE_JPEG);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const bytes = await stored(res.body.objectPath);
    assert.ok(bytes.equals(stripJpegEmbeddedData(FACE_JPEG)), "nothing but the embedded data is removed");
    const [sent, kept] = await Promise.all([FACE_JPEG, bytes].map((b) => sharp(b).raw().toBuffer()));
    assert.ok(kept!.equals(sent!), "every pixel survives");
  });

  it("a file whose bytes are not what its type claims is refused, and nothing of it is kept", async () => {
    const before = await uploadsKept();
    const cases: Array<[string, Buffer, RegExp]> = [
      ["image/png", FACE_JPEG, /not a valid PNG/],
      ["image/heic", FACE_JPEG, /not a valid HEIC/],
      ["image/heic", png, /not a valid HEIC/],
      ["image/jpeg", PHONE_HEIC, /not a valid JPEG/],
      ["image/png", PHONE_HEIC, /not a valid PNG/],
      // A HEIC cut short: its header reads, its picture does not.
      ["image/heic", PHONE_HEIC.subarray(0, Math.floor(PHONE_HEIC.length / 2)), /not a valid HEIC/],
    ];
    for (const [type, body, message] of cases) {
      const res = await upload(type, body);
      assert.equal(res.status, 422, `${type}: ${JSON.stringify(res.body)}`);
      assert.match(res.body.error, message);
    }
    assert.equal(await uploadsKept(), before);
  });

  it("a body some other parser already read is refused, not read as a photo", async () => {
    // The app's JSON parser runs before the upload route; what it leaves is not a photo.
    const json = await request(app())
      .post("/api/storage/upload-overhype")
      .set("Content-Type", "application/json")
      .set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version)
      .send(JSON.stringify(["image/png"]));
    assert.equal(json.status, 400, JSON.stringify(json.body));
  });

  it("a PNG tagged as rotated is stored upright, as the browser's conversion draws it", async () => {
    // 800 × 600 pixels with EXIF orientation 6 (rotate 90° to view): upright it is 600 × 800.
    const tagged = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#336699" } })
      .png()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    assert.equal((await sharp(tagged).metadata()).orientation, 6, "the fixture carries the tag");
    const res = await upload("image/png", tagged);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const meta = await sharp(await stored(res.body.objectPath)).metadata();
    assert.deepEqual([meta.width, meta.height, meta.orientation], [600, 800, undefined]);
  });

  it("a HEIC that finds both conversion slots in use is told to retry, and keeps its daily upload", async () => {
    const before = await uploadsCounted();
    const a = reserveHeicSlot();
    const b = reserveHeicSlot();
    assert.ok(a && b, "the test holds both slots");
    try {
      const res = await upload("image/heic", PHONE_HEIC);
      assert.equal(res.status, 503, JSON.stringify(res.body));
      assert.equal(res.body.code, "conversion_busy");
      assert.ok(res.headers["retry-after"], "says when to retry");
      assert.doesNotMatch(res.body.error, /not a valid/, "a valid photo is not called invalid");
    } finally {
      a.release();
      b.release();
    }
    assert.equal(await uploadsCounted(), before, "the busy refusal used none of the daily allowance");
    // With the slots free the same photo uploads, and counts once.
    const ok = await upload("image/heic", PHONE_HEIC);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(await uploadsCounted(), before + 1);
  });

  it("an upload refused for its type, its bytes or its confirmation uses none of the daily allowance", async () => {
    const before = await uploadsCounted();
    assert.equal((await upload("image/webp", Buffer.from("RIFF0000WEBPVP8 "))).status, 415);
    assert.equal((await upload("image/heic", FACE_JPEG)).status, 422);
    const unconfirmed = await request(app()).post("/api/storage/upload-overhype").set("Content-Type", "image/heic").send(PHONE_HEIC);
    assert.equal(unconfirmed.status, 409, JSON.stringify(unconfirmed.body));
    assert.equal(await uploadsCounted(), before);
  });

  it("an account over its daily allowance is refused before any conversion starts", async () => {
    await upload("image/jpeg", FACE_JPEG); // makes sure the member's counter exists
    await db.execute(sql`UPDATE rate_limit_counters SET count = 1000000 WHERE key_raw LIKE ${"rl|upload-photo-daily|%|uid:" + memberId.toLowerCase() + "|%"}`);
    // A HEIC whose header reads but whose picture does not: had the converter
    // run, this would be 422; the allowance refuses it first.
    const halfHeic = PHONE_HEIC.subarray(0, Math.floor(PHONE_HEIC.length / 2));
    const res = await upload("image/heic", halfHeic);
    assert.equal(res.status, 429, JSON.stringify(res.body));
    // The limit arrives as a code and data, for the client's words and its Legendary offer (Phase 17, increment 5).
    assert.equal(res.body.code, "upload_limit_reached");
    assert.equal(typeof res.body.limit, "number");
    // Both slots are free: the refused request did not keep one.
    const a = reserveHeicSlot();
    const b = reserveHeicSlot();
    assert.ok(a && b);
    a.release();
    b.release();
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE ${"rl|upload-photo-daily|%|uid:" + memberId.toLowerCase() + "|%"}`);
  });

  it("the daily allowance is the account's, whatever address each upload comes from", async () => {
    const counters = sql`key_raw LIKE ${"rl|upload-photo-daily|%|uid:" + memberId.toLowerCase() + "|%"}`;
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE ${counters}`);
    // As two networks reach the server: Cloudflare names the caller's address.
    const from = (address: string) => upload("image/jpeg", FACE_JPEG).set("CF-Connecting-IP", address);
    assert.equal((await from("198.51.100.7")).status, 200);
    assert.equal((await from("203.0.113.9")).status, 200);
    const { rows } = await db.execute(sql`SELECT count FROM rate_limit_counters WHERE ${counters}`);
    assert.deepEqual(rows, [{ count: 2 }], "both uploads are counted together");
    await db.execute(sql`UPDATE rate_limit_counters SET count = ${CODE_SETTINGS.uploadDailyLimitPaying} WHERE ${counters}`);
    const res = await from("192.0.2.44");
    assert.equal(res.status, 429, "a new address does not start a fresh allowance");
    assert.equal(res.body.limit, CODE_SETTINGS.uploadDailyLimitPaying);
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE ${counters}`);
  });

  it("a type the server does not take is refused with 415", async () => {
    const webp = await sharp(png).webp().toBuffer();
    const res = await upload("image/webp", webp);
    assert.equal(res.status, 415);
    assert.match(res.body.error, /JPEG, PNG or HEIC/);
  });
});
