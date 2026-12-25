/**
 * #1716: the profile-photo route opened nothing. It checked only the declared
 * type and stored the bytes as sent, public, with everything embedded in them
 * (a phone photo's location included). It now opens every file as the Overhype
 * route does, refuses one that is not the image it claims to be, and stores a
 * re-encoding of what it keeps, so nothing embedded survives. Through the real
 * route, the local storage double and the database.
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
import { ARACHNID_BASE_URL } from "../lib/moderation/arachnid.js";
import { logger } from "../lib/logger.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const memberId = `t-avdec-${randomUUID().slice(0, 6)}`;
const FACE_JPEG = fs.readFileSync(new URL("../assets/test-face.jpg", import.meta.url));

/** EXIF with a GPS position and a camera model, as a phone writes it. */
const PHONE_EXIF = {
  IFD0: { Make: "PhoneMaker", Model: "Phone 15", Copyright: "secret-marker" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "0/1 7/1 0/1" },
};

describe("#1716: a profile photo is opened, and what is stored carries nothing embedded", () => {
  const photos = photoBackgrounds();
  const storage = new ObjectStorageService();
  // The route skips the fal NSFW classifier when no fal key is set (see phase7.uploadFormats.test.ts).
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
      .post("/api/storage/upload-avatar")
      .set("Content-Type", contentType)
      .set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version)
      .send(body);
  const stored = async (objectPath: string): Promise<Buffer> =>
    Buffer.from(await (await storage.downloadObject(await storage.getObjectEntityFile(objectPath))).arrayBuffer());
  const uploadsKept = async () =>
    (await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, memberId))).length;
  const uploadsCounted = async (): Promise<number> => {
    const rows = await db.execute(sql`
      SELECT coalesce(sum(count), 0)::int AS n FROM rate_limit_counters
      WHERE key_raw LIKE ${"rl|upload-photo-daily|%|uid:" + memberId.toLowerCase() + "|%"}
    `);
    return (rows.rows[0] as { n: number }).n;
  };
  /** True when any of the upload's embedded data is still in the stored bytes. */
  const carriesEmbedded = async (bytes: Buffer): Promise<boolean> => {
    const meta = await sharp(bytes).metadata();
    return !!(meta.exif || meta.xmp || meta.iptc || meta.comments?.length)
      || bytes.includes(Buffer.from("secret-marker"))
      || bytes.includes(Buffer.from("PhoneMaker"));
  };

  before(async () => {
    falKey = process.env["FAL_AI_API_KEY"];
    falKeyAlt = process.env["FAL_KEY"];
    delete process.env["FAL_AI_API_KEY"];
    delete process.env["FAL_KEY"];
    photos.setUp();
    await db.insert(usersTable).values({ id: memberId, email: `${memberId}@test.local`, membershipTier: "legendary" });
  });

  after(async () => {
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE ${"rl|upload-photo-daily|%|uid:" + memberId.toLowerCase() + "|%"}`);
    await db.delete(imageProvenanceTable).where(eq(imageProvenanceTable.actorUserId, memberId));
    await db.delete(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, memberId));
    await db.delete(usersTable).where(eq(usersTable.id, memberId));
    await photos.tearDown();
    if (falKey === undefined) delete process.env["FAL_AI_API_KEY"]; else process.env["FAL_AI_API_KEY"] = falKey;
    if (falKeyAlt === undefined) delete process.env["FAL_KEY"]; else process.env["FAL_KEY"] = falKeyAlt;
  });

  it("a file that is not the image its type claims is refused, nothing is kept and no allowance is used", async () => {
    const png = await sharp(FACE_JPEG).resize({ width: 700 }).png().toBuffer();
    const keptBefore = await uploadsKept();
    const countedBefore = await uploadsCounted();
    const cases: Array<[string, Buffer, RegExp]> = [
      ["image/jpeg", Buffer.from("<!doctype html><script>alert(1)</script>"), /not a valid JPEG/],
      ["image/png", Buffer.from("%PDF-1.7 not an image"), /not a valid PNG/],
      ["image/jpeg", png, /not a valid JPEG/],
      ["image/png", FACE_JPEG, /not a valid PNG/],
      ["image/gif", FACE_JPEG, /not a valid GIF/],
      ["image/webp", FACE_JPEG, /not a valid WebP/],
    ];
    for (const [type, body, message] of cases) {
      const res = await upload(type, body);
      assert.equal(res.status, 422, `${type}: ${JSON.stringify(res.body)}`);
      assert.match(res.body.error, message);
    }
    assert.equal(await uploadsKept(), keptBefore, "nothing of a refused file is kept");
    assert.equal(await uploadsCounted(), countedBefore, "a refused file uses none of the daily allowance");
  });

  it("a phone JPEG's location and camera data are not stored, and the photo is stored upright", async () => {
    // 800 × 600 pixels tagged orientation 6 (rotate 90° to view): upright it is 600 × 800.
    const phone = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#336699" } })
      .jpeg()
      .withExif(PHONE_EXIF)
      .withMetadata({ orientation: 6 })
      .toBuffer();
    assert.ok(await carriesEmbedded(phone), "the fixture carries the embedded data");
    const res = await upload("image/jpeg", phone);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const bytes = await stored(res.body.objectPath);
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.format, "jpeg");
    assert.equal(await carriesEmbedded(bytes), false, "nothing embedded survives");
    assert.equal(meta.orientation, undefined);
    assert.deepEqual([meta.width, meta.height], [600, 800], "the rotation is applied to the pixels");
    const [rec] = await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, res.body.objectPath));
    assert.equal(rec?.fileSizeBytes, bytes.length, "the recorded size is the stored file's");
  });

  it("a PNG, a WebP and a GIF each keep their format and lose their embedded data", async () => {
    const base = () => sharp({ create: { width: 640, height: 512, channels: 3, background: "#aa3366" } }).withExif(PHONE_EXIF);
    const cases: Array<[string, "png" | "webp" | "gif", Buffer]> = [
      ["image/png", "png", await base().png().toBuffer()],
      ["image/webp", "webp", await base().webp().toBuffer()],
      ["image/gif", "gif", await base().gif().toBuffer()],
    ];
    for (const [type, format, body] of cases) {
      const res = await upload(type, body);
      assert.equal(res.status, 200, `${type}: ${JSON.stringify(res.body)}`);
      assert.match(res.body.objectPath, new RegExp(`\\.${format}$`));
      const bytes = await stored(res.body.objectPath);
      const meta = await sharp(bytes).metadata();
      assert.equal(meta.format, format, type);
      assert.deepEqual([meta.width, meta.height], [640, 512], type);
      assert.equal(await carriesEmbedded(bytes), false, `${type}: nothing embedded survives`);
    }
  });

  it("an ordinary animated GIF is taken whole: its frames are counted once against the size cap, and all are kept", async () => {
    // 80 frames of 800 × 800 is 51.2 million pixels: refused when the 100-million cap counted every frame twice (Codex, PR #1739).
    const frames = await Promise.all(Array.from({ length: 80 }, (_, i) =>
      sharp({ create: { width: 800, height: 800, channels: 3, background: { r: (i * 53) % 256, g: (i * 101) % 256, b: (i * 29) % 256 } } }).png().toBuffer()));
    const multi = await sharp(frames, { join: { animated: true } }).gif({ loop: 0, delay: frames.map(() => 50) }).toBuffer();
    assert.equal((await sharp(multi, { animated: true }).metadata()).pages, 80, "the fixture has 80 frames");
    const res = await upload("image/gif", multi);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const meta = await sharp(await stored(res.body.objectPath), { animated: true }).metadata();
    assert.equal(meta.format, "gif");
    assert.equal(meta.pages, 80, "every frame is kept");
  });

  it("an image over the size cap is still refused, before anything is counted", async () => {
    const countedBefore = await uploadsCounted();
    const huge = await sharp({ create: { width: 10_001, height: 10_000, channels: 3, background: "#224466" } }).png({ compressionLevel: 9 }).toBuffer();
    const res = await upload("image/png", huge);
    assert.equal(res.status, 422, JSON.stringify(res.body));
    assert.match(res.body.error, /too large to use/);
    assert.equal(await uploadsCounted(), countedBefore);
  });

  it("the safety scan sees the file as the member sent it, and only the re-encoding is stored", async () => {
    // A phone JPEG with location data: what the scan receives must be these exact bytes.
    const phone = await sharp({ create: { width: 900, height: 700, channels: 3, background: "#448866" } }).jpeg().withExif(PHONE_EXIF).toBuffer();
    const scanned: Buffer[] = [];
    process.env.ARACHNID_SHIELD_USERNAME = "test";
    process.env.ARACHNID_SHIELD_PASSWORD = "test";
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith(ARACHNID_BASE_URL)) {
        scanned.push(Buffer.from(init!.body as Uint8Array));
        return new Response(JSON.stringify({ sha1_base32: "AA", sha256_hex: "ab", classification: "no-known-match", match_type: null, size_bytes: 4 }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    let res: request.Response;
    try {
      res = await upload("image/jpeg", phone);
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.ARACHNID_SHIELD_USERNAME;
      delete process.env.ARACHNID_SHIELD_PASSWORD;
    }
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(scanned.length, 1, "the scan ran once");
    assert.ok(scanned[0]!.equals(phone), "the scan received the bytes exactly as sent");
    const bytes = await stored(res.body.objectPath);
    assert.ok(!bytes.equals(phone), "what is stored is the re-encoding");
    assert.equal(await carriesEmbedded(bytes), false);
  });
});
