/**
 * The share-log endpoint's integration tests.
 *
 *   POST /api/share-intents { kind, id, platform }
 *
 * Covers row insertion, the auth gate, validation (unknown platform,
 * missing id), 404 on bad slug, 410 on soft-deleted Overhype, and the
 * FK cascade on Overhype deletion.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";

import { db } from "@workspace/db";
import { usersTable, factsTable, overhypesTable, shareIntentsTable, userAiImagesTable, SHARE_INTENT_PLATFORMS } from "@workspace/db/schema";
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

async function insertOverhype(args: {
  factId: number;
  createdById: string;
  slug: string;
  deleted?: boolean;
}): Promise<number> {
  const [row] = await db
    .insert(overhypesTable)
    .values({
      factId: args.factId,
      templateId: "action",
      imageUrl: `/api/overhypes/${args.slug}/image`,
      permalinkSlug: args.slug,
      createdById: args.createdById,
      deletedAt: args.deleted ? new Date() : null,
      renderedFactText: "x",
      aspectRatio: "square",
    })
    .returning({ id: overhypesTable.id });
  return row.id;
}

async function cleanup() {
  const users = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(like(usersTable.id, `${PREFIX}%`));
  for (const u of users) {
    // share_intents.overhype_id has ON DELETE CASCADE; deleting the Overhype cascades
    // to any intent rows. Cleaning by user_id is also safe — both FKs cascade.
    await db.delete(shareIntentsTable).where(eq(shareIntentsTable.userId, u.id));
    await db.delete(overhypesTable).where(eq(overhypesTable.createdById, u.id));
  }
  await db.delete(overhypesTable).where(like(overhypesTable.permalinkSlug, `${PREFIX}%`));
  await db.delete(userAiImagesTable).where(like(userAiImagesTable.permalinkSlug, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  // Prefix-based cleanup catches both in-flight facts and orphans from a crashed run.
  const orphanFactIds = (await db
    .select({ id: factsTable.id })
    .from(factsTable)
    .where(like(factsTable.text, `${FACT_TEXT_PREFIX}%`)))
    .map((r) => r.id);
  if (orphanFactIds.length > 0) {
    await db.delete(overhypesTable).where(inArray(overhypesTable.factId, orphanFactIds));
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
      .send({ kind: "overhype", id: "anything", platform: "twitter" });
    assert.equal(res.status, 401);
  });
});

describe("POST /api/share-intents — validation", () => {
  it("returns 400 for an unknown platform", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app)
      .post("/api/share-intents")
      .send({ kind: "overhype", id: "anything", platform: "myspace" });
    assert.equal(res.status, 400);
  });

  it("returns 400 when nothing says what was shared, naming what is missing", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    for (const [body, error] of [
      [{}, /^Invalid kind/],
      [{ kind: "overhype", id: "  " }, /^id is required$/],
      // The body of before kinds had names is gone with them.
      [{ memeId: "abc" }, /^Invalid kind/],
      [{ kind: "overhype" }, /^id is required$/],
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
      .send({ kind: "overhype", id: `${PREFIX}nope`, platform: "twitter" });
    assert.equal(res.status, 404);
  });

  it("returns 410 for a soft-deleted Overhype", async () => {
    const creatorId = await createUser("Removed");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}gone01`;
    await insertOverhype({ factId, createdById: creatorId, slug, deleted: true });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app)
      .post("/api/share-intents")
      .send({ kind: "overhype", id: slug, platform: "twitter" });
    assert.equal(res.status, 410);
  });
});

describe("POST /api/share-intents — insertion", () => {
  it("inserts a row and returns 204", async () => {
    const creatorId = await createUser("Inserter");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}ins01`;
    const overhypeId = await insertOverhype({ factId, createdById: creatorId, slug });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app)
      .post("/api/share-intents")
      .send({ kind: "overhype", id: slug, platform: "twitter" });

    assert.equal(res.status, 204);

    const rows = await db
      .select()
      .from(shareIntentsTable)
      .where(eq(shareIntentsTable.overhypeId, overhypeId));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].platform, "twitter");
    assert.equal(rows[0].userId, testerUserId);
  });

  it("accepts all four valid platforms", async () => {
    const creatorId = await createUser("MultiPlatform");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}ins02`;
    const overhypeId = await insertOverhype({ factId, createdById: creatorId, slug });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    for (const platform of ["twitter", "web_share", "copy_link", "email"] as const) {
      const res = await request(app)
        .post("/api/share-intents")
        .send({ kind: "overhype", id: slug, platform });
      assert.equal(res.status, 204, `platform=${platform}`);
    }

    const rows = await db
      .select()
      .from(shareIntentsTable)
      .where(eq(shareIntentsTable.overhypeId, overhypeId));
    const platforms = rows.map((r) => r.platform).sort();
    assert.deepEqual(platforms, ["copy_link", "email", "twitter", "web_share"]);
  });
});

describe("POST /api/share-intents — FK cascade", () => {
  it("removes share_intents rows when the parent Overhype is hard-deleted", async () => {
    const creatorId = await createUser("Cascade");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}cas01`;
    const overhypeId = await insertOverhype({ factId, createdById: creatorId, slug });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    await request(app)
      .post("/api/share-intents")
      .send({ kind: "overhype", id: slug, platform: "copy_link" });

    let rows = await db.select().from(shareIntentsTable).where(eq(shareIntentsTable.overhypeId, overhypeId));
    assert.equal(rows.length, 1);

    await db.delete(overhypesTable).where(eq(overhypesTable.id, overhypeId));

    rows = await db.select().from(shareIntentsTable).where(eq(shareIntentsTable.overhypeId, overhypeId));
    assert.equal(rows.length, 0);
  });
});

async function insertAiImage(args: { factId: number; ownerId: string; slug: string; isPublic: boolean }): Promise<number> {
  const [row] = await db
    .insert(userAiImagesTable)
    .values({
      userId: args.ownerId, factId: args.factId, gender: "male", storagePath: `/i/${args.slug}.png`,
      imageType: MEMBER_PICTURE_IMAGE_TYPE, permalinkSlug: args.slug, isPublic: args.isPublic,
    })
    .returning({ id: userAiImagesTable.id });
  return row.id;
}

describe("POST /api/share-intents — a fact, an Overhype or an AI Image, by any of the eight ways", () => {
  it("records each kind against its own column, for every way", async () => {
    const ownerId = await createUser("Owner");
    const factId = await insertFact("three kinds");
    const overhypeSlug = `${PREFIX}k3m`;
    const overhypeId = await insertOverhype({ factId, createdById: ownerId, slug: overhypeSlug });
    // An Overhype is public unless made private.
    const aiImageSlug = `${PREFIX}k3o`;
    const aiImageId = await insertAiImage({ factId, ownerId, slug: aiImageSlug, isPublic: true });

    const sharer = await createUser("EightWays");
    const app = buildTestApp({ kind: "authenticated", userId: sharer }, shareIntentsRouter);
    for (const platform of SHARE_INTENT_PLATFORMS) {
      for (const [kind, id] of [["overhype", overhypeSlug], ["ai_image", aiImageSlug], ["fact", String(factId)]] as const) {
        const res = await request(app).post("/api/share-intents").send({ kind, id, platform });
        assert.equal(res.status, 204, `${kind} by ${platform}`);
      }
    }
    const rows = await db.select().from(shareIntentsTable).where(eq(shareIntentsTable.userId, sharer));
    const of = (k: string) => rows.filter((r) => r.itemKind === k);
    assert.equal(of("overhype").length, SHARE_INTENT_PLATFORMS.length);
    assert.ok(of("overhype").every((r) => r.overhypeId === overhypeId && r.aiImageId === null && r.factId === null));
    assert.ok(of("ai_image").every((r) => r.aiImageId === aiImageId && r.overhypeId === null && r.factId === null));
    assert.ok(of("fact").every((r) => r.factId === factId && r.overhypeId === null && r.aiImageId === null));
    assert.deepEqual([...new Set(of("fact").map((r) => r.platform))].sort(), [...SHARE_INTENT_PLATFORMS].sort());
  });

  it("records nothing for an item the sharer may not view: someone else's private AI Image, a missing one, an inactive fact", async () => {
    const ownerId = await createUser("PrivateOwner");
    const factId = await insertFact("private one");
    const slug = `${PREFIX}k3p`;
    await insertAiImage({ factId, ownerId, slug, isPublic: false });
    const [inactive] = await db.insert(factsTable).values({ text: `${FACT_TEXT_PREFIX}inactive`, isActive: false }).returning({ id: factsTable.id });

    const sharer = await createUser("NotTheOwner");
    const app = buildTestApp({ kind: "authenticated", userId: sharer }, shareIntentsRouter);
    assert.equal((await request(app).post("/api/share-intents").send({ kind: "ai_image", id: slug, platform: "copy_link" })).status, 404);
    assert.equal((await request(app).post("/api/share-intents").send({ kind: "ai_image", id: `${PREFIX}nope`, platform: "copy_link" })).status, 404);
    assert.equal((await request(app).post("/api/share-intents").send({ kind: "fact", id: String(inactive.id), platform: "copy_link" })).status, 404);
    assert.equal((await request(app).post("/api/share-intents").send({ kind: "fact", id: "1e3", platform: "copy_link" })).status, 404);
    const rows = await db.select().from(shareIntentsTable).where(eq(shareIntentsTable.userId, sharer));
    assert.equal(rows.length, 0);

    // Its owner may.
    const ownerApp = buildTestApp({ kind: "authenticated", userId: ownerId }, shareIntentsRouter);
    assert.equal((await request(ownerApp).post("/api/share-intents").send({ kind: "ai_image", id: slug, platform: "copy_link" })).status, 204);
  });

  it("refuses an unknown kind", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareIntentsRouter);
    const res = await request(app).post("/api/share-intents").send({ kind: "comment", id: "1", platform: "copy_link" });
    assert.equal(res.status, 400);
  });
});
});
