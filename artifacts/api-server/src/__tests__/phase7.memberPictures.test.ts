/**
 * Launch Phase 7, increment 2 — a member's AI picture (plan
 * docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md §2, Testing Plan item 2), against
 * the render worker with the engine, the photo check and the output check
 * stood in:
 *
 *   - one command, one picture: the same command twice spends once; two
 *     commands at once with one credit make one picture;
 *   - each refusal reason, before anything is spent;
 *   - the settle invariant: delivered keeps the spend, and every way a
 *     picture fails returns it (the prompt stage, drawing, the engine refusing
 *     after its fallback, the output check, the queue giving up, stranded, past
 *     its deadline); the recovery pass run twice returns once; a late
 *     completion after a return is never delivered;
 *   - delivery is the member's own (user_ai_images with its gag and look),
 *     never the fact's shared gallery; requested at about one megapixel;
 *   - every new paid submission passes the gate; cost is recorded once per
 *     engine request however often it is collected;
 *   - only the owner can make an Overhype from it.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import sharp from "sharp";
import { ApiError, ValidationError } from "@fal-ai/client";
import { and, eq, inArray, like } from "drizzle-orm";

import { db, factsTable, usersTable, factGagsTable, factGagExamplesTable, creditLedgerTable } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import {
  imagePromptAttemptsTable, asyncJobsTable, userAiImagesTable, imageProvenanceTable,
  imageGenerationRequestsTable, userGenerationCostsTable, quarantinedOverhypesTable, overhypesTable,
} from "@workspace/db/schema";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment } from "@workspace/api-zod";

import { refuseIfPaused } from "../lib/costLedger/fetch.js";
import { requestMemberPicture, MemberPictureError, type MemberPictureCommand } from "../lib/memberPictures/command.js";
import { SOMEONE_TICK } from "../lib/photoConfirmationWording.js";
import { outfitInstruction } from "../lib/imagePrompt/outfitRule.js";
import { freezeOutfit, offeredOutfit, offeredOutfits } from "../lib/memberPictures/outfits.js";
import { LIKENESS_RULE } from "../lib/imagePrompt/likenessRule.js";
import { CHILD_PHOTO_REASON } from "../lib/photoSubjectCheck.js";
import { runRetentionWindowJobs } from "../lib/dataLifecycle.js";
import { someonePermissionEventsTable } from "@workspace/db/schema";
import { SOURCE_IMAGE_ANALYZER_VERSION } from "@workspace/api-zod";
import { runFriendPhotoCleanup, __setFriendVendorDeleteForTest, FRIEND_REFERENCE_LIFETIME_SECONDS } from "../lib/memberPictures/friendPhoto.js";
import { userOwnsUpload } from "../lib/uploadOwnership.js";
import { ownedAiImageServedPath } from "../lib/objectAccess.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { makeProfilePhoto, PhotoNotAvailableError } from "../lib/profilePhoto.js";
import { loadAiImage } from "../lib/aiImages.js";
import { listUploadsPage } from "../lib/myContent.js";
import { uploadImageMetadataTable } from "@workspace/db/schema";
import { sql } from "drizzle-orm";
import { runMemberPictureSettlementPass, PICTURE_DEADLINE_MS, returnUndeliveredPicture } from "../lib/memberPictures/settlement.js";
import { __setOutputClassifierForTest } from "../lib/memberPictures/outputCheck.js";
import { MAX_BOXES, readBoxes } from "../lib/memberPictures/look.js";
import { __setUtilityLLMClientForTest } from "../lib/utilityLLM.js";
import { watchForPause } from "../lib/costLedger/pause.js";
import { JobInvocation, JobOwnershipLostError, runAsInvocation } from "../lib/jobFence.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { imagePromptGenerationHandler, imageGenerationHandler } from "../lib/imagePromptJobs.js";
import { __setRenderFalForTest } from "../lib/renderFalTransport.js";
import { __setTier3ForTest } from "../lib/sourceImageAnalysis/index.js";
import { creditBalance } from "../lib/credits/ledger.js";
import { createOverhypeRecord, CreateOverhypeError } from "../lib/createOverhypeRecord.js";
import { deleteFact, attachedContent } from "../lib/factLifecycle.js";
import { runContentPurger } from "../jobs/contentPurger.js";
import { atOnceOnAccount } from "./helpers/lockWaiters.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { withCast } from "./helpers/gagCast.js";
import { giveExampleSet } from "./helpers/gagExampleSets.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { someoneElseDefault, someoneElseOn } from "./helpers/someoneElseSwitch.js";
import { clearPacingCache, currentEnginePacing, pacingFromSamples } from "../lib/memberPictures/pacing.js";
import { showOrdinals, SHOW_EPOCH } from "../lib/memberPictures/show.js";
import memberPicturesRouter from "../routes/memberPictures.js";
import overhypesRouter from "../routes/overhypes.js";
import aiImagesRouter from "../routes/aiImages.js";
import ogRouter from "../routes/og.js";
import { NO_INDEX } from "../lib/memberPictures/searchExclusion.js";
import { IPTC_AI_GENERATED, readStampedId } from "../lib/provenance/imageFile.js";
import usersRouter from "../routes/users.js";
import storageRouter from "../routes/storage.js";
import express from "express";
import request from "supertest";

const RUN = randomUUID().slice(0, 8);
const GPT = "openai/gpt-image-2.6/sunburst/edit";
const NB = "google/nano-banana-2.1/edit";
const REFUSAL = "The content could not be processed because it contained material flagged by a content checker.";

const userIds: string[] = [];
const factIds: number[] = [];
let png: Buffer;
const photos = photoBackgrounds();

const decisions = { overhype_private_visibility: false, overhype_rate_limit_high: false, remove_watermark: false };

async function newMember(credits = 1, opts: { verified?: boolean } = {}): Promise<string> {
  const id = `t-mp-${RUN}-${userIds.length}`;
  userIds.push(id);
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, isAdmin: false, membershipTier: "registered",
    displayName: "Jordan Tester", pronouns: "she/her",
    emailVerifiedAt: opts.verified === false ? null : new Date(), onboardingCompletedAt: new Date(),
  });
  // The trigger granted the free credit; top up with admin grants for more.
  for (let i = 1; i < credits; i++) {
    await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 1, ref: `t-${id}-${i}`, note: "test", actorLabel: "test" });
  }
  return id;
}

async function liveFact(scenes = ["{NAME} stares down a hurricane, which turns back."]): Promise<{ factId: number; gagIds: number[] }> {
  const f = await insertLiveFact(
    { text: `{NAME} out-stares a hurricane ${RUN} ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: scenes[0]! }),
  );
  factIds.push(f.id);
  const gagIds = [f.gags[0]!.id];
  for (const [i, text] of scenes.slice(1).entries()) {
    const [row] = await db.insert(factGagsTable).values({
      factId: f.id, slot: i + 2,
      approvedContent: withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text }) as never, approvedCarriedOver: true,
    }).returning({ id: factGagsTable.id });
    gagIds.push(row!.id);
  }
  return { factId: f.id, gagIds };
}

async function command(userId: string, factId: number, extra: Partial<MemberPictureCommand> = {}): Promise<MemberPictureCommand> {
  return {
    userId, requestId: `req-${randomUUID()}`, factId, gagId: null,
    uploadKey: extra.uploadKey ?? (await photos.seed(userId)), lookStyleId: null,
    subject: { kind: "me" }, aspectRatio: "portrait", ...extra,
  };
}

type Answer = "picture" | "refuse" | Error;
/** Run the image job with the engine answering per endpoint. */
async function draw(attemptId: number, answer: (endpoint: string) => Answer = () => "picture") {
  const calls: string[] = [];
  const answers = new Map<string, Answer>();
  __setRenderFalForTest({
    async submit(endpoint) {
      await refuseIfPaused(); // as the seam under the real transport does
      calls.push(endpoint);
      const a = answer(endpoint);
      if (a instanceof Error) throw a;
      const id = `req-${randomUUID()}`;
      answers.set(id, a);
      return id;
    },
    async status() { return "COMPLETED"; },
    async result(_endpoint, id) {
      if (answers.get(id) === "refuse") {
        throw new ValidationError({ message: "Unprocessable Entity", status: 422, body: { detail: [{ loc: ["body", "prompt"], msg: REFUSAL, type: "content_policy_violation" }] } });
      }
      return { images: [{ url: `data:image/png;base64,${png.toString("base64")}` }] };
    },
    async history() { throw new Error("no history in this test"); },
  });
  try {
    const out = await imageGenerationHandler.run({ attemptId }, {} as never);
    return { out, calls };
  } finally {
    __setRenderFalForTest(null);
  }
}

async function prompt(attemptId: number) {
  return imagePromptGenerationHandler.run({ attemptId }, {} as never);
}

async function attempt(id: number) {
  const [row] = await db.select().from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, id));
  return row!;
}

async function ledgerFor(attemptId: number) {
  return db.select({ kind: creditLedgerTable.kind, credits: creditLedgerTable.credits })
    .from(creditLedgerTable).where(eq(creditLedgerTable.ref, `picture:${attemptId}`));
}

async function delivered(attemptId: number) {
  return db.select().from(userAiImagesTable).where(eq(userAiImagesTable.attemptId, attemptId));
}

/** The invariant: a delivered picture keeps its spend and has no return; any other ended picture has both. */
async function assertSettled(attemptId: number, expect: "delivered" | "returned") {
  const rows = await ledgerFor(attemptId);
  const spends = rows.filter((r) => r.kind === "picture_spend").length;
  const returns = rows.filter((r) => r.kind === "picture_return").length;
  const d = await delivered(attemptId);
  assert.equal(spends, 1, "one spend");
  if (expect === "delivered") {
    assert.equal(returns, 0, "a delivered picture is never returned");
    assert.equal(d.length, 1, "delivered once");
    // Every delivered picture is an AI Image with its own link, private
    // until a request chooses otherwise (plan PLAN_PHASE7_OVERHYPES.md §2).
    assert.match(d[0]!.permalinkSlug ?? "", /^[A-Za-z0-9]{10}$/, "it has a permalink slug");
    assert.equal(d[0]!.isPublic, false, "it is private");
  } else {
    assert.equal(returns, 1, "returned once");
    assert.equal(d.length, 0, "a returned picture is never delivered");
  }
}

async function deleteJobs(attemptId: number) {
  await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, [`image_prompt:attempt:${attemptId}`, `image_generation:attempt:${attemptId}`]));
}

const PERSON = {
  subjectKind: "human_face", confidence: "high", hasUsableHumanFace: true, hasUsableSubject: true,
  subjectCount: 1, warnings: [], suggestedRenderMode: "human_identity_i2i", plainlyChild: false,
} as const;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("phase7.memberPictures", () => {
before(async () => {
  photos.setUp();
  png = await sharp({ create: { width: 1024, height: 576, channels: 3, background: "#456" } }).png().toBuffer();
  process.env["FAL_AI_API_KEY"] ??= "test-fal-key";
});

beforeEach(() => {
  __setTier3ForTest(async () => ({ ...PERSON }) as never);
  __setReferenceFalUploadForTest(async () => "https://example.test/member-reference.jpg");
  __setOutputClassifierForTest(async () => ({ outcome: "accept", score: 0.01, model: "t", raw: {}, isNsfwTag: false }));
});
afterEach(() => {
  __setTier3ForTest(null);
  __setReferenceFalUploadForTest(null);
  __setOutputClassifierForTest(null);
});

after(async () => {
  if (factIds.length) {
    const attempts = await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
    for (const a of attempts) await deleteJobs(a.id);
    await db.delete(imageProvenanceTable).where(inArray(imageProvenanceTable.factId, factIds));
    await db.delete(imageGenerationRequestsTable).where(inArray(imageGenerationRequestsTable.factId, factIds));
    await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
  }
  if (userIds.length) {
    await db.delete(userGenerationCostsTable).where(inArray(userGenerationCostsTable.userId, userIds));
    await db.delete(quarantinedOverhypesTable).where(inArray(quarantinedOverhypesTable.userId, userIds));
    await db.delete(overhypesTable).where(inArray(overhypesTable.createdById, userIds));
    // The ledger and the pictures go with their accounts (cascade).
    await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  }
  if (factIds.length) {
    const gags = await db.select({ id: factGagsTable.id }).from(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    if (gags.length) await db.delete(factGagExamplesTable).where(inArray(factGagExamplesTable.gagId, gags.map((g) => g.id)));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
    await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  }
  await photos.tearDown();
});

describe("Phase 7 inc 2: one command, one picture", () => {
  it("the same command twice spends once and returns the same picture", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const cmd = await command(userId, factId);
    const first = await requestMemberPicture(cmd);
    const again = await requestMemberPicture(cmd);
    assert.equal(first.created, true);
    assert.equal(again.created, false);
    assert.equal(again.attemptId, first.attemptId);
    assert.equal(await creditBalance(userId), 1, "one credit spent, not two");
  });

  it("the same request id with a different gag, look, photo or subject is refused, not answered with the first picture", async () => {
    const userId = await newMember(2);
    const { factId, gagIds } = await liveFact(["{NAME} one.", "{NAME} two."]);
    const cmd = await command(userId, factId);
    await requestMemberPicture(cmd);
    await assert.rejects(requestMemberPicture({ ...cmd, gagId: gagIds[1]! }), (e: unknown) => e instanceof MemberPictureError && e.code === "request_reused");
    await assert.rejects(requestMemberPicture({ ...cmd, subject: { kind: "pet", name: "Mango", pronouns: null } }), (e: unknown) => e instanceof MemberPictureError && e.code === "request_reused");
    assert.equal(await creditBalance(userId), 1);
  });

  /** The same command twice at once, both answered. */
  async function sameTwiceAtOnce(userId: string, cmd: Parameters<typeof requestMemberPicture>[0]) {
    const [a, b] = await atOnceOnAccount(userId, () => [requestMemberPicture(cmd), requestMemberPicture(cmd)]);
    if (a!.status === "rejected") throw a!.reason;
    if (b!.status === "rejected") throw b!.reason;
    return [a!.value, b!.value] as const;
  }

  it("two commands at once with one credit make one picture", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const key = await photos.seed(userId);
    const commands = [await command(userId, factId, { uploadKey: key }), await command(userId, factId, { uploadKey: key })];
    const results = await atOnceOnAccount(userId, () => commands.map((c) => requestMemberPicture(c)));
    const made = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    assert.equal(made.length, 1, JSON.stringify(results.map((r) => r.status === "rejected" ? String(r.reason) : "ok")));
    assert.equal(refused.length, 1);
    assert.equal((refused[0] as PromiseRejectedResult).reason.code, "no_credit");
    assert.equal(await creditBalance(userId), 0);
  });

  it("the same command sent twice at once with one credit: both answers name one picture, one spend (Codex review, PR #1300)", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const cmd = await command(userId, factId);
    const [a, b] = await sameTwiceAtOnce(userId, cmd);
    assert.equal(a.attemptId, b.attemptId);
    assert.equal([a, b].filter((h) => h.created).length, 1);
    assert.equal(await creditBalance(userId), 0);
    assert.equal((await ledgerFor(a.attemptId)).filter((r) => r.kind === "picture_spend").length, 1);
  });

  it("the same command sent twice at once with one place left under the in-progress cap: both answers name one picture", async () => {
    const userId = await newMember(4);
    const { factId } = await liveFact();
    await requestMemberPicture(await command(userId, factId));
    await requestMemberPicture(await command(userId, factId));
    const cmd = await command(userId, factId);
    const [a, b] = await sameTwiceAtOnce(userId, cmd);
    assert.equal(a.attemptId, b.attemptId);
    assert.equal([a, b].filter((h) => h.created).length, 1);
    assert.equal(await creditBalance(userId), 1);
    // A different command is still refused at the cap.
    await assert.rejects(requestMemberPicture(await command(userId, factId)), (e: unknown) => e instanceof MemberPictureError && e.code === "too_many_in_progress");
  });

  it("photo checks made at once on an unchecked photo each record their cost; a later cached one records none (Codex review, PR #1300)", async () => {
    const userId = await newMember(4);
    const { factId } = await liveFact();
    const key = await photos.seed(userId);
    let checks = 0;
    __setTier3ForTest(async () => { checks++; await new Promise((r) => setTimeout(r, 50)); return { ...PERSON } as never; });
    const costRows = async () => (await db.select().from(userGenerationCostsTable)
      .where(and(eq(userGenerationCostsTable.userId, userId), like(userGenerationCostsTable.jobReferenceId, "check:photo:%")))).length;
    await Promise.all([1, 2].map(async () => requestMemberPicture(await command(userId, factId, { uploadKey: key }))));
    assert.ok(checks >= 1);
    assert.equal(await costRows(), checks, "one cost row per vision check actually made");
    const before = checks;
    await requestMemberPicture(await command(userId, factId, { uploadKey: key }));
    assert.equal(checks, before, "a cached photo is not checked again");
    assert.equal(await costRows(), before, "and records no cost");
  });

  it("recorded spend far past the old per-Hypium figure refuses nothing (Issue #2071, PI-1)", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    await db.insert(userGenerationCostsTable).values({
      userId, jobType: "image", endpointId: "t", unitPriceAtCreation: "9.00", billingUnits: 1, computedCostUsd: "9.00",
      pricingFetchedAt: new Date(), jobReferenceId: `t-spent-${userId}`, isEstimated: true,
    } as never);
    assert.equal((await requestMemberPicture(await command(userId, factId))).created, true);
    assert.equal(await creditBalance(userId), 0);
  });

  it("the photo check's cost is recorded once per photo", async () => {
    const userId = await newMember(3);
    const { factId } = await liveFact();
    const key = await photos.seed(userId);
    await requestMemberPicture(await command(userId, factId, { uploadKey: key }));
    await requestMemberPicture(await command(userId, factId, { uploadKey: key }));
    const checks = await db.select().from(userGenerationCostsTable).where(and(eq(userGenerationCostsTable.userId, userId), like(userGenerationCostsTable.jobReferenceId, "check:photo:%")));
    assert.equal(checks.length, 1);
  });

  it("freezes who the picture is of at request time", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await db.update(usersTable).set({ displayName: "Someone Else" }).where(eq(usersTable.id, userId));
    assert.equal((await prompt(attemptId)).ok, true);
    const row = await attempt(attemptId);
    assert.match((row.compiledPrompt as { imagePrompt: string }).imagePrompt, /Jordan/);
    assert.doesNotMatch((row.compiledPrompt as { imagePrompt: string }).imagePrompt, /Someone/);
  });
});

describe("Phase 7 inc 2: refusals, before anything is spent", () => {
  const refusedWith = async (p: Promise<unknown>, code: string) => {
    await assert.rejects(p, (err: unknown) => err instanceof MemberPictureError && err.code === code);
  };

  it("another member's photo", async () => {
    const userId = await newMember(1);
    const other = await newMember(1);
    const { factId } = await liveFact();
    await refusedWith(requestMemberPicture(await command(userId, factId, { uploadKey: await photos.seed(other) })), "upload_not_owned");
    assert.equal(await creditBalance(userId), 1);
  });

  it("no credit", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    await requestMemberPicture(await command(userId, factId));
    await refusedWith(requestMemberPicture(await command(userId, factId)), "no_credit");
  });

  it("a gag that is not offered, and a fact that is not live", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const other = await liveFact();
    await refusedWith(requestMemberPicture(await command(userId, factId, { gagId: other.gagIds[0]! })), "gag_unavailable");
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
    await refusedWith(requestMemberPicture(await command(userId, factId)), "fact_unavailable");
    assert.equal(await creditBalance(userId), 1);
  });

  it("a photo with no usable face, and a person's photo sent as a pet", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    __setTier3ForTest(async () => ({ ...PERSON, hasUsableHumanFace: false, hasUsableSubject: false, subjectCount: 0, suggestedRenderMode: "t2i_fallback", warnings: ["no face"] }) as never);
    await refusedWith(requestMemberPicture(await command(userId, factId)), "photo_unusable");
    __setTier3ForTest(async () => ({ ...PERSON }) as never);
    await refusedWith(requestMemberPicture(await command(userId, factId, { subject: { kind: "pet", name: "Mango", pronouns: "he/him" } })), "photo_subject_mismatch");
    assert.equal(await creditBalance(userId), 1);
  });

  it("this account's AI work turned off (Issue #2071)", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    await db.update(usersTable).set({ monthlyGenerationLimitOverrideUsd: "0" }).where(eq(usersTable.id, userId));
    await refusedWith(requestMemberPicture(await command(userId, factId)), "ai_account_off");
    assert.equal(await creditBalance(userId), 1);
  });

  it("too many pictures drawing at once", async () => {
    const userId = await newMember(5);
    const { factId } = await liveFact();
    for (let i = 0; i < 3; i++) await requestMemberPicture(await command(userId, factId));
    await refusedWith(requestMemberPicture(await command(userId, factId)), "too_many_in_progress");
    assert.equal(await creditBalance(userId), 2);
  });
});

describe("Phase 7 inc 2: delivered as the member's own", () => {
  it("a finished picture lands in user_ai_images with its gag and look, never the fact's gallery; about one megapixel; cost recorded once", async () => {
    const userId = await newMember(1);
    const { factId, gagIds } = await liveFact(["{NAME} one.", "{NAME} two."]);
    const { attemptId } = await requestMemberPicture(await command(userId, factId, { gagId: gagIds[1]! }));
    assert.equal((await prompt(attemptId)).ok, true);
    const { out, calls } = await draw(attemptId);
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.deepEqual(calls, [GPT]);
    await assertSettled(attemptId, "delivered");
    const [pic] = await delivered(attemptId);
    assert.equal(pic!.userId, userId);
    assert.equal(pic!.gagId, gagIds[1]);
    assert.equal(pic!.imageType, "member_picture");
    const [fact] = await db.select({ ai: factsTable.legacyAiImages }).from(factsTable).where(eq(factsTable.id, factId));
    assert.ok(!JSON.stringify(fact!.ai ?? {}).includes(pic!.storagePath), "never in the shared gallery");
    const settings = (await attempt(attemptId)).requestSettings as { purpose: string; megapixels: number };
    assert.equal(settings.purpose, "final");
    assert.ok(settings.megapixels > 0.5 && settings.megapixels < 2, JSON.stringify(settings));
    // Collected again (a resumed run): no second submit, no second cost.
    await draw(attemptId);
    const costs = await db.select().from(userGenerationCostsTable).where(and(eq(userGenerationCostsTable.userId, userId), like(userGenerationCostsTable.jobReferenceId, "genreq:%")));
    assert.equal(costs.length, 1, "one cost per engine request");
    assert.equal(await creditBalance(userId), 0);
  });

  it("the photoreal fallback is one picture and one credit; each submission is gated and costed", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    const { out, calls } = await draw(attemptId, (e) => (e === GPT ? "refuse" : "picture"));
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.deepEqual(calls, [GPT, NB]);
    await assertSettled(attemptId, "delivered");
    assert.equal(await creditBalance(userId), 0);
  });
});

describe("Phase 7 inc 2: every failure returns the credit", () => {
  it("refused by the engine after its fallback", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    const { out } = await draw(attemptId, () => "refuse");
    assert.equal(out.ok, false);
    await assertSettled(attemptId, "returned");
    assert.equal(await creditBalance(userId), 1);
  });

  it("failed at the prompt stage", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await db.update(imagePromptAttemptsTable).set({ factEnrichmentSnapshot: { broken: true } as never }).where(eq(imagePromptAttemptsTable.id, attemptId));
    assert.equal((await prompt(attemptId)).ok, false);
    await assertSettled(attemptId, "returned");
  });

  it("refused by the output check: quarantined, not delivered, returned", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    __setOutputClassifierForTest(async () => ({ outcome: "reject", score: 0.99, model: "t", raw: {} }));
    const { out } = await draw(attemptId);
    assert.equal(out.ok, false);
    assert.equal((await attempt(attemptId)).errorCode, "output_refused");
    assert.equal((await attempt(attemptId)).generatedImageObjectPath, null);
    await assertSettled(attemptId, "returned");
    const q = await db.select().from(quarantinedOverhypesTable).where(eq(quarantinedOverhypesTable.userId, userId));
    assert.equal(q.length, 1);
  });

  it("its account stopped before the engine submission: it ends in its own words and returns the credit (Issue #2071)", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    await db.update(usersTable).set({ monthlyGenerationLimitOverrideUsd: "0" }).where(eq(usersTable.id, userId));
    const { out, calls } = await draw(attemptId);
    assert.equal(out.ok, false);
    assert.deepEqual(calls, [], "no engine call");
    assert.equal((await attempt(attemptId)).errorCode, "ai_account_stopped");
    await assertSettled(attemptId, "returned");
  });

  it("the queue gave up (its hook ran): returned", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await imageGenerationHandler.onAbandon!({ payload: { attemptId }, lastError: "gave up" } as never);
    await assertSettled(attemptId, "returned");
  });

  it("interrupted after the job failed and before settlement: the recovery pass returns it, once, however often it runs", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    // The failure committed; the hook never ran (no return written).
    await db.update(imagePromptAttemptsTable).set({ error: "boom", errorCode: "x" }).where(eq(imagePromptAttemptsTable.id, attemptId));
    await runMemberPictureSettlementPass();
    await runMemberPictureSettlementPass();
    await assertSettled(attemptId, "returned");
  });

  it("stranded (no live job, no error): the recovery pass ends it and returns it", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await deleteJobs(attemptId);
    await runMemberPictureSettlementPass(Date.now());
    assert.equal((await ledgerFor(attemptId)).length, 1, "too young to call stranded");
    await runMemberPictureSettlementPass(Date.now() + 10 * 60_000);
    await assertSettled(attemptId, "returned");
    assert.ok((await attempt(attemptId)).error);
  });

  it("a late completion after the deadline's return is never delivered", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    await runMemberPictureSettlementPass(Date.now() + PICTURE_DEADLINE_MS + 60_000);
    let outputChecks = 0;
    __setOutputClassifierForTest(async () => { outputChecks++; return { outcome: "accept", score: 0.01, model: "t", raw: {}, isNsfwTag: false }; });
    const { out, calls } = await draw(attemptId);
    assert.equal(out.ok, false);
    assert.deepEqual(calls, [], "no engine submission after the return (Codex review, PR #1300)");
    assert.equal(outputChecks, 0, "and no output check");
    await assertSettled(attemptId, "returned");
  });

  it("a picture returned before its prompt job runs stays failed, queues no image job, and frees its in-progress place", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    // Returned with no failure of its own written (the worst case for "reads failed").
    await db.transaction((tx) => returnUndeliveredPicture(attemptId, tx));
    await deleteJobs(attemptId);
    await prompt(attemptId);
    const row = await attempt(attemptId);
    assert.ok(row.error, "reads failed");
    const jobs = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, `image_generation:attempt:${attemptId}`));
    assert.equal(jobs.length, 0, "no image job");
    await assertSettled(attemptId, "returned");
  });

  it("the prompt stage never clears a returned picture's failure", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await runMemberPictureSettlementPass(Date.now() + PICTURE_DEADLINE_MS + 60_000);
    const failedWith = (await attempt(attemptId)).error;
    assert.ok(failedWith);
    await prompt(attemptId);
    assert.equal((await attempt(attemptId)).error, failedWith);
  });

  it("a failed picture older than seven days is still returned, once", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await db.update(imagePromptAttemptsTable)
      .set({ error: "boom", errorCode: "x", updatedAt: new Date(Date.now() - 30 * 24 * 60 * 60_000) })
      .where(eq(imagePromptAttemptsTable.id, attemptId));
    await runMemberPictureSettlementPass();
    await runMemberPictureSettlementPass();
    await assertSettled(attemptId, "returned");
  });

  it("a fact is not permanently deleted while a member's picture on it is owed its outcome (Codex review, PR #1300)", async () => {
    const userId = await newMember(1);
    const adminId = await newMember(0);
    await db.update(usersTable).set({ isAdmin: true }).where(eq(usersTable.id, adminId));
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
    const refused = await deleteFact(factId, adminId);
    assert.equal(refused.kind, "attached");
    assert.equal((refused as { attached: { aiPictures: number } }).attached.aiPictures, 1, "names an AI picture");
    assert.deepEqual(await attachedContent(factId), (refused as { attached: unknown }).attached, "the fact sheet reads the same count");
    assert.ok(await attempt(attemptId), "the attempt is untouched");
    assert.equal((await ledgerFor(attemptId)).length, 1, "the spend is untouched");
    // Once it has failed and its credit is back, the delete goes through.
    await runMemberPictureSettlementPass(Date.now() + PICTURE_DEADLINE_MS + 60_000);
    assert.equal(await creditBalance(userId), 1, "the balance is what it was before the picture");
    assert.equal((await deleteFact(factId, adminId)).kind, "done");
  });

  it("a delivered picture stays finished after the member deletes it and it is purged (Codex review, PR #1300)", async () => {
    const userId = await newMember(1);
    const adminId = await newMember(0);
    await db.update(usersTable).set({ isAdmin: true }).where(eq(usersTable.id, adminId));
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    await draw(attemptId);
    const [row] = await delivered(attemptId);
    assert.ok(row, "delivered");
    // "Delete now": the restore window is over, and the purger removes the member's copy.
    await db.update(userAiImagesTable).set({ deletedAt: new Date(Date.now() - 60_000), purgeAfter: new Date(Date.now() - 1_000) }).where(eq(userAiImagesTable.id, row!.id));
    await runContentPurger({ generatedIds: [row!.id] });
    assert.equal((await delivered(attemptId)).length, 0, "the member's copy is gone");

    // Both picture routes read finished, with nothing to show.
    const appFor = buildTestApp({ kind: "authenticated", userId }, memberPicturesRouter);
    const one = await request(appFor).get(`/api/member-pictures/${attemptId}`);
    assert.equal(one.status, 200);
    assert.equal(one.body.picture.status, "done");
    assert.equal(one.body.picture.imageUrl, null);
    const list = await request(appFor).get(`/api/member-pictures`);
    const listed = (list.body.pictures as Array<{ attemptId: number; status: string }>).find((p) => p.attemptId === attemptId);
    assert.ok(!listed || listed.status === "done", "never queued or drawing");

    // No credit moves, and the fact can be permanently deleted.
    await runMemberPictureSettlementPass(Date.now() + PICTURE_DEADLINE_MS + 60_000);
    assert.equal(await db.transaction((tx) => returnUndeliveredPicture(attemptId, tx)), false);
    assert.equal(await creditBalance(userId), 0, "the spend stands");
    assert.equal((await ledgerFor(attemptId)).filter((r) => r.kind === "picture_return").length, 0);
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
    assert.equal((await attachedContent(factId)).aiPictures, 0);
    assert.equal((await deleteFact(factId, adminId)).kind, "done");
  });

  it("the member's list keeps an unfinished picture behind 20 newer ones, then shows its late failure (Issue #1299)", async () => {
    const userId = await newMember(1);
    const other = await newMember(0);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    // 21 newer pictures of the same member, all finished.
    const { id: _id, createdAt: _c, updatedAt: _u, renderJobId: _r, memberRequestId: _m, memberRequestFingerprint: _f, ...base } = await attempt(attemptId);
    await db.insert(imagePromptAttemptsTable).values(Array.from({ length: 21 }, (_, i) => ({
      ...base, renderJobId: randomUUID(), memberRequestId: `newer-${randomUUID()}`, memberRequestFingerprint: "x",
      generatedImageObjectPath: `/objects/ai-bg-v2/${factId}/newer-${i}.png`,
    })) as never);
    const listFor = async (who: string) => (await request(buildTestApp({ kind: "authenticated", userId: who }, memberPicturesRouter)).get("/api/member-pictures"))
      .body.pictures as Array<{ attemptId: number; status: string; creditReturned: boolean }>;
    const before = (await listFor(userId)).find((p) => p.attemptId === attemptId);
    assert.ok(before, "still listed behind 21 newer pictures");
    assert.ok(["queued", "drawing"].includes(before!.status));
    // Stopped at its deadline: the list shows how it ended.
    await runMemberPictureSettlementPass(Date.now() + PICTURE_DEADLINE_MS + 60_000);
    const after = (await listFor(userId)).find((p) => p.attemptId === attemptId);
    assert.equal(after?.status, "failed");
    assert.equal(after?.creditReturned, true);
    assert.equal((await listFor(other)).some((p) => p.attemptId === attemptId), false, "never another member's");
  });

  it("a delivered picture is never returned by the recovery pass", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    await draw(attemptId);
    await deleteJobs(attemptId);
    await runMemberPictureSettlementPass(Date.now() + PICTURE_DEADLINE_MS + 60_000);
    await assertSettled(attemptId, "delivered");
  });

  it("the database refuses a return for a delivered picture and a delivery for a returned one", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    await draw(attemptId);
    const [spend] = await db.select().from(creditLedgerTable).where(and(eq(creditLedgerTable.kind, "picture_spend"), eq(creditLedgerTable.ref, `picture:${attemptId}`)));
    const refused = (re: RegExp) => (e: unknown) => re.test(String((e as { cause?: Error }).cause?.message ?? (e as Error).message));
    await assert.rejects(db.insert(creditLedgerTable).values({ userId, kind: "picture_return", credits: 1, ref: `picture:${attemptId}`, lotId: spend!.lotId }), refused(/never returned/));
    // And the other order: a returned picture is never delivered.
    const second = await newMember(1);
    const { attemptId: a2 } = await requestMemberPicture(await command(second, factId));
    await imageGenerationHandler.onAbandon!({ payload: { attemptId: a2 }, lastError: "gave up" } as never);
    await assert.rejects(
      db.insert(userAiImagesTable).values({ userId: second, factId, gender: "neutral", storagePath: "/objects/x", imageType: "member_picture", attemptId: a2 }),
      refused(/never delivered/),
    );
  });
});

describe("Phase 7 inc 2: only the owner makes an Overhype from it", () => {
  it("the owner can; another member, an example and another fact cannot", async () => {
    const userId = await newMember(1);
    const other = await newMember(1);
    const { factId, gagIds } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    await draw(attemptId);
    const [pic] = await delivered(attemptId);
    const made = await createOverhypeRecord({ userId, factId, imageSource: { type: "ai_picture", aiImageId: pic!.id }, decisions });
    assert.ok(made.overhypeId);
    await assert.rejects(
      createOverhypeRecord({ userId: other, factId, imageSource: { type: "ai_picture", aiImageId: pic!.id }, decisions }),
      (e: unknown) => e instanceof CreateOverhypeError && e.status === 403,
    );
    const other2 = await liveFact();
    await assert.rejects(
      createOverhypeRecord({ userId, factId: other2.factId, imageSource: { type: "ai_picture", aiImageId: pic!.id }, decisions }),
      (e: unknown) => e instanceof CreateOverhypeError && e.status === 403,
    );
    // An approved example is a moderation render with no user_ai_images row of the member's.
    const examples = await giveExampleSet(factId, gagIds[0]!, {}, "approved");
    const [legacy] = await db.insert(userAiImagesTable).values({ userId, factId, gender: "neutral", storagePath: `/objects/ex-${examples.male}`, imageType: "reference" }).returning();
    await assert.rejects(
      createOverhypeRecord({ userId, factId, imageSource: { type: "ai_picture", aiImageId: legacy!.id }, decisions }),
      (e: unknown) => e instanceof CreateOverhypeError && e.status === 403,
      "a row no member's picture delivered never satisfies the check",
    );
  });
});

describe("Phase 7 inc 2: the member's routes", () => {
  const app = (userId: string | null) => buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, memberPicturesRouter);

  it("picture options list exactly the offered gags, a choice only with more than one, the balance, and whether the next is free", async () => {
    const userId = await newMember(1);
    const one = await liveFact();
    const two = await liveFact(["{NAME} one.", "{NAME} two."]);
    const a = await request(app(userId)).get(`/api/facts/${one.factId}/picture-options`);
    assert.equal(a.status, 200);
    assert.equal(a.body.gags.length, 1);
    assert.equal(a.body.choice, false);
    assert.equal(a.body.credits, 1);
    assert.equal(a.body.nextIsFree, true);
    const b = await request(app(userId)).get(`/api/facts/${two.factId}/picture-options`);
    assert.deepEqual(b.body.gags.map((g: { gagId: number }) => g.gagId), two.gagIds);
    assert.equal(b.body.choice, true);
    assert.equal((await request(app(null)).get(`/api/facts/${one.factId}/picture-options`)).status, 401);
  });

  it("an offered gag's approved example is served to anyone, publicly cached; one no longer offered is not", async () => {
    const userId = await newMember(1);
    const { factId, gagIds } = await liveFact();
    const examples = await giveExampleSet(factId, gagIds[0]!, {}, "approved");
    await db.update(imagePromptAttemptsTable).set({ generatedImageObjectPath: await photos.seed(null) }).where(eq(imagePromptAttemptsTable.id, examples.male));
    const url = `/api/member-pictures/examples/${examples.male}/image`;
    assert.equal((await request(app(userId)).get(url)).status, 200);
    // Launch Phase 7, increment 3: a signed-out visitor sees it too, from a public, cacheable response.
    const anon = await request(app(null)).get(url);
    assert.equal(anon.status, 200);
    assert.equal(anon.headers["cache-control"], "public, max-age=300, s-maxage=300");
    assert.equal(anon.headers["x-origin-cache-control"], "public, max-age=300, s-maxage=300");
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
    const gone = await request(app(null)).get(url);
    assert.equal(gone.status, 404);
    assert.equal(gone.headers["cache-control"], "no-store");
    assert.equal(gone.headers["x-origin-cache-control"], undefined);
  });

  it("the gag chooser gets an example with a placed oval as its saved copy, the oval baked in; one with none, as the picture (#1910)", async () => {
    const userId = await newMember(1);
    const { factId, gagIds } = await liveFact();
    const examples = await giveExampleSet(factId, gagIds[0]!, {}, "approved");
    for (const id of [examples.male, examples.female]) {
      await db.update(imagePromptAttemptsTable).set({ generatedImageObjectPath: await photos.seed(null) }).where(eq(imagePromptAttemptsTable.id, id));
    }
    const options = await request(app(userId)).get(`/api/facts/${factId}/picture-options`);
    assert.equal(options.status, 200);
    const shown = options.body.gags[0].examples as { male: string; female: string };
    // giveExampleSet places an oval on the male example only.
    assert.equal(shown.male, `/api/member-pictures/examples/${examples.male}/cutout`);
    assert.equal(shown.female, `/api/member-pictures/examples/${examples.female}/image`);

    const copy = await request(app(null)).get(shown.male);
    assert.equal(copy.status, 200);
    assert.equal(copy.headers["content-type"], "image/jpeg");
    assert.equal(copy.headers["x-origin-cache-control"], "public, max-age=300, s-maxage=300");
    const bare = await request(app(null)).get(`/api/member-pictures/examples/${examples.male}/image`);
    assert.notDeepEqual(copy.body, bare.body, "the oval is baked in");
    assert.deepEqual((await request(app(null)).get(shown.male)).body, copy.body, "the same saved copy each time");
    const records = await db.select({ kind: imageProvenanceTable.kind }).from(imageProvenanceTable)
      .where(and(eq(imageProvenanceTable.attemptId, examples.male), eq(imageProvenanceTable.kind, "ai_marked")));
    assert.equal(records.length, 1, "the copy has its own provenance record, made once");

    // No placement, or no longer offered: nothing to show at this address.
    assert.equal((await request(app(null)).get(`/api/member-pictures/examples/${examples.female}/cutout`)).status, 404);
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
    const gone = await request(app(null)).get(shown.male);
    assert.equal(gone.status, 404);
    assert.equal(gone.headers["cache-control"], "no-store");
  });

  it("the public example route refuses a draft example and a removed gag's example", async () => {
    const { factId, gagIds } = await liveFact(["{NAME} one.", "{NAME} two."]);
    const approved = await giveExampleSet(factId, gagIds[0]!, {}, "approved");
    await db.update(factGagsTable).set({ pendingContent: withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} two, redrawn." }) as never }).where(eq(factGagsTable.id, gagIds[1]!));
    const draft = await giveExampleSet(factId, gagIds[1]!, {}, "pending");
    const removed = await giveExampleSet(factId, gagIds[1]!, {}, "approved");
    for (const id of [approved.male, draft.male, removed.male]) {
      await db.update(imagePromptAttemptsTable).set({ generatedImageObjectPath: await photos.seed(null) }).where(eq(imagePromptAttemptsTable.id, id));
    }
    const get = (id: number) => request(app(null)).get(`/api/member-pictures/examples/${id}/image`);
    assert.equal((await get(approved.male)).status, 200);
    assert.equal((await get(removed.male)).status, 200, "the second gag's approved example is offered before its removal");
    assert.equal((await get(draft.male)).status, 404, "a draft example is never public");
    await db.update(factGagsTable).set({ removedAt: new Date() }).where(eq(factGagsTable.id, gagIds[1]!));
    assert.equal((await get(removed.male)).status, 404, "a removed gag's example is never public");
    assert.equal((await get(approved.male)).status, 200);
  });

  it("the command answers 202 then 200 for the same id, refuses in words, and a failed picture says its Hy was returned", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const uploadKey = await photos.seed(userId);
    const body = { requestId: `req-${randomUUID()}`, uploadKey, subject: { kind: "me" } };
    const first = await request(app(userId)).post(`/api/facts/${factId}/member-pictures`).send(body);
    assert.equal(first.status, 202, JSON.stringify(first.body));
    assert.equal(first.body.picture.status, "queued");
    assert.equal(first.body.credits, 0);
    const again = await request(app(userId)).post(`/api/facts/${factId}/member-pictures`).send(body);
    assert.equal(again.status, 200);
    assert.equal(again.body.picture.attemptId, first.body.picture.attemptId);
    const broke = await request(app(userId)).post(`/api/facts/${factId}/member-pictures`).send({ ...body, requestId: `req-${randomUUID()}` });
    assert.equal(broke.status, 402);
    assert.equal(broke.body.error, "no_credit");
    assert.match(broke.body.message, /no Hypium/);

    const attemptId = first.body.picture.attemptId as number;
    await prompt(attemptId);
    await draw(attemptId, () => "refuse");
    const state = await request(app(userId)).get(`/api/member-pictures/${attemptId}`);
    assert.equal(state.body.picture.status, "failed");
    assert.equal(state.body.picture.creditReturned, true);
    assert.match(state.body.picture.reason, /would not draw/);
    assert.equal(state.body.credits, 1);
    // Another member sees nothing of it.
    const other = await newMember(1);
    assert.equal((await request(app(other)).get(`/api/member-pictures/${attemptId}`)).status, 404);
  });

  it("a finished picture reads done, with its image", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    await draw(attemptId);
    const list = await request(app(userId)).get("/api/member-pictures");
    const mine = list.body.pictures.find((p: { attemptId: number }) => p.attemptId === attemptId);
    assert.equal(mine.status, "done");
    assert.ok(mine.aiImageId);
    assert.match(mine.imageUrl, /^\/api\/overhypes\/ai-user\/image\?storagePath=/);
  });
});

describe("AI Images Phase 2: the command's visibility (plan PLAN_PHASE7_OVERHYPES.md §2)", () => {
  /** A live fact whose one gag's thought bubble names the subject: such a gag no longer changes what is asked (PLAN_OVERHYPE_WHO.md). */
  async function namedFact(): Promise<number> {
    const f = await insertLiveFact(
      { text: `{NAME} signs to the crowd ${RUN} ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} signs to the crowd.",
        bubbles: [{ type: "thought", text: "What is {SUBJ} thinking?", entity: "the subject" }] as never }),
    );
    factIds.push(f.id);
    return f.id;
  }
  async function deliver(attemptId: number) {
    assert.equal((await prompt(attemptId)).ok, true);
    assert.equal((await draw(attemptId)).out.ok, true);
    return (await delivered(attemptId))[0]!;
  }

  it("a new AI Image arrives private whatever its request asked for (plan PLAN_ONE_BUILDER.md, Q6: 1)", async () => {
    const userId = await newMember(3);
    const { factId } = await liveFact();
    for (const asked of [{ isPublic: true }, { isPublic: false }, {}]) {
      const made = await requestMemberPicture(await command(userId, factId, asked));
      assert.equal((await attempt(made.attemptId)).memberIsPublic, false, JSON.stringify(asked));
      assert.equal((await deliver(made.attemptId)).isPublic, false, JSON.stringify(asked));
    }
  });

  it("one admitted public before the change still arrives public, and its lost answer retried after it is the same picture, not charged again", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const cmd = await command(userId, factId, { isPublic: true });
    const first = await requestMemberPicture(cmd);
    await db.update(imagePromptAttemptsTable).set({ memberIsPublic: true }).where(eq(imagePromptAttemptsTable.id, first.attemptId));
    const again = await requestMemberPicture({ ...cmd });
    assert.equal(again.created, false);
    assert.equal(again.attemptId, first.attemptId);
    assert.equal(await creditBalance(userId), 1);
    assert.equal((await deliver(first.attemptId)).isPublic, true);
    await assert.rejects(requestMemberPicture({ ...cmd, isPublic: false }), (e: unknown) => e instanceof MemberPictureError && e.code === "request_reused");
  });

  it("a Me request draws the account's name and stored pronouns; no separate image name is taken (plan PLAN_OVERHYPE_WHO.md, C1)", async () => {
    const userId = await newMember(1);
    const named = await namedFact();
    const { attemptId } = await requestMemberPicture(await command(userId, named));
    const row = await attempt(attemptId);
    const own = (row.renderControls as { promptIdentity: { name: string; pronouns: string | null } }).promptIdentity;
    assert.equal(own.name, "Jordan", "the account name, through the same prompt-name reduction");
    assert.equal(own.pronouns, "she/her");
    assert.deepEqual(row.memberSubject, { kind: "me", name: "Jordan Tester", pronouns: "she/her" }, "who was drawn, in full");
  });

  it("the route takes an older page's visibility and leaves it private, the state carries the Overhype's slug once delivered, its gag and who it draws", async () => {
    const userId = await newMember(1);
    const named = await namedFact();
    const app = buildTestApp({ kind: "authenticated", userId }, memberPicturesRouter);
    const uploadKey = await photos.seed(userId);
    const res = await request(app).post(`/api/facts/${named}/member-pictures`).send({
      requestId: `req-${randomUUID()}`, uploadKey, subject: { kind: "me" }, aspectRatio: "square", isPublic: true,
    });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.ok(res.body.picture.gagId, "the drawing screen shows this attempt's own gag (C6)");
    assert.deepEqual(res.body.picture.subject, { kind: "me", name: "Jordan Tester", pronouns: "she/her" });
    assert.equal(res.body.picture.slug, null);
    const pic = await deliver(res.body.picture.attemptId);
    const state = await request(app).get(`/api/member-pictures/${res.body.picture.attemptId}`);
    assert.equal(state.body.picture.status, "done");
    assert.equal(state.body.picture.slug, pic.permalinkSlug);
    assert.equal(pic.isPublic, false);
  });
});

describe("Who are we Overhyping?: Someone Else and a friend's photo (plan PLAN_OVERHYPE_WHO.md)", () => {
  /** One of the member's uploads, made a friend's photo open for 24 hours, as `?purpose=friend` records it. */
  async function friendPhoto(userId: string): Promise<string> {
    const key = await photos.seed(userId);
    await db.update(uploadImageMetadataTable).set({ purpose: "friend", friendDeadline: sql`now() + interval '24 hours'` })
      .where(eq(uploadImageMetadataTable.objectPath, key));
    return key;
  }
  async function upload(key: string) {
    const [row] = await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, key));
    return row!;
  }
  function someone(name = "Mary Jane", consent: "person" | "pet" | null = "person", consentVersion: string | null = SOMEONE_TICK.version) {
    return { kind: "someone" as const, name, pronouns: "she/her", consent, ...(consentVersion ? { consentVersion } : {}) };
  }
  async function deliverIt(attemptId: number) {
    assert.equal((await prompt(attemptId)).ok, true);
    assert.equal((await draw(attemptId)).out.ok, true);
  }
  let vendorDeletes: string[] = [];
  let lifecycles: unknown[] = [];
  // Someone Else is off unless an administrator turns it on (PLAN_FRIEND_PHOTO_PROTECTIONS.md).
  before(someoneElseOn);
  after(someoneElseDefault);
  beforeEach(() => {
    vendorDeletes = [];
    lifecycles = [];
    __setFriendVendorDeleteForTest(async (url) => { vendorDeletes.push(url); });
    __setReferenceFalUploadForTest(async (_b, _t, opts) => { lifecycles.push(opts.lifecycle); return `https://example.test/friend-${randomUUID()}.jpg`; });
  });
  afterEach(() => __setFriendVendorDeleteForTest(null));

  it("Someone Else needs the confirmation and a friend's photo; with both it draws the full name, reduced for the prompt, and records the confirmation", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const key = await friendPhoto(userId);
    await assert.rejects(requestMemberPicture(await command(userId, factId, { uploadKey: key, subject: someone("Mary Jane", null) })),
      (e: unknown) => e instanceof MemberPictureError && e.code === "consent_required");
    await assert.rejects(requestMemberPicture(await command(userId, factId, { uploadKey: key, subject: someone("Mary Jane", "pet") })),
      (e: unknown) => e instanceof MemberPictureError && e.code === "consent_mismatch", "the confirmation must match what the photo shows");
    assert.equal(await creditBalance(userId), 2, "nothing spent on a refusal");

    const { attemptId } = await requestMemberPicture(await command(userId, factId, { uploadKey: key, subject: someone() }));
    const row = await attempt(attemptId);
    assert.deepEqual(row.memberSubject, { kind: "someone", name: "Mary Jane", pronouns: "she/her" });
    assert.equal((row.renderControls as { promptIdentity: { name: string } }).promptIdentity.name, "Mary", "drawn as the reduced name");
    assert.equal(row.memberConsent?.wording, "person");
    assert.equal(row.memberFriendUpload, key);
    const u = await upload(key);
    assert.ok(u.friendReferenceUrl, "one engine copy, recorded");
    assert.ok(u.friendLastAdmittedAt, "admission stamped");
    assert.deepEqual(lifecycles, [{ expiresIn: FRIEND_REFERENCE_LIFETIME_SECONDS }], "made once, on the friend's-photo lifetime");
  });

  it("an unconfirmed stored photo is refused before any engine copy is made, for me and for Someone Else (launch Phase 14, increment 5)", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const legacy = await photos.seed(userId, { confirmed: false });
    for (const subject of [someone(), { kind: "me" as const }]) {
      await assert.rejects(requestMemberPicture(await command(userId, factId, { uploadKey: legacy, subject })),
        (e: unknown) => e instanceof MemberPictureError && e.code === "photo_confirmation_required" && e.status === 409, subject.kind);
    }
    assert.deepEqual(lifecycles, [], "no engine copy was made");
    assert.equal(await creditBalance(userId), 2, "nothing spent");
  });

  it("Someone Else from a stored photo (PLAN_OVERHYPE_WHO_2.md): the photo stays in the library, its engine copy is tracked on the attempt and deleted once the attempt settles", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const cmd = await command(userId, factId, { subject: someone() }); // the member's own stored photo
    const first = await requestMemberPicture(cmd);
    const row = await attempt(first.attemptId);
    assert.equal(row.memberFriendUpload, null, "a stored photo never enters the friend's-photo lifecycle");
    assert.ok(row.memberReferenceUrl, "its engine copy is recorded on the attempt");
    assert.deepEqual(lifecycles.at(-1), { expiresIn: FRIEND_REFERENCE_LIFETIME_SECONDS }, "on the friend's-photo lifetime");
    const u = await upload(cmd.uploadKey);
    assert.equal(u.purpose, null);
    assert.equal(u.friendClosedAt, null);

    // Still drawing: held. Settled: deleted once, and the library photo is untouched.
    await runFriendPhotoCleanup();
    assert.equal(vendorDeletes.includes(row.memberReferenceUrl!), false, "held while its AI Image is still drawing");
    await deliverIt(first.attemptId);
    const run = await runFriendPhotoCleanup();
    assert.ok(run.referencesCleaned >= 1);
    assert.ok(vendorDeletes.includes(row.memberReferenceUrl!), "deleted from the vendor once delivered");
    assert.ok((await attempt(first.attemptId)).memberReferenceCleanedAt);
    const before = vendorDeletes.length;
    await runFriendPhotoCleanup();
    assert.equal(vendorDeletes.length, before, "a second run is a no-op");
    assert.equal(await userOwnsUpload(cmd.uploadKey, userId), true, "the stored photo is still the member's");

    // A replay makes no second copy; a new request is a new confirmation and a new tracked copy.
    const copies = lifecycles.length;
    assert.equal((await requestMemberPicture(cmd)).created, false);
    assert.equal(lifecycles.length, copies, "a replay answers from its attempt");
    const again = await requestMemberPicture({ ...cmd, requestId: `req-${randomUUID()}` });
    assert.equal(again.created, true, "the same stored photo can be used again");
    assert.notEqual((await attempt(again.attemptId)).memberReferenceUrl, row.memberReferenceUrl);
  });

  it("a stored photo's copy made for a refused request is deleted at once; a failed delete of a settled copy is retried", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    // The confirmation does not match what the photo shows: refused after the copy was made.
    await assert.rejects(requestMemberPicture(await command(userId, factId, { subject: someone("Mary Jane", "pet") })),
      (e: unknown) => e instanceof MemberPictureError && e.code === "consent_mismatch");
    assert.equal(vendorDeletes.length, 1, "the unrecorded copy went at once");

    const { attemptId } = await requestMemberPicture(await command(userId, factId, { subject: someone() }));
    await db.update(imagePromptAttemptsTable).set({ error: "test: failed", updatedAt: new Date() }).where(eq(imagePromptAttemptsTable.id, attemptId));
    __setFriendVendorDeleteForTest(async () => { throw new Error("vendor down"); });
    const failed = await runFriendPhotoCleanup();
    assert.ok(failed.referencesFailed >= 1);
    assert.match((await attempt(attemptId)).memberReferenceCleanupError ?? "", /vendor down/);
    __setFriendVendorDeleteForTest(async (url) => { vendorDeletes.push(url); });
    await runFriendPhotoCleanup();
    assert.ok((await attempt(attemptId)).memberReferenceCleanedAt, "a failed attempt's copy is deleted on the retry");
  });

  it("a stored photo's copy is deleted when the photo check itself refuses; a Me request and a friend's photo delete nothing (PR #1377, round 1)", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const unusable = async () => ({ ...PERSON, hasUsableHumanFace: false, hasUsableSubject: false, subjectCount: 0, suggestedRenderMode: "t2i_fallback", warnings: ["no face"] }) as never;
    const failing = async () => { throw new Error("vision down"); };
    for (const [tier3, code] of [[unusable, "photo_unusable"], [failing, "photo_check_failed"]] as const) {
      __setTier3ForTest(tier3);
      vendorDeletes = [];
      const made = lifecycles.length;
      await assert.rejects(requestMemberPicture(await command(userId, factId, { subject: someone() })),
        (e: unknown) => e instanceof MemberPictureError && e.code === code);
      assert.equal(lifecycles.length, made + 1, `${code}: one tracked copy was made`);
      assert.equal(vendorDeletes.length, 1, `${code}: and deleted at once`);
      vendorDeletes = [];
      await assert.rejects(requestMemberPicture(await command(userId, factId)), (e: unknown) => e instanceof MemberPictureError && e.code === code);
      await assert.rejects(requestMemberPicture(await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone() })),
        (e: unknown) => e instanceof MemberPictureError && e.code === code);
      assert.deepEqual(vendorDeletes, [], `${code}: a Me request's and a friend's recorded copy are never deleted`);
    }
    assert.equal(await creditBalance(userId), 1, "nothing spent");
    const [none] = await db.select({ n: sql<number>`count(*)::int` }).from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.userId, userId));
    assert.equal(none!.n, 0, "no attempt row");
  });

  it("a friend's photo is refused everywhere else: a Me request, the upload check behind Overhypes, and a profile photo", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const key = await friendPhoto(userId);
    const listed = await listUploadsPage(userId, { factId: null, limit: 50 });
    assert.equal(listed.items.some((u) => u.objectPath === key), false, "never listed with the member's photos");
    await assert.rejects(requestMemberPicture(await command(userId, factId, { uploadKey: key })),
      (e: unknown) => e instanceof MemberPictureError && e.code === "upload_not_owned");
    assert.equal(await userOwnsUpload(key, userId), false);
    await assert.rejects(makeProfilePhoto(userId, key), (e: unknown) => e instanceof PhotoNotAvailableError);
    assert.equal(await userOwnsUpload(await photos.seed(userId), userId), true, "own photos still work");
  });

  it("delivery closes the photo: a new request is refused, the original request's replay still answers, and cleanup deletes it once and only once", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const key = await friendPhoto(userId);
    const cmd = await command(userId, factId, { uploadKey: key, subject: someone() });
    const first = await requestMemberPicture(cmd);
    await deliverIt(first.attemptId);
    assert.ok((await upload(key)).friendClosedAt, "closed at delivery");
    await assert.rejects(requestMemberPicture({ ...cmd, requestId: `req-${randomUUID()}` }),
      (e: unknown) => e instanceof MemberPictureError && e.code === "friend_photo_closed");

    const ref = (await upload(key)).friendReferenceUrl!;
    // A recent admission holds it a few minutes; move the stamp back past that.
    await db.update(uploadImageMetadataTable).set({ friendLastAdmittedAt: sql`now() - interval '1 hour'` }).where(eq(uploadImageMetadataTable.objectPath, key));
    const run = await runFriendPhotoCleanup();
    assert.ok(run.cleaned >= 1);
    assert.ok((await upload(key)).friendCleanedAt);
    assert.ok(vendorDeletes.includes(ref), "the engine copy is deleted too");
    const before = vendorDeletes.length;
    await runFriendPhotoCleanup();
    assert.equal(vendorDeletes.length, before, "a second run is a no-op");

    const replay = await requestMemberPicture(cmd);
    assert.equal(replay.created, false);
    assert.equal(replay.attemptId, first.attemptId, "a replay answers after cleanup");
    assert.equal(await creditBalance(userId), 1, "spent once");
  });

  it("past its 24 hours an unused photo closes and is cleaned; one an unfinished AI Image draws from waits for it", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const unused = await friendPhoto(userId);
    const busy = await friendPhoto(userId);
    await requestMemberPicture(await command(userId, factId, { uploadKey: busy, subject: someone() }));
    await db.update(uploadImageMetadataTable).set({ friendDeadline: sql`now() - interval '1 minute'`, friendLastAdmittedAt: sql`now() - interval '1 hour'` })
      .where(inArray(uploadImageMetadataTable.objectPath, [unused, busy]));
    await runFriendPhotoCleanup();
    assert.ok((await upload(unused)).friendCleanedAt, "unused: closed and cleaned");
    const held = await upload(busy);
    assert.ok(held.friendClosedAt, "closed to new uses");
    assert.equal(held.friendCleanedAt, null, "its admitted AI Image keeps its input until it settles");
  });

  it("a failed cleanup step is recorded and retried next run", async () => {
    const userId = await newMember(1);
    const key = await friendPhoto(userId);
    await db.update(uploadImageMetadataTable).set({ friendDeadline: sql`now() - interval '1 minute'`, friendReferenceUrl: "https://example.test/stuck.jpg" })
      .where(eq(uploadImageMetadataTable.objectPath, key));
    __setFriendVendorDeleteForTest(async () => { throw new Error("vendor down"); });
    const failed = await runFriendPhotoCleanup();
    assert.ok(failed.failed >= 1);
    assert.match((await upload(key)).friendCleanupError ?? "", /vendor down/);
    assert.equal((await upload(key)).friendCleanedAt, null);
    __setFriendVendorDeleteForTest(async (url) => { vendorDeletes.push(url); });
    await runFriendPhotoCleanup();
    const done = await upload(key);
    assert.ok(done.friendCleanedAt);
    assert.equal(done.friendCleanupError, null);
  });

  it("held or failing photos never starve a ready one: held ones take no batch place, and failing ones go after it (PR #1363, round 1)", async () => {
    const userId = await newMember(4);
    const { factId } = await liveFact();
    const past = { friendDeadline: sql`now() - interval '1 minute'`, friendLastAdmittedAt: sql`now() - interval '1 hour'` };
    // Two held by unfinished AI Images, older than the ready one.
    const heldKeys = [await friendPhoto(userId), await friendPhoto(userId)];
    for (const k of heldKeys) await requestMemberPicture(await command(userId, factId, { uploadKey: k, subject: someone() }));
    await db.update(uploadImageMetadataTable).set({ ...past, friendClosedAt: sql`now() - interval '2 hours'` }).where(inArray(uploadImageMetadataTable.objectPath, heldKeys));
    const ready = await friendPhoto(userId);
    await db.update(uploadImageMetadataTable).set(past).where(eq(uploadImageMetadataTable.objectPath, ready));
    const heldRun = await runFriendPhotoCleanup(1);
    assert.ok((await upload(ready)).friendCleanedAt, "the ready photo is cleaned past a full batch of held ones");
    assert.ok(heldRun.waiting >= 2);
    for (const k of heldKeys) assert.equal((await upload(k)).friendCleanedAt, null, "held inputs stay");

    // Three failing, older than a second ready one, with a batch of one.
    const failing = [await friendPhoto(userId), await friendPhoto(userId), await friendPhoto(userId)];
    await db.update(uploadImageMetadataTable).set({ ...past, friendClosedAt: sql`now() - interval '2 hours'`, friendReferenceUrl: "https://example.test/stuck.jpg", friendCleanupError: "fal refused the delete: 403" })
      .where(inArray(uploadImageMetadataTable.objectPath, failing));
    const ready2 = await friendPhoto(userId);
    await db.update(uploadImageMetadataTable).set(past).where(eq(uploadImageMetadataTable.objectPath, ready2));
    __setFriendVendorDeleteForTest(async (url) => { if (url.includes("stuck")) throw new Error("fal refused the delete: 403"); vendorDeletes.push(url); });
    await runFriendPhotoCleanup(1);
    assert.ok((await upload(ready2)).friendCleanedAt, "the ready photo is cleaned before failing ones are retried");
    for (const k of failing) assert.equal((await upload(k)).friendCleanedAt, null, "failing ones stay for retry");
  });

  it("an AI Image shows who was drawn: the full snapshot where recorded; an older one keeps its frozen name, never its caption", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const key = await friendPhoto(userId);
    const fresh = await requestMemberPicture(await command(userId, factId, { uploadKey: key, subject: someone(), caption: { name: "Riley", pronouns: null } }));
    await deliverIt(fresh.attemptId);
    const [pic] = await db.select().from(userAiImagesTable).where(eq(userAiImagesTable.attemptId, fresh.attemptId));
    assert.equal((await loadAiImage(pic!.permalinkSlug!))?.drawnAs?.name, "Mary Jane");

    const old = await requestMemberPicture(await command(userId, factId, { caption: { name: "Riley", pronouns: null } }));
    await deliverIt(old.attemptId);
    await db.update(imagePromptAttemptsTable).set({ memberSubject: null }).where(eq(imagePromptAttemptsTable.id, old.attemptId));
    const [oldPic] = await db.select().from(userAiImagesTable).where(eq(userAiImagesTable.attemptId, old.attemptId));
    assert.equal((await loadAiImage(oldPic!.permalinkSlug!))?.drawnAs?.name, "Jordan", "the frozen prompt identity, not the caption");
  });

  // ── Increment 2 of PLAN_FRIEND_PHOTO_PROTECTIONS.md: the picture and the record ──

  /** Run the image job, keeping each request input the engine was sent. */
  async function drawCapturing(attemptId: number, answer: (endpoint: string) => "picture" | "refuse" = () => "picture") {
    const inputs: { endpoint: string; input: Record<string, unknown> }[] = [];
    const answers = new Map<string, string>();
    __setRenderFalForTest({
      async submit(endpoint, input) {
        inputs.push({ endpoint, input });
        const id = `req-${randomUUID()}`;
        answers.set(id, answer(endpoint));
        return id;
      },
      async status() { return "COMPLETED"; },
      async result(_e, id) {
        if (answers.get(id) === "refuse") {
          throw new ValidationError({ message: "Unprocessable Entity", status: 422, body: { detail: [{ loc: ["body", "prompt"], msg: REFUSAL, type: "content_policy_violation" }] } });
        }
        return { images: [{ url: `data:image/png;base64,${png.toString("base64")}` }] };
      },
      async history() { throw new Error("no history in this test"); },
    });
    try {
      return { out: await imageGenerationHandler.run({ attemptId }, {} as never), inputs };
    } finally {
      __setRenderFalForTest(null);
    }
  }

  it("a Someone Else picture carries the likeness rule and each engine's strictest safety, on the first request and the fallback; a Me picture carries neither (intent 3)", async () => {
    const userId = await newMember(3);
    const { factId } = await liveFact();
    const friend = await requestMemberPicture(await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone() }));
    assert.equal((await prompt(friend.attemptId)).ok, true);
    const compiled = (await attempt(friend.attemptId)).compiledPrompt as { prompt: string };
    assert.equal(compiled.prompt.split(LIKENESS_RULE).length - 1, 1, "the rule, exactly once");
    // The photoreal engine refuses; the fallback recompiles and draws.
    const { out, inputs } = await drawCapturing(friend.attemptId, (e) => (e === GPT ? "refuse" : "picture"));
    assert.equal(out.ok, true);
    const gpt = inputs.find((i) => i.endpoint === GPT)!;
    const nb = inputs.find((i) => i.endpoint === NB)!;
    assert.equal(gpt.input["enable_safety_checker"], true, "GPT Image: its one safety control, pinned on");
    assert.equal(nb.input["safety_tolerance"], "1", "Nano Banana: the strictest tolerance");
    for (const i of inputs) assert.ok(String(i.input["prompt"]).includes(LIKENESS_RULE), `${i.endpoint} carries the rule`);

    const me = await requestMemberPicture(await command(userId, factId));
    assert.equal((await prompt(me.attemptId)).ok, true);
    const mine = await drawCapturing(me.attemptId, (e) => (e === GPT ? "refuse" : "picture"));
    for (const i of mine.inputs) {
      assert.ok(!String(i.input["prompt"]).includes(LIKENESS_RULE), "no rule on a Me picture");
      assert.equal(i.input["enable_safety_checker"], undefined, "the engines' shared defaults on a Me picture");
    }
    assert.equal(mine.inputs.find((i) => i.endpoint === NB)!.input["safety_tolerance"], "5");
  });

  // Issue #2281; who may wear one is virtualOutfits.test.ts.
  it("an outfit is sent second, after the photo, with its wording, on a retry, the first engine and the fallback; without one the request is the photo and the same prompt without that wording", async () => {
    const userId = await newMember(3);
    const { factId } = await liveFact();
    const uploadKey = await photos.seed(userId);
    const worn = await requestMemberPicture(await command(userId, factId, { uploadKey, outfitId: "prizefighter", mayWearOutfits: true }));
    assert.equal((await prompt(worn.attemptId)).ok, true);
    const controls = (await attempt(worn.attemptId)).renderControls as unknown as { referenceImageUrl: string; outfit: { id: string; imageUrl: string } };
    assert.equal(controls.outfit.id, "prizefighter");
    assert.notEqual(controls.outfit.imageUrl, controls.referenceImageUrl);
    // The engine turns the first try away with a passing error; the next one draws.
    const lost = await draw(worn.attemptId, () => new ApiError({ message: "Bad Gateway", status: 502, body: {} }));
    assert.equal(lost.out.ok, false);
    const { out, inputs } = await drawCapturing(worn.attemptId, (e) => (e === GPT ? "refuse" : "picture"));
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.deepEqual(inputs.map((i) => i.endpoint), [GPT, NB]);
    const rule = outfitInstruction("Jordan", "person", true);
    for (const i of inputs) {
      assert.deepEqual(i.input["image_urls"], [controls.referenceImageUrl, controls.outfit.imageUrl], i.endpoint);
      assert.equal(String(i.input["prompt"]).split(rule).length - 1, 1, `${i.endpoint} carries the outfit's wording once`);
    }

    const bare = await requestMemberPicture(await command(userId, factId, { uploadKey }));
    assert.equal((await prompt(bare.attemptId)).ok, true);
    const bareControls = (await attempt(bare.attemptId)).renderControls as unknown as { referenceImageUrl: string };
    assert.ok(!("outfit" in bareControls));
    const plain = await drawCapturing(bare.attemptId, (e) => (e === GPT ? "refuse" : "picture"));
    for (const [n, i] of plain.inputs.entries()) {
      assert.deepEqual(i.input["image_urls"], [bareControls.referenceImageUrl], i.endpoint);
      assert.equal(i.input["prompt"], String(inputs[n]!.input["prompt"]).replace(` ${rule}`, ""), i.endpoint);
    }
  });

  it("an outfit that is unknown or for the other kind of photo is refused and spends nothing; a resend with another outfit is refused", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const refused = (e: unknown) => e instanceof MemberPictureError && e.code === "outfit_unavailable";
    await assert.rejects(requestMemberPicture(await command(userId, factId, { outfitId: "invisible-cloak", mayWearOutfits: true })), refused);
    await assert.rejects(requestMemberPicture(await command(userId, factId, { outfitId: "cat-admiral", mayWearOutfits: true })), refused);
    assert.equal(await creditBalance(userId), 2);

    const cmd = await command(userId, factId, { outfitId: "opera-gown", mayWearOutfits: true });
    await requestMemberPicture(cmd);
    await assert.rejects(requestMemberPicture({ ...cmd, outfitId: "stunt-jumpsuit" }), MemberPictureError);
    await assert.rejects(requestMemberPicture({ ...cmd, outfitId: null }), MemberPictureError);
    assert.equal(await creditBalance(userId), 1);
  });

  it("every outfit offered has its design and its tile, and the page is told of them", async () => {
    const offered = offeredOutfits();
    assert.ok(offered.some((o) => o.fits === "person") && offered.some((o) => o.fits === "pet"));
    assert.equal(new Set(offered.map((o) => o.id)).size, offered.length, "no id twice: the second would be drawn as the first");
    for (const o of offered) {
      assert.match((await freezeOutfit(offeredOutfit(o.id)!)).imageUrl, /^https:/);
      await access(new URL(`../../../overhype-me/public${o.imagePath}`, import.meta.url));
    }
    const { factId } = await liveFact();
    const res = await request(buildTestApp({ kind: "authenticated", userId: await newMember(1) }, memberPicturesRouter)).get(`/api/facts/${factId}/picture-options`);
    assert.deepEqual(res.body.outfits, offered);
  });

  it("the friend's name passes the personal-name screen before anything is spent (intent 3)", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const key = await friendPhoto(userId);
    await assert.rejects(requestMemberPicture(await command(userId, factId, { uploadKey: key, subject: someone("<b>Mary</b>") })),
      (e: unknown) => e instanceof MemberPictureError && e.code === "name_not_allowed");
    assert.equal(await creditBalance(userId), 2, "nothing spent");
    assert.equal((await upload(key)).friendReferenceUrl, null, "no engine copy made");
  });

  it("a photo that plainly shows a child is refused, for Someone Else and for Me, new and stored, spending nothing and opening no case (intent 4)", async () => {
    const userId = await newMember(3);
    const { factId } = await liveFact();
    __setTier3ForTest(async () => ({ ...PERSON, plainlyChild: true }) as never);
    for (const extra of [{ uploadKey: await friendPhoto(userId), subject: someone() }, {}]) {
      await assert.rejects(requestMemberPicture(await command(userId, factId, extra as Partial<MemberPictureCommand>)),
        (e: unknown) => e instanceof MemberPictureError && e.code === "photo_unusable" && e.message === CHILD_PHOTO_REASON);
    }
    // A stored photo checked before the reading existed is checked again at its next use.
    const stored = await photos.seed(userId);
    const { plainlyChild: _p, ...older } = { ...PERSON, plainlyChild: false };
    await db.update(uploadImageMetadataTable).set({
      sourceImageAnalysis: { ...older, classificationMethod: "ai_vision_fallback", analyzerVersion: SOURCE_IMAGE_ANALYZER_VERSION, detections: [] } as never,
      sourceImageAnalysisVersion: SOURCE_IMAGE_ANALYZER_VERSION,
    }).where(eq(uploadImageMetadataTable.objectPath, stored));
    await assert.rejects(requestMemberPicture(await command(userId, factId, { uploadKey: stored })),
      (e: unknown) => e instanceof MemberPictureError && e.code === "photo_unusable");
    assert.equal(await creditBalance(userId), 3, "no credit spent");
    const cases = await db.execute(sql`SELECT count(*)::int AS n FROM quarantined_overhypes WHERE user_id = ${userId}`);
    assert.equal((cases.rows[0] as { n: number }).n, 0, "no child-safety case");
  });

  it("the tick: an older page's version is refused; the current one is fingerprinted and recorded as the permission event (intent 5, 6)", async () => {
    const userId = await newMember(3);
    const { factId } = await liveFact();
    const key = await friendPhoto(userId);
    for (const stale of [null, "2026-11-30"]) {
      await assert.rejects(requestMemberPicture(await command(userId, factId, { uploadKey: key, subject: someone("Mary Jane", "person", stale) })),
        (e: unknown) => e instanceof MemberPictureError && e.code === "consent_outdated");
    }
    assert.equal(await creditBalance(userId), 3, "nothing spent");
    const cmd = await command(userId, factId, { uploadKey: key, subject: someone() });
    const { attemptId } = await requestMemberPicture(cmd);
    // The same request id with another version is another command, refused as a reuse.
    await assert.rejects(requestMemberPicture({ ...cmd, subject: someone("Mary Jane", "person", "2099-01-01") }),
      (e: unknown) => e instanceof MemberPictureError && e.code === "request_reused");
    const events = await db.select().from(someonePermissionEventsTable).where(eq(someonePermissionEventsTable.attemptId, attemptId));
    assert.equal(events.length, 1);
    assert.deepEqual({ userId: events[0]!.userId, wording: events[0]!.wording, wordingVersion: events[0]!.wordingVersion }, { userId, wording: "person", wordingVersion: SOMEONE_TICK.version });
    assert.equal((await attempt(attemptId)).memberConsent?.version, SOMEONE_TICK.version);
    // A Me picture writes none.
    const me = await requestMemberPicture(await command(userId, factId));
    assert.equal((await db.select().from(someonePermissionEventsTable).where(eq(someonePermissionEventsTable.attemptId, me.attemptId))).length, 0);
  });

  it("the permission event outlives the picture, has no foreign key, and with the attempt's own copy goes at 3 years, not before; provenance never holds it (intent 6)", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone() }));
    await deliverIt(attemptId);
    // Every provenance row of the attempt, in no particular order: the picture's own (`ai_render`,
    // which snapshots the attempt) and its marked copy's (`ai_marked`, which snapshots only the marks).
    // Reading whichever came back first read the marked copy's now and then (Issue #1853).
    const provs = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.attemptId, attemptId));
    const render = provs.find((p) => p.kind === "ai_render");
    assert.ok(render, "the picture's provenance record");
    assert.ok((render!.snapshot as { attempt?: Record<string, unknown> }).attempt, "it snapshots the attempt");
    for (const p of provs) assert.ok(!JSON.stringify(p.snapshot).includes("memberConsent"), `no consent in the ${p.kind} provenance snapshot`);

    const fks = await db.execute(sql`SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'someone_permission_events'::regclass AND contype = 'f'`);
    assert.equal((fks.rows[0] as { n: number }).n, 0, "no foreign key to cascade through");
    // The account's purge clears the attempt's tick (accountDeletion.ts); the event is untouched by it.
    await db.update(imagePromptAttemptsTable).set({ memberConsent: null, memberSubject: null }).where(eq(imagePromptAttemptsTable.id, attemptId));
    assert.equal((await db.select().from(someonePermissionEventsTable).where(eq(someonePermissionEventsTable.attemptId, attemptId))).length, 1, "survives the purge's clearing");
    await db.update(imagePromptAttemptsTable).set({ memberConsent: { wording: "person", at: new Date().toISOString(), version: SOMEONE_TICK.version } }).where(eq(imagePromptAttemptsTable.id, attemptId));

    const created = (await db.select().from(someonePermissionEventsTable).where(eq(someonePermissionEventsTable.attemptId, attemptId)))[0]!.createdAt;
    const at = (months: number) => { const d = new Date(created); d.setUTCMonth(d.getUTCMonth() + months); return d; };
    await runRetentionWindowJobs(at(35));
    assert.equal((await db.select().from(someonePermissionEventsTable).where(eq(someonePermissionEventsTable.attemptId, attemptId))).length, 1, "kept before 3 years");
    assert.ok((await attempt(attemptId)).memberConsent, "the attempt's copy too");
    await runRetentionWindowJobs(at(37));
    assert.equal((await db.select().from(someonePermissionEventsTable).where(eq(someonePermissionEventsTable.attemptId, attemptId))).length, 0, "gone after 3 years");
    assert.equal((await attempt(attemptId)).memberConsent, null, "no live copy left on the attempt");
  });

  it("a Someone Else AI Image's page, picture and preview card, and an Overhype embedding it, tell search engines not to index; a Me AI Image's do not (intent 7)", async () => {
    const userId = await newMember(3);
    const { factId } = await liveFact();
    const anon = buildTestApp({ kind: "unauthenticated" }, express.Router().use(aiImagesRouter, overhypesRouter, ogRouter));
    const publicAiImage = async (cmd: MemberPictureCommand) => {
      const { attemptId } = await requestMemberPicture(cmd);
      await deliverIt(attemptId);
      const [pic] = await delivered(attemptId);
      await db.update(userAiImagesTable).set({ isPublic: true }).where(eq(userAiImagesTable.id, pic!.id));
      return pic!;
    };
    const friend = await publicAiImage(await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone() }));
    const mine = await publicAiImage(await command(userId, factId));
    for (const [pic, expected] of [[friend, NO_INDEX], [mine, undefined]] as const) {
      const slug = pic.permalinkSlug!;
      const page = await request(anon).get(`/api/ai-images/${slug}`);
      assert.equal(page.status, 200);
      assert.equal(page.headers["x-robots-tag"], expected, "the page's data");
      assert.equal(page.body.noIndex, expected !== undefined, "the page mirrors it");
      const image = await request(anon).get(`/api/ai-images/${slug}/image`).set("If-None-Match", `"ai-image-${slug}"`);
      assert.equal(image.status, 304);
      assert.equal(image.headers["x-robots-tag"], expected, "the picture, a revalidation included");
      const card = await request(anon).get(`/api/og/i/${slug}?noredirect=1`);
      assert.equal(card.status, 200);
      assert.equal(card.headers["x-robots-tag"], expected, "the preview card");
      assert.equal(card.text.includes(`<meta name="robots" content="${NO_INDEX}" />`), expected !== undefined);
      assert.match(card.text, /og:image/, "the link preview itself is unchanged");
    }
    // An Overhype embedding the friend's AI Image inherits it at creation and keeps it; one from the Me AI Image does not.
    const overhypes: { slug: string; expected: string | undefined; aiImageId: number }[] = [];
    for (const [pic, expected] of [[friend, NO_INDEX], [mine, undefined]] as const) {
      const made = await createOverhypeRecord({ userId, factId, imageSource: { type: "ai_picture", aiImageId: pic.id }, decisions });
      await db.update(overhypesTable).set({ isPublic: true }).where(eq(overhypesTable.id, made.overhypeId));
      const page = await request(anon).get(`/api/overhypes/${made.permalinkSlug}`);
      assert.equal(page.headers["x-robots-tag"], expected, "the Overhype's page data");
      assert.equal(page.body.noIndex, expected !== undefined);
      const card = await request(anon).get(`/api/og/o/${made.permalinkSlug}?noredirect=1`);
      assert.equal(card.headers["x-robots-tag"], expected, "the Overhype's preview card");
      const image = await request(anon).get(`/api/overhypes/${made.permalinkSlug}/image`).set("If-None-Match", `"overhype-${made.permalinkSlug}"`);
      assert.equal(image.headers["x-robots-tag"], expected, "the Overhype's picture");
      overhypes.push({ slug: made.permalinkSlug, expected, aiImageId: pic.id });
    }
    const flags = async () => Object.fromEntries((await db.select({ slug: overhypesTable.permalinkSlug, x: overhypesTable.searchExcluded })
      .from(overhypesTable).where(inArray(overhypesTable.permalinkSlug, overhypes.map((m) => m.slug)))).map((r) => [r.slug, r.x]));
    const want = Object.fromEntries(overhypes.map((m) => [m.slug, m.expected !== undefined]));
    assert.deepEqual(await flags(), want, "set at creation");
    // The member deletes both AI Images and the purger removes them; the baked
    // Overhypes stay, and the friend's keeps its signal (Codex review, PR #1546).
    for (const m of overhypes) {
      await db.update(userAiImagesTable).set({ deletedAt: new Date(Date.now() - 60_000), purgeAfter: new Date(Date.now() - 1_000) }).where(eq(userAiImagesTable.id, m.aiImageId));
      await runContentPurger({ generatedIds: [m.aiImageId] });
      assert.equal((await db.select().from(userAiImagesTable).where(eq(userAiImagesTable.id, m.aiImageId))).length, 0, "the source is gone");
      const page = await request(anon).get(`/api/overhypes/${m.slug}`);
      assert.equal(page.status, 200, "the Overhype survives");
      assert.equal(page.headers["x-robots-tag"], m.expected, "its page data, after the source is purged");
      const card = await request(anon).get(`/api/og/o/${m.slug}?noredirect=1`);
      assert.equal(card.headers["x-robots-tag"], m.expected, "its preview card");
      assert.equal(card.text.includes(`<meta name="robots" content="${NO_INDEX}" />`), m.expected !== undefined);
      const image = await request(anon).get(`/api/overhypes/${m.slug}/image`).set("If-None-Match", `"overhype-${m.slug}"`);
      assert.equal(image.headers["x-robots-tag"], m.expected, "its picture, a revalidation included");
    }
  });
});

describe("Someone Else's switch and United States limit (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1)", () => {
  const app = (userId: string) => buildTestApp({ kind: "authenticated", userId }, express.Router().use(memberPicturesRouter, usersRouter, storageRouter));
  async function friendPhoto(userId: string): Promise<string> {
    const key = await photos.seed(userId);
    await db.update(uploadImageMetadataTable).set({ purpose: "friend", friendDeadline: sql`now() + interval '24 hours'` })
      .where(eq(uploadImageMetadataTable.objectPath, key));
    return key;
  }
  const someone = { kind: "someone" as const, name: "Mary Jane", pronouns: "she/her", consent: "person" as const, consentVersion: SOMEONE_TICK.version };
  /** Every outside call a refused admission must not make: the engine copy and the photo check. */
  let outside: string[] = [];
  const savedDeployment = process.env["REPLIT_DEPLOYMENT"];
  beforeEach(() => {
    outside = [];
    __setReferenceFalUploadForTest(async () => { outside.push("engine copy"); return `https://example.test/r-${randomUUID()}.jpg`; });
    __setTier3ForTest(async () => { outside.push("photo check"); return { ...PERSON } as never; });
    __setFriendVendorDeleteForTest(async () => {});
  });
  afterEach(async () => {
    __setFriendVendorDeleteForTest(null);
    if (savedDeployment === undefined) delete process.env["REPLIT_DEPLOYMENT"]; else process.env["REPLIT_DEPLOYMENT"] = savedDeployment;
    await someoneElseDefault();
  });

  async function refusedBeforeAnything(cmd: MemberPictureCommand, code: string): Promise<void> {
    const before = await creditBalance(cmd.userId);
    await assert.rejects(requestMemberPicture(cmd), (e: unknown) => e instanceof MemberPictureError && e.code === code && e.status === 403);
    assert.equal(await creditBalance(cmd.userId), before, "no credit spent");
    assert.deepEqual(outside, [], "no outside call made");
    const made = await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable)
      .where(and(eq(imagePromptAttemptsTable.userId, cmd.userId), eq(imagePromptAttemptsTable.memberRequestId, cmd.requestId)));
    assert.equal(made.length, 0, "no attempt");
  }

  it("off by default: the command refuses Someone Else, from a friend's photo or a stored one, before any outside call or credit", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    await refusedBeforeAnything(await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone, country: "US" }), "someone_else_off");
    await refusedBeforeAnything(await command(userId, factId, { subject: someone, country: "US" }), "someone_else_off");
    const friend = await db.select({ admitted: uploadImageMetadataTable.friendLastAdmittedAt, ref: uploadImageMetadataTable.friendReferenceUrl })
      .from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, userId));
    assert.ok(friend.every((f) => f.admitted === null && f.ref === null), "no friend's photo admitted or copied");
  });

  it("while off, Me and My pet are unaffected", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId, created } = await requestMemberPicture(await command(userId, factId, { country: "CA" }));
    assert.equal(created, true);
    assert.equal((await attempt(attemptId)).memberSubject?.kind, "me");
  });

  it("when on, only the country code US is admitted: elsewhere and the territories are refused with their own reason", async () => {
    await someoneElseOn();
    const userId = await newMember(3);
    const { factId } = await liveFact();
    for (const country of ["CA", "GB", "PR", "GU", "VI", "AS", "MP"]) {
      const cmd = await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone, country });
      await refusedBeforeAnything(cmd, "someone_else_location");
      await assert.rejects(requestMemberPicture(cmd), (e: unknown) => e instanceof Error && e.message === "Overhyping someone else is available in the United States only for now");
    }
    const { created } = await requestMemberPicture(await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone, country: "US" }));
    assert.equal(created, true, "admitted from the United States");
  });

  it("a missing location is refused on the published app and admitted in development", async () => {
    await someoneElseOn();
    const userId = await newMember(2);
    const { factId } = await liveFact();
    // The fixture photo is stored first: the storage double refuses to run as the published app.
    const published = await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone, country: null });
    process.env["REPLIT_DEPLOYMENT"] = "1";
    await refusedBeforeAnything(published, "someone_else_location");
    process.env["REPLIT_DEPLOYMENT"] = "0";
    const { created } = await requestMemberPicture(await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone, country: null }));
    assert.equal(created, true);
  });

  it("an attempt already admitted is unaffected by turning it off: its resend answers with the same picture, spending nothing", async () => {
    await someoneElseOn();
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const cmd = await command(userId, factId, { uploadKey: await friendPhoto(userId), subject: someone, country: "US" });
    const first = await requestMemberPicture(cmd);
    await someoneElseDefault();
    const balance = await creditBalance(userId);
    const again = await requestMemberPicture({ ...cmd, country: "CA" });
    assert.equal(again.attemptId, first.attemptId);
    assert.equal(again.created, false);
    assert.equal(await creditBalance(userId), balance);
  });

  it("the routes: the friend upload and Check again on a friend's photo are refused while unavailable; the member's own photo is not; picture options say which", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const friendKey = await friendPhoto(userId);
    const ownKey = await photos.seed(userId);

    const upload = (country?: string) => {
      const r = request(app(userId)).post("/api/storage/upload-overhype?purpose=friend").set("Content-Type", "image/jpeg");
      return (country ? r.set("cf-ipcountry", country) : r).send(Buffer.from([0xff, 0xd8, 0xff]));
    };
    const checkAgain = (path: string, country?: string) => {
      const r = request(app(userId)).post("/api/users/me/uploads/subject-check");
      return (country ? r.set("cf-ipcountry", country) : r).send({ path });
    };
    const options = (country?: string) => {
      const r = request(app(userId)).get(`/api/facts/${factId}/picture-options`);
      return country ? r.set("cf-ipcountry", country) : r;
    };

    // Off.
    const offUpload = await upload("US");
    assert.equal(offUpload.status, 403);
    assert.equal(offUpload.body.error, "someone_else_off");
    const offCheck = await checkAgain(friendKey, "US");
    assert.equal(offCheck.status, 403);
    assert.equal(offCheck.body.error, "someone_else_off");
    assert.notEqual((await checkAgain(ownKey, "CA")).status, 403, "the member's own photo is never refused for this");
    assert.deepEqual((await options("US")).body.someoneElse, { available: false, reason: "off", message: null, tick: { ...SOMEONE_TICK } });
    const offCommand = await request(app(userId)).post(`/api/facts/${factId}/member-pictures`).set("cf-ipcountry", "US")
      .send({ requestId: `req-${randomUUID()}`, uploadKey: friendKey, subject: someone });
    assert.equal(offCommand.status, 403);
    assert.equal(offCommand.body.error, "someone_else_off");
    assert.deepEqual(outside, [], "no outside call made by any refused route");

    // On, outside the United States.
    await someoneElseOn();
    const gb = await upload("GB");
    assert.equal(gb.status, 403);
    assert.deepEqual(gb.body, { error: "someone_else_location", message: "Overhyping someone else is available in the United States only for now" });
    assert.equal((await checkAgain(friendKey, "PR")).body.error, "someone_else_location");
    assert.deepEqual((await options("gb")).body.someoneElse, { available: false, reason: "location", message: "Overhyping someone else is available in the United States only for now", tick: { ...SOMEONE_TICK } });
    const gbCommand = await request(app(userId)).post(`/api/facts/${factId}/member-pictures`).set("cf-ipcountry", "GB")
      .send({ requestId: `req-${randomUUID()}`, uploadKey: friendKey, subject: someone });
    assert.equal(gbCommand.body.error, "someone_else_location");

    // On, in the United States.
    assert.deepEqual((await options("US")).body.someoneElse, { available: true, reason: null, message: null, tick: { ...SOMEONE_TICK } });
    assert.notEqual((await upload("US")).status, 403, "the upload goes on to its own checks");
    assert.notEqual((await checkAgain(friendKey, "US")).status, 403);
  });
});

describe("The AI Image's drawn marks (plan PLAN_OVERHYPE_WHO_2.md)", () => {
  async function bytesAt(objectPath: string): Promise<Buffer> {
    const s = new ObjectStorageService();
    const res = await s.downloadObject(await s.getObjectEntityFile(s.normalizeObjectEntityPath(objectPath)));
    return Buffer.from(await res.arrayBuffer());
  }
  async function delivered(attemptId: number) {
    const [row] = await db.select().from(userAiImagesTable).where(eq(userAiImagesTable.attemptId, attemptId));
    return row!;
  }

  it("a delivered AI Image keeps the engine's bytes untouched and serves a marked copy chained to them", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    assert.equal((await prompt(attemptId)).ok, true);
    assert.equal((await draw(attemptId)).out.ok, true);
    const row = await delivered(attemptId);
    assert.ok(row.markedPath, "a marked copy is recorded");
    assert.notEqual(row.markedPath, row.storagePath);
    assert.ok((await bytesAt(row.storagePath)).equals(png), "the original is exactly the engine's bytes: no stamp spliced in");
    const marked = await bytesAt(row.markedPath!);
    assert.equal((await sharp(marked).metadata()).format, "jpeg");
    const markedXmp = String((await sharp(marked).metadata()).xmp ?? "");
    assert.ok(markedXmp.includes(`Iptc4xmpExt:DigitalSourceType="${IPTC_AI_GENERATED}"`), "the standard AI-generated label (friend-photo protections, metadata line)");
    assert.equal(readStampedId(marked), (await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, row.markedPath!)))[0]!.id, "beside the provenance id");
    assert.equal(await ownedAiImageServedPath(userId, row.storagePath), row.markedPath, "the owner's AI-picture route serves the marked copy");
    assert.equal((await loadAiImage(row.permalinkSlug!))!.servedPath, row.markedPath, "the AI Image's image route serves it too");
    const [original] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, row.storagePath));
    const [copy] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, row.markedPath!));
    assert.equal(copy!.kind, "ai_marked");
    assert.equal(copy!.sourceProvenanceId, original!.id, "the copy's record is chained to the original's");
    assert.deepEqual((copy!.snapshot as { marks: unknown }).marks, { madeWithAi: true, watermark: true });
  });

  it("leaving overhype.me off needs remove_watermark; with it, the choice is frozen and drawn, and Made with AI stays", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    await assert.rejects(requestMemberPicture(await command(userId, factId, { watermark: false })),
      (e: unknown) => e instanceof MemberPictureError && e.code === "watermark_required");
    assert.equal(await creditBalance(userId), 2, "nothing spent on a refusal");

    const cmd = await command(userId, factId, { watermark: false, mayRemoveWatermark: true });
    const { attemptId } = await requestMemberPicture(cmd);
    assert.equal((await attempt(attemptId)).memberWatermark, false);
    assert.equal((await requestMemberPicture(cmd)).attemptId, attemptId, "a replay keeps the frozen choice");
    assert.equal((await prompt(attemptId)).ok, true);
    assert.equal((await draw(attemptId)).out.ok, true);
    const row = await delivered(attemptId);
    const [copy] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, row.markedPath!));
    assert.deepEqual((copy!.snapshot as { marks: unknown }).marks, { madeWithAi: true, watermark: false });
  });

  it("the builder's preview reads the unmarked original, for its owner on its fact only and never cached; every other read keeps the marked copy (Issue #1399)", async () => {
    const userId = await newMember(1);
    const other = await newMember(0);
    const { factId } = await liveFact();
    const { factId: otherFact } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    assert.equal((await prompt(attemptId)).ok, true);
    assert.equal((await draw(attemptId)).out.ok, true);
    const row = await delivered(attemptId);
    const url = (fact: number) => `/api/overhypes/ai-picture/${row.id}/original?factId=${fact}`;
    const as = (who: string | null) => request(buildTestApp(who ? { kind: "authenticated", userId: who } : { kind: "unauthenticated" }, overhypesRouter));

    const res = await as(userId).get(url(factId)).buffer(true).parse((r, cb) => { const chunks: Buffer[] = []; r.on("data", (c: Buffer) => chunks.push(c)); r.on("end", () => cb(null, Buffer.concat(chunks))); });
    assert.equal(res.status, 200);
    assert.ok((res.body as Buffer).equals(png), "the owner gets the engine's own bytes: nothing drawn in");
    assert.match(String(res.headers["cache-control"]), /no-store/, "never cached: a shared URL only ever shows the marked copy");
    assert.notEqual(res.headers["cross-origin-resource-policy"], "cross-origin");

    assert.equal((await as(other).get(url(factId))).status, 403, "another member");
    assert.equal((await as(userId).get(url(otherFact))).status, 403, "the owner, on another fact");
    assert.equal((await as(null).get(url(factId))).status, 401, "signed out");
    assert.equal((await as(userId).get(`/api/overhypes/ai-picture/${row.id}/original`)).status, 400, "no fact");
    assert.equal(await ownedAiImageServedPath(userId, row.storagePath), row.markedPath, "the owner's AI-picture route still serves the marked copy");
    assert.equal((await loadAiImage(row.permalinkSlug!))!.servedPath, row.markedPath, "the AI Image's image route still serves it");

    await db.update(userAiImagesTable).set({ deletedAt: new Date() }).where(eq(userAiImagesTable.id, row.id));
    assert.equal((await as(userId).get(url(factId))).status, 403, "a deleted picture");

  });

  it("an Overhype save without the watermark is refused without remove_watermark", async () => {
    const userId = await newMember(0);
    const { factId } = await liveFact();
    const uploadKey = await photos.seed(userId);
    await assert.rejects(
      createOverhypeRecord({ userId, factId, imageSource: { type: "upload", uploadKey }, watermark: false, decisions }),
      (e: unknown) => e instanceof CreateOverhypeError && e.status === 403 && e.body["error"] === "watermark_required",
    );
  });
});

describe("The drawing screen's show (plan PLAN_DRAWING_SHOW.md)", () => {
  const ENGINE = "gpt-image-2-6-edit";
  const app = (userId: string) => buildTestApp({ kind: "authenticated", userId }, memberPicturesRouter);

  /** Make `n` finished-looking samples of `ms` each, routed to `engine` (through a fallback record when `viaFallback`). */
  async function samples(engine: string, msEach: number[], opts: { viaFallback?: boolean; hoursAgo?: number } = {}): Promise<{ factId: number; ids: number[] }> {
    const userId = await newMember(msEach.length);
    const { factId } = await liveFact();
    const ids: number[] = [];
    for (const ms of msEach) {
      const { attemptId } = await requestMemberPicture(await command(userId, factId));
      const created = new Date(Date.now() - (opts.hoursAgo ?? 1) * 3_600_000);
      await db.update(imagePromptAttemptsTable).set({
        // Ended, so it holds no in-progress place; the sample reads only the two times.
        error: "test sample", createdAt: created, memberDeliveredAt: new Date(created.getTime() + ms),
        ...(opts.viaFallback
          ? { actualImageEngineId: "nano-banana-2-1-edit", engineFallback: { state: "switched", routedEngineId: engine, fallbackEngineId: "nano-banana-2-1-edit", reason: "t", at: created.toISOString() } as never }
          : { actualImageEngineId: engine }),
      }).where(eq(imagePromptAttemptsTable.id, attemptId));
      ids.push(attemptId);
    }
    return { factId, ids };
  }

  it("delivery writes the delivery time once; a failed or returned picture never has one", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    assert.equal((await attempt(attemptId)).memberDeliveredAt, null, "not before delivery");
    await draw(attemptId);
    const first = (await attempt(attemptId)).memberDeliveredAt;
    assert.ok(first instanceof Date, "written at delivery");
    await draw(attemptId);
    assert.equal((await attempt(attemptId)).memberDeliveredAt!.getTime(), first.getTime(), "a second collection never moves it");

    const { attemptId: failed } = await requestMemberPicture(await command(userId, factId));
    await prompt(failed);
    await draw(failed, () => "refuse");
    assert.equal((await attempt(failed)).memberDeliveredAt, null, "a failure is never a sample");
  });

  it("an engine's typical time is the median and 90th percentile of its last 50 member deliveries; none under 10; a fallback counts for the engine it was routed to", async () => {
    const engine = `test-engine-${RUN}`;
    clearPacingCache();
    await samples(engine, Array.from({ length: 9 }, () => 30_000), { hoursAgo: 3 });
    assert.equal(await currentEnginePacing(engine), null, "nine samples: nothing is claimed");
    clearPacingCache();
    await samples(engine, [90_000], { viaFallback: true, hoursAgo: 3 });
    const ten = await currentEnginePacing(engine);
    assert.deepEqual(ten, { medianMs: 30_000, p90Ms: 30_000 }, "the tenth sample, a fallback routed here, makes ten");
    clearPacingCache();
    // 50 newer, slower samples push every older one out of the window.
    await samples(engine, Array.from({ length: 50 }, (_, i) => 40_000 + i * 1000));
    const p = await currentEnginePacing(engine);
    assert.deepEqual(p, { medianMs: 64_000, p90Ms: 84_000 });
    assert.deepEqual(pacingFromSamples([1, 2, 3]), null);
  });

  it("a picture keeps the pacing it was created with: later deliveries and deleted samples never change it", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    clearPacingCache();
    const { factId: sampleFact } = await samples(ENGINE, Array.from({ length: 12 }, () => 20_000));
    clearPacingCache();
    const expected = await currentEnginePacing(ENGINE);
    assert.ok(expected, "the engine is measured");
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    const read = async () => (await request(app(userId)).get(`/api/member-pictures/${attemptId}`)).body.picture;
    assert.deepEqual((await read()).pacing, expected, "stored at creation and carried in the state");

    clearPacingCache();
    await samples(ENGINE, Array.from({ length: 50 }, () => 200_000));
    assert.deepEqual((await read()).pacing, expected, "fifty slower deliveries since: unchanged");
    await db.delete(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.factId, sampleFact));
    assert.deepEqual((await read()).pacing, expected, "its samples' fact deleted: unchanged");
    await prompt(attemptId);
    await draw(attemptId, (e) => (e === GPT ? "refuse" : "picture"));
    assert.deepEqual((await attempt(attemptId)).memberPacing, expected, "a fallback never rewrites it");
  });

  it("the AI Image page's typical time is the measured time of the engine that look routes to, drawn from a photo; none when unmeasured, unknown or signed out (plan PLAN_OVERHYPE_GUIDANCE.md)", async () => {
    const { lookStylesTable } = await import("@workspace/db/schema");
    const LOOK = `test-guidance-look-${RUN}`;
    // Open to everyone: this test is about timing, not the members-only rule (Phase 17 plan 3, L1).
    await db.insert(lookStylesTable).values({ id: LOOK, label: "Guidance look", promptSuffix: "Rendered as a watercolour.", promptSuffixReference: "Repainted as a watercolour.", isActive: true, membersOnly: false });
    try {
      const userId = await newMember(0);
      const typical = async (look?: string) => {
        clearPacingCache();
        const res = await request(app(userId)).get(`/api/member-pictures/typical-time${look === undefined ? "" : `?look=${encodeURIComponent(look)}`}`);
        assert.equal(res.status, 200);
        return res.body.pacing;
      };
      // Fifty newest deliveries on each image-to-image engine, at different speeds, so the two figures differ.
      await samples("gpt-image-2-6-edit", Array.from({ length: 50 }, () => 11_000), { hoursAgo: 0.01 });
      await samples("nano-banana-2-1-edit", Array.from({ length: 50 }, () => 7_000), { hoursAgo: 0.01 });
      clearPacingCache();
      assert.deepEqual(await typical(), await currentEnginePacing("gpt-image-2-6-edit"), "no look: the photoreal photo engine");
      assert.deepEqual(await typical("none"), await currentEnginePacing("gpt-image-2-6-edit"), "the catalogue's no-style row: the same");
      clearPacingCache();
      assert.deepEqual(await typical(LOOK), await currentEnginePacing("nano-banana-2-1-edit"), "a styled look: the styled photo engine");
      assert.notDeepEqual(await typical(LOOK), await typical(), "each look reads its own engine's measurement");
      assert.equal(await typical(`no-such-look-${RUN}`), null, "an unknown look: nothing is claimed");
      await db.update(lookStylesTable).set({ isActive: false }).where(eq(lookStylesTable.id, LOOK));
      assert.equal(await typical(LOOK), null, "an inactive look: nothing is claimed");
      assert.equal((await request(buildTestApp({ kind: "unauthenticated" }, memberPicturesRouter)).get("/api/member-pictures/typical-time")).status, 401);

      // The figure quoted before drawing is the one a picture made with the same choices stores: the two cannot drift apart.
      await db.update(lookStylesTable).set({ isActive: true }).where(eq(lookStylesTable.id, LOOK));
      const maker = await newMember(2);
      const { factId } = await liveFact();
      for (const look of [undefined, LOOK]) {
        const quoted = await typical(look);
        const { attemptId } = await requestMemberPicture(await command(maker, factId, { lookStyleId: look ?? null }));
        assert.deepEqual((await attempt(attemptId)).memberPacing, quoted, `the ${look ?? "no-style"} picture stores the time the page quoted`);
      }
    } finally {
      await db.delete(lookStylesTable).where(eq(lookStylesTable.id, LOOK));
    }
  });

  it("the state carries the server's time and the figure: a pet for a member's own pet and for a friend's pet", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact();
    __setTier3ForTest(async () => ({ ...PERSON, subjectKind: "animal", hasUsableHumanFace: false, suggestedRenderMode: "nonhuman_subject_i2i" }) as never);
    const { attemptId } = await requestMemberPicture(await command(userId, factId, { subject: { kind: "pet", name: "Mango", pronouns: null } }));
    const state = (await request(app(userId)).get(`/api/member-pictures/${attemptId}`)).body.picture;
    assert.equal(state.figure, "pet");
    assert.ok(Math.abs(Date.parse(state.serverNow) - Date.now()) < 60_000, "the server's own clock");
    // A friend's pet is stored as "someone": the figure follows how it is drawn, not that label.
    await db.update(imagePromptAttemptsTable).set({ memberSubject: { kind: "someone", name: "Rex", pronouns: null } }).where(eq(imagePromptAttemptsTable.id, attemptId));
    assert.equal((await request(app(userId)).get(`/api/member-pictures/${attemptId}`)).body.picture.figure, "pet");
  });

  it("a picture's ordinal is its zero-based place among the member's spends since the show began: stable on retry, after deletion, and blind to older pictures", async () => {
    const userId = await newMember(4);
    const { factId } = await liveFact();
    const made: number[] = [];
    const cmds: MemberPictureCommand[] = [];
    for (let i = 0; i < 3; i++) {
      const cmd = await command(userId, factId);
      cmds.push(cmd);
      const { attemptId } = await requestMemberPicture(cmd);
      made.push(attemptId);
      await db.update(imagePromptAttemptsTable).set({ error: "test" }).where(eq(imagePromptAttemptsTable.id, attemptId));
    }
    const ord = async () => showOrdinals(userId, made);
    assert.deepEqual([...(await ord()).entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]), [0, 1, 2]);
    await requestMemberPicture(cmds[1]!);
    assert.equal((await ord()).get(made[1]!), 1, "a retried command keeps its place");
    await db.delete(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, made[0]!));
    assert.equal((await ord()).get(made[2]!), 2, "an earlier picture deleted: later places unchanged");
    // A picture spent before the show began deals no card, and takes no place.
    const [first] = await db.select({ at: creditLedgerTable.createdAt }).from(creditLedgerTable).where(eq(creditLedgerTable.ref, `picture:${made[0]}`));
    const after = await showOrdinals(userId, made, new Date(first!.at.getTime() + 1));
    assert.ok(SHOW_EPOCH.getTime() < Date.now(), "the real epoch is already past");
    assert.equal(after.get(made[0]!), undefined);
    assert.deepEqual([after.get(made[1]!), after.get(made[2]!)], [0, 1]);
    const state = (await request(app(userId)).get(`/api/member-pictures/${made[2]}`)).body.picture;
    assert.equal(typeof state.showOrdinal, "number", "carried in the state");
  });
});

describe("Launch Phase 11: what funded a member's picture is decided at admission", () => {
  const promptJobContext = async (attemptId: number) => {
    const [job] = await db.select({ costContext: asyncJobsTable.costContext }).from(asyncJobsTable)
      .where(and(eq(asyncJobsTable.queue, "image_prompt_generation"), sql`${asyncJobsTable.payload}->>'attemptId' = ${String(attemptId)}`));
    return job!.costContext as { kind?: string; initiator?: string; funding?: string };
  };

  it("a picture drawn on the free credit is unpaid, the next drawn on a pack's credit is paid, both the member's picture", async () => {
    const userId = await newMember(1);
    const { factId } = await liveFact(["{NAME} one.", "{NAME} two."]);
    const free = await requestMemberPicture(await command(userId, factId));
    // A bought lot after the free one: lots are drawn oldest first.
    await db.insert(creditLedgerTable).values({ userId, kind: "pack_grant", credits: 1, ref: `pi_t11_${randomUUID()}` });
    const bought = await requestMemberPicture(await command(userId, factId));
    assert.deepEqual(await promptJobContext(free.attemptId), { kind: "member_picture", initiator: "member", funding: "unpaid" });
    assert.deepEqual(await promptJobContext(bought.attemptId), { kind: "member_picture", initiator: "member", funding: "paid" });
  });

  it("an admin-granted credit is unpaid: nobody bought it", async () => {
    const userId = await newMember(2);
    const { factId } = await liveFact();
    // Spend the free credit first, so the next draws the admin grant.
    await requestMemberPicture(await command(userId, factId));
    const granted = await requestMemberPicture(await command(userId, factId));
    assert.equal((await promptJobContext(granted.attemptId)).funding, "unpaid");
  });
});
describe("One builder, increment 7: one look at a finished picture, for its caption (plan PLAN_ONE_BUILDER.md)", () => {
  const FOUND = [{ kind: "star_head", box_2d: [60, 200, 260, 500] }, { kind: "head", box_2d: [100, 700, 200, 800] }, { kind: "bubble", box_2d: [300, 50, 500, 400] }];
  const KEPT = [{ kind: "star", x: 0.2, y: 0.06, w: 0.3, h: 0.2 }, { kind: "head", x: 0.7, y: 0.1, w: 0.1, h: 0.1 }, { kind: "bubble", x: 0.05, y: 0.3, w: 0.35, h: 0.2 }];
  let asked: string[] = [];
  /** The model's look, answering `raw`; `before` runs as it is sent. */
  const looking = (raw: string, before: () => Promise<void> = async () => {}) => {
    asked = [];
    __setUtilityLLMClientForTest({ chat: { completions: { create: async (body: unknown) => {
      asked.push(JSON.stringify(body));
      await before();
      return { choices: [{ message: { content: raw } }], usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050 } };
    } } } } as never);
  };
  afterEach(() => __setUtilityLLMClientForTest(null));

  async function admitted() {
    const userId = await newMember(1);
    const { factId } = await liveFact(["{NAME} stares down a hurricane."]);
    const { attemptId } = await requestMemberPicture(await command(userId, factId));
    await prompt(attemptId);
    return { userId, attemptId };
  }
  /** The two draws below differ only in what the look did: either way it is one delivery and one Hypium. */
  async function arrives(attemptId: number, userId: string, boxes: unknown, looks: number) {
    await assertSettled(attemptId, "delivered");
    assert.equal(await creditBalance(userId), 0);
    assert.equal(asked.length, looks, "looks sent");
    const [pic] = await delivered(attemptId);
    if (boxes === null) assert.equal(pic!.boxes, null);
    else {
      const round = (v: unknown): unknown => JSON.parse(JSON.stringify(v), (_k, x) => (typeof x === "number" ? Math.round(x * 1000) / 1000 : x));
      assert.deepEqual(round(pic!.boxes), boxes);
    }
  }
  const costRows = (attemptId: number) => db.select().from(userGenerationCostsTable).where(eq(userGenerationCostsTable.jobReferenceId, `look:${attemptId}`));

  it("keeps positions and kinds, is told the scene with THE STAR in it and never a name, and is one row of the member's costs", async () => {
    const { userId, attemptId } = await admitted();
    looking(JSON.stringify({ items: FOUND }));
    assert.equal((await draw(attemptId)).out.ok, true);
    await arrives(attemptId, userId, KEPT, 1);
    assert.match(asked[0]!, /THE STAR stares? down a hurricane/);
    assert.doesNotMatch(asked[0]!, /Jordan|Tester|\{NAME\}/, "no name, and no token left");
    assert.equal((await costRows(attemptId)).length, 1);
    assert.ok((await attempt(attemptId)).memberLookClaimedAt);
  });

  it("nothing found is an empty list; an answer that cannot be right keeps nothing, and is still paid for", async () => {
    const none = await admitted();
    looking(JSON.stringify({ items: [] }));
    await draw(none.attemptId);
    await arrives(none.attemptId, none.userId, [], 1);
    const odd = await admitted();
    looking("a hurricane");
    await draw(odd.attemptId);
    await arrives(odd.attemptId, odd.userId, null, 1);
    assert.equal((await costRows(odd.attemptId)).length, 1);

    const said = (items: unknown[]) => readBoxes(JSON.stringify({ items }));
    const star = FOUND[0]!;
    assert.equal(said(FOUND)!.length, 3);
    for (const [why, items] of [
      ["two stars", [star, star]], ["past the edge", [{ ...star, box_2d: [0, 0, 1200, 500] }]], ["below zero", [{ ...star, box_2d: [-1, 0, 200, 500] }]],
      ["no area", [{ ...star, box_2d: [100, 100, 100, 500] }]], ["back to front", [{ ...star, box_2d: [300, 100, 200, 500] }]],
      ["three numbers", [{ ...star, box_2d: [0, 0, 5] }]], ["a kind nobody asked for", [{ ...star, kind: "hat" }]],
      ["a crowd past the limit", Array(MAX_BOXES + 1).fill(FOUND[1])],
    ] as const) assert.equal(said([...items]), null, why);
  });

  it("the member's spending stop met by the look ends neither the job nor the picture, and records no look", async () => {
    const { userId, attemptId } = await admitted();
    looking(JSON.stringify({ items: FOUND }), async () => {
      await db.update(usersTable).set({ monthlyGenerationLimitOverrideUsd: "0" }).where(eq(usersTable.id, userId));
      await refuseIfPaused(); // as the seam under the real client does
    });
    // The queue reads this same witness, and puts back to wait a job that met a pause.
    const watched = await watchForPause(() => draw(attemptId));
    assert.equal(watched.outcome.status === "fulfilled" && watched.outcome.value.out.ok, true);
    assert.equal(watched.metPause, false);
    await arrives(attemptId, userId, null, 1);
    assert.equal((await costRows(attemptId)).length, 0);
  });

  it("a look already claimed by a run that was lost is never sent again; one lost before its claim still looks", async () => {
    const lost = await admitted();
    looking(JSON.stringify({ items: FOUND }));
    await db.update(imagePromptAttemptsTable).set({ memberLookClaimedAt: new Date() }).where(eq(imagePromptAttemptsTable.id, lost.attemptId));
    await draw(lost.attemptId);
    await arrives(lost.attemptId, lost.userId, null, 0);

    const { userId, attemptId } = await admitted();
    looking(JSON.stringify({ items: FOUND }));
    const real = ObjectStorageService.prototype.uploadObjectBuffer;
    ObjectStorageService.prototype.uploadObjectBuffer = async () => { throw new Error("the store is down"); };
    let failed: Awaited<ReturnType<typeof draw>>;
    try { failed = await draw(attemptId); } finally { ObjectStorageService.prototype.uploadObjectBuffer = real; }
    assert.equal(failed.out.ok, false);
    assert.notEqual((failed.out as { retryable?: boolean }).retryable, false, "the queue runs it again");
    const { out } = await draw(attemptId);
    assert.equal(out.ok, true, JSON.stringify(out));
    await arrives(attemptId, userId, null, 1);
  });

  it("no look where too little time is left to deliver: near the picture's own deadline, or the job's limit", async () => {
    const old = await admitted();
    looking(JSON.stringify({ items: FOUND }));
    await db.update(imagePromptAttemptsTable).set({ createdAt: new Date(Date.now() - PICTURE_DEADLINE_MS + 25_000) }).where(eq(imagePromptAttemptsTable.id, old.attemptId));
    await draw(old.attemptId);
    await arrives(old.attemptId, old.userId, null, 0);
  });

  it("a run that has lost its job stops at the look's claim, and delivers nothing", async () => {
    const { attemptId } = await admitted();
    looking(JSON.stringify({ items: FOUND }));
    const row = await attempt(attemptId);
    const { lookAtPicture } = await import("../lib/memberPictures/look.js");
    const gone = new JobInvocation(2_000_000_000, "image_generation", randomUUID());
    await assert.rejects(runAsInvocation(gone, () => lookAtPicture(row, { bytes: png, mimeType: "image/png" })), JobOwnershipLostError);
    assert.equal(asked.length, 0);
    // The same run with too little of its limit left never gets as far as the claim.
    const short = new JobInvocation(2_000_000_000, "image_generation", randomUUID(), Date.now() + 25_000);
    assert.equal(await runAsInvocation(short, () => lookAtPicture(row, { bytes: png, mimeType: "image/png" })), null);
  });
});
});
