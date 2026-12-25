/**
 * Phase-6 share-copy endpoint integration tests.
 *
 *   GET /api/share-copy/:overhypeId/:platform
 *
 * Covers per-platform response shape, template variable substitution,
 * Twitter truncation, the auth gate, the 404/410 paths, and rate limiting.
 */

import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";

import { db } from "@workspace/db";
import { usersTable, factsTable, overhypesTable, adminConfigTable } from "@workspace/db/schema";
import { eq, like, inArray } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import shareCopyRouter, { __resetShareCopyRateLimitForTests } from "../routes/shareCopy.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const PREFIX = "t6sc";
const FACT_TEXT_PREFIX = "t6sc-fact-";
const insertedFactIds: number[] = [];

async function createUser(displayName: string): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id,
    email: `${id}@test.local`,
    membershipTier: "registered",
    displayName,
    pronouns: "they/them",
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
  createdById: string | null;
  slug: string;
  deleted?: boolean;
  renderedFactText?: string;
}): Promise<void> {
  await db.insert(overhypesTable).values({
    factId: args.factId,
    templateId: "action",
    imageUrl: `/api/overhypes/${args.slug}/image`,
    permalinkSlug: args.slug,
    createdById: args.createdById,
    deletedAt: args.deleted ? new Date() : null,
    renderedFactText: args.renderedFactText ?? null,
    aspectRatio: "square",
  });
}

async function cleanup() {
  const users = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(like(usersTable.id, `${PREFIX}%`));
  for (const u of users) {
    await db.delete(overhypesTable).where(eq(overhypesTable.createdById, u.id));
  }
  await db.delete(overhypesTable).where(like(overhypesTable.permalinkSlug, `${PREFIX}%`));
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

let _savedSiteBaseUrl: string | undefined;
let testerUserId: string;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.shareCopy", () => {
before(async () => {
  _savedSiteBaseUrl = process.env.SITE_BASE_URL;
  process.env.SITE_BASE_URL = "https://overhype.me";
  await cleanup();

  // Legacy rows holding different copy: since launch Phase 13, increment 6
  // the templates live in code (CODE_SETTINGS.shareCopy), so every expectation
  // below holds only if the route ignores these.
  for (const key of [
    "share_copy_twitter_template", "share_copy_twitter_hashtags", "share_copy_email_subject_template",
    "share_copy_email_body_template", "share_copy_web_share_title_template", "share_copy_web_share_text_template",
    "share_copy_ai_image_email_subject_template", "share_copy_ai_image_web_share_title_template",
  ]) {
    await db
      .insert(adminConfigTable)
      .values({ key, value: "LEGACY ROW {name}", dataType: "text", label: key, isPublic: false })
      .onConflictDoUpdate({ target: adminConfigTable.key, set: { value: "LEGACY ROW {name}" } });
  }

  testerUserId = await createUser("Tester");
});

after(async () => {
  // Clean admin_config seeds we may have inserted.
  await db.delete(adminConfigTable).where(like(adminConfigTable.key, "share_copy_%"));
  await cleanup();
  if (_savedSiteBaseUrl === undefined) {
    delete process.env.SITE_BASE_URL;
  } else {
    process.env.SITE_BASE_URL = _savedSiteBaseUrl;
  }
});

beforeEach(() => {
  __resetShareCopyRateLimitForTests();
});

// ── Tests ──────────────────────────────────────────────────────────────────

describe("GET /api/share-copy/:overhypeId/:platform — signed out", () => {
  // Anyone who can view a public Overhype may share it (launch Phase 6,
  // increment 2; Q13: yes). The privacy suite proves a hidden one stays 404.
  it("answers a signed-out visitor for a public Overhype, and 404 for a missing one", async () => {
    const creatorId = await createUser("Signed Out Share");
    const factId = await insertFact("signed out");
    const slug = `${PREFIX}anon1`;
    await insertOverhype({ factId, createdById: creatorId, slug, renderedFactText: "x" });
    const app = buildTestApp({ kind: "unauthenticated" }, shareCopyRouter);
    const ok = await request(app).get(`/api/share-copy/${slug}/twitter`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.platform, "twitter");
    assert.equal((await request(app).get(`/api/share-copy/${PREFIX}missing/twitter`)).status, 404);
  });
});

describe("GET /api/share-copy/:overhypeId/:platform — validation", () => {
  it("returns 400 for an unknown platform", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/anything/myspace`);
    assert.equal(res.status, 400);
  });

  it("returns 404 for a slug that doesn't resolve to an Overhype", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/${PREFIX}nope/twitter`);
    assert.equal(res.status, 404);
  });
});

describe("GET /api/share-copy/:overhypeId/twitter", () => {
  it("returns text, hashtags, and a pre-built intentUrl", async () => {
    const creatorId = await createUser("Raena");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}tw01`;
    await insertOverhype({ factId, createdById: creatorId, slug, renderedFactText: "Raena fought a bear" });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/${slug}/twitter`);

    assert.equal(res.status, 200);
    assert.equal(res.body.platform, "twitter");
    assert.equal(res.body.url, `https://overhype.me/o/${slug}?s=1`);
    assert.equal(res.body.text, "Raena fought a bear");
    assert.deepEqual(res.body.hashtags, ["overhype", "legendsaremadeup"]);
    assert.match(res.body.intentUrl, /^https:\/\/twitter\.com\/intent\/tweet\?/);
    assert.match(res.body.intentUrl, /text=Raena\+fought\+a\+bear/);
    assert.match(res.body.intentUrl, new RegExp(`url=${encodeURIComponent(`https://overhype.me/o/${slug}?s=1`).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.match(res.body.intentUrl, /hashtags=overhype%2Clegendsaremadeup/);
  });

  it("URL-encodes names with apostrophes and accented characters", async () => {
    // Kept under David's Q27 (Issue #983): the é is what must survive URL encoding.
    const creatorId = await createUser("José O'Hara");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}tw02`;
    await insertOverhype({ factId, createdById: creatorId, slug, renderedFactText: "José O'Hara did it" });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/${slug}/twitter`);
    assert.equal(res.status, 200);
    // Apostrophe is encoded as %27 in URLSearchParams output.
    assert.match(res.body.intentUrl, /Jos%C3%A9\+O%27Hara/);
  });

  it("truncates very long fact text to fit Twitter's character budget", async () => {
    const creatorId = await createUser("LongName");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}tw03`;
    const long = "x".repeat(600);
    await insertOverhype({ factId, createdById: creatorId, slug, renderedFactText: long });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/${slug}/twitter`);
    assert.equal(res.status, 200);
    assert.ok(res.body.text.length < 600, "text should be truncated");
    assert.ok(res.body.text.endsWith("…"), "truncated text should end with ellipsis");
  });
});

describe("GET /api/share-copy/:overhypeId/web_share", () => {
  it("returns title, text, and url", async () => {
    const creatorId = await createUser("David");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}ws01`;
    await insertOverhype({ factId, createdById: creatorId, slug, renderedFactText: "David fought a bear" });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/${slug}/web_share`);

    assert.equal(res.status, 200);
    assert.equal(res.body.platform, "web_share");
    assert.equal(res.body.url, `https://overhype.me/o/${slug}?s=1`);
    assert.equal(res.body.title, "David on overhype.me");
    assert.equal(res.body.text, "David fought a bear");
  });
});

describe("GET /api/share-copy/:overhypeId/copy_link", () => {
  it("returns just the absolute permalink", async () => {
    const creatorId = await createUser("Raena");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}cl01`;
    await insertOverhype({ factId, createdById: creatorId, slug, renderedFactText: "Raena fought a bear" });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/${slug}/copy_link`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { platform: "copy_link", url: `https://overhype.me/o/${slug}?s=1` });
  });
});

describe("GET /api/share-copy/:overhypeId/email", () => {
  it("returns subject, body, and a pre-built mailto: intentUrl", async () => {
    const creatorId = await createUser("David");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}em01`;
    await insertOverhype({ factId, createdById: creatorId, slug, renderedFactText: "David fought a bear" });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/${slug}/email`);

    assert.equal(res.status, 200);
    assert.equal(res.body.platform, "email");
    assert.equal(res.body.subject, "An Overhype of David on overhype.me");
    assert.ok(res.body.body.startsWith("David thought you"));
    assert.ok(res.body.body.includes(`https://overhype.me/o/${slug}`));
    assert.ok(res.body.body.includes("legends are made up"));
    assert.match(res.body.intentUrl, /^mailto:\?/);
    // mailto: bodies must use %20, not + — Outlook renders the + literally.
    assert.doesNotMatch(res.body.intentUrl, /\+/);
    assert.match(res.body.intentUrl, /subject=An%20Overhype%20of%20David/);
  });
});

describe("GET /api/share-copy/:overhypeId/:platform — 410 soft-deleted", () => {
  it("returns 410 when the Overhype has been removed", async () => {
    const creatorId = await createUser("Raena");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}gone01`;
    await insertOverhype({ factId, createdById: creatorId, slug, deleted: true, renderedFactText: "x" });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    const res = await request(app).get(`/api/share-copy/${slug}/twitter`);
    assert.equal(res.status, 410);
  });
});

describe("GET /api/share-copy/:overhypeId/:platform — rate limit", () => {
  it("returns 429 after exceeding 60 requests in the window", async () => {
    const creatorId = await createUser("David");
    const factId = await insertFact("a fact");
    const slug = `${PREFIX}rl01`;
    await insertOverhype({ factId, createdById: creatorId, slug, renderedFactText: "David fought a bear" });

    const app = buildTestApp({ kind: "authenticated", userId: testerUserId }, shareCopyRouter);
    // Exhaust the bucket (the limit is 60). Fire 60 then expect the 61st to 429.
    for (let i = 0; i < 60; i++) {
      const r = await request(app).get(`/api/share-copy/${slug}/copy_link`);
      assert.equal(r.status, 200);
    }
    const r = await request(app).get(`/api/share-copy/${slug}/copy_link`);
    assert.equal(r.status, 429);
  });
});
});
