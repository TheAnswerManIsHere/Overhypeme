/**
 * @purpose Proves an Overhype is a file from the moment it is saved (launch Phase 5, plan S16, T4's bake parts): the save stores the JPEG and sets baked_at, the image route serves exactly those bytes, and goes on serving them after the source photo is deleted; the boot backfill bakes a recipe Overhype saved before baking, serves bytes equal to the renderer's for that recipe, skips deleted and quarantined Overhypes, and is a no-op on a second run; a recipe Overhype not yet baked is still served by the live render.
 * @subsystem studio
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import request from "supertest";

import { db } from "@workspace/db";
import { factsTable, imageProvenanceTable, overhypesTable, usersTable } from "@workspace/db/schema";
import { and, eq, inArray, like } from "drizzle-orm";
import { createHash } from "node:crypto";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import overhypesRouter from "../routes/overhypes.js";
import { createOverhypeRecord, type OverhypeAuthorizationDecisions } from "../lib/createOverhypeRecord.js";
import { backfillOverhypeBakes, renderOverhypeRecipe, renderStoredOverhype } from "../lib/overhypeBake.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { overhypeKey } from "../lib/storageKeys.js";
import { stampImage } from "../lib/provenance/imageFile.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const PREFIX = "t-p5bake-";
const ALLOW_ALL: OverhypeAuthorizationDecisions = { overhype_private_visibility: true, overhype_rate_limit_high: true, remove_watermark: false };
const factIds: number[] = [];

async function createUser(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, displayName: "Alex", pronouns: "they/them", membershipTier: "legendary" });
  return id;
}

async function createFact(): Promise<number> {
  const row = await insertLiveFact({ text: `${PREFIX}{NAME} bakes the sun`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: `${PREFIX}They bake the sun` }, buildPlaceholderGag());
  factIds.push(row!.id);
  return row!.id;
}

async function cleanup(): Promise<void> {
  await db.delete(overhypesTable).where(like(overhypesTable.createdById, `${PREFIX}%`));
  await db.delete(imageProvenanceTable).where(like(imageProvenanceTable.overhypeSlug, `${PREFIX.slice(2, 8)}%`));
  if (factIds.length > 0) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}

/** The provenance record of an Overhype's picture of one kind (image tracing, #912). */
async function overhypeRecord(slug: string, kind: "overhype_bake" | "overhype_live") {
  const rows = await db.select().from(imageProvenanceTable)
    .where(and(eq(imageProvenanceTable.overhypeSlug, slug), eq(imageProvenanceTable.kind, kind)));
  assert.equal(rows.length, 1, `one ${kind} record for the Overhype`);
  return rows[0]!;
}

/** What the renderer draws for a recipe when it is marked with record `id`, stamped as the finishing step stamps it. */
async function tracedRender(recipe: Parameters<typeof renderOverhypeRecipe>[0], id: number): Promise<Buffer> {
  return stampImage(await renderOverhypeRecipe(recipe, id), { id, engine: null })!;
}

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

async function storedBytes(slug: string): Promise<Buffer> {
  const storage = new ObjectStorageService();
  const file = await storage.getObjectEntityFile(`/objects/${overhypeKey(slug, "jpg")}`);
  return Buffer.from(await (await storage.downloadObject(file)).arrayBuffer());
}

/** Removes a photo from the local storage double, as a purged photo is gone. */
function deletePhoto(uploadKey: string): void {
  const root = process.env.STORAGE_DOUBLE_DIR!;
  const rel = path.join("test-bucket", "private", uploadKey.replace(/^\/objects\//, ""));
  fs.rmSync(path.join(root, "data", rel), { force: true });
  fs.rmSync(path.join(root, "meta", `${rel}.json`), { force: true });
}

const getImage = (slug: string) =>
  request(buildTestApp({ kind: "unauthenticated" }, overhypesRouter)).get(`/api/overhypes/${slug}/image`).buffer(true);

describe("an Overhype is a file from the moment it is saved (S16)", () => {
  const photos = photoBackgrounds();
  let userId: string;
  let factId: number;
  before(async () => {
    photos.setUp();
    await cleanup();
    userId = await createUser();
    factId = await createFact();
  });
  after(async () => {
    await cleanup();
    await photos.tearDown();
  });

  it("the save stores the JPEG, sets baked_at, and the route serves those bytes, before and after the photo is deleted", async () => {
    const uploadKey = await photos.seed(userId);
    const textOptions = { topText: "{NAME} bakes", bottomText: "the sun" };
    const saved = await createOverhypeRecord({
      userId, factId, imageSource: { type: "upload", uploadKey }, textOptions, aspectRatio: "landscape", decisions: ALLOW_ALL,
    });
    const [row] = await db.select().from(overhypesTable).where(eq(overhypesTable.permalinkSlug, saved.permalinkSlug));
    assert.ok(row!.bakedAt, "baked_at is set at save");
    assert.deepEqual(row!.imageSource, { type: "upload", uploadKey }, "the recipe stays as metadata");

    const stored = await storedBytes(saved.permalinkSlug);
    const [fact] = await db.select().from(factsTable).where(eq(factsTable.id, factId));
    const record = await overhypeRecord(saved.permalinkSlug, "overhype_bake");
    const expected = await tracedRender({
      fact, creator: { displayName: "Alex", pronouns: "they/them" }, textOptions,
      imageSource: { type: "upload", uploadKey }, aspectRatio: "landscape", framingTransform: null,
    }, record.id);
    assert.ok(stored.equals(expected), "the stored file is the renderer's output for the recipe and the saver's identity, marked with its record id");
    assert.equal(record.sha256, sha(stored), "the record is of exactly the stored bytes");
    assert.equal(record.objectPath, `/objects/${overhypeKey(saved.permalinkSlug, "jpg")}`);
    assert.equal(record.actorUserId, userId);

    const first = await getImage(saved.permalinkSlug);
    assert.equal(first.status, 200);
    assert.ok(Buffer.from(first.body).equals(stored), "the route serves the stored file");

    deletePhoto(uploadKey);
    const after = await getImage(saved.permalinkSlug);
    assert.equal(after.status, 200, "the Overhype does not depend on its photo");
    assert.ok(Buffer.from(after.body).equals(stored), "byte-identical after the photo is gone");
  });

  it("the backfill bakes a recipe Overhype saved before baking, skips deleted and quarantined ones, and is a no-op on re-run", async () => {
    const uploadKey = await photos.seed(userId);
    const recipe = { factId, createdById: userId, templateId: "photo_upload", imageSource: { type: "upload", uploadKey }, textOptions: { topText: "{NAME} was here", bottomText: "" }, aspectRatio: "square" };
    const slug = (tag: string) => `${PREFIX.slice(2, 8)}${tag}${randomUUID().slice(0, 4)}`;
    const [live, deleted, quarantined] = await db
      .insert(overhypesTable)
      .values([
        { ...recipe, permalinkSlug: slug("L"), imageUrl: "/x" },
        { ...recipe, permalinkSlug: slug("D"), imageUrl: "/x", deletedAt: new Date() },
        { ...recipe, permalinkSlug: slug("Q"), imageUrl: "/x", status: "quarantined" },
      ] as never)
      .returning();
    const ids = [live!.id, deleted!.id, quarantined!.id];

    // Before the backfill the Overhype is served by the live render, which keeps one record for one picture.
    const liveRender = await renderStoredOverhype(live!);
    const before = await getImage(live!.permalinkSlug);
    assert.equal(before.status, 200);
    assert.ok(Buffer.from(before.body).equals(liveRender), "an unbaked recipe Overhype is rendered live, the same bytes each view");
    assert.equal((await overhypeRecord(live!.permalinkSlug, "overhype_live")).sha256, sha(liveRender), "and both views share one record");

    assert.deepEqual(await backfillOverhypeBakes({ ids }), { selected: 1, baked: 1, failed: 0 });
    const rows = await db.select().from(overhypesTable).where(inArray(overhypesTable.id, ids));
    const byId = new Map(rows.map((r) => [r.id, r]));
    assert.ok(byId.get(live!.id)!.bakedAt, "the live recipe Overhype is baked");
    assert.equal(byId.get(deleted!.id)!.bakedAt, null, "a deleted Overhype is not baked");
    assert.equal(byId.get(quarantined!.id)!.bakedAt, null, "a quarantined Overhype is not baked");

    const bake = await overhypeRecord(live!.permalinkSlug, "overhype_bake");
    assert.equal(bake.actorKind, "system", "the backfill is unattended work");
    const [fact] = await db.select().from(factsTable).where(eq(factsTable.id, factId));
    const expected = await tracedRender({
      fact, creator: { displayName: "Alex", pronouns: "they/them" }, textOptions: recipe.textOptions,
      imageSource: { type: "upload", uploadKey }, aspectRatio: "square", framingTransform: null,
    }, bake.id);
    assert.ok((await storedBytes(live!.permalinkSlug)).equals(expected), "the baked file is the renderer's output for the recipe, marked with its record id");
    const served = await getImage(live!.permalinkSlug);
    assert.ok(Buffer.from(served.body).equals(expected), "and the route now serves it");

    assert.deepEqual(await backfillOverhypeBakes({ ids }), { selected: 0, baked: 0, failed: 0 }, "a second run is a no-op");
  });
});
