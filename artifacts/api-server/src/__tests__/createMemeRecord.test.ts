/**
 * Unit tests for the shared createMemeRecord helper.
 *
 * Covers the image variants. (A video variant went with video, launch Phase 4.)
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import {
  usersTable,
  factsTable,
  memesTable,
  heatEventsTable,
} from "@workspace/db/schema";
import { eq, like, inArray } from "drizzle-orm";
import sharp from "sharp";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { createMemeRecord, CreateMemeError, type MemeAuthorizationDecisions } from "../lib/createMemeRecord.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { memeKey } from "../lib/storageKeys.js";
import { ownUpload } from "./helpers/ownedUpload.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const USER_PREFIX = "t-cmr-";

function uid(): string {
  return `${USER_PREFIX}${randomUUID()}`;
}

const insertedFactIds: number[] = [];
const insertedUserIds: string[] = [];

async function createTestUser(): Promise<string> {
  const id = uid();
  await db.insert(usersTable).values({
    id,
    email: `${id}@test.local`,
    membershipTier: "legendary",
    displayName: "Tester",
    pronouns: "they/them",
  });
  insertedUserIds.push(id);
  return id;
}

const FACT_TEXT_PREFIX = "t-cmr-fact-";

async function insertFact(): Promise<number> {
  const row = await insertLiveFact({ text: `${FACT_TEXT_PREFIX}{NAME}`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: FACT_TEXT_PREFIX }, buildPlaceholderGag());
  insertedFactIds.push(row.id);
  return row.id;
}

async function cleanup(): Promise<void> {
  if (insertedUserIds.length > 0) {
    await db.delete(memesTable).where(inArray(memesTable.createdById, insertedUserIds));
  }
  if (insertedFactIds.length > 0) {
    await db.delete(memesTable).where(inArray(memesTable.factId, insertedFactIds));
    await db.delete(factsTable).where(inArray(factsTable.id, insertedFactIds));
    insertedFactIds.length = 0;
  }
  // Prefix-based safety net: catches any facts left by a prior crashed run.
  await db.delete(factsTable).where(like(factsTable.text, `${FACT_TEXT_PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  insertedUserIds.length = 0;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("createMemeRecord", () => {
before(cleanup);
after(cleanup);

/**
 * These tests exercise persistence, not authorization: the gates now live in
 * `featureAccess.ts` and are resolved by the CALLER. Passing an explicit,
 * fully-permissive decision set keeps that separation visible — a test that
 * silently inherited a resolver answer would be testing two things at once.
 */
const ALLOW_ALL: MemeAuthorizationDecisions = {
  meme_private_visibility: true,
  meme_rate_limit_high: true,
  remove_watermark: true,
};

// #804: a meme is made from the saver's own upload only; the image route
// renders those bytes, publicly when the meme is public.
// A meme is rendered from its photo's bytes at save (plan S16), so the photos
// live in the local storage double for the length of this file's suites.
describe("createMemeRecord (photos in the local storage double)", () => {
  const photos = photoBackgrounds();
  before(() => photos.setUp());
  after(() => photos.tearDown());

  describe("createMemeRecord — the photo must be the saver's own (#804)", () => {
    it("refuses another member's upload and saves nothing", async () => {
      const owner = await createTestUser();
      const stranger = await createTestUser();
      const factId = await insertFact();
      const key = await ownUpload(owner, `/objects/uploads/t_cmr_private_${owner}.jpg`);
      await assert.rejects(
        createMemeRecord({ userId: stranger, factId, imageSource: { type: "upload", uploadKey: key }, aspectRatio: "landscape", decisions: ALLOW_ALL }),
        (err: unknown) => err instanceof CreateMemeError && err.status === 403,
      );
      const rows = await db.select({ id: memesTable.id }).from(memesTable).where(eq(memesTable.createdById, stranger));
      assert.equal(rows.length, 0);
    });

    it("refuses an upload no member owns", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      await assert.rejects(
        createMemeRecord({ userId, factId, imageSource: { type: "upload", uploadKey: "/objects/uploads/t_cmr_nobody.jpg" }, aspectRatio: "landscape", decisions: ALLOW_ALL }),
        (err: unknown) => err instanceof CreateMemeError && err.status === 403,
      );
    });
  });

  describe("createMemeRecord — image variant", () => {
    it("persists an upload-photo meme with the expected shape", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const result = await createMemeRecord({
        userId,
        factId,
        imageSource: {
          type: "upload",
          uploadKey: await ownUpload(userId, `/objects/uploads/t_cmr_shape_${userId}.jpg`),
        },
        aspectRatio: "landscape",
        decisions: ALLOW_ALL,
      });
      assert.ok(result.memeId > 0);
      assert.equal(typeof result.permalinkSlug, "string");
      assert.equal(result.permalinkSlug.length, 10);

      const [row] = await db
        .select()
        .from(memesTable)
        .where(eq(memesTable.id, result.memeId))
        .limit(1);
      assert.ok(row, "meme row should exist");
      assert.equal(row.templateId, "photo_upload");
      assert.equal(row.factId, factId);
      assert.equal(row.createdById, userId);
      assert.equal(row.aspectRatio, "landscape");

      // Making a meme heats its fact, once per person per fact (Q10; lib/heat.ts).
      const made = await db.select().from(heatEventsTable).where(eq(heatEventsTable.factId, factId));
      assert.deepEqual(made.map((e) => [e.kind, e.itemKind, e.itemId, e.userId]), [["made", "fact", factId, userId]]);
      const [fact] = await db.select({ heat: factsTable.heat }).from(factsTable).where(eq(factsTable.id, factId));
      assert.ok(fact!.heat > 4.99, `the fact gained the made weight (heat ${fact!.heat})`);
    });

    // The preview is drawn in the chosen shape in the browser; the file must be too.
    it("draws the saved file in the shape asked for", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const uploadKey = await ownUpload(userId, `/objects/uploads/t_cmr_ratio_${userId}.jpg`);
      const storage = new ObjectStorageService();
      for (const [aspectRatio, ratio] of [["landscape", 16 / 9], ["square", 1], ["portrait", 9 / 16]] as const) {
        const { permalinkSlug } = await createMemeRecord({ userId, factId, imageSource: { type: "upload", uploadKey }, aspectRatio, decisions: ALLOW_ALL });
        const file = Buffer.from(await (await storage.downloadObject(await storage.getObjectEntityFile(`/objects/${memeKey(permalinkSlug, "jpg")}`))).arrayBuffer());
        const { width, height } = await sharp(file).metadata();
        assert.ok(Math.abs(width! / height! - ratio) < 0.01, `${aspectRatio}: ${width}x${height}`);
      }
    });

    // Launch Phase 6, increment 3 (Q15): a meme captioned for a friend
    // carries the friend's name and pronouns; the saver's account keeps its own.
    it("a caption named for someone else is baked into the meme and leaves the saver's account unchanged", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const result = await createMemeRecord({
        userId,
        factId,
        imageSource: { type: "upload", uploadKey: await ownUpload(userId, `/objects/uploads/t_cmr_friend_${userId}.jpg`) },
        aspectRatio: "landscape",
        name: "Sam",
        pronouns: "she/her",
        decisions: ALLOW_ALL,
      });
      const [row] = await db.select({ renderedFactText: memesTable.renderedFactText }).from(memesTable).where(eq(memesTable.id, result.memeId)).limit(1);
      assert.equal(row?.renderedFactText, `${FACT_TEXT_PREFIX}Sam`);
      const [account] = await db.select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
      assert.deepEqual(account, { displayName: "Tester", pronouns: "they/them" });
    });

    it("idempotency: identical input within window returns the same memeId with idempotent=true", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const input = {
        userId,
        factId,
        imageSource: {
          type: "upload" as const,
          uploadKey: await ownUpload(userId, `/objects/uploads/t_cmr_idem_${userId}.jpg`),
        },
        aspectRatio: "square" as const,
        decisions: ALLOW_ALL,
      };
      const first = await createMemeRecord(input);
      const second = await createMemeRecord(input);
      assert.equal(second.memeId, first.memeId);
      assert.equal(second.idempotent, true);
      const sameEffective = await createMemeRecord({ ...input, watermark: true });
      assert.equal(sameEffective.memeId, first.memeId, "an explicit tick is the same meme as none");
    });

    it("idempotency: a save differing only in the watermark choice is a new meme (PR #1377, round 1)", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const input = {
        userId,
        factId,
        imageSource: { type: "upload" as const, uploadKey: await ownUpload(userId, `/objects/uploads/t_cmr_wm_${userId}.jpg`) },
        aspectRatio: "square" as const,
        decisions: ALLOW_ALL,
      };
      const marked = await createMemeRecord(input);
      const unmarked = await createMemeRecord({ ...input, watermark: false });
      assert.notEqual(unmarked.memeId, marked.memeId);
      assert.notEqual(unmarked.idempotent, true);
    });
  });
});
});
