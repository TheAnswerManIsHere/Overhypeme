/**
 * Launch Phase 9, increment 1 (plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md;
 * Issue #1497): the comment trust gate, the AI screen as an assessment, the
 * per-account limit, author delete, the comment count, the startup step that
 * no longer approves anything, and migration 0197's backfill.
 *
 * Each invariant is tested in general, with its negative cases:
 *   - trust is exactly TRUST_THRESHOLD distinct comments a person approved; a
 *     screened, an unattributed and a re-approved comment do not count;
 *   - every screen failure is a hold; nothing the screen says moves a comment
 *     a person or its author has already acted on;
 *   - facts.comment_count equals the visible comments after every transition.
 */

import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import {
  usersTable, factsTable, commentsTable, reactionsTable, activityFeedTable, rateLimitCountersTable,
} from "@workspace/db/schema";
import { and, eq, inArray, like, sql } from "drizzle-orm";

import factsRouter from "../routes/facts.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import {
  TRUST_THRESHOLD, postComment, approveComment, rejectComment, deleteComment, recordSuggestion, humanApprovedCount,
} from "../lib/comments/lifecycle.js";
import { __setCommentAssessorForTest, assessComment, type CommentAssessment } from "../lib/comments/screening.js";
import { commentVisible } from "../lib/comments/visibility.js";
import { ensureSchema } from "../lib/seed.js";

const PREFIX = "t_comments_p9_";
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(factsRouter);
  return app;
}

async function createUser(opts: { isAdmin?: boolean } = {}): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, isAdmin: opts.isAdmin ?? false });
  return id;
}

async function bearer(userId: string): Promise<string> {
  return createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t" }, userId);
}

async function createFact(): Promise<number> {
  const row = await insertLiveFact({
    text: `${PREFIX}${randomUUID()}`,
    canonicalText: "x",
    enrichment: buildPlaceholderFactEnrichment(),
  }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

async function storedCount(factId: number): Promise<number> {
  const [f] = await db.select({ n: factsTable.commentCount }).from(factsTable).where(eq(factsTable.id, factId));
  return f.n;
}

async function visibleCount(factId: number): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(commentsTable)
    .where(and(eq(commentsTable.factId, factId), commentVisible()));
  return n;
}

async function assertCountHolds(factId: number, label: string): Promise<void> {
  assert.equal(await storedCount(factId), await visibleCount(factId), `comment_count equals the visible comments: ${label}`);
}

/** Give `userId` n comments a person approved. */
async function makeTrusted(userId: string, adminId: string, factId: number, n = TRUST_THRESHOLD): Promise<void> {
  for (let i = 0; i < n; i++) {
    const c = await postComment({ factId, authorId: userId, text: `seed ${i}`, isAdmin: false });
    await approveComment(c.id, adminId);
  }
}

const fixed = (a: CommentAssessment) => async () => a;

async function cleanup() {
  const users = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`))).map((u) => u.id);
  if (factIds.length) await db.delete(commentsTable).where(inArray(commentsTable.factId, factIds));
  if (users.length) {
    await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, users));
    await db.delete(reactionsTable).where(inArray(reactionsTable.userId, users));
    await db.delete(rateLimitCountersTable).where(like(rateLimitCountersTable.keyRaw, `%${PREFIX}%`));
  }
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  if (users.length) await db.execute(sql`DELETE FROM sessions WHERE sess::text LIKE ${"%" + PREFIX + "%"}`).catch(() => undefined);
  if (users.length) await db.delete(usersTable).where(inArray(usersTable.id, users));
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("comments.phase9", () => {
before(cleanup);
after(cleanup);
afterEach(() => __setCommentAssessorForTest(null));

describe("trust: exactly TRUST_THRESHOLD comments a person approved", () => {
  it("holds a new member's comments, whatever the screen says, until the threshold", async () => {
    __setCommentAssessorForTest(fixed({ verdict: "publish", reason: "fine" }));
    const admin = await createUser({ isAdmin: true });
    const member = await createUser();
    const fact = await createFact();
    for (let i = 0; i < TRUST_THRESHOLD; i++) {
      const c = await postComment({ factId: fact, authorId: member, text: `new ${i}`, isAdmin: false });
      assert.equal(c.status, "pending", `comment ${i + 1} is held`);
      assert.equal(c.holdReason, "new_member");
      await approveComment(c.id, admin);
    }
    const next = await postComment({ factId: fact, authorId: member, text: "now trusted", isAdmin: false });
    assert.equal(next.status, "approved");
    assert.equal(next.approval, "screened");
    await assertCountHolds(fact, "after trust");
  });

  it("does not count a screened, an unattributed, or a re-approved comment", async () => {
    __setCommentAssessorForTest(fixed({ verdict: "publish", reason: "fine" }));
    const admin = await createUser({ isAdmin: true });
    const member = await createUser();
    const fact = await createFact();
    await makeTrusted(member, admin, fact, TRUST_THRESHOLD - 1);
    // Approving the same comment again is one comment, not two.
    const [one] = await db.select().from(commentsTable).where(and(eq(commentsTable.authorId, member), eq(commentsTable.approval, "human"))).limit(1);
    await approveComment(one.id, admin);
    // An unattributed historical approval and a screened one.
    await db.insert(commentsTable).values([
      { factId: fact, authorId: member, text: "old", status: "approved", approval: "unattributed" },
      { factId: fact, authorId: member, text: "screened", status: "approved", approval: "screened" },
    ]);
    assert.equal(await humanApprovedCount(member), TRUST_THRESHOLD - 1);
    const c = await postComment({ factId: fact, authorId: member, text: "still new", isAdmin: false });
    assert.equal(c.status, "pending");
    assert.equal(c.holdReason, "new_member");
  });

  it("an admin's comment posts at once as a person's approval", async () => {
    const admin = await createUser({ isAdmin: true });
    const fact = await createFact();
    const c = await postComment({ factId: fact, authorId: admin, text: "admin", isAdmin: true });
    assert.equal(c.status, "approved");
    assert.equal(c.approval, "human");
    await assertCountHolds(fact, "admin post");
  });
});

describe("the screen holds; it never rejects, and every failure is a hold", () => {
  const cases: [string, (t: string) => Promise<CommentAssessment>, string][] = [
    ["a hold verdict", fixed({ verdict: "hold", reason: "looks like spam" }), "screen_held"],
    ["unavailable", fixed({ verdict: "unavailable" }), "screen_unavailable"],
    ["a thrown error", async () => { throw new Error("down"); }, "screen_unavailable"],
    ["a timeout", async () => { throw Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }); }, "screen_unavailable"],
  ];
  for (const [name, impl, reason] of cases) {
    it(`${name} holds a trusted member's comment`, async () => {
      const admin = await createUser({ isAdmin: true });
      const member = await createUser();
      const fact = await createFact();
      await makeTrusted(member, admin, fact);
      __setCommentAssessorForTest(impl);
      const c = await postComment({ factId: fact, authorId: member, text: "hmm", isAdmin: false });
      assert.equal(c.status, "pending");
      assert.equal(c.holdReason, reason);
      await assertCountHolds(fact, name);
    });
  }

  it("malformed model output is unavailable, not a verdict; the call is one submission within the budget", async () => {
    __setCommentAssessorForTest(null);
    const { __setUtilityLLMClientForTest } = await import("../lib/utilityLLM.js");
    const { SCREEN_TIME_BUDGET_MS } = await import("../lib/comments/screening.js");
    for (const content of ["not json", "{}", '{"hold":"yes"}', ""]) {
      let options: { timeout?: number; maxRetries?: number } = {};
      __setUtilityLLMClientForTest({
        chat: { completions: { create: async (_p: unknown, o: typeof options) => { options = o; return { choices: [{ message: { content } }] }; } } },
      } as unknown as Parameters<typeof __setUtilityLLMClientForTest>[0]);
      assert.deepEqual(await assessComment("x"), { verdict: "unavailable" }, JSON.stringify(content));
      assert.equal(options.maxRetries, 0, "no SDK retries: the timeout is the whole budget");
      assert.equal(options.timeout, SCREEN_TIME_BUDGET_MS);
    }
    __setUtilityLLMClientForTest(null);
  });

  it("a suggestion that arrives after a person acted moves nothing", async () => {
    const admin = await createUser({ isAdmin: true });
    const member = await createUser();
    const fact = await createFact();
    const [row] = await db.insert(commentsTable).values({ factId: fact, authorId: member, text: "late", status: "pending", holdReason: "new_member" }).returning();
    await rejectComment(row.id, null);
    await recordSuggestion(row.id, { verdict: "publish", reason: "fine" });
    const [after] = await db.select().from(commentsTable).where(eq(commentsTable.id, row.id));
    assert.equal(after.status, "rejected");
    assert.equal(after.aiSuggestion, null);
    // And while still waiting, only the suggestion is written.
    const [waiting] = await db.insert(commentsTable).values({ factId: fact, authorId: member, text: "wait", status: "pending", holdReason: "new_member" }).returning();
    await recordSuggestion(waiting.id, { verdict: "hold", reason: "spam" });
    const [w] = await db.select().from(commentsTable).where(eq(commentsTable.id, waiting.id));
    assert.equal(w.status, "pending");
    assert.equal(w.aiSuggestion, "hold");
    assert.equal(w.aiReason, "spam");
    void admin;
  });
});

describe("the comment count follows every transition", () => {
  it("approve, re-approve, reject and delete keep comment_count equal to the visible comments", async () => {
    const admin = await createUser({ isAdmin: true });
    const member = await createUser();
    const fact = await createFact();
    const a = await postComment({ factId: fact, authorId: member, text: "a", isAdmin: false });
    const b = await postComment({ factId: fact, authorId: member, text: "b", isAdmin: false });
    await assertCountHolds(fact, "two held");
    await approveComment(a.id, admin);
    await approveComment(a.id, admin);
    await assertCountHolds(fact, "approved twice");
    await approveComment(b.id, admin);
    await rejectComment(a.id, "no");
    await assertCountHolds(fact, "one rejected");
    await deleteComment(b.id, { admin: true });
    await assertCountHolds(fact, "visible one deleted");
    await deleteComment(a.id, { admin: true });
    await assertCountHolds(fact, "rejected one deleted");
    assert.equal(await storedCount(fact), 0);
  });
});

describe("routes", () => {
  it("a held comment is shown only to its author, marked waiting", async () => {
    const member = await createUser();
    const other = await createUser();
    const fact = await createFact();
    const app = makeApp();
    const post = await request(app).post(`/facts/${fact}/comments`)
      .set("Authorization", `Bearer ${await bearer(member)}`).send({ text: "first!" });
    assert.equal(post.status, 201);
    assert.equal(post.body.status, "held");
    assert.equal(post.body.holdReason, "new_member");

    const mine = await request(app).get(`/facts/${fact}/comments`).set("Authorization", `Bearer ${await bearer(member)}`);
    assert.equal(mine.body.total, 0, "a waiting comment is never counted");
    assert.equal(mine.body.comments.length, 1);
    assert.equal(mine.body.comments[0].pending, true);

    const theirs = await request(app).get(`/facts/${fact}/comments`).set("Authorization", `Bearer ${await bearer(other)}`);
    assert.equal(theirs.body.comments.length, 0);
    const anon = await request(app).get(`/facts/${fact}/comments`);
    assert.equal(anon.body.comments.length, 0);
  });

  it("an author deletes their own comment and its reactions; anyone else gets not found", async () => {
    const admin = await createUser({ isAdmin: true });
    const member = await createUser();
    const other = await createUser();
    const fact = await createFact();
    const c = await postComment({ factId: fact, authorId: member, text: "bye", isAdmin: false });
    await approveComment(c.id, admin);
    await db.insert(reactionsTable).values({ userId: other, targetType: "comment", targetId: c.id, reactionTypes: ["love"] });
    const app = makeApp();

    const denied = await request(app).delete(`/comments/${c.id}`).set("Authorization", `Bearer ${await bearer(other)}`);
    assert.equal(denied.status, 404);
    const anon = await request(app).delete(`/comments/${c.id}`);
    assert.equal(anon.status, 401);

    const ok = await request(app).delete(`/comments/${c.id}`).set("Authorization", `Bearer ${await bearer(member)}`);
    assert.equal(ok.status, 204);
    assert.equal((await db.select().from(commentsTable).where(eq(commentsTable.id, c.id))).length, 0);
    assert.equal((await db.select().from(reactionsTable).where(and(eq(reactionsTable.targetType, "comment"), eq(reactionsTable.targetId, c.id)))).length, 0);
    await assertCountHolds(fact, "author delete");
  });

  it("refuses a sixth comment in ten minutes, and never refuses an admin", async () => {
    const member = await createUser();
    const admin = await createUser({ isAdmin: true });
    const fact = await createFact();
    const app = makeApp();
    const m = await bearer(member);
    for (let i = 0; i < 5; i++) {
      const r = await request(app).post(`/facts/${fact}/comments`).set("Authorization", `Bearer ${m}`).send({ text: `c${i}` });
      assert.equal(r.status, 201, `comment ${i + 1}`);
    }
    const sixth = await request(app).post(`/facts/${fact}/comments`).set("Authorization", `Bearer ${m}`).send({ text: "c6" });
    assert.equal(sixth.status, 429);
    assert.ok(sixth.body.retryAfterSeconds > 0);
    assert.equal((await db.select().from(commentsTable).where(eq(commentsTable.authorId, member))).length, 5, "nothing written when refused");

    const a = await bearer(admin);
    for (let i = 0; i < 7; i++) {
      const r = await request(app).post(`/facts/${fact}/comments`).set("Authorization", `Bearer ${a}`).send({ text: `a${i}` });
      assert.equal(r.status, 201, `admin comment ${i + 1}`);
    }
  });
});

describe("startup and the migration", () => {
  it("a restart leaves an aged waiting comment waiting", async () => {
    const member = await createUser();
    const fact = await createFact();
    const [row] = await db.insert(commentsTable).values({
      factId: fact, authorId: member, text: "old and waiting", status: "pending", holdReason: "new_member",
      createdAt: new Date(Date.now() - 3 * 60 * 60_000),
    }).returning();
    await ensureSchema();
    const [after] = await db.select().from(commentsTable).where(eq(commentsTable.id, row.id));
    assert.equal(after.status, "pending");
  });

  it("0197's backfill credits only evidenced human approvals, keeps every comment visible, and re-runs as a no-op", async () => {
    const member = await createUser();
    const fact = await createFact();
    const [evidenced, automatic, waiting] = await db.insert(commentsTable).values([
      { factId: fact, authorId: member, text: "evidenced", status: "approved" },
      { factId: fact, authorId: member, text: "automatic", status: "approved" },
      { factId: fact, authorId: member, text: "waiting", status: "pending" },
    ]).returning();
    await db.insert(activityFeedTable).values({
      userId: member, actionType: "comment_approved", message: "approved", metadata: { commentId: evidenced.id, factId: fact },
    });
    await db.update(factsTable).set({ commentCount: 99 }).where(eq(factsTable.id, fact));

    const here = path.dirname(fileURLToPath(import.meta.url));
    const migration = readFileSync(path.resolve(here, "../../../../lib/db/migrations/0197_comment_trust.sql"), "utf8");
    // The backfill recounts every fact in the database and stamps every
    // approved comment, including other test files' rows in this shared test
    // database (a facts fixture with a stored count of 5 and no comments read
    // back 0: PR #1514's CI). So it runs, and is read, inside a transaction
    // that is rolled back: what it did is asserted, and nothing outlives it.
    class Rollback extends Error {}
    await assert.rejects(db.transaction(async (tx) => {
      // 0197 ran when comments still had `flagged`, which 0208 (launch Phase 9,
      // increment 3) dropped: put it back, as it was, inside this transaction.
      await tx.execute(sql`ALTER TABLE comments ADD COLUMN IF NOT EXISTS flagged boolean NOT NULL DEFAULT false`);
      for (let run = 0; run < 2; run++) {
        await tx.execute(sql.raw(migration));
        const rows = await tx.select().from(commentsTable).where(eq(commentsTable.factId, fact));
        const by = new Map(rows.map((r) => [r.id, r]));
        assert.equal(by.get(evidenced.id)!.approval, "human", `run ${run + 1}`);
        assert.equal(by.get(automatic.id)!.approval, "unattributed", `run ${run + 1}`);
        assert.equal(by.get(waiting.id)!.approval, null);
        assert.equal(by.get(waiting.id)!.status, "pending");
        const [f] = await tx.select({ n: factsTable.commentCount }).from(factsTable).where(eq(factsTable.id, fact));
        assert.equal(f!.n, 2, "recounted from the visible comments");
      }
      const human = await tx.select({ id: commentsTable.id }).from(commentsTable).where(and(eq(commentsTable.authorId, member), eq(commentsTable.approval, "human")));
      assert.equal(human.length, 1);
      throw new Rollback();
    }), Rollback);
  });
});
});
