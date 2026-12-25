/**
 * AI Images, Phase 1 (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §2, Issue
 * #1346): an AI Image has a link and an audience, and is seen by the Overhype
 * rule exactly.
 *
 * The invariants held here, for its page, its image, its share copy and its
 * preview card alike:
 *   - a public, live AI Image is open to anyone, signed in or not;
 *   - a live private one is open to its owner and admins; anyone else learns
 *     only that it is private (its page) or nothing at all (every other read);
 *   - a deleted, taken-down one, or one whose fact is not live, is not found
 *     to anyone;
 *   - only its owner switches its audience, and making it private needs the
 *     Overhype-private entitlement;
 *   - it carries the name it was drawn with, never the owner's later profile.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";

import { db, factsTable, factGagsTable, usersTable } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { activityFeedTable, adminActionsTable, imagePromptAttemptsTable, userAiImagesTable } from "@workspace/db/schema";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment } from "@workspace/api-zod";

import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { withCast } from "./helpers/gagCast.js";
import { takeDownContent } from "../lib/contentTakedown.js";
import { generatePermalinkSlug } from "../lib/permalinkSlug.js";
import aiImagesRouter from "../routes/aiImages.js";
import shareCopyRouter, { __resetShareCopyRateLimitForTests } from "../routes/shareCopy.js";
import ogRouter from "../routes/og.js";

const RUN = randomUUID().slice(0, 6);
const photos = photoBackgrounds();
const userIds: string[] = [];
const factIds: number[] = [];
let factId: number;
let owner: string;
let stranger: string;
let admin: string;
let legendary: string;

async function account(tier: "registered" | "legendary", opts: { isAdmin?: boolean; displayName?: string } = {}): Promise<string> {
  const id = `t-ohl-${RUN}-${userIds.length}`;
  userIds.push(id);
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, isAdmin: opts.isAdmin ?? false, membershipTier: tier,
    displayName: opts.displayName ?? "Owner Name", pronouns: "she/her", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

/** A delivered AI Image: its attempt (with the identity it was drawn with) and its picture row. */
async function aiImage(userId: string, opts: { isPublic: boolean; drawnAs?: { name: string; pronouns: string | null } }): Promise<{ id: number; slug: string }> {
  const storagePath = await photos.seed(userId);
  const [attempt] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId, renderJobId: randomUUID(), generatedImageObjectPath: storagePath,
    generationMode: "i2i", subjectRenderMode: "nonhuman_subject_i2i", targetEngine: "nano_banana_2",
    sourceImageAnalysis: {} as never, identityPolicy: {} as never,
    factEnrichmentSnapshot: buildPlaceholderFactEnrichment() as never, archetypeStrategyVersion: "v2",
    renderControls: { aspectRatio: "landscape", promptIdentity: { version: 1, name: opts.drawnAs?.name ?? "Rex", pronouns: opts.drawnAs?.pronouns ?? "he/him", source: "pet" } } as never,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const slug = generatePermalinkSlug();
  const [row] = await db.insert(userAiImagesTable).values({
    userId, factId, gender: "neutral", storagePath, imageType: "member_picture", attemptId: attempt!.id,
    permalinkSlug: slug, isPublic: opts.isPublic,
  }).returning({ id: userAiImagesTable.id });
  return { id: row!.id, slug };
}

const as = (userId: string | null) => (router: Parameters<typeof buildTestApp>[1]) =>
  buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, router);

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("phase7.aiImages.links", () => {
before(async () => {
  photos.setUp();
  const f = await insertLiveFact(
    { text: `{NAME} out-lifted the forklift ${RUN}.`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} lifts the forklift." }),
  );
  factId = f.id;
  factIds.push(f.id);
  owner = await account("registered");
  stranger = await account("registered", { displayName: "Someone Else" });
  admin = await account("legendary", { isAdmin: true });
  legendary = await account("legendary");
});

after(async () => {
  if (userIds.length) {
    await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.userId, userIds));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.userId, userIds));
    await db.delete(adminActionsTable).where(inArray(adminActionsTable.actorId, userIds));
  }
  await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
  await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
  await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  // Status changes tell owners in Activity (Phase 17, increment 6b); their entries go before they do.
  if (userIds.length) await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, userIds));
  if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  await photos.tearDown();
});

describe("an AI Image's page, image, share copy and preview card follow the Overhype visibility rule", () => {
  it("a public one is open to anyone, with the name it was drawn with; its image is publicly cacheable and its card is rich", async () => {
    const o = await aiImage(owner, { isPublic: true });
    for (const who of [null, stranger]) {
      const page = await request(as(who)(aiImagesRouter)).get(`/api/ai-images/${o.slug}`);
      assert.equal(page.status, 200, JSON.stringify(page.body));
      assert.equal(page.body.isOwner, false);
      assert.equal(page.body.aspectRatio, "landscape");
      assert.match(page.body.factText, /^Rex out-lifted the forklift/);
      assert.deepEqual(page.body.factReading, { template: `{NAME} out-lifted the forklift ${RUN}.`, name: "Rex", pronouns: "he/him" },
        "the page reads the fact through the shared renderer, so the name it was drawn with can be drawn in orange (#1384)");
      assert.equal(page.body.aiImageId, undefined, "a visitor gets none of the owner's controls");
      assert.equal(page.body.marked, false, "a picture with no marked copy says so, so the page keeps its label (#1398)");
      const image = await request(as(who)(aiImagesRouter)).get(`/api/ai-images/${o.slug}/image`);
      assert.equal(image.status, 200);
      assert.match(String(image.headers["cache-control"]), /public/);
      assert.match(String(image.headers["x-origin-cache-control"]), /^public\b/, "public intent declared (Issue #596)");
    }
    const mine = await request(as(owner)(aiImagesRouter)).get(`/api/ai-images/${o.slug}`);
    assert.equal(mine.body.isOwner, true);
    assert.deepEqual(mine.body.drawnAs, { name: "Rex", pronouns: "he/him" });
    assert.equal(mine.body.canMakePrivate, false, "a registered member cannot make one private");

    const card = await request(as(null)(ogRouter)).get(`/api/og/i/${o.slug}?noredirect=1`);
    assert.equal(card.status, 200);
    assert.equal(card.headers["x-origin-cache-control"], "public, max-age=3600, s-maxage=3600");
    assert.match(card.text, /Rex, Overhyped/);
    assert.match(card.text, new RegExp(`/api/ai-images/${o.slug}/image`));

    __resetShareCopyRateLimitForTests();
    const tweet = await request(as(stranger)(shareCopyRouter)).get(`/api/share-copy/i/${o.slug}/twitter`);
    assert.deepEqual(tweet.body.hashtags, ["legendsaremadeup"], "an AI Image is not tagged as an Overhype");
    const share = await request(as(stranger)(shareCopyRouter)).get(`/api/share-copy/i/${o.slug}/email`);
    assert.equal(share.status, 200, JSON.stringify(share.body));
    assert.match(share.body.url, new RegExp(`/i/${o.slug}\\?s=1$`));
    assert.match(share.body.subject, /An AI Image of Rex/);
  });

  it("a private one opens for its owner and admins; anyone else learns only that it is private", async () => {
    const o = await aiImage(owner, { isPublic: false });
    for (const who of [owner, admin]) {
      const page = await request(as(who)(aiImagesRouter)).get(`/api/ai-images/${o.slug}`);
      assert.equal(page.status, 200, `${who} sees it`);
      const image = await request(as(who)(aiImagesRouter)).get(`/api/ai-images/${o.slug}/image`);
      assert.equal(image.status, 200);
      assert.match(String(image.headers["cache-control"]), /no-store/, "a private image is never cached");
      assert.equal(image.headers["x-origin-cache-control"], undefined, "no public intent on a private image");
    }
    for (const who of [null, stranger]) {
      const page = await request(as(who)(aiImagesRouter)).get(`/api/ai-images/${o.slug}`);
      assert.equal(page.status, 403);
      assert.deepEqual(Object.keys(page.body).sort(), ["error", "private"], "only that it is private");
      assert.equal((await request(as(who)(aiImagesRouter)).get(`/api/ai-images/${o.slug}/image`)).status, 404);
    }
    const card = await request(as(null)(ogRouter)).get(`/api/og/i/${o.slug}?noredirect=1`);
    assert.equal(card.status, 404);
    assert.equal(card.headers["x-origin-cache-control"], undefined, "no public intent on a private card");
    assert.doesNotMatch(card.text, /Rex/);
    __resetShareCopyRateLimitForTests();
    assert.equal((await request(as(stranger)(shareCopyRouter)).get(`/api/share-copy/i/${o.slug}/copy_link`)).status, 404);
  });

  it("a deleted one and a taken-down one are not found to anyone, owner included; one whose fact is not live only to its owner (Phase 17 plan 1, Amendment 1)", async () => {
    const deleted = await aiImage(owner, { isPublic: true });
    await db.update(userAiImagesTable).set({ deletedAt: new Date() }).where(eq(userAiImagesTable.id, deleted.id));
    const taken = await aiImage(owner, { isPublic: true });
    const result = await takeDownContent({ kind: "ai_image", key: taken.slug }, admin, "test takedown");
    assert.equal(result.status, "ok");
    const [record] = await db.select({ detail: adminActionsTable.detail }).from(adminActionsTable).where(eq(adminActionsTable.actorId, admin));
    assert.equal((record!.detail as { kind: string }).kind, "ai_image", "the takedown is recorded");
    for (const slug of [deleted.slug, taken.slug, "NoSuchSlug"]) {
      for (const who of [owner, admin, null]) {
        // A public AI Image taken down says it was removed (Phase 17, increment 2); one deleted with no status
        // record (written straight to the row here) and one that never existed answer as not found.
        const page = await request(as(who)(aiImagesRouter)).get(`/api/ai-images/${slug}`);
        if (slug === taken.slug) {
          assert.equal(page.status, 410, `${slug} for ${who}`);
          assert.equal(page.body.code, "ITEM_REMOVED");
        } else assert.equal(page.status, 404, `${slug} for ${who}`);
        assert.equal((await request(as(who)(aiImagesRouter)).get(`/api/ai-images/${slug}/image`)).status, 404, "never the picture");
      }
    }
    // The takedown's window has passed: it cannot be restored.
    const [row] = await db.select({ purgeAfter: userAiImagesTable.purgeAfter }).from(userAiImagesTable).where(eq(userAiImagesTable.id, taken.id));
    assert.ok(row!.purgeAfter && row!.purgeAfter.getTime() <= Date.now());

    const f = await insertLiveFact(
      { text: `{NAME} retires ${RUN}.`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} retires." }),
    );
    factIds.push(f.id);
    const saved = factId;
    factId = f.id;
    const onRetired = await aiImage(owner, { isPublic: true });
    factId = saved;
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f.id));
    assert.equal((await request(as(owner)(aiImagesRouter)).get(`/api/ai-images/${onRetired.slug}`)).status, 200);
    assert.equal((await request(as(admin)(aiImagesRouter)).get(`/api/ai-images/${onRetired.slug}`)).status, 404);
    assert.equal((await request(as(null)(aiImagesRouter)).get(`/api/ai-images/${onRetired.slug}`)).status, 404);
  });

  it("only its owner switches its audience, and making it private needs the Overhype-private entitlement", async () => {
    const o = await aiImage(owner, { isPublic: true });
    const toPrivate = await request(as(owner)(aiImagesRouter)).patch(`/api/ai-images/${o.slug}/visibility`).send({ isPublic: false });
    assert.equal(toPrivate.status, 403);
    assert.equal(toPrivate.body.upgradeRequired, true);
    assert.equal((await request(as(stranger)(aiImagesRouter)).patch(`/api/ai-images/${o.slug}/visibility`).send({ isPublic: false })).status, 404);
    assert.equal((await request(as(null)(aiImagesRouter)).patch(`/api/ai-images/${o.slug}/visibility`).send({ isPublic: false })).status, 401);

    const theirs = await aiImage(legendary, { isPublic: true });
    const made = await request(as(legendary)(aiImagesRouter)).patch(`/api/ai-images/${theirs.slug}/visibility`).send({ isPublic: false });
    assert.equal(made.status, 200);
    assert.equal((await request(as(stranger)(aiImagesRouter)).get(`/api/ai-images/${theirs.slug}`)).status, 403);
    const back = await request(as(legendary)(aiImagesRouter)).patch(`/api/ai-images/${theirs.slug}/visibility`).send({ isPublic: true });
    assert.equal(back.status, 200);
    assert.equal((await request(as(stranger)(aiImagesRouter)).get(`/api/ai-images/${theirs.slug}`)).status, 200);
  });

  it("carries the name it was drawn with, whatever the owner's profile says now", async () => {
    const o = await aiImage(owner, { isPublic: true, drawnAs: { name: "Jordan", pronouns: "they/them" } });
    await db.update(usersTable).set({ displayName: "Renamed Later" }).where(eq(usersTable.id, owner));
    const page = await request(as(owner)(aiImagesRouter)).get(`/api/ai-images/${o.slug}`);
    assert.deepEqual(page.body.drawnAs, { name: "Jordan", pronouns: "they/them" });
    assert.match(page.body.factText, /^Jordan out-lifted/);
    assert.deepEqual(page.body.factReading, { template: `{NAME} out-lifted the forklift ${RUN}.`, name: "Jordan", pronouns: "they/them" });
  });
});
});
