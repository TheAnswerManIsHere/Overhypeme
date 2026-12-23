/**
 * POST /storage/prepare-heic (plan PLAN_HEIC_FRAMING.md, Issue #2189): a
 * member's HEIC comes back as an upright JPEG for the framing window, and
 * nothing of it is stored or counted as an upload. Through the real route, the
 * storage double and the database.
 */
import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import express from "express";
import sharp from "sharp";
import request from "supertest";
import { eq, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import { imageProvenanceTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";

import storageRouter from "../routes/storage.js";
import { PHOTO_CONFIRMATION, PHOTO_CONFIRMATION_HEADER } from "../lib/photoConfirmation.js";
import { reserveHeicSlot } from "../lib/heicToJpeg.js";
import { logger } from "../lib/logger.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const HEIC = fs.readFileSync(new URL("./fixtures/phone-photo.heic", import.meta.url));
const JPEG = fs.readFileSync(new URL("../assets/test-face.jpg", import.meta.url));
const run = randomUUID().slice(0, 6);
const FREE = `t-heic-free-${run}`;
const LEGENDARY = `t-heic-leg-${run}`;

const counted = async (endpoint: string, userId: string): Promise<number> => {
  const rows = await db.execute(sql`SELECT coalesce(sum(count), 0)::int AS n FROM rate_limit_counters WHERE key_raw LIKE ${`rl|${endpoint}|%|uid:${userId.toLowerCase()}|%`}`);
  return (rows.rows[0] as { n: number }).n;
};
const forget = () => db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE ${`%uid:t-heic-%${run}|%`}`);

function app(userId: string | null) {
  const a = express();
  a.use((req, _res, next) => { (req as unknown as { log: typeof logger }).log = logger; next(); });
  a.use(buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, storageRouter));
  return a;
}
const prepare = (userId: string | null, body: Buffer = HEIC, type = "image/heic", confirmation: string | null = PHOTO_CONFIRMATION.version) => {
  const r = request(app(userId)).post("/api/storage/prepare-heic").set("Content-Type", type);
  return (confirmation ? r.set(PHOTO_CONFIRMATION_HEADER, confirmation) : r).buffer(true).send(body);
};

describe("a HEIC made ready for the framing window", () => {
  before(async () => {
    await db.insert(usersTable).values([
      { id: FREE, email: `${FREE}@test.local` },
      { id: LEGENDARY, email: `${LEGENDARY}@test.local`, membershipTier: "legendary" },
    ]);
  });
  afterEach(forget);
  after(async () => {
    for (const id of [FREE, LEGENDARY]) await db.delete(usersTable).where(eq(usersTable.id, id));
  });

  it("comes back upright, with no embedded data, and nothing is stored or counted as an upload", async () => {
    for (const type of ["image/heic", "image/heif"]) {
      const res = await prepare(FREE, HEIC, type);
      assert.equal(res.status, 200);
      assert.match(res.headers["content-type"]!, /^image\/jpeg/);
      const meta = await sharp(res.body as Buffer).metadata();
      assert.deepEqual([meta.format, meta.width, meta.height, meta.orientation, meta.exif], ["jpeg", 600, 800, undefined, undefined]);
    }
    assert.equal(await counted("heic-prepare-daily", FREE), 2);
    assert.equal(await counted("upload-photo-daily", FREE), 0);
    assert.equal((await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, FREE))).length, 0);
    assert.equal((await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.actorUserId, FREE))).length, 0);
  });

  for (const [who, id, limit] of [["free", FREE, 5], ["Legendary", LEGENDARY, 10]] as const) {
    it(`a ${who} member gets ${limit} a day, and the refusal is not the upload limit's`, async () => {
      for (let i = 0; i < limit; i++) assert.equal((await prepare(id)).status, 200, `photo ${i + 1}`);
      const res = await request(app(id)).post("/api/storage/prepare-heic").set("Content-Type", "image/heic").set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(HEIC);
      assert.equal(res.status, 429);
      assert.deepEqual([res.body.code, res.body.limit], ["heic_prepare_limit_reached", limit]);
      assert.ok(Number(res.headers["retry-after"]) > 0);
    });
  }

  it("a refused request uses none of the day's count", async () => {
    const broken = Buffer.from(HEIC); broken.fill(0, 0, 64);
    for (const [why, sent, status] of [
      ["signed out", prepare(null), 401],
      ["no confirmation", prepare(FREE, HEIC, "image/heic", null), 409],
      ["an outdated confirmation", prepare(FREE, HEIC, "image/heic", "2000-01-01"), 409],
      ["a JPEG", prepare(FREE, JPEG, "image/jpeg"), 415],
      ["a JPEG called a HEIC", prepare(FREE, JPEG, "image/heic"), 422],
      ["not an image", prepare(FREE, broken), 422],
    ] as const) assert.equal((await sent).status, status, why);
    assert.equal(await counted("heic-prepare-daily", FREE), 0);
  });

  it("with both converter slots taken it says busy, and that costs nothing", async () => {
    const slots = [reserveHeicSlot()!, reserveHeicSlot()!];
    try {
      const res = await request(app(FREE)).post("/api/storage/prepare-heic").set("Content-Type", "image/heic").set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(HEIC);
      assert.deepEqual([res.status, res.body.code], [503, "conversion_busy"]);
      assert.equal(await counted("heic-prepare-daily", FREE), 0);
    } finally {
      slots.forEach((s) => s.release());
    }
    assert.equal((await prepare(FREE)).status, 200, "the slots are free again");
  });
});
