/**
 * The share-log endpoint's integration tests.
 *
 *   POST /api/share-intents { kind, id, platform }, or the older { memeId, platform }
 *
 * Covers row insertion, the auth gate, validation (unknown platform,
 * missing memeId), 404 on bad slug, 410 on soft-deleted meme, and the
 * FK cascade on meme deletion.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";

import { db } from "@workspace/db";
import { usersTable, factsTable, memesTable, shareIntentsTable, userAiImagesTable, SHARE_INTENT_PLATFORMS } from "@workspace/db/schema";
import { eq, like, inArray } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import shareIntentsRouter from "../routes/shareIntents.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../lib/memberPictures/settlement.js";

const PREFIX = "t6si";
const FACT_TEXT_PREFIX = "t6si-fact-";
const insertedFactIds: number[] = [];

async function createUser(displayName: string): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id,
    email: `${id}@test.local`,
    membershipTier: "registered",
    displayName,
  });
  return id;
}

async function insertFact(text: string): Promise<number> {
  const prefixedText = `${FACT_TEXT_PREFIX}${text}`;
  const row = await insertLiveFact({ text: prefixedText, enrichment: buildPlaceholderFactEnrichment(), canonicalText: prefixedText }, buildPlaceholderGag());
  insertedFactIds.push(row.id);
  return row.id;
}

async function insertMeme(args: {
  factId: number;
  createdById: string;
  slug: string;
  deleted?: boolean;
}): Promise<number> {
  const [row] = await db
    .insert(memesTable)
    .values({
      factId: args.factId,
      templateId: "action",
      imageUrl: `/api/memes/${args.slug}/image`,
      permalinkSlug: args.slug,
      createdById: args.createdById,
      deletedAt: args.deleted ? new Date() : null,
      renderedFactText: "x",
      aspectRatio: "square",
    })
    .returning({ id: memesTable.id });
  return row.id;
}

async function cleanup() {
  const users = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(like(usersTable.id, `${PREFIX}%`));
  for (const u of users) {
    // share_intents.meme_id has ON DELETE CASCADE; deleting the meme cascades
    // to any intent rows. Cleaning by user_id is also safe — both FKs cascade.
    await db.delete(shareIntentsTable).where(eq(shareIntentsTable.userId, u.id));
    await db.delete(memesTable).where(eq(memesTable.createdById, u.id));
  }
  await db.delete(memesTable).where(like(memesTable.permalinkSlug, `${PREFIX}%`));
  await db.delete(userAiImagesTable).where(like(userAiImagesTable.permalinkSlug, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  // Prefix-based cleanup catches both in-flight facts and orphans from a crashed run.
  const orphanFactIds = (await db
    .select({ id: factsTable.id })
    .from(factsTable)
    .where(like(factsTable.text, `${FACT_TEXT_PREFIX}%`)))
    .map((r) => r.id);
  if (orphanFactIds.length > 0) {
    await db.delete(memesTable).where(inArray(memesTable.factId, orphanFactIds));
    await db.delete(factsTable).where(inArray(factsTable.id, orphanFactIds));
  }
  insertedFactIds.length = 0;
}

let testerUserId: string;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.shareIntents", () => {
before(async () => {
  await cleanup();
  testerUserId = await createUser("Tester");
});

after(async () => {
  await cleanup();
});

// ── Tests ──────────────────────────────────────────────────────────────────

describe("POST /api/share-intents — auth", () => {
  it("returns 401 when unauthenticated", async () => {
    const app = buildTestApp({ kind: "unauthenticated" }, shareIntentsRouter);
    const res = await request(app)
      .post("/api/share-intents")
      .send({ memeId: "anything", platform: "twitter" });
    assert.equal(res.status, 401);
  });
});

describe("POST /api/share-intents — validation", () => {
  it("returns 400 for an unknown platform", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app)
      .post("/api/share-intents")
      .send({ memeId: "anything", platform: "myspace" });
    assert.equal(res.status, 400);
  });

  it("returns 400 when nothing says what was shared, naming what is missing", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    for (const [body, error] of [
      [{}, /^Invalid kind/],
      [{ memeId: "  " }, /^memeId is required$/],
      [{ kind: "meme" }, /^id is required$/],
    ] as const) {
      const res = await request(app).post("/api/share-intents").send({ ...body, platform: "twitter" });
      assert.equal(res.status, 400);
      assert.match(res.body.error, error);
    }
  });

  it("returns 404 for an unknown slug", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app)
      .post("/api/share-intents")
      .send({ memeId: `${PREFIX}nope`, platform: "twitter" });
    assert.equal(res.status, 404);
  });

  it("returns 410 for a soft-deleted meme", async () => {
    const creatorId = await createUser("Removed");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}gone01`;
    await insertMeme({ factId, createdById: creatorId, slug, deleted: true });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app)
      .post("/api/share-intents")
      .send({ memeId: slug, platform: "twitter" });
    assert.equal(res.status, 410);
  });
});

describe("POST /api/share-intents — insertion", () => {
  it("inserts a row and returns 204", async () => {
    const creatorId = await createUser("Inserter");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}ins01`;
    const memeId = await insertMeme({ factId, createdById: creatorId, slug });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app)
      .post("/api/share-intents")
      .send({ memeId: slug, platform: "twitter" });

    assert.equal(res.status, 204);

    const rows = await db
      .select()
      .from(shareIntentsTable)
      .where(eq(shareIntentsTable.memeId, memeId));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].platform, "twitter");
    assert.equal(rows[0].userId, testerUserId);
  });

  it("accepts all four valid platforms", async () => {
    const creatorId = await createUser("MultiPlatform");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}ins02`;
    const memeId = await insertMeme({ factId, createdById: creatorId, slug });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    for (const platform of ["twitter", "web_share", "copy_link", "email"] as const) {
      const res = await request(app)
        .post("/api/share-intents")
        .send({ memeId: slug, platform });
      assert.equal(res.status, 204, `platform=${platform}`);
    }

    const rows = await db
      .select()
      .from(shareIntentsTable)
      .where(eq(shareIntentsTable.memeId, memeId));
    const platforms = rows.map((r) => r.platform).sort();
    assert.deepEqual(platforms, ["copy_link", "email", "twitter", "web_share"]);
  });
});

describe("POST /api/share-intents — FK cascade", () => {
  it("removes share_intents rows when the parent meme is hard-deleted", async () => {
    const creatorId = await createUser("Cascade");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}cas01`;
    const memeId = await insertMeme({ factId, createdById: creatorId, slug });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    await request(app)
      .post("/api/share-intents")
      .send({ memeId: slug, platform: "copy_link" });

    let rows = await db.select().from(shareIntentsTable).where(eq(shareIntentsTable.memeId, memeId));
    assert.equal(rows.length, 1);

    await db.delete(memesTable).where(eq(memesTable.id, memeId));

    rows = await db.select().from(shareIntentsTable).where(eq(shareIntentsTable.memeId, memeId));
    assert.equal(rows.length, 0);
  });
});

async function insertOverhype(args: { factId: number; ownerId: string; slug: string; isPublic: boolean }): Promise<number> {
  const [row] = await db
    .insert(userAiImagesTable)
    .values({
      userId: args.ownerId, factId: args.factId, gender: "male", storagePath: `/o/${args.slug}.png`,
      imageType: MEMBER_PICTURE_IMAGE_TYPE, permalinkSlug: args.slug, isPublic: args.isPublic,
    })
    .returning({ id: userAiImagesTable.id });
  return row.id;
}

describe("POST /api/share-intents — a fact, a meme or an Overhype, by any of the eight ways", () => {
  it("records each kind against its own column, for every way", async () => {
    const ownerId = await createUser("Owner");
    const factId = await insertFact("three kinds");
    const memeSlug = `${PREFIX}k3m`;
    const memeId = await insertMeme({ factId, createdById: ownerId, slug: memeSlug });
    // A meme is public unless made private.
    const overhypeSlug = `${PREFIX}k3o`;
    const overhypeId = await insertOverhype({ factId, ownerId, slug: overhypeSlug, isPublic: true });

    const sharer = await createUser("EightWays");
    const app = buildTestApp({ kind: "authenticated", userId: sharer }, shareIntentsRouter);
    for (const platform of SHARE_INTENT_PLATFORMS) {
      for (const [kind, id] of [["meme", memeSlug], ["overhype", overhypeSlug], ["fact", String(factId)]] as const) {
        const res = await request(app).post("/api/share-intents").send({ kind, id, platform });
        assert.equal(res.status, 204, `${kind} by ${platform}`);
      }
    }
    const rows = await db.select().from(shareIntentsTable).where(eq(shareIntentsTable.userId, sharer));
    const of = (k: string) => rows.filter((r) => r.itemKind === k);
    assert.equal(of("meme").length, SHARE_INTENT_PLATFORMS.length);
    assert.ok(of("meme").every((r) => r.memeId === memeId && r.overhypeId === null && r.factId === null));
    assert.ok(of("overhype").every((r) => r.overhypeId === overhypeId && r.memeId === null && r.factId === null));
    assert.ok(of("fact").every((r) => r.factId === factId && r.memeId === null && r.overhypeId === null));
    assert.deepEqual([...new Set(of("fact").map((r) => r.platform))].sort(), [...SHARE_INTENT_PLATFORMS].sort());
  });

  it("records nothing for an item the sharer may not view: someone else's private Overhype, a missing one, an inactive fact", async () => {
    const ownerId = await createUser("PrivateOwner");
    const factId = await insertFact("private one");
    const slug = `${PREFIX}k3p`;
    await insertOverhype({ factId, ownerId, slug, isPublic: false });
    const [inactive] = await db.insert(factsTable).values({ text: `${FACT_TEXT_PREFIX}inactive`, isActive: false }).returning({ id: factsTable.id });

    const sharer = await createUser("NotTheOwner");
    const app = buildTestApp({ kind: "authenticated", userId: sharer }, shareIntentsRouter);
    assert.equal((await request(app).post("/api/share-intents").send({ kind: "overhype", id: slug, platform: "copy_link" })).status, 404);
    assert.equal((await request(app).post("/api/share-intents").send({ kind: "overhype", id: `${PREFIX}nope`, platform: "copy_link" })).status, 404);
    assert.equal((await request(app).post("/api/share-intents").send({ kind: "fact", id: String(inactive.id), platform: "copy_link" })).status, 404);
    assert.equal((await request(app).post("/api/share-intents").send({ kind: "fact", id: "1e3", platform: "copy_link" })).status, 404);
    const rows = await db.select().from(shareIntentsTable).where(eq(shareIntentsTable.userId, sharer));
    assert.equal(rows.length, 0);

    // Its owner may.
    const ownerApp = buildTestApp({ kind: "authenticated", userId: ownerId }, shareIntentsRouter);
    assert.equal((await request(ownerApp).post("/api/share-intents").send({ kind: "overhype", id: slug, platform: "copy_link" })).status, 204);
  });

  it("refuses an unknown kind", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app).post("/api/share-intents").send({ kind: "comment", id: "1", platform: "copy_link" });
    assert.equal(res.status, 400);
  });
});
});
