/**
 * An AI Image made into an Overhype leaves its maker's public page and search,
 * and stays off them (docs/plans/PLAN_ONE_BUILDER.md, PI-10; migration 0250).
 * Held here: the save marks it, once; every public list drops it while its own
 * page and its maker's Library keep it; deleting and then purging the Overhype
 * never brings it back; and the migration's backfill and the purger's
 * reconciliation mark what no save marked, whatever became of the Overhype,
 * and change nothing the second time.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq, inArray, like, sql } from "drizzle-orm";
import express from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { activityFeedTable, factsTable, imagePromptAttemptsTable, overhypesTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { createOverhypeRecord, type OverhypeAuthorizationDecisions } from "../lib/createOverhypeRecord.js";
import { listCreatorAiImages, loadCreatorHeader } from "../lib/creators.js";
import { reconcileUsedInOverhype } from "../lib/memberPictures/usedInOverhype.js";
import { runContentPurger } from "../jobs/contentPurger.js";
import aiImagesRouter from "../routes/aiImages.js";
import usersRouter from "../routes/users.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { sqlAsOf0254 } from "../testing/namesAsOf0254.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const PREFIX = "t-usedin-";
const ALLOW: OverhypeAuthorizationDecisions = { overhype_private_visibility: true, overhype_rate_limit_high: true, remove_watermark: false };
const BACKFILL = sqlAsOf0254(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/db/migrations/0250_ai_image_used_in_overhype.sql"), "utf8"))
  .split("--> statement-breakpoint");
const photos = photoBackgrounds();
const factIds: number[] = [];
let owner = "";
let factId = 0;

async function aiImage(isPublic = true): Promise<{ id: number; slug: string }> {
  const storagePath = await photos.seed(owner);
  const [attempt] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId: owner, generationMode: "i2i", subjectRenderMode: "human_identity_i2i", targetEngine: "test", generatedImageObjectPath: storagePath,
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const [row] = await db.insert(userAiImagesTable).values({
    userId: owner, factId, gender: "neutral", storagePath, imageType: "member_picture", attemptId: attempt!.id, permalinkSlug: slug, isPublic,
  }).returning({ id: userAiImagesTable.id });
  return { id: row!.id, slug };
}

const save = (aiImageId: number) => createOverhypeRecord({
  userId: owner, factId, imageSource: { type: "ai_picture", aiImageId }, textOptions: { topText: "{NAME}" }, aspectRatio: "square", decisions: ALLOW,
} as never);
const usedAt = async (id: number) => (await db.select({ at: userAiImagesTable.usedInOverhypeAt }).from(userAiImagesTable).where(eq(userAiImagesTable.id, id)))[0]!.at;
const listed = async (): Promise<number[]> => (await listCreatorAiImages(owner, null)).items.map((i) => i.id);
const unmark = (id: number) => db.update(userAiImagesTable).set({ usedInOverhypeAt: null }).where(eq(userAiImagesTable.id, id));

describe("an AI Image made into an Overhype", () => {
  before(async () => {
    photos.setUp();
    owner = `${PREFIX}${randomUUID()}`;
    await db.insert(usersTable).values({
      id: owner, email: `${owner}@test.local`, displayName: "Owner", pronouns: "they/them", handle: `usedin${randomUUID().slice(0, 8)}`, membershipTier: "legendary", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
    });
    const f = await insertLiveFact({ text: `${PREFIX}{NAME} outlasts the tide`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: "They outlast the tide" }, buildPlaceholderGag());
    factId = f.id;
    factIds.push(f.id);
  });
  after(async () => {
    await db.delete(overhypesTable).where(like(overhypesTable.createdById, `${PREFIX}%`));
    await db.delete(userAiImagesTable).where(like(userAiImagesTable.userId, `${PREFIX}%`));
    await db.delete(imagePromptAttemptsTable).where(like(imagePromptAttemptsTable.userId, `${PREFIX}%`));
    await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
    await db.delete(factsTable).where(inArray(factsTable.id, factIds));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    await photos.tearDown();
  });

  it("leaves the public page with the save, keeps its own page and its Library place, and stays off after the Overhype is purged", async () => {
    const pic = await aiImage();
    const other = await aiImage();
    assert.deepEqual((await listed()).sort(), [pic.id, other.id].sort());
    assert.equal((await loadCreatorHeader(owner))!.counts["ai-images"], 2);

    const { overhypeId } = await save(pic.id);
    const first = await usedAt(pic.id);
    assert.ok(first, "marked by the save");
    assert.equal(await usedAt(other.id), null, "only the picture used");
    assert.deepEqual(await listed(), [other.id]);
    assert.equal((await loadCreatorHeader(owner))!.counts["ai-images"], 1, "the header counts what the list shows");

    const anon = buildTestApp({ kind: "unauthenticated" }, aiImagesRouter);
    assert.equal((await request(anon).get(`/api/ai-images/${pic.slug}`)).status, 200, "its own address still opens for anyone");
    const mine = await request(buildTestApp({ kind: "authenticated", userId: owner }, express.Router().use(usersRouter))).get("/api/users/me/ai-images?imageType=member_picture");
    assert.ok((mine.body.images as Array<{ id: number }>).some((i) => i.id === pic.id), "still in its maker's Library");

    await save(pic.id);
    assert.deepEqual(await usedAt(pic.id), first, "a second Overhype leaves the first time as it was");

    await db.update(overhypesTable).set({ deletedAt: new Date(Date.now() - 60_000), purgeAfter: new Date(Date.now() - 1_000) }).where(eq(overhypesTable.createdById, owner));
    assert.deepEqual(await listed(), [other.id], "deleting the Overhype does not bring it back");
    await runContentPurger({ overhypeIds: (await db.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.createdById, owner))).map((m) => m.id), generatedIds: [], photoPaths: [] });
    assert.equal((await db.select().from(overhypesTable).where(eq(overhypesTable.id, overhypeId))).length, 0, "purged");
    assert.deepEqual(await listed(), [other.id], "nor does purging it");
  });

  it("the migration's backfill marks from any stored Overhype, deleted or private, at the earliest one's time; run again it changes nothing", async () => {
    const used = await aiImage();
    const unused = await aiImage();
    const a = await save(used.id);
    const b = await save(used.id);
    const early = new Date("2026-01-02T03:04:05Z");
    await db.update(overhypesTable).set({ createdAt: early, isPublic: false, deletedAt: new Date() }).where(eq(overhypesTable.id, a.overhypeId));
    await db.update(overhypesTable).set({ isPublic: false }).where(eq(overhypesTable.id, b.overhypeId));
    await unmark(used.id);
    for (let run = 1; run <= 2; run++) {
      for (const statement of BACKFILL) await db.execute(sql.raw(statement));
      assert.equal((await usedAt(used.id))?.toISOString(), early.toISOString(), `run ${run}`);
      assert.equal(await usedAt(unused.id), null, `run ${run}: never used`);
    }
  });

  it("the purger marks a picture its save did not, before it erases the Overhype that says so", async () => {
    const pic = await aiImage();
    const { overhypeId } = await save(pic.id);
    await unmark(pic.id); // as the previous release leaves it
    await db.update(overhypesTable).set({ deletedAt: new Date(Date.now() - 60_000), purgeAfter: new Date(Date.now() - 1_000) }).where(eq(overhypesTable.id, overhypeId));
    await runContentPurger({ overhypeIds: [overhypeId], generatedIds: [], photoPaths: [] });
    assert.equal((await db.select().from(overhypesTable).where(eq(overhypesTable.id, overhypeId))).length, 0);
    assert.ok(await usedAt(pic.id));
    await reconcileUsedInOverhype();
    assert.ok(!(await listed()).includes(pic.id));
  });
});
