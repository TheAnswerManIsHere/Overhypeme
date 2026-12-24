/**
 * Batch render approval and batch publishing (launch Phase 13, increment 2;
 * plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Batch render approval* and
 * *Batch publishing*):
 *  - renders from two facts are approved together through the single-render
 *    path, and neither fact becomes live;
 *  - a render made stale by an edit or overtaken by another approval is
 *    refused, with its reason, while the rest of the batch still runs;
 *  - more than 50 renders, or more than 25 facts, are refused outright;
 *  - each fact is published exactly as by the single route;
 *  - a fact changed after it was selected is refused, not published;
 *  - a partial batch reports each fact.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";
import { db, factsTable, usersTable, factGagsTable, factGagExamplesTable } from "@workspace/db";
import { activityFeedTable, imagePromptAttemptsTable, pendingReviewsTable } from "@workspace/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment, type VisualPromptStrategyOverride } from "@workspace/api-zod";

import gagsRouter from "../routes/gags.js";
import reviewsRouter from "../routes/reviews.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { giveExampleSet, giveReviewedDescription, insertExampleRender } from "./helpers/gagExampleSets.js";
import { __setDescriptionDrafterForTest } from "../lib/gags/descriptions.js";

const RUN = randomUUID().slice(0, 8);
const scene = (text: string): VisualPromptStrategyOverride => withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text });

process.env.RESEND_API_KEY = process.env.RESEND_API_KEY ?? "re_test_dummy";

let adminId = "";
let gags: ReturnType<typeof buildTestApp>;
let reviews: ReturnType<typeof buildTestApp>;
const factIds: number[] = [];

/** A submission at Test Renders: an inactive fact, one draft gag of `content`, its review open. */
async function atTestRenders(content: VisualPromptStrategyOverride, hashtags: string[] = ["strength"]): Promise<{ factId: number; gagId: number; reviewId: number }> {
  const [f] = await db.insert(factsTable).values({ text: `{NAME} batch ${RUN} ${randomUUID().slice(0, 6)}`, isActive: false, enrichment: buildPlaceholderFactEnrichment() as never }).returning({ id: factsTable.id });
  factIds.push(f!.id);
  const [g] = await db.insert(factGagsTable).values({ factId: f!.id, slot: 1, pendingContent: content as never }).returning({ id: factGagsTable.id });
  const [r] = await db.insert(pendingReviewsTable).values({
    submittedText: "submission", submittedById: adminId, status: "pending", workflowStage: "test_renders",
    stagingFactId: f!.id, enrichment: buildPlaceholderFactEnrichment() as never, enrichmentStatus: "ok", hashtags,
  }).returning({ id: pendingReviewsTable.id });
  return { factId: f!.id, gagId: g!.id, reviewId: r!.id };
}

const pickOf = async (gagId: number) =>
  (await db.select({ attemptId: factGagExamplesTable.attemptId }).from(factGagExamplesTable)
    .where(and(eq(factGagExamplesTable.gagId, gagId), eq(factGagExamplesTable.subjectKind, "male"), eq(factGagExamplesTable.stage, "pending"))))[0]?.attemptId ?? null;

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("reviewing descriptions in batches", () => {
  before(async () => {
    // A gag save starts the description drafter; no model is called here.
    __setDescriptionDrafterForTest(async () => "{NAME} does it.");
    adminId = `t-batch-${RUN}`;
    await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true, membershipTier: "legendary" });
    gags = buildTestApp({ kind: "authenticated", userId: adminId }, gagsRouter);
    reviews = buildTestApp({ kind: "authenticated", userId: adminId }, reviewsRouter);
  });

  after(async () => {
    __setDescriptionDrafterForTest(null);
    if (factIds.length) {
      await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
      await db.delete(pendingReviewsTable).where(inArray(pendingReviewsTable.stagingFactId, factIds));
      await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
      await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      await db.delete(factsTable).where(inArray(factsTable.id, factIds));
    }
    // Publishing notifies the submitter, who here is the admin.
    await db.delete(activityFeedTable).where(eq(activityFeedTable.userId, adminId));
    await db.delete(usersTable).where(eq(usersTable.id, adminId));
  });

  describe("batch render approval", () => {
    it("lists renders from two facts and approves them together through the single path, publishing nothing", async () => {
      const a = await atTestRenders(scene(`{NAME} lifts a bus ${RUN}.`));
      const b = await atTestRenders(scene(`{NAME} outruns a train ${RUN}.`));
      const ra = await insertExampleRender(a.factId, a.gagId, scene(`{NAME} lifts a bus ${RUN}.`), "male");
      const rb = await insertExampleRender(b.factId, b.gagId, scene(`{NAME} outruns a train ${RUN}.`), "male");

      const list = await request(gags).get("/api/admin/gags/renders-to-review");
      assert.equal(list.status, 200);
      const mine = (list.body.renders as Array<{ attemptId: number; pickAttemptId: number | null; reviewId: number; factId: number; gagId: number; kind: string; scene: string | null; factText: string }>)
        .filter((r) => r.attemptId === ra || r.attemptId === rb);
      assert.equal(mine.length, 2);
      assert.ok(mine.every((r) => r.kind === "male" && r.pickAttemptId === null && r.scene && r.factText));

      const res = await request(gags).post("/api/admin/gags/approve-batch")
        .send({ renders: mine.map(({ reviewId, factId, gagId, attemptId, pickAttemptId }) => ({ reviewId, factId, gagId, attemptId, pickAttemptId })) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.approved, 2);
      assert.equal(await pickOf(a.gagId), ra);
      assert.equal(await pickOf(b.gagId), rb);

      const facts = await db.select({ isActive: factsTable.isActive }).from(factsTable).where(inArray(factsTable.id, [a.factId, b.factId]));
      assert.ok(facts.every((f) => f.isActive === false), "approving examples never publishes a fact");
      const after = await request(gags).get("/api/admin/gags/renders-to-review");
      assert.ok(!(after.body.renders as Array<{ attemptId: number }>).some((r) => r.attemptId === ra || r.attemptId === rb), "an approved render leaves the list");
    });

    it("refuses a render overtaken by another approval, and one made stale by an edit, and still approves the rest", async () => {
      const content = scene(`{NAME} juggles planets ${RUN}.`);
      const over = await atTestRenders(content);
      const first = await insertExampleRender(over.factId, over.gagId, content, "male");
      const second = await insertExampleRender(over.factId, over.gagId, content, "male");
      // Someone approves `second` while the admin is looking at `first` with no pick.
      const direct = await request(gags).post(`/api/admin/facts/${over.factId}/gags/${over.gagId}/approve`).send({ attemptId: second, reviewId: over.reviewId });
      assert.equal(direct.status, 200, JSON.stringify(direct.body));

      const edited = await atTestRenders(scene(`{NAME} folds the sky ${RUN}.`));
      const stale = await insertExampleRender(edited.factId, edited.gagId, scene(`{NAME} folds the sky ${RUN}.`), "male");
      await request(gags).put(`/api/admin/facts/${edited.factId}/gags/${edited.gagId}`).send({ content: scene(`{NAME} folds the sea ${RUN}.`), reviewId: edited.reviewId });

      const fine = await atTestRenders(scene(`{NAME} hums thunder ${RUN}.`));
      const ok = await insertExampleRender(fine.factId, fine.gagId, scene(`{NAME} hums thunder ${RUN}.`), "male");

      const res = await request(gags).post("/api/admin/gags/approve-batch").send({ renders: [
        { reviewId: over.reviewId, factId: over.factId, gagId: over.gagId, attemptId: first, pickAttemptId: null },
        { reviewId: edited.reviewId, factId: edited.factId, gagId: edited.gagId, attemptId: stale, pickAttemptId: null },
        { reviewId: fine.reviewId, factId: fine.factId, gagId: fine.gagId, attemptId: ok, pickAttemptId: null },
      ] });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const byAttempt = new Map((res.body.results as Array<{ attemptId: number; outcome: string; code?: string }>).map((r) => [r.attemptId, r]));
      assert.equal(byAttempt.get(first)?.outcome, "refused");
      assert.equal(byAttempt.get(first)?.code, "PICK_CHANGED");
      assert.equal(byAttempt.get(stale)?.outcome, "refused");
      assert.equal(byAttempt.get(stale)?.code, "CONTENT_CHANGED");
      assert.equal(byAttempt.get(ok)?.outcome, "approved");
      assert.equal(await pickOf(over.gagId), second, "the other approval's pick is kept");
    });

    it("refuses more than 50 renders", async () => {
      const renders = Array.from({ length: 51 }, (_, i) => ({ reviewId: 1, factId: 1, gagId: 1, attemptId: i + 1, pickAttemptId: null }));
      const res = await request(gags).post("/api/admin/gags/approve-batch").send({ renders });
      assert.equal(res.status, 400);
    });
  });

  describe("batch publishing", () => {
    async function ready(text: string): Promise<{ factId: number; gagId: number; reviewId: number }> {
      const content = scene(text);
      const s = await atTestRenders(content);
      await giveExampleSet(s.factId, s.gagId, content, "pending");
      await giveReviewedDescription(s.gagId, content);
      return s;
    }

    it("publishes each selected fact exactly as the single route does, refuses one changed since, and reports each", async () => {
      const one = await ready(`{NAME} towers ${RUN}.`);
      const two = await ready(`{NAME} glows ${RUN}.`);
      const list = await request(reviews).get("/api/admin/reviews/ready-to-publish");
      assert.equal(list.status, 200, JSON.stringify(list.body));
      const listed = new Map((list.body.facts as Array<{ reviewId: number; revision: string; gags: unknown[] }>).map((f) => [f.reviewId, f]));
      assert.ok(listed.has(one.reviewId) && listed.has(two.reviewId));
      assert.equal(listed.get(one.reviewId)!.gags.length, 1);

      // `two` changes after selection: its hashtags are edited.
      await db.update(pendingReviewsTable).set({ hashtags: ["glow"] }).where(eq(pendingReviewsTable.id, two.reviewId));

      const res = await request(reviews).post("/api/admin/reviews/publish-batch").send({ facts: [
        { reviewId: one.reviewId, revision: listed.get(one.reviewId)!.revision },
        { reviewId: two.reviewId, revision: listed.get(two.reviewId)!.revision },
      ] });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.published, 1);
      assert.equal(res.body.refused, 1);
      const results = new Map((res.body.results as Array<{ reviewId: number; outcome: string; code?: string }>).map((r) => [r.reviewId, r]));
      assert.equal(results.get(one.reviewId)?.outcome, "published");
      assert.equal(results.get(two.reviewId)?.code, "CHANGED_SINCE_SELECTED");

      const [r1] = await db.select().from(pendingReviewsTable).where(eq(pendingReviewsTable.id, one.reviewId));
      assert.equal(r1!.status, "approved");
      assert.equal(r1!.workflowStage, "approved");
      const [f1] = await db.select({ isActive: factsTable.isActive }).from(factsTable).where(eq(factsTable.id, one.factId));
      assert.equal(f1!.isActive, true);
      const [r2] = await db.select().from(pendingReviewsTable).where(eq(pendingReviewsTable.id, two.reviewId));
      assert.equal(r2!.status, "pending", "a fact changed since selection is not published");
    });

    it("refuses a fact the single path would refuse, with the single path's reason", async () => {
      const notReady = await atTestRenders(scene(`{NAME} waits ${RUN}.`));
      // A revision taken while it was shaped as ready cannot exist, so the batch
      // reports the review as changed; one with no hashtags takes the single path's refusal.
      const noTags = await ready(`{NAME} hides ${RUN}.`);
      await db.update(pendingReviewsTable).set({ hashtags: [] }).where(eq(pendingReviewsTable.id, noTags.reviewId));
      const list = await request(reviews).get("/api/admin/reviews/ready-to-publish");
      const rev = (list.body.facts as Array<{ reviewId: number; revision: string }>).find((f) => f.reviewId === noTags.reviewId)!.revision;
      const res = await request(reviews).post("/api/admin/reviews/publish-batch").send({ facts: [
        { reviewId: noTags.reviewId, revision: rev },
        { reviewId: notReady.reviewId, revision: "0".repeat(64) },
      ] });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const results = new Map((res.body.results as Array<{ reviewId: number; outcome: string; code?: string }>).map((r) => [r.reviewId, r]));
      assert.equal(results.get(noTags.reviewId)?.code, "HASHTAGS_REQUIRED");
      assert.equal(results.get(notReady.reviewId)?.outcome, "refused");
    });

    it("refuses more than 25 facts", async () => {
      const facts = Array.from({ length: 26 }, (_, i) => ({ reviewId: i + 1, revision: "0".repeat(64) }));
      const res = await request(reviews).post("/api/admin/reviews/publish-batch").send({ facts });
      assert.equal(res.status, 400);
    });
  });
});
