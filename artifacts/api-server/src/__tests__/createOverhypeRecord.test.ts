/**
 * Unit tests for the shared createOverhypeRecord helper.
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
  overhypesTable,
  heatEventsTable,
  uploadImageMetadataTable,
} from "@workspace/db/schema";
import { eq, like, inArray } from "drizzle-orm";
import sharp from "sharp";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { createOverhypeRecord, CreateOverhypeError, type OverhypeAuthorizationDecisions } from "../lib/createOverhypeRecord.js";
import { runFriendPhotoCleanup } from "../lib/memberPictures/friendPhoto.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { overhypeKey } from "../lib/storageKeys.js";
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
    await db.delete(overhypesTable).where(inArray(overhypesTable.createdById, insertedUserIds));
  }
  if (insertedFactIds.length > 0) {
    await db.delete(overhypesTable).where(inArray(overhypesTable.factId, insertedFactIds));
    await db.delete(factsTable).where(inArray(factsTable.id, insertedFactIds));
    insertedFactIds.length = 0;
  }
  // Prefix-based safety net: catches any facts left by a prior crashed run.
  await db.delete(factsTable).where(like(factsTable.text, `${FACT_TEXT_PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  insertedUserIds.length = 0;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("createOverhypeRecord", () => {
before(cleanup);
after(cleanup);

/**
 * These tests exercise persistence, not authorization: the gates now live in
 * `featureAccess.ts` and are resolved by the CALLER. Passing an explicit,
 * fully-permissive decision set keeps that separation visible — a test that
 * silently inherited a resolver answer would be testing two things at once.
 */
const ALLOW_ALL: OverhypeAuthorizationDecisions = {
  overhype_private_visibility: true,
  overhype_rate_limit_high: true,
  remove_watermark: true,
};

// #804: an Overhype is made from the saver's own upload only; the image route
// renders those bytes, publicly when the Overhype is public.
// An Overhype is rendered from its photo's bytes at save (plan S16), so the photos
// live in the local storage double for the length of this file's suites.
describe("createOverhypeRecord (photos in the local storage double)", () => {
  const photos = photoBackgrounds();
  before(() => photos.setUp());
  after(() => photos.tearDown());

  describe("createOverhypeRecord — the photo must be the saver's own (#804)", () => {
    it("refuses another member's upload and saves nothing", async () => {
      const owner = await createTestUser();
      const stranger = await createTestUser();
      const factId = await insertFact();
      const key = await ownUpload(owner, `/objects/uploads/t_cmr_private_${owner}.jpg`);
      await assert.rejects(
        createOverhypeRecord({ userId: stranger, factId, imageSource: { type: "upload", uploadKey: key }, aspectRatio: "landscape", decisions: ALLOW_ALL }),
        (err: unknown) => err instanceof CreateOverhypeError && err.status === 403,
      );
      const rows = await db.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.createdById, stranger));
      assert.equal(rows.length, 0);
    });

    it("refuses an upload no member owns", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      await assert.rejects(
        createOverhypeRecord({ userId, factId, imageSource: { type: "upload", uploadKey: "/objects/uploads/t_cmr_nobody.jpg" }, aspectRatio: "landscape", decisions: ALLOW_ALL }),
        (err: unknown) => err instanceof CreateOverhypeError && err.status === 403,
      );
    });
  });

  // David, 2026-12-25 (plan PLAN_ONE_BUILDER.md, PI-28): a friend's photo uploaded for an AI Image backs a free Overhype too.
  describe("createOverhypeRecord — a friend's photo", () => {
    const friendUpload = async (userId: string, name: string, more: Partial<typeof uploadImageMetadataTable.$inferInsert> = {}) => {
      const key = await ownUpload(userId, `/objects/uploads/t_cmr_friend_${name}_${userId}.jpg`);
      await db.update(uploadImageMetadataTable).set({ purpose: "friend", friendDeadline: new Date(Date.now() + 3_600_000), ...more }).where(eq(uploadImageMetadataTable.objectPath, key));
      return key;
    };
    const make = (userId: string, factId: number, uploadKey: string) =>
      createOverhypeRecord({ userId, factId, imageSource: { type: "upload", uploadKey }, aspectRatio: "landscape", decisions: ALLOW_ALL });

    it("saves on an open one, holds its cleanup meanwhile, stays out of search engines, and outlives the photo", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const key = await friendUpload(userId, "open");
      const { overhypeId, permalinkSlug } = await make(userId, factId, key);
      const [row] = await db.select().from(overhypesTable).where(eq(overhypesTable.id, overhypeId));
      assert.equal(row!.searchExcluded, true);

      // Its day is over: nothing is deleted while a save may still be reading it, then it is.
      const photo = () => db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, key)).then((r) => r[0]!);
      const ends = (at: Partial<typeof uploadImageMetadataTable.$inferInsert>) => db.update(uploadImageMetadataTable).set(at).where(eq(uploadImageMetadataTable.objectPath, key));
      assert.equal((await photo()).purpose, "friend", "it is still a friend's photo");
      await ends({ friendDeadline: new Date(Date.now() - 1000) });
      await runFriendPhotoCleanup();
      assert.equal((await photo()).friendCleanedAt, null);
      await ends({ friendLastAdmittedAt: new Date(Date.now() - 3_600_000) });
      await runFriendPhotoCleanup();
      assert.ok((await photo()).friendCleanedAt);
      const storage = new ObjectStorageService();
      await assert.rejects(storage.getObjectEntityFile(key));
      assert.ok(await storage.getObjectEntityFile(`/objects/${overhypeKey(permalinkSlug)}`));
    });

    it("refuses another member's, a closed one, one past its day and a cleaned one, and saves nothing", async () => {
      const owner = await createTestUser();
      const stranger = await createTestUser();
      const factId = await insertFact();
      const past = new Date(Date.now() - 1000);
      const cases: [string, string, number][] = [
        [stranger, await friendUpload(owner, "theirs"), 403],
        [owner, await friendUpload(owner, "closed", { friendClosedAt: past }), 410],
        [owner, await friendUpload(owner, "expired", { friendDeadline: past }), 410],
        [owner, await friendUpload(owner, "cleaned", { friendClosedAt: past, friendCleanedAt: past }), 403],
      ];
      for (const [userId, key, status] of cases) {
        await assert.rejects(make(userId, factId, key), (err: unknown) => err instanceof CreateOverhypeError && err.status === status, key);
      }
      assert.equal((await db.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.factId, factId))).length, 0);
    });
  });

  describe("createOverhypeRecord — image variant", () => {
    it("persists an upload-photo Overhype with the expected shape", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const result = await createOverhypeRecord({
        userId,
        factId,
        imageSource: {
          type: "upload",
          uploadKey: await ownUpload(userId, `/objects/uploads/t_cmr_shape_${userId}.jpg`),
        },
        aspectRatio: "landscape",
        decisions: ALLOW_ALL,
      });
      assert.ok(result.overhypeId > 0);
      assert.equal(typeof result.permalinkSlug, "string");
      assert.equal(result.permalinkSlug.length, 10);

      const [row] = await db
        .select()
        .from(overhypesTable)
        .where(eq(overhypesTable.id, result.overhypeId))
        .limit(1);
      assert.ok(row, "Overhype row should exist");
      assert.equal(row.templateId, "photo_upload");
      assert.equal(row.factId, factId);
      assert.equal(row.createdById, userId);
      assert.equal(row.aspectRatio, "landscape");

      // Making an Overhype heats its fact, once per person per fact (Q10; lib/heat.ts).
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
        const { permalinkSlug } = await createOverhypeRecord({ userId, factId, imageSource: { type: "upload", uploadKey }, aspectRatio, decisions: ALLOW_ALL });
        const file = Buffer.from(await (await storage.downloadObject(await storage.getObjectEntityFile(`/objects/${overhypeKey(permalinkSlug)}`))).arrayBuffer());
        const { width, height } = await sharp(file).metadata();
        assert.ok(Math.abs(width! / height! - ratio) < 0.01, `${aspectRatio}: ${width}x${height}`);
      }
    });

    // Launch Phase 6, increment 3 (Q15): an Overhype captioned for a friend
    // carries the friend's name and pronouns; the saver's account keeps its own.
    it("a caption named for someone else is baked into the Overhype and leaves the saver's account unchanged", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const result = await createOverhypeRecord({
        userId,
        factId,
        imageSource: { type: "upload", uploadKey: await ownUpload(userId, `/objects/uploads/t_cmr_friend_${userId}.jpg`) },
        aspectRatio: "landscape",
        name: "Sam",
        pronouns: "she/her",
        decisions: ALLOW_ALL,
      });
      const [row] = await db.select({ renderedFactText: overhypesTable.renderedFactText }).from(overhypesTable).where(eq(overhypesTable.id, result.overhypeId)).limit(1);
      assert.equal(row?.renderedFactText, `${FACT_TEXT_PREFIX}Sam`);
      const [account] = await db.select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
      assert.deepEqual(account, { displayName: "Tester", pronouns: "they/them" });
    });

    it("idempotency: identical input within window returns the same overhypeId with idempotent=true", async () => {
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
      const first = await createOverhypeRecord(input);
      const second = await createOverhypeRecord(input);
      assert.equal(second.overhypeId, first.overhypeId);
      assert.equal(second.idempotent, true);
      const sameEffective = await createOverhypeRecord({ ...input, watermark: true });
      assert.equal(sameEffective.overhypeId, first.overhypeId, "an explicit tick is the same Overhype as none");
    });

    it("idempotency: a save differing only in the watermark choice is a new Overhype (PR #1377, round 1)", async () => {
      const userId = await createTestUser();
      const factId = await insertFact();
      const input = {
        userId,
        factId,
        imageSource: { type: "upload" as const, uploadKey: await ownUpload(userId, `/objects/uploads/t_cmr_wm_${userId}.jpg`) },
        aspectRatio: "square" as const,
        decisions: ALLOW_ALL,
      };
      const marked = await createOverhypeRecord(input);
      const unmarked = await createOverhypeRecord({ ...input, watermark: false });
      assert.notEqual(unmarked.overhypeId, marked.overhypeId);
      assert.notEqual(unmarked.idempotent, true);
    });
  });
});
});
