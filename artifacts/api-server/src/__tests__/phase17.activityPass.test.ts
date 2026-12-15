/**
 * The Activity feed's recurring pass (launch Phase 17, plan 1, increment 6c; plan
 * docs/plans/PLAN_PHASE17_UX_POLISH.md, *Increment 6* and Amendment 1, D; the Testing Plan's Activity bullets).
 * The families read from the permanent record after commit:
 *   - credits arrived and taken back, through the member statement's lines;
 *   - a removed Overhype's returned credit, from its own ledger line, naming the picture;
 *   - an Overhype finished (delivery) or failed with its credit returned (the settlement's return row);
 *   - "made from your fact" only for a delivery the settlement record says was public, by someone else;
 *   - no payment or rendering transaction writes an entry: nothing exists until the pass runs;
 *   - the pass run twice writes nothing new, and after an interrupted run the next completes what is missing;
 *   - each new entry is worded at read and found by its words through the feed's filter.
 * Membership's family is driven through the real webhook in issue1807.paymentPaths.test.ts.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import {
  activityFeedTable, activityPassStateTable, creditLedgerTable, factsTable, imagePromptAttemptsTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { eq, inArray, like, sql } from "drizzle-orm";

import activityRouter from "../routes/activity.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { recordSpan, runActivityPass, ACTIVITY_PASS_OVERLAP_MS } from "../lib/activityPass.js";
import { formatActivity } from "../lib/activityFormat.js";
import { deliverMemberPicture, returnUndeliveredPicture } from "../lib/memberPictures/settlement.js";
import { returnRemovedPictureCredit } from "../lib/credits/pictures.js";

const PREFIX = "t_p17pass_";
const factIds: number[] = [];
const attemptIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(activityRouter);
  return app;
}

async function member(): Promise<{ id: string; bearer: string; lot: number }> {
  const id = `${PREFIX}${randomUUID()}`;
  mine.push(id);
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Someone", pronouns: "they/them", membershipTier: "registered",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  const bearer = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
  const [g] = await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 5, ref: `admin_grant-${randomUUID()}`, note: "test", actorLabel: "test" })
    .returning({ id: creditLedgerTable.id });
  return { id, bearer, lot: g!.id };
}

async function fact(submitterId: string | null): Promise<number> {
  const row = await insertLiveFact({ text: `${PREFIX}{NAME} outruns ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment(), submittedById: submitterId }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

/** A member's requested picture, its credit spent from their lot, not yet settled. */
async function requested(owner: { id: string; lot: number }, factId: number, isPublic: boolean): Promise<number> {
  const [att] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId: owner.id, generationMode: "i2i", subjectRenderMode: "human_identity_i2i", targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x", memberIsPublic: isPublic, memberSubject: { kind: "me", name: "Owner", pronouns: "they/them" },
  } as never).returning({ id: imagePromptAttemptsTable.id });
  await db.insert(creditLedgerTable).values({ userId: owner.id, kind: "picture_spend", credits: -1, ref: `picture:${att!.id}`, lotId: owner.lot });
  attemptIds.push(att!.id);
  return att!.id;
}

async function slugOf(attemptId: number): Promise<{ id: number; slug: string }> {
  const [u] = await db.select({ id: userAiImagesTable.id, slug: userAiImagesTable.permalinkSlug }).from(userAiImagesTable).where(eq(userAiImagesTable.attemptId, attemptId));
  return { id: u!.id, slug: u!.slug! };
}

const entriesOf = (userId: string) => db.select().from(activityFeedTable).where(eq(activityFeedTable.userId, userId)).orderBy(activityFeedTable.id);
/** The starting credits every test member gets: a verified account's free credit and a grant (tested on their own). */
const startingGrant = (e: { metadata: Record<string, unknown> | null }) => ["admin_grant", "free_grant"].includes(String(e.metadata?.["lineKind"]));
const kindsOf = async (userId: string) => (await entriesOf(userId)).filter((e) => !startingGrant(e)).map((e) => e.actionType);
const words = async (userId: string) => (await entriesOf(userId)).map((e) => formatActivity(e).text);
const feed = (app: Express, bearer: string, q: string) =>
  request(app).get(`/activity-feed?q=${encodeURIComponent(q)}`).set("authorization", `Bearer ${bearer}`);

/** The span this test's records fall in, from just before it began to now, for this file's members only (other suites share the database). */
let startedAt = new Date();
const mine: string[] = [];
const span = () => ({ from: new Date(startedAt.getTime() - 1000), to: new Date(Date.now() + 1000), users: mine });

async function cleanup() {
  await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
  await db.delete(userAiImagesTable).where(like(userAiImagesTable.userId, `${PREFIX}%`));
  // The ledger goes with its accounts (its only delete is that cascade).
  await db.delete(imagePromptAttemptsTable).where(like(imagePromptAttemptsTable.userId, `${PREFIX}%`));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(factsTable).where(like(factsTable.submittedById, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}
before(async () => {
  await cleanup();
  startedAt = new Date();
});
after(cleanup);

describe("credits, through the statement's lines", () => {
  it("a grant is credits added and a debit credits taken back, each once, worded from the history's own words", async () => {
    const m = await member();
    await db.insert(creditLedgerTable).values({ userId: m.id, kind: "admin_debit", credits: -2, ref: `admin_debit-${randomUUID()}`, lotId: m.lot, note: "test", actorLabel: "test" });
    assert.deepEqual(await kindsOf(m.id), [], "nothing is written with the ledger row");

    await recordSpan(span());
    const entries = await entriesOf(m.id);
    // A verified account's free credit is a line of its own, and so is the grant and the debit.
    assert.deepEqual(entries.map((e) => [e.actionType, e.metadata?.["lineKind"]]).sort(),
      [["credits_arrived", "admin_grant"], ["credits_arrived", "free_grant"], ["credits_taken_back", "admin_debit"]]);
    const views = entries.map((e) => formatActivity(e));
    const added = views.find((v) => v.kind === "credits_arrived" && v.text.startsWith("5"))!;
    assert.equal(added.text, "5 credits added to your balance.");
    assert.deepEqual(added.details, [{ label: "From", value: "Added by Overhype support" }]);
    assert.equal(added.link?.href, "/profile#membership");
    assert.equal(views.find((v) => v.kind === "credits_taken_back")!.text, "2 credits taken from your balance.");

    await recordSpan(span());
    assert.equal((await entriesOf(m.id)).length, 3, "the pass run again writes nothing new");

    const found = await feed(makeApp(), m.bearer, "taken from your balance");
    assert.equal(found.status, 200);
    assert.deepEqual(found.body.entries.map((e: { kind: string }) => e.kind), ["credits_taken_back"], "found by the words it shows");
  });
});

describe("an Overhype finished, failed, and made from your fact (the settlement record)", () => {
  it("a delivery tells its owner it is ready, and only then; a public one by someone else tells the fact's submitter", async () => {
    const owner = await member();
    const submitter = await member();
    const f = await fact(submitter.id);
    const pub = await requested(owner, f, true);
    const priv = await requested(owner, f, false);
    await db.transaction((tx) => deliverMemberPicture(pub, `/objects/${randomUUID()}.png`, tx));
    await db.transaction((tx) => deliverMemberPicture(priv, `/objects/${randomUUID()}.png`, tx));
    assert.deepEqual(await kindsOf(owner.id), [], "the rendering transaction wrote no entry");
    assert.deepEqual(await kindsOf(submitter.id), []);

    await recordSpan(span());
    const ready = (await entriesOf(owner.id)).filter((e) => e.actionType === "overhype_finished");
    assert.equal(ready.length, 2, "both of the owner's Overhypes are ready, private included: they are the owner's own");
    const pubSlug = (await slugOf(pub)).slug;
    assert.ok(ready.some((e) => formatActivity(e).link?.href === `/o/${pubSlug}`));
    assert.equal(formatActivity(ready[0]!).text, "Your Overhype is ready.");

    const made = (await entriesOf(submitter.id)).filter((e) => !startingGrant(e));
    assert.deepEqual(made.map((e) => e.actionType), ["made_from_your_fact"], "only the public one, once");
    assert.equal(formatActivity(made[0]!).link?.href, `/o/${pubSlug}`);
    assert.equal(formatActivity(made[0]!).text, "Someone made an Overhype from your fact.");

    await recordSpan(span());
    assert.deepEqual(await kindsOf(submitter.id), ["made_from_your_fact"], "run again, nothing new");
  });

  it("nothing tells a member their own Overhype was made from their own fact", async () => {
    const owner = await member();
    const f = await fact(owner.id);
    const a = await requested(owner, f, true);
    await db.transaction((tx) => deliverMemberPicture(a, `/objects/${randomUUID()}.png`, tx));
    await recordSpan(span());
    assert.deepEqual(await kindsOf(owner.id), ["overhype_finished"]);
  });

  it("a picture that ends failed, its credit returned, tells its owner once and opens the fact", async () => {
    const owner = await member();
    const f = await fact(null);
    const a = await requested(owner, f, true);
    await db.transaction((tx) => returnUndeliveredPicture(a, tx, { code: "test_failed", message: "it did not render" }));
    assert.deepEqual(await kindsOf(owner.id), [], "the settlement wrote no entry");

    await recordSpan(span());
    const entries = (await entriesOf(owner.id)).filter((e) => !startingGrant(e));
    assert.deepEqual(entries.map((e) => e.actionType), ["overhype_failed"], "no credits entry for the Overhype's own line");
    const v = formatActivity(entries[0]!);
    assert.equal(v.text, "Your Overhype couldn't be made, so we returned its credit.");
    assert.equal(v.link?.href, `/facts/${f}`);
  });
});

describe("a removed Overhype's returned credit (Amendment 1, D)", () => {
  it("is read from its own ledger line, names the picture, and says the credit was returned", async () => {
    const owner = await member();
    const f = await fact(null);
    const a = await requested(owner, f, true);
    await db.transaction((tx) => deliverMemberPicture(a, `/objects/${randomUUID()}.png`, tx));
    await db.transaction((tx) => returnRemovedPictureCredit(a, tx));

    await recordSpan(span());
    const returned = (await entriesOf(owner.id)).filter((e) => e.metadata?.["lineKind"] === "picture_removed_return");
    assert.equal(returned.length, 1);
    assert.equal(returned[0]!.metadata?.["attemptId"], a, "kept so the entry still names the picture after the purge");
    const v = formatActivity(returned[0]!);
    assert.equal(v.label, "Credit returned");
    assert.equal(v.text, "We removed your Overhype and returned the 1 credit it cost.");
    assert.equal(v.link?.href, "/library");
  });
});

describe("the watermark", () => {
  it("a run moves it to its start; the next run completes what an interrupted one left, and a repeat writes nothing", async () => {
    const m = await member();
    await db.execute(sql`INSERT INTO activity_pass_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
    await db.update(activityPassStateTable).set({ scannedTo: new Date(startedAt.getTime() - 1000 + ACTIVITY_PASS_OVERLAP_MS) }).where(eq(activityPassStateTable.id, 1));
    // An interrupted run: the grant's entry was never written, and the watermark never moved.
    const first = await runActivityPass({ users: mine });
    assert.ok(first.credits >= 1, "the missing entry is written");
    assert.deepEqual((await entriesOf(m.id)).map((e) => e.metadata?.["lineKind"]).sort(), ["admin_grant", "free_grant"]);
    const [state] = await db.select().from(activityPassStateTable).where(eq(activityPassStateTable.id, 1));
    assert.ok(state!.scannedTo.getTime() >= Date.now() - 60_000, "moved to the run's start");

    await db.update(activityPassStateTable).set({ scannedTo: new Date(startedAt.getTime() - 1000 + ACTIVITY_PASS_OVERLAP_MS) }).where(eq(activityPassStateTable.id, 1));
    await runActivityPass({ users: mine });
    assert.equal((await entriesOf(m.id)).length, 2, "the same span again writes nothing");
    await db.execute(sql`UPDATE activity_pass_state SET scanned_to = now() WHERE id = 1`);
  });
});

describe("membership entries are worded from their history event", () => {
  it("started, renewed, set to end, ending undone and ended each say what happened", () => {
    const at = new Date();
    const word = (kind: string, event: string) =>
      formatActivity({ id: 1, actionType: kind as never, message: null, metadata: { event }, read: false, createdAt: at }).text;
    assert.equal(word("membership_started", "subscription_activated"), "Your Legendary membership started.");
    assert.equal(word("membership_started", "lifetime_purchase"), "You're Legendary for life.");
    assert.equal(word("membership_renewed", "invoice_paid"), "Your Legendary membership renewed.");
    assert.equal(word("membership_set_to_end", "subscription_set_to_end"), "Your Legendary membership is set to end when this billing period is over.");
    assert.equal(word("membership_ending_undone", "subscription_end_undone"), "Your Legendary membership will keep renewing.");
    assert.equal(word("membership_ended", "subscription_cancelled"), "Your Legendary membership ended.");
  });
});

