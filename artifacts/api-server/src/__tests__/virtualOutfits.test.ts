/**
 * Virtual outfits come with Legendary (docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md, Issue #2281), against the real
 * command and routes with the photo check and the engine copy stood in. The browser half is the locked
 * `acceptance/virtualOutfits.spec.ts`; this file holds what it cannot reach:
 *
 *   - every (member kind × lot the spend draws) combination, decided the same way by the picture options and the command;
 *   - a refusal makes no AI call, and a member lacking a look and an outfit is told of one;
 *   - a race the early check cannot see is settled by the lot drawn;
 *   - a request already accepted is answered after membership ends;
 *   - whatever a prompt holds without an outfit, it holds with one, on both engines and for both kinds of photo.
 */
import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";

import { db, usersTable, creditLedgerTable, factsTable } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { imagePromptAttemptsTable, asyncJobsTable } from "@workspace/db/schema";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment } from "@workspace/api-zod";

import { requestMemberPicture, MemberPictureError, type MemberPictureCommand } from "../lib/memberPictures/command.js";
import { OUTFIT_REFUSED_MESSAGE } from "../lib/memberPictures/membersOnly.js";
import { compileDirect, type DirectCompileArgs } from "../lib/imagePrompt/compilers/nanoBanana2.js";
import { baselineRecipeFor } from "../lib/imagePrompt/recipe.js";
import { outfitInstruction } from "../lib/imagePrompt/outfitRule.js";
import { applyAdminAdjustment, creditBalance } from "../lib/credits/ledger.js";
import { __setTier3ForTest } from "../lib/sourceImageAnalysis/index.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { atOnceOnAccount } from "./helpers/lockWaiters.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { withCast } from "./helpers/gagCast.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import memberPicturesRouter from "../routes/memberPictures.js";

const RUN = randomUUID().slice(0, 8);
const OUTFIT = "prizefighter";
const userIds: string[] = [];
const factIds: number[] = [];
const photos = photoBackgrounds();
const PERSON = {
  subjectKind: "human_face", confidence: "high", hasUsableHumanFace: true, hasUsableSubject: true,
  subjectCount: 1, warnings: [], suggestedRenderMode: "human_identity_i2i", plainlyChild: false,
} as const;
let photoChecks = 0;

type Lot = "free" | "pack" | "admin" | "redo_paid" | "redo_unpaid";
type Tier = "registered" | "legendary";

/** A verified member whose oldest open lot is `lot` (the free Hy spent first when it is not), plus `extra` admin Hy. */
async function member(lot: Lot, tier: Tier = "registered", extra = 0): Promise<string> {
  const id = `t-vo-${RUN}-${userIds.length}`;
  userIds.push(id);
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, isAdmin: false, membershipTier: tier,
    displayName: "Jordan Tester", pronouns: "she/her", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  const ref = `t-${id}-${lot}`;
  if (lot !== "free") await applyAdminAdjustment({ userId: id, credits: -1, note: "test: spend the free Hy", requestId: `t-${id}-debit`, admin: { id: "t-admin", label: "test" } });
  if (lot === "pack") await db.insert(creditLedgerTable).values({ userId: id, kind: "pack_grant", credits: 1, ref: `pi_${ref}` });
  if (lot === "admin") await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 1, ref, note: "test", actorLabel: "test" });
  if (lot === "redo_paid" || lot === "redo_unpaid") {
    await db.insert(creditLedgerTable).values({
      userId: id, kind: "redo_grant", credits: 1, ref: `redo:${ref}`,
      redoImageId: 1, redoRequestId: `r-${randomUUID().slice(0, 8)}`, lotPaid: lot === "redo_paid",
    });
  }
  for (let i = 0; i < extra; i++) {
    await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 1, ref: `t-${id}-x${i}`, note: "test", actorLabel: "test" });
  }
  return id;
}

async function liveFact(): Promise<number> {
  const f = await insertLiveFact(
    { text: `{NAME} out-dresses a peacock ${RUN} ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} out-dresses a peacock, which leaves." }),
  );
  factIds.push(f.id);
  return f.id;
}

async function command(userId: string, factId: number, extra: Partial<MemberPictureCommand> = {}): Promise<MemberPictureCommand> {
  return {
    userId, requestId: `req-${randomUUID()}`, factId, gagId: null,
    uploadKey: extra.uploadKey ?? (await photos.seed(userId)), lookStyleId: null, outfitId: OUTFIT,
    subject: { kind: "me" }, aspectRatio: "portrait", ...extra,
  };
}
const attemptsOf = (userId: string) => db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.userId, userId));
const refusedForOutfit = (e: unknown) => e instanceof MemberPictureError && e.code === "outfit_members_only" && e.status === 403 && e.message === OUTFIT_REFUSED_MESSAGE;
const app = (userId: string) => buildTestApp({ kind: "authenticated", userId }, memberPicturesRouter);

describe("virtual outfits", () => {
  before(() => { photos.setUp(); process.env["FAL_AI_API_KEY"] ??= "test-fal-key"; });
  beforeEach(() => {
    photoChecks = 0;
    __setTier3ForTest(async () => { photoChecks++; return { ...PERSON } as never; });
    __setReferenceFalUploadForTest(async () => "https://example.test/member-reference.jpg");
  });
  afterEach(() => { __setTier3ForTest(null); __setReferenceFalUploadForTest(null); });
  after(async () => {
    if (factIds.length) {
      const attempts = await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      if (attempts.length) await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, attempts.map((a) => `image_prompt:attempt:${a.id}`)));
    }
    if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
    if (factIds.length) {
      await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
    }
    await photos.tearDown();
  });

  for (const tier of ["registered", "legendary"] as const) {
    for (const lot of ["free", "pack", "admin", "redo_paid", "redo_unpaid"] as const) {
      const admitted = tier === "legendary" || lot === "free";
      it(`${tier}, ${lot} Hy: the page is told, and the server ${admitted ? "makes it" : "refuses"}`, async () => {
        const userId = await member(lot, tier);
        const factId = await liveFact();
        const told = await request(app(userId)).get(`/api/facts/${factId}/picture-options`);
        assert.deepEqual(told.body.outfitAccess, { locked: !admitted, freePictureOpensOutfits: tier === "registered" && lot === "free" });
        assert.ok(told.body.outfits.length > 50, "everyone may look");

        const post = await request(app(userId)).post(`/api/facts/${factId}/member-pictures`).send({
          requestId: `req${randomUUID().replace(/-/g, "")}`, uploadKey: await photos.seed(userId),
          lookStyleId: null, outfitId: OUTFIT, subject: { kind: "me" }, aspectRatio: "portrait",
        });
        assert.equal(post.status, admitted ? 202 : 403, JSON.stringify(post.body));
        assert.equal(await creditBalance(userId), admitted ? 0 : 1);
        assert.equal((await attemptsOf(userId)).length, admitted ? 1 : 0);
        if (!admitted) {
          assert.equal(post.body.error, "outfit_members_only");
          assert.equal(post.body.memberMessage, OUTFIT_REFUSED_MESSAGE);
          assert.equal(photoChecks, 0, "refused before any AI call");
        }
      });
    }
  }

  it("a command that does not say whether the member may is refused, and one for a look and an outfit names the look", async () => {
    const userId = await member("pack");
    const factId = await liveFact();
    await assert.rejects(requestMemberPicture(await command(userId, factId)), refusedForOutfit);
    await assert.rejects(requestMemberPicture(await command(userId, factId, { lookStyleId: "anime" })),
      (e: unknown) => e instanceof MemberPictureError && e.code === "look_members_only");
    // Holding one is not holding the other.
    await assert.rejects(requestMemberPicture(await command(userId, factId, { lookStyleId: "anime", mayUseStyledLooks: true })), refusedForOutfit);
    assert.equal(await creditBalance(userId), 1);
  });

  it("two at once on one free and one ordinary Hy start one picture and keep the ordinary Hy", async () => {
    const userId = await member("free", "registered", 1);
    const factId = await liveFact();
    const uploadKey = await photos.seed(userId);
    const commands = [await command(userId, factId, { uploadKey }), await command(userId, factId, { uploadKey })];
    const results = await atOnceOnAccount(userId, () => commands.map((c) => requestMemberPicture(c)));
    const refused = results.filter((r) => r.status === "rejected");
    assert.equal(refused.length, 1);
    assert.ok(refusedForOutfit(refused[0]!.reason), String(refused[0]!.reason));
    assert.equal(await creditBalance(userId), 1);
    assert.equal((await attemptsOf(userId)).length, 1, "the refused one left nothing behind");
  });

  it("a request accepted before membership ended is answered with its picture, and a new one is refused", async () => {
    const userId = await member("pack", "legendary", 1);
    const factId = await liveFact();
    const cmd = await command(userId, factId, { mayWearOutfits: true });
    const first = await requestMemberPicture(cmd);
    const again = await requestMemberPicture({ ...cmd, mayWearOutfits: false });
    assert.deepEqual([again.created, again.attemptId], [false, first.attemptId]);
    await assert.rejects(requestMemberPicture(await command(userId, factId, { mayWearOutfits: false })), refusedForOutfit);
    assert.equal(await creditBalance(userId), 1, "charged once");
  });

  describe("a scene that can be drawn without an outfit can be drawn with one", () => {
    const base = (mode: "human_identity_i2i" | "nonhuman_subject_i2i", engine: string, scene: string): DirectCompileArgs => ({
      gag: { scene, bubbles: [] }, cast: [], subjectRenderMode: mode, stylePrompt: null, someone: true,
      renderControls: { negativeSpacePreference: "top" }, renderedSubject: { name: "Bartholomew", pronouns: "he/him" }, recipe: baselineRecipeFor(engine),
    });
    const sections = (c: ReturnType<typeof compileDirect>) => (c.promptBreakdown ?? []).map((s) => [s.id, s.status]);
    const of = (n: number) => "{NAME} waves. ".concat("a".repeat(n));
    for (const engine of ["gpt-image-2-6", "nano-banana-2-1"]) {
      for (const mode of ["human_identity_i2i", "nonhuman_subject_i2i"] as const) {
        it(`${engine}, ${mode}`, () => {
          const words = outfitInstruction("Bartholomew", mode === "human_identity_i2i" ? "person" : "pet", true);
          // The longest scene that is drawn without one: its optional part has just been dropped or cut to fit.
          let [fits, over] = [0, 12_000];
          while (over - fits > 1) {
            const mid = (fits + over) >> 1;
            if (compileDirect(base(mode, engine, of(mid))).diagnostics?.requiredBudgetOverflow) over = mid; else fits = mid;
          }
          for (let n = fits - 400; n <= fits; n += 20) {
            const plain = compileDirect(base(mode, engine, of(n)));
            const worn = compileDirect({ ...base(mode, engine, of(n)), outfit: { lettering: true } });
            assert.equal(worn.diagnostics?.requiredBudgetOverflow, undefined, `${n}: ${worn.prompt.length}`);
            assert.equal(worn.prompt.split(words).length, 2, "its wording is whole, once");
            assert.equal(worn.prompt.replace(` ${words}`, ""), plain.prompt, `${n}: and nothing else changed`);
            assert.deepEqual(sections(worn), sections(plain));
          }
          // One character more is too long either way: the room is the outfit's wording and nothing else.
          assert.ok(compileDirect(base(mode, engine, of(over))).diagnostics?.requiredBudgetOverflow);
          assert.equal(compileDirect({ ...base(mode, engine, of(over)), outfit: { lettering: true } }).diagnostics?.requiredBudgetOverflow?.overBy, 1);
        });
      }
    }
  });
});
