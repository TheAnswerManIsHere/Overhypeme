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
  activityFeedTable, creditLedgerTable, factsTable, imagePromptAttemptsTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { eq, inArray, like, sql } from "drizzle-orm";

import activityRouter from "../routes/activity.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { recordSpan, runActivityPass, ACTIVITY_PASS_SCANNED_TO_KEY, ACTIVITY_PASS_SINCE_KEY } from "../lib/activityPass.js";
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
// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("the activity pass", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase17.activityPass", () => {
  before(async () => {
    await cleanup();
    startedAt = new Date();
  });
  after(async () => {
    await cleanup();
    // The pass's running state as a database the pass has never run in has it: the next run starts from then.
    await db.execute(sql`DELETE FROM admin_config WHERE key IN (${ACTIVITY_PASS_SINCE_KEY}, ${ACTIVITY_PASS_SCANNED_TO_KEY})`);
  });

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
      assert.equal(added.text, "5 Hy added to your balance.");
      assert.deepEqual(added.details, [{ label: "From", value: "Overhype support added Hypium to your account" }]);
      assert.equal(added.link?.href, "/profile#membership");
      assert.equal(views.find((v) => v.kind === "credits_taken_back")!.text, "2 Hy taken from your balance.");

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
      assert.equal(v.text, "Your Overhype couldn't be made, so we returned its Hypium.");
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
      assert.equal(v.label, "Hypium returned");
      assert.equal(v.text, "We removed your Overhype and returned the 1 Hy it cost.");
      assert.equal(v.link?.href, "/library");
    });
  });

  describe("the cutoff and the watermark (PR #1902 round 1)", () => {
    const setState = (key: string, at: Date) =>
      db.execute(sql`UPDATE admin_config SET value = ${at.toISOString()} WHERE key = ${key}`);
    const readState = async (key: string) =>
      new Date(((await db.execute<{ value: string }>(sql`SELECT value FROM admin_config WHERE key = ${key}`)).rows[0])!.value);
    // A run's end is read to the millisecond and the ledger's times to the microsecond, so a row written in the
    // same millisecond a run starts is the next run's (its overlap reads it). The pause keeps each step's row in its run.
    const grant = async (userId: string, lot: number, n: number) => {
      await db.insert(creditLedgerTable).values({ userId, kind: "admin_grant", credits: n, ref: `admin_grant-${randomUUID()}`, note: "test", actorLabel: "test" });
      await new Promise((r) => setTimeout(r, 5));
    };

    it("nothing from before the release's first run is reported; what follows is, once, and a missed span is made up", async () => {
      // A database the pass has never run in: no cutoff, no watermark.
      await db.execute(sql`DELETE FROM admin_config WHERE key IN (${ACTIVITY_PASS_SINCE_KEY}, ${ACTIVITY_PASS_SCANNED_TO_KEY})`);
      const before = await member();
      // The member's opening grant must be before the first run, not in the millisecond it starts, or the
      // overlap reads it as the next run's (the pause `grant` takes, below; #1908).
      await new Promise((r) => setTimeout(r, 5));
      await runActivityPass({ users: mine });
      assert.deepEqual(await entriesOf(before.id), [], "the member's grants before the first run are not reported");
      const since = await readState(ACTIVITY_PASS_SINCE_KEY);

      // After the first run: reported, by the next run.
      await grant(before.id, before.lot, 3);
      await runActivityPass({ users: mine });
      assert.deepEqual((await entriesOf(before.id)).map((e) => e.metadata?.["credits"]), [3]);
      assert.equal((await readState(ACTIVITY_PASS_SINCE_KEY)).getTime(), since.getTime(), "the cutoff never moves");
      assert.ok((await readState(ACTIVITY_PASS_SCANNED_TO_KEY)).getTime() > since.getTime(), "the watermark moves to the run's start");

      // An interrupted run: an entry inside the overlap was never written. The next run writes it, and only it.
      await grant(before.id, before.lot, 4);
      const missed = await runActivityPass({ users: mine });
      assert.equal(missed.credits, 1);
      await db.delete(activityFeedTable).where(eq(activityFeedTable.userId, before.id));
      await runActivityPass({ users: mine });
      assert.deepEqual((await entriesOf(before.id)).map((e) => e.metadata?.["credits"]).sort(), [3, 4],
        "both, from within the overlap, and still none from before the cutoff");
      await runActivityPass({ users: mine });
      assert.equal((await entriesOf(before.id)).length, 2, "the same span again writes nothing");

      // A watermark whose overlap would reach before the cutoff still starts at the cutoff.
      await setState(ACTIVITY_PASS_SCANNED_TO_KEY, new Date(since.getTime() + 1000));
      await db.delete(activityFeedTable).where(eq(activityFeedTable.userId, before.id));
      await runActivityPass({ users: mine });
      assert.deepEqual((await entriesOf(before.id)).map((e) => e.metadata?.["credits"]).sort(), [3, 4], "never the grants before the cutoff");
    });
  });

  describe("membership entries are worded about the source that changed (PR #1902 round 1)", () => {
    const view = (kind: string, event: string) =>
      formatActivity({ id: 1, actionType: kind as never, message: null, metadata: { event }, read: false, createdAt: new Date() });

    it("a subscription's or a grant's end never says the member lost Legendary: another source can still hold it", () => {
      for (const [kind, event] of [["membership_ended", "subscription_cancelled"], ["membership_ended", "admin_revoke"],
        ["membership_set_to_end", "subscription_set_to_end"]] as const) {
        const v = view(kind, event);
        assert.doesNotMatch(`${v.label} ${v.text}`, /membership/i, `${event}: names the source, not the membership`);
      }
      assert.deepEqual([view("membership_ended", "subscription_cancelled").label, view("membership_ended", "subscription_cancelled").text],
        ["Subscription ended", "Your Legendary subscription ended."]);
      assert.deepEqual([view("membership_ended", "admin_revoke").label, view("membership_ended", "admin_revoke").text],
        ["Complimentary Legendary ended", "Your complimentary Legendary ended."]);
    });

    it("started, renewed, set to end and ending undone each name their source", () => {
      const text = (kind: string, event: string) => view(kind, event).text;
      assert.equal(text("membership_started", "subscription_activated"), "Your Legendary subscription started.");
      assert.equal(text("membership_started", "lifetime_purchase"), "You bought Legendary for Life.");
      assert.equal(text("membership_started", "admin_grant"), "Overhype gave you complimentary Legendary.");
      assert.equal(text("membership_renewed", "invoice_paid"), "Your Legendary subscription renewed.");
      assert.equal(text("membership_set_to_end", "subscription_set_to_end"), "Your Legendary subscription is set to end when this billing period is over.");
      assert.equal(text("membership_ending_undone", "subscription_end_undone"), "Your Legendary subscription will keep renewing.");
    });
  });
  });
});
