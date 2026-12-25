/**
 * #1744: an Overhype upload is stored byte for byte, by design, and Profile's
 * photo picker can make that upload the public profile photo. Whatever the
 * profile photo serves must carry none of the upload's embedded data (a phone
 * photo's location included). Through the real routes, the local storage
 * double and the database.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import express from "express";

import { db } from "@workspace/db";
import { imageProvenanceTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";

import storageRouter from "../routes/storage.js";
import usersRouter from "../routes/users.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { PHOTO_CONFIRMATION, PHOTO_CONFIRMATION_HEADER } from "../lib/photoConfirmation.js";
import { ARACHNID_BASE_URL } from "../lib/moderation/arachnid.js";
import { logger } from "../lib/logger.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const memberId = `t-ppoverhype-${randomUUID().slice(0, 6)}`;

const PHONE_EXIF = {
  IFD0: { Make: "PhoneMaker", Model: "Phone 15", Copyright: "secret-marker" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1", GPSLongitudeRef: "W", GPSLongitude: "0/1 7/1 0/1" },
};

describe("#1744: an Overhype upload made the profile photo serves nothing embedded", () => {
  const photos = photoBackgrounds();
  const storage = new ObjectStorageService();
  let falKey: string | undefined;
  let falKeyAlt: string | undefined;

  const app = () => {
    const a = express();
    a.use((req, _res, next) => { (req as unknown as { log: typeof logger }).log = logger; next(); });
    const both = express.Router();
    both.use(storageRouter);
    both.use(usersRouter);
    a.use(buildTestApp({ kind: "authenticated", userId: memberId }, both));
    return a;
  };
  const stored = async (objectPath: string): Promise<Buffer> =>
    Buffer.from(await (await storage.downloadObject(await storage.getObjectEntityFile(objectPath))).arrayBuffer());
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
    const now = new Date();
    await db.insert(usersTable).values({
      id: memberId, email: `${memberId}@test.local`, membershipTier: "legendary",
      emailVerifiedAt: now, onboardingCompletedAt: now, dateOfBirth: "1990-05-05",
    });
    await acceptCurrentLegal(memberId);
  });

  after(async () => {
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE ${"%uid:" + memberId.toLowerCase() + "|%"}`);
    await db.delete(imageProvenanceTable).where(eq(imageProvenanceTable.actorUserId, memberId));
    await db.update(usersTable).set({ profileImageUrl: null }).where(eq(usersTable.id, memberId));
    await db.delete(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, memberId));
    await db.delete(usersTable).where(eq(usersTable.id, memberId));
    await photos.tearDown();
    if (falKey === undefined) delete process.env["FAL_AI_API_KEY"]; else process.env["FAL_AI_API_KEY"] = falKey;
    if (falKeyAlt === undefined) delete process.env["FAL_KEY"]; else process.env["FAL_KEY"] = falKeyAlt;
  });

  it("a phone JPEG sent as an Overhype photo, then chosen as the profile photo, serves no location or camera data", async () => {
    const phone = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#336699" } })
      .jpeg().withExif(PHONE_EXIF).toBuffer();
    assert.ok(await carriesEmbedded(phone), "the fixture carries the embedded data");

    const up = await request(app()).post("/api/storage/upload-overhype")
      .set("Content-Type", "image/jpeg").set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(phone);
    assert.equal(up.status, 200, JSON.stringify(up.body));

    const made = await request(app()).post("/api/users/me/profile-image").send({ objectPath: up.body.objectPath });
    assert.equal(made.status, 200, JSON.stringify(made.body));

    const served = String(made.body.profileImageUrl).replace(/^\/api\/storage/, "");
    assert.equal(await carriesEmbedded(await stored(served)), false, "the public profile photo carries nothing embedded");
  });

  it("the Overhype photo itself is stored with every pixel as sent and its orientation kept, and is not marked converted", async () => {
    const phone = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#558833" } })
      .jpeg().withExif(PHONE_EXIF).withMetadata({ orientation: 6 }).toBuffer();
    const up = await request(app()).post("/api/storage/upload-overhype")
      .set("Content-Type", "image/jpeg").set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(phone);
    assert.equal(up.status, 200, JSON.stringify(up.body));
    const bytes = await stored(up.body.objectPath);
    assert.equal(bytes.includes(Buffer.from("secret-marker")) || bytes.includes(Buffer.from("PhoneMaker")), false);
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.orientation, 6, "the photo still shows the right way up");
    const [sent, kept] = await Promise.all([phone, bytes].map((b) => sharp(b).raw().toBuffer()));
    assert.ok(kept!.equals(sent!), "every pixel survives");
    const [rec] = await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, up.body.objectPath));
    assert.equal(rec?.fileSizeBytes, bytes.length, "the recorded size is the stored file's");
    assert.deepEqual([rec?.width, rec?.height], [800, 600]);
    const [prov] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, up.body.objectPath));
    assert.notEqual((prov?.snapshot as Record<string, unknown> | null)?.["convertedToJpeg"], true, "a JPEG is not converted");
  });

  it("the known-file scan sees the photo exactly as it was sent, and only the cut-down copy is stored", async () => {
    const phone = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#884466" } }).jpeg().withExif(PHONE_EXIF).toBuffer();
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
    let up: request.Response;
    try {
      up = await request(app()).post("/api/storage/upload-overhype")
        .set("Content-Type", "image/jpeg").set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(phone);
    } finally {
      globalThis.fetch = realFetch;
      delete process.env.ARACHNID_SHIELD_USERNAME;
      delete process.env.ARACHNID_SHIELD_PASSWORD;
    }
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.equal(scanned.length, 1, "the known-file scan ran once");
    assert.ok(scanned[0]!.equals(phone), "it saw the bytes as sent");
    assert.equal(await carriesEmbedded(await stored(up.body.objectPath)), false, "what is stored carries nothing embedded");
  });
});
