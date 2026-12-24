/**
 * @purpose The phone Facts page card's picture choice (Issue #1673; plan PLAN_FACTS_HERO_HARDENING.md, Testing Plan): the member's own finished, live, unrestricted Overhype of themselves wins over newer ones of a friend or a pet and over more than twenty newer pictures; an older picture with no recorded subject counts only when drawn as a person; with none, the example the fact page shows first (the first offered gag with an approved male example, chosen by the same rule as `availableGags`, in a fixed number of statements per batch), else nothing; each with the shape it was drawn in.
 * @subsystem public-site
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";

import { db, pool } from "@workspace/db";
import { contentRestrictionsTable, factGagDescriptionsTable, factGagsTable, factGagExamplesTable, factsTable, imagePromptAttemptsTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE, PLACEHOLDER_CORE_SCENE_OVERRIDE, type VisualPromptStrategyOverride } from "@workspace/api-zod";
import { eq, inArray, like } from "drizzle-orm";

import factsRouter from "../routes/facts.js";
import { heroPictures, ownHeroPictures } from "../lib/heroPictures.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { giveExampleSet, TEST_PLACEMENT } from "./helpers/gagExampleSets.js";
import { availableGags, exampleImagePath, offeredExamplePictures } from "../lib/gags/resolver.js";

const PREFIX = "t-hero-";
const factIds: number[] = [];

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Member", pronouns: "they/them",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  return id;
}

async function fact(): Promise<number> {
  const f = await insertLiveFact(
    { text: `{NAME} out-stares a hero ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} audits the sun." }),
  );
  factIds.push(f.id);
  return f.id;
}

type Subject = { kind: "me" | "pet" | "someone"; name: string; pronouns: string | null } | null;

/** A finished, live Overhype: its attempt and its delivered image. Returns the image's storage path. */
async function overhype(userId: string, factId: number, subject: Subject, renderMode = "human_identity_i2i", renderControls: object = {}): Promise<string> {
  return (await overhypeRow(userId, factId, subject, renderMode, renderControls)).storagePath;
}

async function overhypeRow(userId: string, factId: number, subject: Subject, renderMode = "human_identity_i2i", renderControls: object = {}, extra: object = {}): Promise<{ storagePath: string; imageId: number }> {
  const [a] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId, generationMode: "i2i", subjectRenderMode: renderMode, targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x", memberSubject: subject,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const storagePath = `/objects/${randomUUID()}.png`;
  const [img] = await db.insert(userAiImagesTable).values({ userId, factId, gender: "neutral", storagePath, imageType: "member_picture", attemptId: a!.id, permalinkSlug: randomUUID().slice(0, 12), ...extra } as never).returning({ id: userAiImagesTable.id });
  return { storagePath, imageId: img!.id };
}

const scene = (text: string): VisualPromptStrategyOverride => withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text });

/** A live fact with gags approved in the order given (slot 1, 2, …). */
async function gagFact(...scenes: string[]): Promise<{ factId: number; gagIds: number[] }> {
  const f = await insertLiveFact({ text: `{NAME} out-stares a hero ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() }, scene(scenes[0]!));
  factIds.push(f.id);
  const gagIds = [f.gags[0]!.id];
  for (const [i, text] of scenes.slice(1).entries()) {
    const [row] = await db.insert(factGagsTable).values({ factId: f.id, slot: i + 2, approvedContent: scene(text) as never, approvedCarriedOver: true }).returning({ id: factGagsTable.id });
    gagIds.push(row!.id);
  }
  return { factId: f.id, gagIds };
}

/** An approved example set on a gag; returns the male example's attempt, its shape set as given. */
async function example(factId: number, gagId: number, aspectRatio?: string): Promise<number> {
  const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved");
  if (aspectRatio) await db.update(imagePromptAttemptsTable).set({ renderControls: { aspectRatio } as never }).where(eq(imagePromptAttemptsTable.id, ids.male));
  return ids.male;
}

/** The single-fact rule the batch reader must agree with. */
async function expectedExample(factId: number): Promise<number | undefined> {
  return (await availableGags(factId)).find((g) => g.examples.male != null)?.examples.male ?? undefined;
}

/** Statements sent to the database while `fn` runs (every pooled client, transactions included). */
async function countStatements(fn: () => Promise<unknown>): Promise<number> {
  let n = 0;
  const restore: (() => void)[] = [];
  const connect = pool.connect.bind(pool) as () => Promise<{ query: (...a: unknown[]) => unknown }>;
  // pool.query checks a client out with a callback; a transaction awaits one. Both are counted.
  (pool as unknown as { connect: unknown }).connect = async (cb?: (err: unknown, c?: unknown) => void) => {
    const c = await connect();
    const q = c.query;
    c.query = (...a: unknown[]) => { n++; return q.apply(c, a); };
    // Deleted, not assigned back: `query` is the class's own method, and a copy left on a pooled
    // connection hides it from the next test that patches the class (Issue #2248).
    restore.push(() => { delete (c as Partial<typeof c>).query; });
    if (cb) { cb(undefined, c); return; }
    return c;
  };
  try { await fn(); } finally {
    (pool as unknown as { connect: unknown }).connect = connect;
    restore.forEach((r) => r());
  }
  return n;
}

/** How many of the pool's idle connections carry a `query` of their own. */
async function wrappedConnections(): Promise<number> {
  const held = await Promise.all(Array.from({ length: pool.idleCount }, () => pool.connect()));
  const own = held.filter((c) => Object.hasOwn(c, "query")).length;
  held.forEach((c) => c.release());
  return own;
}

const urlOf = (storagePath: string) => `/api/memes/ai-user/image?storagePath=${encodeURIComponent(storagePath)}`;
const ME: Subject = { kind: "me", name: "Member", pronouns: "they/them" };
const FRIEND: Subject = { kind: "someone", name: "Sam", pronouns: "he/him" };
const PET: Subject = { kind: "pet", name: "Rex", pronouns: null };

async function cleanup(): Promise<void> {
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  if (factIds.length) {
    await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
    const gags = db.select({ id: factGagsTable.id }).from(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    await db.delete(factGagExamplesTable).where(inArray(factGagExamplesTable.gagId, gags));
    await db.delete(factGagDescriptionsTable).where(inArray(factGagDescriptionsTable.gagId, gags));
    await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
    await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  }
}

describe("the hero card's picture (Issue #1673)", () => {
  before(cleanup);
  after(cleanup);

  it("an Overhype of the member wins over newer ones of a friend and a pet, and over twenty-one newer pictures", async () => {
    const userId = await member();
    const f = await fact();
    const mine = await overhype(userId, f, ME);
    await overhype(userId, f, FRIEND);
    await overhype(userId, f, PET, "nonhuman_subject_i2i");
    const other = await fact();
    for (let i = 0; i < 21; i++) await overhype(userId, other, FRIEND);
    const got = await ownHeroPictures(userId, [f]);
    assert.equal(got.get(f)?.imageUrl, urlOf(mine));
  });

  it("the newest of the member's own pictures is the one shown", async () => {
    const userId = await member();
    const f = await fact();
    await overhype(userId, f, ME);
    const newer = await overhype(userId, f, ME);
    assert.equal((await ownHeroPictures(userId, [f])).get(f)?.imageUrl, urlOf(newer));
  });

  it("an older picture with no recorded subject counts only when it was drawn as a person", async () => {
    const userId = await member();
    const person = await fact();
    const pet = await fact();
    const old = await overhype(userId, person, null, "human_identity_i2i");
    await overhype(userId, pet, null, "nonhuman_subject_i2i");
    const got = await ownHeroPictures(userId, [person, pet]);
    assert.equal(got.get(person)?.imageUrl, urlOf(old));
    assert.equal(got.has(pet), false);
  });

  it("only friends' pictures, or another member's, leave no own picture", async () => {
    const userId = await member();
    const someoneElse = await member();
    const f = await fact();
    await overhype(userId, f, FRIEND);
    await overhype(someoneElse, f, ME);
    assert.equal((await ownHeroPictures(userId, [f])).has(f), false);
    const [p] = await heroPictures([f], userId);
    assert.notEqual(p!.source, "own");
  });

  it("signed out, the route answers each fact with the example or nothing, never an own picture", async () => {
    const userId = await member();
    const f = await fact();
    await overhype(userId, f, ME);
    const app = buildTestApp({ kind: "unauthenticated" }, factsRouter);
    const res = await request(app).get(`/api/facts/hero-pictures?ids=${f}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.pictures.length, 1);
    assert.equal(res.body.pictures[0].factId, f);
    assert.notEqual(res.body.pictures[0].source, "own");
    const bad = await request(app).get("/api/facts/hero-pictures?ids=abc");
    assert.equal(bad.status, 400);
  });
  it("a deleted or report-restricted Overhype of the member is never shown; an older live one is", async () => {
    const userId = await member();
    const f = await fact();
    const live = await overhype(userId, f, ME);
    await overhypeRow(userId, f, ME, "human_identity_i2i", {}, { deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) });
    const restricted = await overhypeRow(userId, f, ME);
    await db.insert(contentRestrictionsTable).values({ targetKind: "overhype", targetKey: String(restricted.imageId), cause: "member_threshold" } as never);
    assert.equal((await ownHeroPictures(userId, [f])).get(f)?.imageUrl, urlOf(live));
  });

  it("each picture carries the shape it was drawn in, portrait when unrecorded; none has none", async () => {
    const userId = await member();
    const wide = await fact();
    const square = await fact();
    const plain = await fact();
    await overhype(userId, wide, ME, "human_identity_i2i", { aspectRatio: "landscape" });
    await overhype(userId, square, ME, "human_identity_i2i", { aspectRatio: "square" });
    await overhype(userId, plain, ME);
    const bare = await gagFact("{NAME} has no example.");
    const shapes = (await heroPictures([wide, square, plain, bare.factId], userId)).map((p) => [p.source, p.shape]);
    assert.deepEqual(shapes, [["own", "landscape"], ["own", "square"], ["own", "portrait"], [null, null]]);
  });

  it("the example is the first offered gag with an approved male example, as availableGags offers them, in its shape", async () => {
    // First gag has an example.
    const first = await gagFact("{NAME} one.", "{NAME} two.");
    const firstEx = await example(first.factId, first.gagIds[0]!, "landscape");
    await example(first.factId, first.gagIds[1]!);
    // First gag has none: the next gag's example, as the fact page shows first.
    const skip = await gagFact("{NAME} one.", "{NAME} two.");
    const skipEx = await example(skip.factId, skip.gagIds[1]!);
    // A removed gag's example is never used.
    const removed = await gagFact("{NAME} one.", "{NAME} two.");
    await example(removed.factId, removed.gagIds[0]!);
    const removedEx = await example(removed.factId, removed.gagIds[1]!);
    await db.update(factGagsTable).set({ removedAt: new Date() }).where(eq(factGagsTable.id, removed.gagIds[0]!));
    // An unpublished (draft-only) gag is never offered.
    const draft = await gagFact("{NAME} one.");
    const [draftGag] = await db.insert(factGagsTable).values({ factId: draft.factId, slot: 2, pendingContent: scene("{NAME} draft.") as never }).returning({ id: factGagsTable.id });
    await example(draft.factId, draftGag!.id);
    // The stand-in is never offered.
    const standIn = await gagFact(PLACEHOLDER_CORE_SCENE_OVERRIDE);
    await example(standIn.factId, standIn.gagIds[0]!);
    // A fact that is not public offers nothing.
    const hidden = await gagFact("{NAME} one.");
    await example(hidden.factId, hidden.gagIds[0]!);
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, hidden.factId));
    // No gag with an example at all.
    const none = await gagFact("{NAME} one.");

    const cases = [first, skip, removed, draft, standIn, hidden, none].map((c) => c.factId);
    const got = await offeredExamplePictures(cases);
    for (const id of cases) assert.equal(got.get(id)?.attemptId, await expectedExample(id), `fact ${id} agrees with availableGags`);
    assert.equal(got.get(first.factId)?.attemptId, firstEx);
    assert.equal(got.get(skip.factId)?.attemptId, skipEx);
    assert.equal(got.get(removed.factId)?.attemptId, removedEx);
    for (const id of [draft.factId, standIn.factId, hidden.factId, none.factId]) assert.equal(got.has(id), false, `fact ${id} has no example`);

    const pictures = await heroPictures([first.factId, none.factId], null);
    assert.deepEqual(pictures, [
      { factId: first.factId, imageUrl: exampleImagePath(firstEx), source: "example", shape: "landscape", faceMask: TEST_PLACEMENT },
      { factId: none.factId, imageUrl: null, source: null, shape: null, faceMask: null },
    ]);
  });

  it("the example read takes the same number of statements for one fact as for many", async () => {
    const facts: number[] = [];
    for (let i = 0; i < 6; i++) {
      const g = await gagFact("{NAME} one.", "{NAME} two.");
      await example(g.factId, g.gagIds[i % 2]!);
      facts.push(g.factId);
    }
    const one = await countStatements(() => heroPictures(facts.slice(0, 1), null));
    const many = await countStatements(() => heroPictures(facts, null));
    assert.ok(one > 0, "the counter sees the reads");
    assert.equal(many, one);
    assert.equal(await wrappedConnections(), 0, "counting leaves every pooled connection as it was");
  });

  it("the route answers each distinct fact once, in order, never cached; malformed or over fifty ids are refused", async () => {
    const f = await fact();
    const g = await fact();
    const app = buildTestApp({ kind: "unauthenticated" }, factsRouter);
    const res = await request(app).get(`/api/facts/hero-pictures?ids=${f},${g},${f}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.pictures.map((p: { factId: number }) => p.factId), [f, g]);
    assert.match(res.headers["cache-control"] ?? "", /no-store/);
    const fiftyOne = Array.from({ length: 51 }, (_, i) => i + 1).join(",");
    for (const q of ["", "ids=", "ids=1,,2", "ids=-1", `ids=${fiftyOne}`]) {
      assert.equal((await request(app).get(`/api/facts/hero-pictures?${q}`)).status, 400, q);
    }
  });
});
