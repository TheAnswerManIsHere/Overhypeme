/**
 * The Activity feed's rule (launch Phase 17, plan 1, increment 6; plan docs/plans/PLAN_PHASE17_UX_POLISH.md,
 * *Increment 6* and the Testing Plan's Activity bullets; Q55: 1, Q59: 1). Written-with-the-event families:
 *   - each family: one entry for a repeated delivery of one occurrence, its own identity per occurrence;
 *   - two outcomes on one record (a report's receipt, then its outcome) yield both;
 *   - reactions group per item per day, count distinct people, never shrink, are unread again when they grow,
 *     and never name who reacted; 👎, a comment reaction and the owner's own action write nothing;
 *   - nothing for a private item or a member's own action;
 *   - the feed: retired kinds are absent from results, totals and the unread count; a new-style entry is
 *     found by its visible words; an entry written before migration 0232 keeps its words.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Request } from "express";
import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { activityFeedTable, contentReportsTable, contentRestrictionsTable, factsTable, memesTable, usersTable } from "@workspace/db/schema";
import { and, eq, inArray, like, sql } from "drizzle-orm";

import reactionsRouter from "../routes/reactions.js";
import memesRouter from "../routes/memes.js";
import activityRouter from "../routes/activity.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { recordActivity, recordMadeFromFact } from "../lib/activity.js";
import { submitReport, type ReportSubmission } from "../lib/reports/intake.js";
import { dismissReport, upholdReport } from "../lib/reports/actions.js";
import { approveComment, postComment, rejectComment } from "../lib/comments/lifecycle.js";

const PREFIX = "t_p17act_";
const factIds: number[] = [];
const restrictedKeys: string[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(reactionsRouter, memesRouter, activityRouter);
  return app;
}

async function member(opts: { admin?: boolean } = {}): Promise<{ id: string; bearer: string }> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Someone", pronouns: "they/them", isAdmin: opts.admin ?? false,
    membershipTier: opts.admin ? "legendary" : "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  const bearer = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t", isAdmin: opts.admin }, id);
  return { id, bearer };
}

async function fact(submitterId: string | null): Promise<number> {
  const row = await insertLiveFact({ text: `${PREFIX}{NAME} acts ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment(), submittedById: submitterId }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

async function meme(factId: number, ownerId: string, isPublic = true): Promise<{ id: number; slug: string }> {
  const slug = `pa${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const [m] = await db.insert(memesTable).values({
    factId, templateId: "photo_upload", renderedFactText: "t", createdById: ownerId,
    permalinkSlug: slug, imageUrl: `/api/memes/${slug}/image`, isPublic,
  } as never).returning({ id: memesTable.id });
  return { id: m!.id, slug };
}

const entriesOf = (userId: string) => db.select().from(activityFeedTable).where(eq(activityFeedTable.userId, userId)).orderBy(activityFeedTable.id);
const react = (app: Express, bearer: string, type: string, id: number, reaction: string, on = true) =>
  request(app).put(`/reactions/${type}/${id}`).set("authorization", `Bearer ${bearer}`).send({ reaction, on });
const feed = (app: Express, bearer: string, q?: string) =>
  request(app).get(`/activity-feed${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`).set("authorization", `Bearer ${bearer}`);
const asReq = (userId: string) => ({ user: { id: userId, isRealAdmin: false }, isAuthenticated: () => true }) as unknown as Request;

function memberReport(reporterUserId: string, over: Partial<ReportSubmission>): ReportSubmission {
  return {
    kind: "meme", key: "", category: "spam", intimate: false, details: null, form: {}, intake: "member",
    reporterUserId, reporterName: null, reporterEmail: null, addressHash: `addr-${randomUUID()}`, networkHash: null,
    ...over,
  };
}

async function cleanup() {
  await db.delete(contentRestrictionsTable).where(like(contentRestrictionsTable.targetKey, `${PREFIX}%`)).catch(() => undefined);
  if (restrictedKeys.length) await db.delete(contentRestrictionsTable).where(inArray(contentRestrictionsTable.targetKey, restrictedKeys));
  await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
  await db.execute(sql`DELETE FROM reactions WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM comments WHERE author_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM memes WHERE created_by_id LIKE ${`${PREFIX}%`}`);
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds)).catch(() => undefined);
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)).catch(() => undefined);
}
// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("activity", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase17.activity", () => {
  before(async () => {
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%reports.%'`);
    await cleanup();
  });
  after(cleanup);

  describe("one entry per occurrence", () => {
    it("delivering one occurrence twice writes once; a second occurrence writes again", async () => {
      const m = await member();
      const once = { userId: m.id, kind: "report_received" as const, key: "report:1:received", data: { itemKind: "meme" } };
      assert.equal(await recordActivity(db, once), true);
      assert.equal(await recordActivity(db, once), false, "the same occurrence again writes nothing");
      assert.equal(await recordActivity(db, { ...once, key: "report:2:received" }), true, "another occurrence writes");
      assert.equal((await entriesOf(m.id)).length, 2);
    });
  });

  describe("reports: the reporter's receipt, then the outcome", () => {
    it("a member's report writes its receipt with it, and its decision the outcome, both on one record; a dismissal says no action", async () => {
      const owner = await member();
      const reporter = await member();
      const admin = await member({ admin: true });
      const f = await fact(null);
      const pub = await meme(f, owner.id);
      const out = await submitReport(memberReport(reporter.id, { key: pub.slug }), asReq(reporter.id));
      assert.equal(out.outcome, "received");
      const [r] = await db.select({ id: contentReportsTable.id }).from(contentReportsTable).where(eq(contentReportsTable.reporterUserId, reporter.id));
      await dismissReport(r!.id, admin.id, null);
      const rows = await entriesOf(reporter.id);
      assert.deepEqual(rows.map((x) => [x.actionType, x.eventKey]), [["report_received", `report:${r!.id}:received`], ["report_outcome", `report:${r!.id}:outcome`]]);
      assert.equal(rows[1]!.metadata!["actionTaken"], false);
      assert.equal(rows.every((x) => x.message === null), true, "worded when read");
      assert.equal((await entriesOf(owner.id)).length, 0, "the owner learns nothing from this family");

      // The feed: the item is still visible, so both entries open it, and the outcome says no action was taken.
      const res = await feed(makeApp(), reporter.bearer);
      assert.equal(res.status, 200);
      const [outcome, receipt] = res.body.entries;
      assert.match(outcome.text, /didn't find a reason to act/);
      assert.equal(outcome.link?.href, `/m/${pub.slug}`);
      assert.match(receipt.text, /We got your report about a meme/);
    });

    it("an upheld report says action was taken, and opens nothing once the item is gone", async () => {
      const owner = await member();
      const reporter = await member();
      const admin = await member({ admin: true });
      const f = await fact(null);
      const pub = await meme(f, owner.id);
      await submitReport(memberReport(reporter.id, { key: pub.slug, category: "harassment" }), asReq(reporter.id));
      const [r] = await db.select({ id: contentReportsTable.id }).from(contentReportsTable).where(eq(contentReportsTable.reporterUserId, reporter.id));
      await upholdReport(r!.id, admin.id, "removed");
      const res = await feed(makeApp(), reporter.bearer);
      const outcome = res.body.entries.find((e: { kind: string }) => e.kind === "report_outcome");
      assert.match(outcome.text, /took action/);
      assert.equal(outcome.link, null, "the removed item opens nothing");
      assert.doesNotMatch(JSON.stringify(res.body), /removed"|harassment/, "never what was done to whom");
    });
  });

  describe("reactions on your fact, meme or Overhype (Q59: 1)", () => {
    it("one entry per item per day, counting distinct people; never shrinks; unread again when it grows; never names anyone", async () => {
      const app = makeApp();
      const owner = await member();
      const a = await member();
      const b = await member();
      const f = await fact(null);
      const m = await meme(f, owner.id);

      assert.equal((await react(app, a.bearer, "meme", m.id, "like")).status, 200);
      assert.equal((await react(app, a.bearer, "meme", m.id, "fire")).status, 200, "a second emotion from the same person");
      assert.equal((await react(app, a.bearer, "meme", m.id, "dislike")).status, 200, "a 👎 is never told");
      let rows = await entriesOf(owner.id);
      assert.equal(rows.length, 1);
      assert.equal((rows[0]!.metadata!["reactors"] as string[]).length, 1);

      await request(app).post("/activity-feed/mark-read").set("authorization", `Bearer ${owner.bearer}`);
      assert.equal((await react(app, b.bearer, "meme", m.id, "laugh")).status, 200);
      assert.equal((await react(app, b.bearer, "meme", m.id, "laugh", false)).status, 200, "a later removal");
      rows = await entriesOf(owner.id);
      assert.equal(rows.length, 1, "still one entry for the item and day");
      assert.equal(rows[0]!.read, false, "unread again when the number grew");

      const res = await feed(app, owner.bearer);
      assert.equal(res.body.entries[0].text, "2 people reacted to your meme.");
      assert.equal(res.body.entries[0].link.href, `/m/${m.slug}`);
      assert.doesNotMatch(JSON.stringify(res.body), new RegExp(`${a.id}|${b.id}|reactors`), "who reacted never leaves the server");
    });

    it("a comment reaction, an ownerless fact and the owner's own reaction tell nobody", async () => {
      const app = makeApp();
      const owner = await member();
      const other = await member();
      const ownerless = await fact(null);
      assert.equal((await react(app, other.bearer, "fact", ownerless, "like")).status, 200);
      const own = await fact(owner.id);
      assert.equal((await react(app, owner.bearer, "fact", own, "like")).status, 403, "own content is refused");
      const c = await postComment({ factId: ownerless, authorId: owner.id, text: `${PREFIX} c ${randomUUID()}`, isAdmin: true });
      assert.equal((await react(app, other.bearer, "comment", c.id, "love")).status, 200);
      assert.equal((await entriesOf(owner.id)).length, 0);

      assert.equal((await react(app, other.bearer, "fact", own, "mindblown")).status, 200);
      const [row] = await entriesOf(owner.id);
      assert.equal(row!.actionType, "reactions_received");
      assert.equal(row!.metadata!["href"], `/facts/${own}`);
    });
  });

  describe("comments on your fact, and a comment's decision", () => {
    it("a visible comment tells the fact's submitter once; the submitter's own comment tells nobody", async () => {
      const submitter = await member();
      const author = await member();
      const f = await fact(submitter.id);
      const c = await postComment({ factId: f, authorId: author.id, text: `${PREFIX} hi ${randomUUID()}`, isAdmin: true });
      await postComment({ factId: f, authorId: submitter.id, text: `${PREFIX} mine ${randomUUID()}`, isAdmin: true });
      const rows = await entriesOf(submitter.id);
      assert.deepEqual(rows.map((x) => [x.actionType, x.eventKey]), [["comment_on_your_fact", `comment:${c.id}`]]);
    });

    it("an approval tells its author and the fact's submitter; a rejection tells its author; once each", async () => {
      const submitter = await member();
      const author = await member();
      const admin = await member({ admin: true });
      const f = await fact(submitter.id);
      const held = await postComment({ factId: f, authorId: author.id, text: `${PREFIX} held ${randomUUID()}`, isAdmin: false });
      assert.equal(held.status, "pending");
      assert.equal((await entriesOf(submitter.id)).length, 0, "a held comment tells nobody");
      await approveComment(held.id, admin.id);
      await approveComment(held.id, admin.id);
      assert.deepEqual((await entriesOf(author.id)).map((x) => x.actionType), ["comment_approved"]);
      assert.deepEqual((await entriesOf(submitter.id)).map((x) => x.actionType), ["comment_on_your_fact"]);

      const other = await postComment({ factId: f, authorId: author.id, text: `${PREFIX} other ${randomUUID()}`, isAdmin: false });
      await rejectComment(other.id, "Off topic");
      const rejected = (await entriesOf(author.id)).filter((x) => x.actionType === "comment_rejected");
      assert.equal(rejected.length, 1);
      assert.equal((await entriesOf(submitter.id)).length, 1, "a rejected comment tells the submitter nothing");
    });
  });

  describe("made from your fact", () => {
    it("a private meme tells nobody; made public, it tells the fact's submitter once; the submitter's own meme tells nobody", async () => {
      const app = makeApp();
      const submitter = await member();
      const maker = await member();
      const f = await fact(submitter.id);
      const priv = await meme(f, maker.id, false);
      await recordMadeFromFact(db, { factId: f, makerId: submitter.id, item: { kind: "meme", id: priv.id, href: "/m/x" } });
      assert.equal((await entriesOf(submitter.id)).length, 0, "the submitter's own make tells nobody");

      const flip = (isPublic: boolean) => request(app).patch(`/memes/${priv.slug}/visibility`).set("authorization", `Bearer ${maker.bearer}`).send({ isPublic });
      assert.equal((await flip(true)).status, 200);
      let rows = await entriesOf(submitter.id);
      assert.deepEqual(rows.map((x) => [x.actionType, x.eventKey]), [["made_from_your_fact", `made:meme:${priv.id}`]]);
      await db.update(memesTable).set({ isPublic: false }).where(eq(memesTable.id, priv.id));
      assert.equal((await flip(true)).status, 200);
      rows = await entriesOf(submitter.id);
      assert.equal(rows.length, 1, "made public again writes nothing more");
      const res = await feed(app, submitter.bearer);
      assert.equal(res.body.entries[0].text, "Someone made a meme from your fact.");
      assert.equal(res.body.entries[0].link.href, `/m/${priv.slug}`);
    });

    it("follows the meme's own public rule, not its fact's (Codex round 1, C1): a fact off the site still tells; a restricted meme does not", async () => {
      const app = makeApp();
      const submitter = await member();
      const maker = await member();
      const flip = (slug: string) => request(app).patch(`/memes/${slug}/visibility`).set("authorization", `Bearer ${maker.bearer}`).send({ isPublic: true });

      const offFact = await fact(submitter.id);
      const onOff = await meme(offFact, maker.id, false);
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, offFact));
      assert.equal((await flip(onOff.slug)).status, 200);

      const heldFact = await fact(submitter.id);
      const onHeld = await meme(heldFact, maker.id, false);
      restrictedKeys.push(String(heldFact));
      await db.insert(contentRestrictionsTable).values({ targetKind: "fact", targetKey: String(heldFact), cause: "report" });
      assert.equal((await flip(onHeld.slug)).status, 200);

      const liveFact = await fact(submitter.id);
      const restricted = await meme(liveFact, maker.id, false);
      restrictedKeys.push(String(restricted.id));
      await db.insert(contentRestrictionsTable).values({ targetKind: "meme", targetKey: String(restricted.id), cause: "report" });
      await flip(restricted.slug);

      const keys = (await entriesOf(submitter.id)).map((x) => x.eventKey).sort();
      assert.deepEqual(keys, [`made:meme:${onHeld.id}`, `made:meme:${onOff.id}`].sort(), "the two open memes tell; the restricted one does not");
    });
  });

  describe("the feed", () => {
    it("retired kinds are absent from results, totals and the unread count; words match what the card shows; old entries keep theirs", async () => {
      const app = makeApp();
      const m = await member();
      await db.insert(activityFeedTable).values([
        { userId: m.id, actionType: "comment_posted", message: "Your comment was posted." },
        { userId: m.id, actionType: "review_submitted", message: "You submitted a fact." },
        { userId: m.id, actionType: "vote_cast", message: "You voted." },
        { userId: m.id, actionType: "review_approved", message: "Your submitted fact was approved by an admin and added to the database!", metadata: { factId: 1 } },
      ]);
      await recordActivity(db, { userId: m.id, kind: "reactions_received", key: "reactions:meme:1:2026-12-14", data: { itemKind: "meme", itemId: 1, href: "/m/abc", reactors: ["x", "y", "z"] } });

      const all = await feed(app, m.bearer);
      assert.equal(all.status, 200);
      assert.equal(all.body.total, 2);
      assert.equal(all.body.unread, 2);
      assert.deepEqual(all.body.entries.map((e: { kind: string }) => e.kind).sort(), ["reactions_received", "review_approved"]);
      const legacy = all.body.entries.find((e: { kind: string }) => e.kind === "review_approved");
      assert.equal(legacy.text, "Your submitted fact was approved by an admin and added to the database!");

      const hit = await feed(app, m.bearer, "3 people reacted");
      assert.equal(hit.body.total, 1);
      assert.equal(hit.body.entries[0].kind, "reactions_received");
      assert.equal((await feed(app, m.bearer, "posted")).body.total, 0, "a retired kind's words never match");
      assert.equal((await feed(app, m.bearer, "reactors")).body.total, 0, "a stored field the card does not show never matches");
      assert.equal((await feed(app, m.bearer, "admin added")).body.total, 1, "an old entry matches its stored words");
    });

    it("only a member's own entries; signed out is refused", async () => {
      const app = makeApp();
      const a = await member();
      const b = await member();
      await recordActivity(db, { userId: a.id, kind: "report_received", key: "report:9:received", data: { itemKind: "fact" } });
      assert.equal((await feed(app, b.bearer)).body.total, 0);
      assert.equal((await request(app).get("/activity-feed")).status, 401);
    });
  });

  describe("approval of a submitted fact", () => {
    it("is recorded once per review, structured, with no stored words", async () => {
      const m = await member();
      const { recordActivityAfterCommit } = await import("../lib/activity.js");
      const occ = { userId: m.id, kind: "review_approved" as const, key: "review:77:approved", data: { reviewId: 77, factId: 5, adminNote: null } };
      await recordActivityAfterCommit(occ);
      await recordActivityAfterCommit(occ);
      const rows = await db.select().from(activityFeedTable).where(and(eq(activityFeedTable.userId, m.id), eq(activityFeedTable.actionType, "review_approved")));
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.message, null);
    });
  });
  });
});
