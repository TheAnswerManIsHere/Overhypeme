/**
 * The reaction row's write route and its counts (launch Phase 6, increment 4;
 * several per person since Issue #1625, plan docs/plans/PLAN_REACTIONS_MULTI.md,
 * Testing Plan):
 *   - each reaction toggles on and off by itself; repeating a request changes
 *     nothing; the response is the caller's whole set;
 *   - 👎 is exclusive both ways, and the database refuses a set breaking it;
 *   - emotions and people are different numbers: one person with five emoji is
 *     five counts, a total of five, one up and one heat credit, and two people
 *     with one each outrank them in Wilson and in both "top" sorts;
 *   - one row per person per item, and stored numbers equal a recount, under
 *     concurrent toggles by one person and by many;
 *   - a departed member with several emoji still counts each emotion and is
 *     one person through a later recount; two departed members are two;
 *   - neither the 👎 count nor Wilson reaches a public fact response;
 *   - an item the person may not view cannot be reacted to (the Overhype and
 *     AI Image cases are rows of phase6.privacyRule.test.ts);
 *   - an invalid body or target is refused, and a signed-out caller is 401;
 *   - nobody reacts to their own fact, Overhype, AI Image or comment (Phase 17,
 *     increment 3; F53, Q57: 1): the write is refused with OWN_CONTENT and
 *     nothing is stored or heated; a fact with no submitter takes reactions;
 *     every item response says whether the viewer owns it (`viewerOwns`).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { activityFeedTable, usersTable, factsTable, commentsTable, overhypesTable, reactionsTable, heatEventsTable, userAiImagesTable, imagePromptAttemptsTable } from "@workspace/db/schema";
import { and, eq, inArray, like, sql } from "drizzle-orm";

import reactionsRouter from "../routes/reactions.js";
import factsRouter from "../routes/facts.js";
import overhypesRouter from "../routes/overhypes.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { computeWilsonScore, refreshTargetCounts } from "../lib/reactions.js";

const PREFIX = "t_reactions_";
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(reactionsRouter, factsRouter, overhypesRouter);
  return app;
}

async function member(): Promise<{ id: string; bearer: string }> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local` });
  const bearer = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
  return { id, bearer };
}

async function fact(): Promise<number> {
  const row = await insertLiveFact({ text: `${PREFIX}{NAME} reacts ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

async function overhype(factId: number, ownerId: string): Promise<number> {
  const slug = randomUUID().replace(/-/g, "").slice(0, 10);
  const [m] = await db.insert(overhypesTable).values({
    factId, templateId: "photo_upload", renderedFactText: "t", createdById: ownerId,
    permalinkSlug: slug, imageUrl: `/api/overhypes/${slug}/image`, isPublic: true,
  }).returning({ id: overhypesTable.id });
  return m!.id;
}

/** The word a reaction's address uses for each stored kind. */
const REACT_AT: Record<string, string> = { fact: "facts", overhype: "overhypes", ai_image: "ai-images", comment: "comments" };
const toggle = (app: Express, bearer: string, type: string, id: number, reaction: unknown, on: unknown = true) =>
  request(app).put(`/reactions/${REACT_AT[type] ?? type}/${id}`).set("authorization", `Bearer ${bearer}`).send({ reaction, on });

const ZERO = { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 };
const FIVE = ["like", "fire", "laugh", "love", "mindblown"] as const;

/** A recount from the rows: each emoji's count, the people holding any of the five, the people holding 👎. */
async function recount(type: string, id: number) {
  const rows = await db.select({ types: reactionsTable.reactionTypes }).from(reactionsTable)
    .where(and(eq(reactionsTable.targetType, type), eq(reactionsTable.targetId, id)));
  const counts = { ...ZERO } as Record<string, number>;
  let people = 0, dislike = 0;
  for (const r of rows) {
    for (const t of r.types) if (t !== "dislike") counts[t] = (counts[t] ?? 0) + 1;
    if (r.types.some((t) => t !== "dislike")) people++;
    if (r.types.includes("dislike")) dislike++;
  }
  return { counts, total: Object.values(counts).reduce((a, b) => a + b, 0), people, dislike };
}

const rowsOf = (userId: string, type: string, id: number) =>
  db.select().from(reactionsTable).where(and(eq(reactionsTable.userId, userId), eq(reactionsTable.targetType, type), eq(reactionsTable.targetId, id)));

async function cleanup() {
  // A reaction on someone's item tells its owner (Phase 17 plan 1, increment 6): those entries go first.
  await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.reactions", () => {
before(cleanup);
after(cleanup);

describe("PUT /reactions/:target/:targetId", () => {
  it("refuses a signed-out caller, an unknown reaction, a missing switch and an unknown target type", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    assert.equal((await request(app).put(`/reactions/facts/${f}`).send({ reaction: "like", on: true })).status, 401);
    assert.equal((await toggle(app, m.bearer, "fact", f, "heart")).status, 400, "the retired heart is not a reaction");
    assert.equal((await toggle(app, m.bearer, "fact", f, "up")).status, 400, "nor is up");
    assert.equal((await toggle(app, m.bearer, "fact", f, null)).status, 400, "the old clear-all is gone");
    assert.equal((await request(app).put(`/reactions/facts/${f}`).set("authorization", `Bearer ${m.bearer}`).send({ reaction: "like" })).status, 400, "on is required");
    assert.equal((await toggle(app, m.bearer, "video", f, "like")).status, 400);
    assert.equal((await toggle(app, m.bearer, "fact", 0, "like")).status, 400);
  });

  it("refuses a request that names a stored kind, as a page from before the rename does: \"overhype\" meant the bare picture then (MNC-3)", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    for (const stale of ["fact", "meme", "overhype", "ai_image", "comment"]) {
      const res = await request(app).put(`/reactions/${stale}/${f}`).set("authorization", `Bearer ${m.bearer}`).send({ reaction: "like", on: true });
      assert.equal(res.status, 400, stale);
    }
    assert.equal((await db.select().from(reactionsTable).where(eq(reactionsTable.userId, m.id))).length, 0);
  });

  it("each reaction toggles by itself, repeats change nothing, and the response is the whole set", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    let res = await toggle(app, m.bearer, "fact", f, "like");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { reactionCounts: { ...ZERO, like: 1 }, reactionTotal: 1, viewerReactions: ["like"], viewerOwns: false });
    res = await toggle(app, m.bearer, "fact", f, "fire");
    assert.deepEqual(res.body, { reactionCounts: { ...ZERO, like: 1, fire: 1 }, reactionTotal: 2, viewerReactions: ["like", "fire"], viewerOwns: false });
    res = await toggle(app, m.bearer, "fact", f, "fire");
    assert.deepEqual(res.body.viewerReactions, ["like", "fire"], "turning on what is on changes nothing");
    assert.equal(res.body.reactionTotal, 2);
    res = await toggle(app, m.bearer, "fact", f, "like", false);
    assert.deepEqual(res.body, { reactionCounts: { ...ZERO, fire: 1 }, reactionTotal: 1, viewerReactions: ["fire"], viewerOwns: false });
    res = await toggle(app, m.bearer, "fact", f, "love", false);
    assert.deepEqual(res.body.viewerReactions, ["fire"], "turning off what is off changes nothing");
    const [row] = await rowsOf(m.id, "fact", f);
    res = await toggle(app, m.bearer, "fact", f, "laugh");
    const [same] = await rowsOf(m.id, "fact", f);
    assert.equal(same!.id, row!.id, "the person's row keeps its id as the set changes (Liked keeps its place)");
    await toggle(app, m.bearer, "fact", f, "fire", false);
    res = await toggle(app, m.bearer, "fact", f, "laugh", false);
    assert.deepEqual(res.body.viewerReactions, []);
    assert.equal((await rowsOf(m.id, "fact", f)).length, 0, "an empty set leaves no row");
  });

  it("👎 is exclusive both ways, its count is never sent, and the database refuses a set that breaks the rule", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    for (const k of FIVE) await toggle(app, m.bearer, "fact", f, k);
    let res = await toggle(app, m.bearer, "fact", f, "dislike");
    assert.deepEqual(res.body.viewerReactions, ["dislike"], "👎 clears all five");
    assert.equal(res.body.reactionTotal, 0, "👎 is not counted");
    assert.ok(!("dislike" in res.body.reactionCounts), "and its count is never sent");
    res = await toggle(app, m.bearer, "fact", f, "mindblown");
    assert.deepEqual(res.body.viewerReactions, ["mindblown"], "any of the five clears 👎");

    const other = await member();
    await assert.rejects(
      db.insert(reactionsTable).values({ userId: other.id, targetType: "fact", targetId: f, reactionTypes: ["like", "dislike"] }),
      "a set holding 👎 beside another reaction",
    );
    await assert.rejects(
      db.insert(reactionsTable).values({ userId: other.id, targetType: "fact", targetId: f, reactionTypes: ["heart"] }),
      "a value outside the six",
    );
  });

  it("emotions and people are different numbers: counts and totals add emotions, ranking and heat count a person once", async () => {
    const app = makeApp();
    const owner = await member();
    const enthusiast = await member();
    const [a, b] = [await member(), await member()];

    // Two facts and two Overhypes on one fact: one item gets one person with all
    // five, the other two people with one each.
    const fOne = await fact(), fTwo = await fact();
    const host = await fact();
    const mOne = await overhype(host, owner.id), mTwo = await overhype(host, owner.id);
    const [cOne] = await db.insert(commentsTable).values({ factId: host, authorId: owner.id, text: `${PREFIX}one`, status: "approved" }).returning({ id: commentsTable.id });
    const [cTwo] = await db.insert(commentsTable).values({ factId: host, authorId: owner.id, text: `${PREFIX}two`, status: "approved" }).returning({ id: commentsTable.id });
    for (const [type, one, two] of [["fact", fOne, fTwo], ["overhype", mOne, mTwo], ["comment", cOne!.id, cTwo!.id]] as const) {
      for (const k of FIVE) assert.equal((await toggle(app, enthusiast.bearer, type, one, k)).status, 200);
      await toggle(app, a.bearer, type, two, "like");
      await toggle(app, b.bearer, type, two, "fire");
    }

    const [one] = await db.select().from(factsTable).where(eq(factsTable.id, fOne));
    const [two] = await db.select().from(factsTable).where(eq(factsTable.id, fTwo));
    assert.deepEqual({ ...ZERO, ...one!.reactionCounts }, { like: 1, fire: 1, laugh: 1, love: 1, mindblown: 1 }, "five emotions");
    assert.equal(one!.upvotes, 1, "one person");
    assert.equal(two!.upvotes, 2, "two people");
    assert.ok(two!.wilsonScore > one!.wilsonScore, "two people outrank one in Wilson");
    const page = await request(app).get(`/facts/${fOne}`);
    assert.equal(page.body.reactionTotal, 5, "the shown total counts emotions");

    const credits = await db.select().from(heatEventsTable).where(and(eq(heatEventsTable.userId, enthusiast.id), eq(heatEventsTable.kind, "reaction")));
    assert.equal(credits.filter((e) => e.factId === fOne).length, 1, "one heat credit for five emotions on a fact");
    assert.equal(credits.filter((e) => e.itemKind === "overhype" && e.itemId === mOne).length, 1, "and on an Overhype");

    const [overhypeOne] = await db.select().from(overhypesTable).where(eq(overhypesTable.id, mOne));
    assert.equal(overhypeOne!.reactionTotal, 5);
    assert.equal(overhypeOne!.reactionPeople, 1);
    const overhypes = await request(app).get(`/facts/${host}/overhypes?sort=top`);
    assert.equal(overhypes.status, 200);
    const overhypeOrder = (overhypes.body.overhypes as { id: number }[]).map((x) => x.id).filter((id) => id === mOne || id === mTwo);
    assert.deepEqual(overhypeOrder, [mTwo, mOne], "two people outrank five emotions from one in the Overhype top sort");

    const comments = await request(app).get(`/facts/${host}/comments?sort=top`);
    assert.equal(comments.status, 200);
    const commentOrder = (comments.body.comments as { id: number }[]).map((x) => x.id).filter((id) => id === cOne!.id || id === cTwo!.id);
    assert.deepEqual(commentOrder, [cTwo!.id, cOne!.id], "and in the comment top sort");
  });

  it("one row per person per item, and stored numbers equal a recount, under concurrent toggles", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    const ops: [string, boolean][] = [["like", true], ["fire", true], ["laugh", true], ["dislike", true], ["love", true], ["fire", false], ["mindblown", true], ["like", false]];
    const results = await Promise.all(ops.map(([k, on]) => toggle(app, m.bearer, "fact", f, k, on)));
    for (const r of results) assert.equal(r.status, 200);
    const rows = await rowsOf(m.id, "fact", f);
    assert.ok(rows.length <= 1, "at most one row for the person");
    if (rows[0]) assert.ok(!rows[0].reactionTypes.includes("dislike") || rows[0].reactionTypes.length === 1, "👎 alone");

    const people = await Promise.all(Array.from({ length: 12 }, () => member()));
    const kinds = [...FIVE, "dislike"];
    await Promise.all(people.flatMap((p, i) => [toggle(app, p.bearer, "fact", f, kinds[i % 6]), toggle(app, p.bearer, "fact", f, kinds[(i + 2) % 6])]));
    await Promise.all(people.map((p, i) => toggle(app, p.bearer, "fact", f, kinds[i % 6], i % 3 !== 0)));
    const truth = await recount("fact", f);
    const [stored] = await db.select().from(factsTable).where(eq(factsTable.id, f));
    assert.deepEqual({ ...ZERO, ...stored!.reactionCounts }, truth.counts);
    assert.equal(stored!.upvotes, truth.people, "Wilson's up is the people holding any of the five");
    assert.equal(stored!.downvotes, truth.dislike, "Wilson's down is the people holding 👎");
    assert.ok(Math.abs(stored!.wilsonScore - computeWilsonScore(truth.people, truth.dislike)) < 1e-9);

    const page = await request(app).get(`/facts/${f}`);
    assert.equal(page.status, 200);
    for (const k of ["downvotes", "upvotes", "score", "wilsonScore", "userRating"]) assert.ok(!(k in page.body), `a public fact carries no ${k}`);
    assert.equal(page.body.reactionTotal, truth.total);
  });

  it("a departed member with several emoji still counts each and is one person through a recount; two are two", async () => {
    const app = makeApp();
    const f = await fact();
    const [x, y] = [await member(), await member()];
    for (const k of ["like", "fire", "love"]) await toggle(app, x.bearer, "fact", f, k);
    await toggle(app, y.bearer, "fact", f, "like");
    // What a self-deletion does to their reactions (lib/accountDeletion.ts): the name goes, the row stays.
    await db.update(reactionsTable).set({ userId: null }).where(inArray(reactionsTable.userId, [x.id, y.id]));
    await db.transaction((tx) => refreshTargetCounts(tx, "fact", f));
    const [stored] = await db.select().from(factsTable).where(eq(factsTable.id, f));
    assert.deepEqual({ ...ZERO, ...stored!.reactionCounts }, { ...ZERO, like: 2, fire: 1, love: 1 });
    assert.equal(stored!.upvotes, 2, "two departed people are two, and the one with three emoji is one");
    await db.delete(reactionsTable).where(and(eq(reactionsTable.targetType, "fact"), eq(reactionsTable.targetId, f)));
  });

  it("an item the person may not view cannot be reacted to, and answers like a missing one", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f));
    assert.equal((await toggle(app, m.bearer, "fact", f, "like")).status, 404, "a fact that is not live");
    assert.equal((await toggle(app, m.bearer, "fact", 2_000_000_000, "like")).status, 404, "a missing fact");

    const live = await fact();
    const author = await member();
    const [held] = await db.insert(commentsTable).values({ factId: live, authorId: author.id, text: `${PREFIX}held`, status: "pending" }).returning({ id: commentsTable.id });
    assert.equal((await toggle(app, m.bearer, "comment", held!.id, "laugh")).status, 404, "a comment waiting for review");
    const [shown] = await db.insert(commentsTable).values({ factId: live, authorId: author.id, text: `${PREFIX}shown`, status: "approved" }).returning({ id: commentsTable.id });
    const ok = await toggle(app, m.bearer, "comment", shown!.id, "laugh");
    assert.equal(ok.status, 200);
    const [c] = await db.select().from(commentsTable).where(eq(commentsTable.id, shown!.id));
    assert.equal(c!.reactionTotal, 1);
    assert.equal(c!.reactionPeople, 1);
  });

  it("nobody reacts to their own fact, Overhype, AI Image or comment; an ownerless fact takes reactions; responses say who owns", async () => {
    const app = makeApp();
    const owner = await member();
    const other = await member();
    const f = await fact();
    await db.update(factsTable).set({ submittedById: owner.id }).where(eq(factsTable.id, f));
    const m = await overhype(f, owner.id);
    const [c] = await db.insert(commentsTable).values({ factId: f, authorId: owner.id, text: `${PREFIX}mine`, status: "approved" }).returning({ id: commentsTable.id });
    const slug = randomUUID().replace(/-/g, "").slice(0, 10);
    const [attempt] = await db.insert(imagePromptAttemptsTable).values({
      factId: f, userId: owner.id, renderJobId: randomUUID(), generatedImageObjectPath: `${PREFIX}${slug}.png`,
      generationMode: "i2i", subjectRenderMode: "nonhuman_subject_i2i", targetEngine: "nano_banana_2",
      sourceImageAnalysis: {} as never, identityPolicy: {} as never,
      factEnrichmentSnapshot: buildPlaceholderFactEnrichment() as never, archetypeStrategyVersion: "v2",
      renderControls: { aspectRatio: "landscape", promptIdentity: { version: 1, name: "Rex", pronouns: "he/him", source: "pet" } } as never,
    } as never).returning({ id: imagePromptAttemptsTable.id });
    const [o] = await db.insert(userAiImagesTable).values({
      userId: owner.id, factId: f, gender: "neutral", storagePath: `${PREFIX}${slug}.png`, imageType: "member_picture",
      attemptId: attempt!.id, permalinkSlug: slug, isPublic: true,
    }).returning({ id: userAiImagesTable.id });

    for (const [type, id] of [["fact", f], ["overhype", m], ["ai_image", o!.id], ["comment", c!.id]] as const) {
      for (const r of ["like", "dislike"]) {
        const refused = await toggle(app, owner.bearer, type, id, r);
        assert.equal(refused.status, 403, `${type} ${r}: refused to its owner`);
        assert.equal(refused.body.code, "OWN_CONTENT", `${type}: coded`);
      }
      assert.equal((await rowsOf(owner.id, type, id)).length, 0, `${type}: nothing stored`);
      const ok = await toggle(app, other.bearer, type, id, "fire");
      assert.equal(ok.status, 200, `${type}: anyone else may react`);
      assert.equal(ok.body.viewerOwns, false);
    }
    const heat = await db.select().from(heatEventsTable).where(eq(heatEventsTable.userId, owner.id));
    assert.equal(heat.length, 0, "no heat credited from the owner's own items");

    // Every item response says whether the viewer owns it.
    const authed = (path: string, bearer?: string) => {
      const r = request(app).get(path);
      return bearer ? r.set("authorization", `Bearer ${bearer}`) : r;
    };
    const factFor = async (bearer?: string) => (await authed(`/facts/${f}`, bearer)).body;
    assert.equal((await factFor(owner.bearer)).viewerOwns, true, "the submitter owns the fact");
    assert.equal((await factFor(other.bearer)).viewerOwns, false);
    assert.equal((await factFor()).viewerOwns, false, "signed out owns nothing");
    const overhypeFor = async (bearer?: string) => (await authed(`/overhypes/${(await db.select().from(overhypesTable).where(eq(overhypesTable.id, m)))[0]!.permalinkSlug}`, bearer)).body;
    assert.equal((await overhypeFor(owner.bearer)).viewerOwns, true, "the maker owns the Overhype");
    assert.equal((await overhypeFor(other.bearer)).viewerOwns, false);
    const commentsFor = async (bearer?: string) => (await authed(`/facts/${f}/comments`, bearer)).body.comments.find((x: { id: number }) => x.id === c!.id);
    assert.equal((await commentsFor(owner.bearer)).viewerOwns, true, "the author owns the comment");
    assert.equal((await commentsFor(other.bearer)).viewerOwns, false);

    // A fact with no submitter has no owner: anyone may react.
    const ownerless = await fact();
    assert.equal((await toggle(app, owner.bearer, "fact", ownerless, "like")).status, 200, "an ownerless fact takes reactions");
  });
});
});
