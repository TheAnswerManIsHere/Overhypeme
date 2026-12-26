/**
 * The row under Share on a new member's Overhype (docs/plans/PLAN_FREE_TASTE.md,
 * Issue #2429), where a browser cannot reach:
 *
 *   - only a picture the free Hy paid for offers anything: not one drawn on
 *     bought, given or redo Hy, and not to a Legendary member;
 *   - a deleted AI Image still counts, as the source and as one that used a look;
 *   - outfits are one of each type, and fit what the picture shows;
 *   - a link that is missing, someone else's AI Image, and an error are no offer.
 */
import { describe, it, before, after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, creditLedgerTable, factsTable, userAiImagesTable } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { imagePromptAttemptsTable, asyncJobsTable, lookStylesTable } from "@workspace/db/schema";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment } from "@workspace/api-zod";
import { requestMemberPicture } from "../lib/memberPictures/command.js";
import { deliverMemberPicture } from "../lib/memberPictures/settlement.js";
import { freeTasteOf } from "../lib/memberPictures/freeTaste.js";
import { offeredOutfits } from "../lib/memberPictures/outfits.js";
import { applyAdminAdjustment } from "../lib/credits/ledger.js";
import { __setTier3ForTest } from "../lib/sourceImageAnalysis/index.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { withCast } from "./helpers/gagCast.js";

const RUN = randomUUID().slice(0, 8);
const LOOK = `t-ft-${RUN}-a`;
const OTHER = `t-ft-${RUN}-b`;
const FREE = { tier: "registered", isAdmin: false };
const LEGENDARY = { tier: "legendary", isAdmin: false };
const PERSON = {
  subjectKind: "human_face", confidence: "high", hasUsableHumanFace: true, hasUsableSubject: true,
  subjectCount: 1, warnings: [], suggestedRenderMode: "human_identity_i2i", plainlyChild: false,
} as const;
const users: string[] = [];
let factId = 0;
const photos = photoBackgrounds();

/** A member whose next Hy is `hy`. */
async function member(hy: "free" | "pack" | "admin" | "redo"): Promise<string> {
  const id = `t-ft-${RUN}-${users.length}`;
  users.push(id);
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: "registered", displayName: "Jordan Tester", pronouns: "she/her", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date() });
  if (hy === "free") return id;
  await applyAdminAdjustment({ userId: id, credits: -1, note: "test: spend the free Hy", requestId: `t-${id}-debit`, admin: { id: "t-admin", label: "test" } });
  if (hy === "pack") await db.insert(creditLedgerTable).values({ userId: id, kind: "pack_grant", credits: 1, ref: `pi_${id}` });
  if (hy === "admin") await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 1, ref: id, note: "test", actorLabel: "test" });
  if (hy === "redo") await db.insert(creditLedgerTable).values({ userId: id, kind: "redo_grant", credits: 1, ref: `redo:${id}`, redoImageId: 1, redoRequestId: `r-${RUN}-${users.length}`, lotPaid: false });
  return id;
}

/** An AI Image of theirs, drawn and delivered, and the source an Overhype made from it records. */
async function drawn(userId: string, { look = null as string | null, mode = "human_identity_i2i" } = {}): Promise<{ imageId: number; source: unknown }> {
  const { attemptId } = await requestMemberPicture({
    userId, requestId: `req-${randomUUID()}`, factId, gagId: null, uploadKey: await photos.seed(userId), lookStyleId: look, subject: { kind: "me" }, aspectRatio: "portrait",
  });
  await db.update(imagePromptAttemptsTable).set({ subjectRenderMode: mode }).where(eq(imagePromptAttemptsTable.id, attemptId));
  await db.transaction((tx) => deliverMemberPicture(attemptId, `/objects/${randomUUID()}.png`, tx));
  const [image] = await db.select({ id: userAiImagesTable.id }).from(userAiImagesTable).where(eq(userAiImagesTable.attemptId, attemptId));
  return { imageId: image!.id, source: { type: "ai_picture", aiImageId: image!.id } };
}

describe("what an Overhype made with the free Hy offers its maker (#2429)", () => {
  before(async () => {
    photos.setUp();
    process.env["FAL_AI_API_KEY"] ??= "test-fal-key";
    await db.insert(lookStylesTable).values([LOOK, OTHER].map((id, i) => ({ id, label: `Test ${id}`, promptSuffix: "s", promptSuffixReference: "s", sortOrder: 9201 + i })));
    factId = (await insertLiveFact({ text: `{NAME} naps ${RUN}`, enrichment: buildPlaceholderFactEnrichment() }, withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} naps." }))).id;
  });
  beforeEach(() => {
    __setTier3ForTest(async () => ({ ...PERSON }) as never);
    __setReferenceFalUploadForTest(async () => "https://example.test/member-reference.jpg");
  });
  afterEach(() => { __setTier3ForTest(null); __setReferenceFalUploadForTest(null); });
  after(async () => {
    const attempts = await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.factId, factId));
    if (attempts.length) await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, attempts.flatMap((a) => [`image_prompt:attempt:${a.id}`, `image_generation:attempt:${a.id}`])));
    await db.delete(usersTable).where(inArray(usersTable.id, users));
    await db.delete(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.factId, factId));
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
    await db.delete(lookStylesTable).where(inArray(lookStylesTable.id, [LOOK, OTHER]));
    await photos.tearDown();
  });

  it("offers the looks not used and one outfit of each type for a person, on the free Hy", async () => {
    const id = await member("free");
    const { source } = await drawn(id, { look: LOOK });
    const taste = await freeTasteOf(id, source, FREE);
    const looks = taste!.looks.map((l) => l.id);
    assert.ok(looks.includes(OTHER) && !looks.includes(LOOK));
    const groups = taste!.outfits.map((o) => offeredOutfits().find((x) => x.id === o.id)!);
    assert.ok(groups.length > 1 && groups.every((o) => o.fits === "person"));
    assert.equal(new Set(groups.map((o) => o.group)).size, groups.length);
  });

  it("offers a pet's outfits on a pet, and none when it cannot tell what the picture shows", async () => {
    const pet = await member("free");
    const { source } = await drawn(pet, { mode: "nonhuman_subject_i2i" });
    const shown = (await freeTasteOf(pet, source, FREE))!.outfits;
    assert.ok(shown.length > 0 && shown.every((o) => offeredOutfits().find((x) => x.id === o.id)!.fits === "pet"));
    await db.update(imagePromptAttemptsTable).set({ subjectRenderMode: "text_only" as never }).where(eq(imagePromptAttemptsTable.userId, pet));
    const unknown = await freeTasteOf(pet, source, FREE);
    assert.deepEqual(unknown!.outfits, []);
    assert.ok(unknown!.looks.length > 0);
  });

  for (const hy of ["pack", "admin", "redo"] as const) {
    it(`offers nothing on ${hy} Hy`, async () => {
      const id = await member(hy);
      assert.equal(await freeTasteOf(id, (await drawn(id)).source, FREE), undefined);
    });
  }

  it("counts a deleted AI Image, as the source and as a look used; an erased one is no offer", async () => {
    const id = await member("free");
    const { imageId, source } = await drawn(id, { look: LOOK });
    await db.update(userAiImagesTable).set({ deletedAt: new Date(), purgeAfter: new Date(Date.now() + 1e9) }).where(eq(userAiImagesTable.id, imageId));
    const taste = await freeTasteOf(id, source, FREE);
    assert.ok(taste && !taste.looks.some((l) => l.id === LOOK));
    await db.delete(userAiImagesTable).where(eq(userAiImagesTable.id, imageId));
    assert.equal(await freeTasteOf(id, source, FREE), undefined);
  });

  it("offers nothing to Legendary, on someone else's AI Image, on a photo, or when it cannot be worked out", async () => {
    const id = await member("free");
    const { source } = await drawn(id);
    assert.ok(await freeTasteOf(id, source, FREE));
    assert.equal(await freeTasteOf(id, source, LEGENDARY), undefined);
    assert.equal(await freeTasteOf(await member("free"), source, FREE), undefined);
    for (const other of [null, {}, { type: "upload", uploadKey: "/objects/x.png" }]) assert.equal(await freeTasteOf(id, other, FREE), undefined);
    // Beyond what the column holds: the database refuses the question, and the page still opens.
    assert.equal(await freeTasteOf(id, { type: "ai_picture", aiImageId: 2 ** 40 }, FREE), undefined);
  });
});
