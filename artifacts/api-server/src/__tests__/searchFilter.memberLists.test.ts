/**
 * The shared filter on every other member list (plan
 * docs/plans/PLAN_SEARCH_AND_FILTER.md §2–3, increment 3). For each list:
 *   - complete over the domain: a match beyond the first page, or behind the
 *     old cap, is found, because the predicate runs in the reader before
 *     paging and before any cap; a filtered first page says how many match;
 *   - the filter only narrows: another member's items, and items the list's
 *     own rule leaves out, never appear under any filter;
 *   - names (Q8): the owner's Library matches a meme's caption and an
 *     Overhype's subject name; a creator page never does;
 *   - Recently deleted matches its kind labels, never a storage path or an id;
 *   - Activity matches what its card shows.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import {
  activityFeedTable, contentRestrictionsTable, factsTable, imagePromptAttemptsTable, memesTable, reactionsTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { and, eq, inArray, like } from "drizzle-orm";

import usersRouter from "../routes/users.js";
import handlesRouter from "../routes/handles.js";
import reviewsRouter from "../routes/reviews.js";
import activityRouter from "../routes/activity.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { deletionStamp } from "../lib/contentVisibility.js";
import { generatePermalinkSlug } from "../lib/permalinkSlug.js";

const USER_PREFIX = "t_sfml_";
/**
 * Eight random letters, never a digit: every word this file gives an item
 * carries RUN, and the words are matched as substrings, so a digit in RUN
 * could spell an item's numeric id and make "never by its id" match the item
 * by its words (#1693). Each hex digit 0–9 maps to a letter g–p, keeping
 * sixteen symbols per character.
 */
const RUN = randomUUID().replace(/-/g, "").slice(0, 8).replace(/[0-9]/g, (d) => "ghijklmnop"[Number(d)]!);
/** A word no other test's data carries. */
const K = `sfml${RUN}`;
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(usersRouter, handlesRouter, reviewsRouter, activityRouter);
  return app;
}

async function createUser(displayName: string, handle?: string): Promise<{ id: string; bearer: string }> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, membershipTier: "registered", displayName, emailVerifiedAt: new Date(), ...(handle ? { handle } : {}),
  });
  const sessionData: SessionData = { user: { id } as unknown as SessionData["user"], access_token: "test-token" };
  return { id, bearer: `Bearer ${await createSession(sessionData, id)}` };
}

async function fact(text: string, submittedById?: string): Promise<number> {
  const row = await insertLiveFact({ text, enrichment: buildPlaceholderFactEnrichment(), ...(submittedById ? { submittedById } : {}) }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

async function memes(ownerId: string, rows: { factId: number; caption: string | null; isPublic?: boolean; deleted?: boolean }[], deletedAt?: Date): Promise<{ id: number; slug: string }[]> {
  const stamp = await deletionStamp(deletedAt);
  const values = rows.map((r) => {
    const slug = generatePermalinkSlug();
    return {
      factId: r.factId, createdById: ownerId, templateId: "legacy", renderedFactText: r.caption,
      imageUrl: `/api/memes/${slug}/image`, permalinkSlug: slug, isPublic: r.isPublic ?? true,
      ...(r.deleted ? stamp : {}),
    };
  });
  return db.insert(memesTable).values(values as never).returning({ id: memesTable.id, slug: memesTable.permalinkSlug });
}

async function overhype(ownerId: string, factId: number, subject: string, opts: { isPublic?: boolean; deleted?: boolean } = {}): Promise<number> {
  const storagePath = `ai-images/${USER_PREFIX}${randomUUID()}.jpg`;
  const [attempt] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId: ownerId, renderJobId: randomUUID(), generatedImageObjectPath: storagePath,
    generationMode: "i2i", subjectRenderMode: "nonhuman_subject_i2i", targetEngine: "nano_banana_2",
    sourceImageAnalysis: {} as never, identityPolicy: {} as never,
    factEnrichmentSnapshot: buildPlaceholderFactEnrichment() as never, archetypeStrategyVersion: "v2",
    renderControls: { aspectRatio: "portrait", promptIdentity: { version: 1, name: subject, pronouns: "he/him", source: "pet" } } as never,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const [row] = await db.insert(userAiImagesTable).values({
    userId: ownerId, factId, gender: "neutral", storagePath, imageType: "member_picture", attemptId: attempt!.id,
    permalinkSlug: generatePermalinkSlug(), isPublic: opts.isPublic ?? true, ...(opts.deleted ? await deletionStamp() : {}),
  }).returning({ id: userAiImagesTable.id });
  return row!.id;
}

async function get(app: Express, bearer: string | null, path: string, query: Record<string, string> = {}) {
  const req = request(app).get(path).query(query);
  const res = await (bearer ? req.set("authorization", bearer) : req);
  assert.equal(res.status, 200, `${path} ${JSON.stringify(query)}: ${JSON.stringify(res.body)}`);
  return res.body;
}

const restricted: { kind: "meme" | "overhype"; key: string }[] = [];
async function restrict(kind: "meme" | "overhype", id: number) {
  await db.insert(contentRestrictionsTable).values({ targetKind: kind, targetKey: String(id), cause: "report" });
  restricted.push({ kind, key: String(id) });
}

async function cleanup() {
  for (const r of restricted) {
    await db.delete(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, r.kind), eq(contentRestrictionsTable.targetKey, r.key)));
  }
  const users = await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  const ids = users.map((u) => u.id);
  if (ids.length) {
    await db.delete(reactionsTable).where(inArray(reactionsTable.userId, ids));
    await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, ids));
    await db.delete(memesTable).where(inArray(memesTable.createdById, ids));
    await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.userId, ids));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.userId, ids));
    await db.delete(factsTable).where(inArray(factsTable.submittedById, ids));
  }
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

before(cleanup);
after(cleanup);

describe("Library: Liked has its own paged, ordered, filtered read", () => {
  it("finds a match beyond the first page, newest reaction first, and never another member's", async () => {
    const app = makeApp();
    const me = await createUser("Liker");
    const other = await createUser("Other");
    const target = await fact(`{NAME} juggles ${K} comets`);
    // Several emotions on one fact are one person's one row: listed once, counted once (Issue #1625).
    await db.insert(reactionsTable).values({ userId: me.id, targetType: "fact", targetId: target, reactionTypes: ["like", "fire", "love"] });
    // A fact the member only 👎'd is not liked.
    const disliked = await fact(`{NAME} juggles ${K} moons`);
    await db.insert(reactionsTable).values({ userId: me.id, targetType: "fact", targetId: disliked, reactionTypes: ["dislike"] });
    const fillers: number[] = [];
    for (let i = 0; i < 25; i++) fillers.push(await fact(`{NAME} filler ${K} ${i}`));
    await db.insert(reactionsTable).values(fillers.map((targetId) => ({ userId: me.id, targetType: "fact", targetId, reactionTypes: ["fire"] })));
    const otherOnly = await fact(`{NAME} juggles ${K} planets`);
    await db.insert(reactionsTable).values({ userId: other.id, targetType: "fact", targetId: otherOnly, reactionTypes: ["like"] });

    const first = await get(app, me.bearer, "/users/me/liked");
    assert.equal(first.facts.length, 24);
    assert.equal(first.facts[0].id, fillers[24], "newest reaction first");
    assert.ok(first.nextCursor);
    assert.equal(first.matches, null, "no filter, no count");

    const filtered = await get(app, me.bearer, "/users/me/liked", { q: `juggles ${K}` });
    assert.deepEqual(filtered.facts.map((f: { id: number }) => f.id), [target], "the oldest like is found once, and neither the other member's nor a 👎 is");
    assert.equal(filtered.matches, 1);

    await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, [target]));
    assert.deepEqual((await get(app, me.bearer, "/users/me/liked", { q: `juggles ${K}` })).facts, [], "a fact no longer public stays out under any filter");
    assert.equal((await request(app).get("/users/me/liked")).status, 401);
    assert.equal((await request(app).get("/users/me/liked").set("authorization", me.bearer).query({ q: "x".repeat(101) })).status, 400);
  });
});

describe("Library: Memes and Overhypes", () => {
  it("memes match the saved caption, name included, beyond the first page; a meme with no caption matches its fallback", async () => {
    const app = makeApp();
    const me = await createUser(`Zelda${RUN}`);
    const other = await createUser("Other");
    const f = await fact(`{NAME} tames ${K} dragons`);
    const [captioned] = await memes(me.id, [{ factId: f, caption: `Brunhilde${RUN} tames ${K} dragons`, isPublic: false }]);
    const [bare] = await memes(me.id, [{ factId: f, caption: null }]);
    await memes(me.id, Array.from({ length: 49 }, () => ({ factId: f, caption: `Someone ${K} filler` })));
    await memes(other.id, [{ factId: f, caption: `Brunhilde${RUN} tames ${K} dragons` }]);

    const unfiltered = await get(app, me.bearer, "/users/me/memes");
    assert.equal(unfiltered.memes.length, 48);
    assert.ok(unfiltered.nextCursor);

    const byName = await get(app, me.bearer, "/users/me/memes", { q: `brunhilde${RUN}` });
    assert.deepEqual(byName.memes.map((m: { id: number }) => m.id), [captioned!.id], "the friend's name matches in the owner's own list, a private meme included");
    assert.equal(byName.matches, 1);

    const byFact = await get(app, me.bearer, "/users/me/memes", { q: `dragons ${K}` });
    assert.deepEqual(byFact.memes.map((m: { id: number }) => m.id).sort(), [captioned!.id, bare!.id].sort(), "a meme with no caption matches its fact's words");
    const byOwnerName = await get(app, me.bearer, "/users/me/memes", { q: `zelda${RUN}` });
    assert.deepEqual(byOwnerName.memes.map((m: { id: number }) => m.id), [bare!.id], "its fallback caption carries the owner's name");
  });

  it("Overhypes match the fact's words and the subject's name; another image type matches nothing", async () => {
    const app = makeApp();
    const me = await createUser("Owner");
    const f = await fact(`{NAME} outruns ${K} cheetahs`);
    const rex = await overhype(me.id, f, `Rex${RUN}`, { isPublic: false });
    const fido = await overhype(me.id, f, `Fido${RUN}`);
    const list = (q: string) => get(app, me.bearer, "/users/me/ai-images", { imageType: "member_picture", q });
    assert.deepEqual((await list(`rex${RUN}`)).images.map((i: { id: number }) => i.id), [rex]);
    assert.deepEqual((await list(`cheetahs ${K}`)).images.map((i: { id: number }) => i.id), [fido, rex]);
    assert.equal((await list(`cheetahs ${K}`)).matches, 2);
    assert.deepEqual((await list(`rex${RUN} fido${RUN}`)).images, [], "every word must appear in one item");
    assert.deepEqual((await get(app, me.bearer, "/users/me/ai-images", { imageType: "reference", q: K })).images, []);
  });
});

describe("Library: an item hidden for review matches none of its words (plan §3, PR #1658 round 1)", () => {
  it("stays in the unfiltered list, never matches on its caption, fact or subject, and in Recently deleted matches only its kind label", async () => {
    const app = makeApp();
    const me = await createUser("Hider");
    const f = await fact(`{NAME} hides ${K} volcanoes`);
    const [shownMeme, hiddenMeme] = await memes(me.id, [
      { factId: f, caption: `Gus${RUN} hides ${K} volcanoes` },
      { factId: f, caption: `Gus${RUN} hides ${K} volcanoes` },
    ]);
    await restrict("meme", hiddenMeme!.id);
    const shownOh = await overhype(me.id, f, `Rex${RUN}`);
    const hiddenOh = await overhype(me.id, f, `Rex${RUN}`);
    await restrict("overhype", hiddenOh);
    const [deletedHidden] = await memes(me.id, [{ factId: f, caption: `Gus${RUN} deleted ${K}`, deleted: true }]);
    await restrict("meme", deletedHidden!.id);

    const memeIds = async (q?: string) => (await get(app, me.bearer, "/users/me/memes", q ? { q } : {})).memes.map((m: { id: number }) => m.id);
    assert.ok((await memeIds()).includes(hiddenMeme!.id), "the hidden meme is still listed unfiltered");
    assert.deepEqual(await memeIds(`gus${RUN}`), [shownMeme!.id], "its caption does not match");
    assert.equal((await get(app, me.bearer, "/users/me/memes", { q: `gus${RUN}` })).matches, 1, "nor is it counted");

    const ohIds = async (q: string) => (await get(app, me.bearer, "/users/me/ai-images", { imageType: "member_picture", q })).images.map((i: { id: number }) => i.id);
    assert.deepEqual(await ohIds(`rex${RUN}`), [shownOh], "its subject does not match");
    assert.deepEqual(await ohIds(`volcanoes ${K}`), [shownOh], "nor its fact's words");

    const deletedKeys = async (q: string) => (await get(app, me.bearer, "/users/me/recently-deleted", { q })).items.map((i: { key: string }) => i.key);
    assert.deepEqual(await deletedKeys(`gus${RUN} deleted`), [], "a hidden deleted meme's caption does not match");
    assert.ok((await deletedKeys("meme")).includes(deletedHidden!.slug), "its kind label still does");
  });
});

describe("Library: Recently deleted", () => {
  it("filters before its cap, by kind label and item words, never by a storage path or an id", async () => {
    const app = makeApp();
    const me = await createUser("Deleter");
    const f = await fact(`{NAME} folds ${K} spacetime`);
    // Deleted a minute before the rest, so it is strictly the oldest: deletions
    // stamped in the same millisecond tie, and the database orders a tie at the
    // cap as it likes (#1936).
    const [target] = await memes(me.id, [{ factId: f, caption: `Pal${RUN} folds ${K} spacetime`, deleted: true }], new Date(Date.now() - 60_000));
    // Newer deletions beyond the 200 the list shows.
    await memes(me.id, Array.from({ length: 201 }, () => ({ factId: f, caption: `Someone ${K} filler`, deleted: true })));
    const oh = await overhype(me.id, f, `Rex${RUN}`, { deleted: true });

    const all = await get(app, me.bearer, "/users/me/recently-deleted");
    assert.equal(all.items.length, 200);
    assert.equal(all.truncated, true);
    assert.equal(all.items.some((i: { key: string }) => i.key === target!.slug), false, "the oldest deletion is behind the cap");

    const keys = async (q: string) => (await get(app, me.bearer, "/users/me/recently-deleted", { q })).items.map((i: { key: string }) => i.key);
    assert.deepEqual(await keys(`pal${RUN}`), [target!.slug], "found behind the old cap");
    assert.deepEqual(await keys(`rex${RUN} generated image`), [String(oh)], "an Overhype by its subject and kind label");
    assert.equal((await keys(`meme pal${RUN}`)).length, 1, "the kind label is a word");
    assert.deepEqual(await keys(target!.slug), [], "never by its key");
    assert.equal((await keys(String(oh))).includes(String(oh)), false, "never by its id");
    assert.deepEqual(await keys("ai-images"), [], "never by its storage path");
  });
});

describe("Creator pages: public lists, fact words only", () => {
  it("matches a meme's and an Overhype's fact words, never the name they carry, and never a private item", async () => {
    const app = makeApp();
    const handle = `sfml${RUN}`.slice(0, 20);
    const creator = await createUser("Creator", handle);
    const viewer = await createUser("Viewer");
    const f = await fact(`{NAME} bench-presses ${K} mountains`, creator.id);
    const tagged = await fact(`{NAME} hums ${K} storms`, creator.id);
    const [pub] = await memes(creator.id, [{ factId: f, caption: `Brunhilde${RUN} bench-presses ${K} mountains` }]);
    await memes(creator.id, [{ factId: f, caption: `Brunhilde${RUN} private ${K}`, isPublic: false }]);
    const ohPub = await overhype(creator.id, f, `Rex${RUN}`);
    await overhype(creator.id, f, `Rex${RUN}`, { isPublic: false });

    for (const bearer of [null, viewer.bearer, creator.bearer]) {
      const m = await get(app, bearer, `/creators/${handle}/memes`, { q: `mountains ${K}` });
      assert.deepEqual(m.items.map((i: { id: number }) => i.id), [pub!.id], "the private meme never appears");
      assert.equal(m.matches, 1);
      assert.deepEqual((await get(app, bearer, `/creators/${handle}/memes`, { q: `brunhilde${RUN}` })).items, [], "never the name on a meme");
      const o = await get(app, bearer, `/creators/${handle}/overhypes`, { q: `presses ${K}` });
      assert.deepEqual(o.items.map((i: { id: number }) => i.id), [ohPub]);
      assert.deepEqual((await get(app, bearer, `/creators/${handle}/overhypes`, { q: `rex${RUN}` })).items, [], "never the subject's name");
    }
    const facts = await get(app, null, `/creators/${handle}/facts`, { q: `storms ${K}` });
    assert.deepEqual(facts.items.map((i: { id: number }) => i.id), [tagged]);
    assert.equal(facts.matches, 1);
    assert.equal((await request(app).get(`/creators/${handle}/facts`).query({ q: "x".repeat(101) })).status, 400);
  });
});

describe("Activity: what the card shows", () => {
  it("matches the message, the excerpt, a rejection's reason label and note; totals follow the filter; never another member's", async () => {
    const app = makeApp();
    const me = await createUser("Active");
    const other = await createUser("Other");
    await db.insert(activityFeedTable).values([
      { userId: me.id, actionType: "review_rejected", message: `Your submission ${K} was declined`, metadata: { rejectionReason: "duplicate", adminNote: `Seen before ${K}`, text: `{NAME} quotes ${K} poems` } },
      { userId: me.id, actionType: "review_approved", message: `Your fact ${K} is live`, metadata: { text: "{NAME} eats thunder", rejectionReason: "spam" } },
      ...Array.from({ length: 25 }, (_, i) => ({ userId: me.id, actionType: "system_message" as const, message: `Filler ${K} ${i}` })),
      { userId: other.id, actionType: "review_approved", message: `Your fact ${K} is live`, metadata: { text: "{NAME} eats thunder" } },
    ] as never);

    const ids = async (q: string) => (await get(app, me.bearer, "/activity-feed", { q, limit: "20" }));
    assert.equal((await ids(`live ${K}`)).total, 1, "the message, and never another member's");
    assert.equal((await ids("thunder")).total, 1, "the excerpt");
    assert.equal((await ids(`duplicate ${K}`)).total, 1, "the reason as labelled");
    assert.equal((await ids(`before ${K}`)).total, 1, "the team's note");
    assert.equal((await ids("spam")).total, 0, "a reason is matched only where the card shows it");
    const all = await ids(K);
    assert.equal(all.total, 27);
    assert.equal(all.entries.length, 20, "the filter runs before paging");
    assert.equal(all.unread, 27, "the unread count is the whole feed's");
  });
});
