/**
 * A fact's wording locks at triage (plan docs/plans/PLAN_THREE_GAGS.md,
 * increment 3, Testing Plan item 13; David 2026-11-14, Q5 and Q6):
 *
 *   - at triage an admin edit changes the wording, is validated, recomputes
 *     the duplicate match and is recorded with the wording as submitted;
 *   - after acceptance the edit is refused, and the database refuses any
 *     change to the fact's text;
 *   - a triage edit racing acceptance, in both completion orders, locks the
 *     edited wording or refuses the edit, never the stale wording;
 *   - a submission past triage whose wording needs replacing is rejected
 *     (Withdraw was folded into Reject on every step, PLAN_FACT_LIFECYCLE_
 *     REBUILD.md item 13): it leaves the queue and the submitter's pending
 *     count, and its fact can never go live.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, factsTable, usersTable } from "@workspace/db";
import { activityFeedTable, asyncJobsTable, pendingReviewsTable } from "@workspace/db/schema";
import { UNRESOLVED_SUBMISSION_STAGE_VALUES } from "@workspace/api-zod";

import reviewsRouter from "../routes/reviews.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { findPendingReviewWithText } from "../routes/ai.js";
import { latestReading, runReadingJob } from "../lib/readingJobs.js";

const RUN = randomUUID().slice(0, 8);
let adminId = "";
let submitterId = "";
let app: ReturnType<typeof buildTestApp>;
const reviewIds: number[] = [];
/**
 * One stub for the whole file, keyed by review: the describes run
 * concurrently, so a test never swaps the shared stub; it counts calls for its
 * own review, or holds its own review's check.
 */
const callsFor = new Map<number, number>();
const holdFor = new Map<number, Promise<void>>();

async function triageReview(text = `{NAME} submitted wording ${RUN} ${randomUUID().slice(0, 6)}.`): Promise<number> {
  const [row] = await db.insert(pendingReviewsTable).values({
    submittedText: text, submittedById: submitterId, status: "pending", workflowStage: "triage",
  }).returning({ id: pendingReviewsTable.id });
  reviewIds.push(row!.id);
  return row!.id;
}
const reviewRow = async (id: number) => (await db.select().from(pendingReviewsTable).where(eq(pendingReviewsTable.id, id)))[0]!;
const url = (id: number, rest: string) => `/api/admin/reviews/${id}/${rest}`;
const accept = (id: number) => request(app).post(url(id, "provisional-approve")).send({});

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("reviewWording", () => {
before(async () => {
  adminId = `t-wording-admin-${RUN}`;
  submitterId = `t-wording-user-${RUN}`;
  await db.insert(usersTable).values([
    { id: adminId, email: `${adminId}@test.local`, isAdmin: true, membershipTier: "legendary" },
    { id: submitterId, email: `${submitterId}@test.local`, isAdmin: false, membershipTier: "registered" },
  ]);
  app = buildTestApp({ kind: "authenticated", userId: adminId }, reviewsRouter);
  // The app's own detector: the runner shares one process between test files.
  app.locals["duplicateDetector"] = async (_text: string, opts: { excludeReviewId?: number }) => {
    const id = opts.excludeReviewId ?? -1;
    callsFor.set(id, (callsFor.get(id) ?? 0) + 1);
    await holdFor.get(id);
    return { outcome: "distinct" as const, confidence: 42 };
  };
});

after(async () => {
  const reviews = reviewIds.length ? await db.select({ stagingFactId: pendingReviewsTable.stagingFactId }).from(pendingReviewsTable).where(inArray(pendingReviewsTable.id, reviewIds)) : [];
  const factIds = reviews.map((r) => r.stagingFactId).filter((x): x is number => x != null);
  if (reviewIds.length) await db.delete(pendingReviewsTable).where(inArray(pendingReviewsTable.id, reviewIds));
  if (factIds.length) {
    await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.externalId, factIds.map(String)));
    await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  }
  // Acceptance and Reject write the submitter's activity feed.
  await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, [adminId, submitterId]));
  await db.delete(usersTable).where(inArray(usersTable.id, [adminId, submitterId]));
});

describe("the wording at triage", () => {
  it("an admin edit changes the wording, recomputes the duplicate match and records the wording as submitted", async () => {
    const id = await triageReview("{NAME} can count to infinity twice, the first time slowly.");
    const res = await request(app).post(url(id, "wording")).send({ text: "{NAME} counted to infinity. Twice." });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(callsFor.get(id), 1, "the duplicate match is recomputed for the new wording, excluding this review");
    const row = await reviewRow(id);
    assert.equal(row.submittedText, "{NAME} counted to infinity. Twice.");
    assert.equal(row.submittedTextOriginal, "{NAME} can count to infinity twice, the first time slowly.");
    assert.equal(row.wordingEditedBy, adminId);
    assert.ok(row.wordingEditedAt);
    assert.equal(row.matchingSimilarity, 42);

    await request(app).post(url(id, "wording")).send({ text: "{NAME} counted to infinity, twice over." });
    assert.equal((await reviewRow(id)).submittedTextOriginal, "{NAME} can count to infinity twice, the first time slowly.", "the wording as submitted is kept from the first edit");
  });

  it("validates like a submission: too short or a bad token is refused and nothing changes", async () => {
    const id = await triageReview();
    const original = (await reviewRow(id)).submittedText;
    for (const text of ["short", "{NAME} meets {BOGUS_TOKEN} at the shop."]) {
      const res = await request(app).post(url(id, "wording")).send({ text });
      assert.equal(res.status, 422, JSON.stringify(res.body));
      assert.equal(res.body.code, "WORDING_INVALID");
    }
    assert.equal((await reviewRow(id)).submittedText, original);
  });
});

describe("the duplicate check for an edited wording", () => {
  it("never matches the edited submission itself, and still matches another pending submission", async () => {
    const wording = `{NAME} matches itself ${RUN} ${randomUUID().slice(0, 6)}.`;
    const edited = await triageReview(wording);
    const normalized = wording.toUpperCase().trim().toLowerCase();
    assert.equal((await findPendingReviewWithText(normalized))?.id, edited, "without the exclusion the edited review is its own match");
    assert.equal(await findPendingReviewWithText(normalized, edited), null, "a case-only edit is not a duplicate of itself");
    const other = await triageReview(wording);
    assert.equal((await findPendingReviewWithText(normalized, edited))?.id, other, "another pending submission with the same wording still counts");
  });

  it("the route passes the edited review to the duplicate check", async () => {
    const id = await triageReview();
    await request(app).post(url(id, "wording")).send({ text: `{NAME} a different wording ${RUN}.` });
    assert.equal(callsFor.get(id), 1, "the check excludes the edited review");
  });
});

describe("the wording locks on acceptance", () => {
  it("after acceptance the edit is refused, the fact carries the edited wording, and the database refuses a change", async () => {
    const id = await triageReview();
    await request(app).post(url(id, "wording")).send({ text: `{NAME} wording edited at triage ${RUN}.` });
    const accepted = await accept(id);
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    const row = await reviewRow(id);
    const [fact] = await db.select().from(factsTable).where(eq(factsTable.id, row.stagingFactId!));
    assert.equal(fact!.text, `{NAME} wording edited at triage ${RUN}.`);

    const refused = await request(app).post(url(id, "wording")).send({ text: "{NAME} a later edit to the wording." });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "WORDING_LOCKED");
    assert.match(refused.body.error, /Reject the submission/, "the locked-wording refusal points at Reject, not the removed Withdraw");
    await assert.rejects(db.update(factsTable).set({ text: "{NAME} edited around the route." }).where(eq(factsTable.id, fact!.id)));
  });

  it("an edit racing acceptance either lands before it or is refused, never leaving the stale wording", async () => {
    // The edit's duplicate check is held while acceptance runs: the edit is then refused.
    const lateEdit = await triageReview();
    const original = (await reviewRow(lateEdit)).submittedText;
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    holdFor.set(lateEdit, held);
    const editing = request(app).post(url(lateEdit, "wording")).send({ text: "{NAME} a racing edit that comes too late." }).then((r) => r);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await accept(lateEdit)).status, 200);
    release();
    const edited = await editing;
    assert.equal(edited.status, 409, JSON.stringify(edited.body));
    assert.equal(edited.body.code, "WORDING_LOCKED");
    const row = await reviewRow(lateEdit);
    const [fact] = await db.select().from(factsTable).where(eq(factsTable.id, row.stagingFactId!));
    assert.equal(fact!.text, original, "the fact holds the wording acceptance read");
    assert.equal(row.submittedText, original);

    // The other order: the edit completes first, and acceptance locks the edited wording.
    const earlyEdit = await triageReview();
    assert.equal((await request(app).post(url(earlyEdit, "wording")).send({ text: `{NAME} an edit that lands first ${RUN}.` })).status, 200);
    assert.equal((await accept(earlyEdit)).status, 200);
    const early = await reviewRow(earlyEdit);
    const [earlyFact] = await db.select().from(factsTable).where(eq(factsTable.id, early.stagingFactId!));
    assert.equal(earlyFact!.text, `{NAME} an edit that lands first ${RUN}.`);
  });
});

describe("Reject past triage: the wording needs replacing", () => {
  it("ends the submission for good: off the queue and the pending count, never live", async () => {
    const id = await triageReview();
    assert.equal((await accept(id)).status, 200);
    const unresolved = async () => (await db.select().from(pendingReviewsTable).where(eq(pendingReviewsTable.submittedById, submitterId)))
      .filter((r) => (UNRESOLVED_SUBMISSION_STAGE_VALUES as readonly string[]).includes(r.workflowStage)).length;
    const pendingBefore = await unresolved();

    const res = await request(app).post(url(id, "reject")).send({ rejectionReason: "lame", adminNote: "The joke reads backwards." });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = await reviewRow(id);
    assert.equal(row.status, "rejected");
    assert.equal(row.workflowStage, "rejected");
    assert.equal(row.reviewedById, adminId);
    assert.equal(await unresolved(), pendingBefore - 1, "the submitter's pending count drops");

    // Never live: its staging fact is purged with the rejection (PLAN_RENDER_HISTORY.md D7).
    assert.equal(row.stagingFactId, null);

    const again = await request(app).post(url(id, "reject")).send({ rejectionReason: "lame" });
    assert.equal(again.status, 409);
    assert.equal((await request(app).post(url(id, "approve-for-production")).send({})).status >= 400, true, "a resolved review cannot be approved");
  });

  it("stays final when the reading finishes after it: the late run makes no paid call and moves nothing", async () => {
    const id = await triageReview();
    assert.equal((await accept(id)).status, 200);
    const factId = (await reviewRow(id)).stagingFactId!;
    const run = await latestReading(factId);
    assert.equal((await request(app).post(url(id, "reject")).send({ rejectionReason: "lame" })).status, 200);
    // The purge took the staging fact and its reading run with it (D7): the
    // late job finds nothing to run and calls nothing.
    let calls = 0;
    await runReadingJob({ readingId: run!.id }, { read: async () => { calls++; throw new Error("must not be called"); } });
    assert.equal(calls, 0, "no paid call for a closed review");
    assert.equal(await latestReading(factId), null, "the reading went with the purged fact");
    const row = await reviewRow(id);
    assert.equal(row.workflowStage, "rejected");
    assert.equal(row.status, "rejected");
  });

  it("a stale acceptance re-check refuses a review rejected since its first read", async () => {
    // Acceptance reads the review, then locks it. A rejection landing between
    // the two leaves the locked row resolved, and acceptance answers 409
    // (REVIEW_MOVED) rather than writing reading over it.
    const id = await triageReview();
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let lockHolder!: Promise<unknown>;
    const lockTaken = new Promise<void>((taken) => {
      lockHolder = db.transaction(async (tx) => {
        await tx.select().from(pendingReviewsTable).where(eq(pendingReviewsTable.id, id)).for("update");
        taken();
        await held;
        await tx.update(pendingReviewsTable).set({ status: "rejected", workflowStage: "rejected", reason: "lame", reviewedById: adminId }).where(eq(pendingReviewsTable.id, id));
      });
    });
    await lockTaken;
    const retry = accept(id).then((r) => r);
    await new Promise((r) => setTimeout(r, 100));
    release();
    await lockHolder;
    const res = await retry;
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, "REVIEW_MOVED");
    const row = await reviewRow(id);
    assert.equal(row.workflowStage, "rejected");
    assert.equal(row.status, "rejected");
  });

  it("the Withdraw route is gone", async () => {
    const id = await triageReview();
    assert.equal((await request(app).post(url(id, "withdraw")).send({})).status, 404);
    assert.equal((await reviewRow(id)).status, "pending");
  });
});
});
