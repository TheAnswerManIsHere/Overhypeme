/**
 * Phase-4 render-endpoint integration tests.
 *
 * Exercises /api/render-preview and /api/render-download with an owner's
 * upload imageSource held by the local storage double (deterministic, no
 * network), plus the transient_renders audit logging and Cloudflare-IP
 * extraction.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { usersTable, factsTable, transientRendersTable, imageProvenanceTable } from "@workspace/db/schema";
import { eq, like, and, gt, inArray } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import renderRouter from "../routes/render.js";
import { composeMeme } from "../lib/memeComposite.js";
import { stampImage } from "../lib/provenance/imageFile.js";
import memesRouter from "../routes/memes.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const USER_PREFIX = "t_phase4_render_";
const FACT_TEXT_PREFIX = "t_p4r_fact_";

function makeApp(): Express {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(authMiddleware);
  app.use(renderRouter);
  app.use(memesRouter);
  return app;
}

async function createTestUser(): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local` });
  return id;
}

const insertedFactIds: number[] = [];

async function insertFact(text: string, opts: { submittedById?: string } = {}): Promise<number> {
  const prefixedText = `${FACT_TEXT_PREFIX}${text}`;
  const row = await insertLiveFact({
      text: prefixedText,
      submittedById: opts.submittedById,
      enrichment: buildPlaceholderFactEnrichment(),
      canonicalText: prefixedText,
    }, buildPlaceholderGag());
  insertedFactIds.push(row.id);
  return row.id;
}

async function cleanup() {
  const users = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(like(usersTable.id, `${USER_PREFIX}%`));
  for (const u of users) {
    await db.delete(transientRendersTable).where(eq(transientRendersTable.userId, u.id));
    await db.delete(factsTable).where(eq(factsTable.submittedById, u.id));
  }
  // Prefix-based cleanup catches both in-flight facts and orphans from a crashed run.
  const orphanFactIds = (await db
    .select({ id: factsTable.id })
    .from(factsTable)
    .where(like(factsTable.text, `${FACT_TEXT_PREFIX}%`)))
    .map((r) => r.id);
  if (orphanFactIds.length > 0) {
    await db.delete(transientRendersTable).where(inArray(transientRendersTable.factId, orphanFactIds));
    await db.delete(imageProvenanceTable).where(inArray(imageProvenanceTable.factId, orphanFactIds));
    await db.delete(factsTable).where(inArray(factsTable.id, orphanFactIds));
  }
  insertedFactIds.length = 0;
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

// One signed-in owner and their uploaded photo serve every success path: since
// the gradient templates were deleted, an upload is the background a render
// can compose without the network, and an upload needs a session. The photo is
// stored per suite (withOwnerPhoto), because the storage double it lives in is
// a process-wide selection that must not outlast the suite.
let ownerId: string;
let ownerSid: string;
let photo: { type: "upload"; uploadKey: string };

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("the render routes", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase4.render.routes", () => {
  before(async () => {
    await cleanup();
    ownerId = await createTestUser();
    const data: SessionData = {
      user: { id: ownerId, membershipTier: "registered" } as unknown as SessionData["user"],
      access_token: "test-token",
    };
    ownerSid = await createSession(data, ownerId);
  });
  after(cleanup);

  function withOwnerPhoto(): void {
    const photos = photoBackgrounds();
    before(async () => {
      photos.setUp();
      photo = { type: "upload", uploadKey: await photos.seed(ownerId) };
    });
    after(photos.tearDown);
  }

  describe("POST /api/render-preview", () => {
    withOwnerPhoto();

    it("returns image/jpeg bytes for an owner's upload request", async () => {
      const userId = await createTestUser();
      const factId = await insertFact("{NAME} pushes the limits.", { submittedById: userId });

      const res = await request(makeApp())
        .post("/render-preview")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId,
          imageSource: photo,
          name: "Alex",
          pronouns: "they/them",
        })
        .expect(200);

      assert.equal(res.headers["content-type"], "image/jpeg");
      assert.ok(!res.headers["content-disposition"], "preview must not set attachment header");
      const buf = Buffer.from(res.body);
      // JPEG magic bytes
      assert.equal(buf[0], 0xff);
      assert.equal(buf[1], 0xd8);
      assert.equal(buf[2], 0xff);
    });

    it("rejects requests with an invalid pronoun", async () => {
      const factId = await insertFact("a fact");
      const res = await request(makeApp())
        .post("/render-preview")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId,
          imageSource: photo,
          name: "Alex",
          pronouns: "xe|xem",
        });
      assert.equal(res.status, 400);
      assert.equal(res.body.error, "invalid_input");
    });

    it("rejects requests with a name longer than 50 chars", async () => {
      const factId = await insertFact("a fact");
      const res = await request(makeApp())
        .post("/render-preview")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId,
          imageSource: photo,
          name: "A".repeat(51),
          pronouns: "they/them",
        });
      assert.equal(res.status, 400);
    });

    it("rejects names with an emoji", async () => {
      const factId = await insertFact("a fact");
      const res = await request(makeApp())
        .post("/render-preview")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId,
          imageSource: photo,
          name: "Alex 😀",
          pronouns: "they/them",
        });
      assert.equal(res.status, 400);
    });

    it("returns 404 when the fact is missing", async () => {
      const res = await request(makeApp())
        .post("/render-preview")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId: 999_999_999,
          imageSource: photo,
          name: "Alex",
          pronouns: "they/them",
        });
      assert.equal(res.status, 404);
      assert.equal(res.body.error, "fact_not_found");
    });

    it("403s an anonymous caller using upload imageSource", async () => {
      const factId = await insertFact("a fact");
      const res = await request(makeApp())
        .post("/render-preview")
        .send({
          factId,
          imageSource: { type: "upload", uploadKey: "/objects/foo" },
          name: "Alex",
          pronouns: "they/them",
        });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, "mode_requires_auth");
    });

    it("logs to transient_renders on every request (success and rejection)", async () => {
      const userId = await createTestUser();
      const factId = await insertFact("a fact", { submittedById: userId });
      const startCount = await countTransientRenders();

      // Success path
      await request(makeApp())
        .post("/render-preview")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId,
          imageSource: photo,
          name: "Alex",
          pronouns: "they/them",
        })
        .expect(200);

      // Rejection path
      await request(makeApp())
        .post("/render-preview")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId,
          imageSource: photo,
          name: "Alex",
          pronouns: "xe|xem",
        })
        .expect(400);

      // Fire-and-forget inserts are async; poll until both rows land or
      // the deadline passes.  100 ms is too tight on a loaded machine.
      const deadline = Date.now() + 5_000;
      let endCount = startCount;
      while (endCount - startCount < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
        endCount = await countTransientRenders();
      }
      assert.ok(endCount - startCount >= 2, `expected at least 2 new rows, got ${endCount - startCount}`);
    });

    it("hashes the source IP rather than storing it raw", async () => {
      const factId = await insertFact("a fact");
      await request(makeApp())
        .post("/render-preview")
        .set("Authorization", `Bearer ${ownerSid}`)
        .set("CF-Connecting-IP", "203.0.113.7")
        .send({
          factId,
          imageSource: photo,
          name: "Alex",
          pronouns: "they/them",
        })
        .expect(200);

      // The audit insert is fire-and-forget; poll until the row lands or the
      // deadline passes. A fixed short wait is too tight on a loaded machine.
      const selectRecent = () =>
        db
          .select({ ipHash: transientRendersTable.ipHash })
          .from(transientRendersTable)
          .where(and(
            eq(transientRendersTable.factId, factId),
            gt(transientRendersTable.createdAt, new Date(Date.now() - 5_000)),
          ));
      const deadline = Date.now() + 5_000;
      let recent = await selectRecent();
      while (recent.length < 1 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
        recent = await selectRecent();
      }
      // ip_hash must never equal the raw IP.
      assert.ok(recent.length >= 1);
      for (const row of recent) {
        assert.notEqual(row.ipHash, "203.0.113.7");
        assert.match(row.ipHash, /^[0-9a-f]{64}$/, "ip_hash must be sha256 hex");
      }
    });
  });

  describe("POST /api/render-download", () => {
    withOwnerPhoto();

    it("returns image/jpeg bytes with Content-Disposition: attachment", async () => {
      const factId = await insertFact("Alex pushes the limits.");

      const res = await request(makeApp())
        .post("/render-download")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId,
          imageSource: photo,
          name: "Alex",
          pronouns: "they/them",
        })
        .expect(200);

      assert.equal(res.headers["content-type"], "image/jpeg");
      assert.match(
        res.headers["content-disposition"],
        /^attachment; filename="overhype-[a-z0-9-]+\.jpg"$/,
      );
    });

    it("filename slug derives from the fact text", async () => {
      const factId = await insertFact("Push the limits");

      const res = await request(makeApp())
        .post("/render-download")
        .set("Authorization", `Bearer ${ownerSid}`)
        .send({
          factId,
          imageSource: photo,
          name: "Alex",
          pronouns: "they/them",
        })
        .expect(200);

      // The filename slug is derived from the fact text — slugified.
      assert.ok(res.headers["content-disposition"].includes("push-the-limits"));
    });
  });

  describe("Phase 4 — composite identity across endpoints", () => {
    withOwnerPhoto();

    // Codex, PR #915: the traced render must not change what a rejected request answers.
    it("an identity render without a profile photo still answers 400 identity_profile_missing", async () => {
      const factId = await insertFact("{NAME} {pushes|push} the limit.");
      const res = await request(makeApp()).post("/render-preview").set("Authorization", `Bearer ${ownerSid}`)
        .send({ factId, imageSource: { type: "identity" }, name: "Alex", pronouns: "they/them" });
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.deepEqual(res.body, { error: "identity_profile_missing" });
    });

    // Codex, PR #915: the record's caption is the words on the picture, a split caption's own halves included.
    it("a split caption is recorded as drawn, not as the fact sentence", async () => {
      const factId = await insertFact("{NAME} {pushes|push} the limit.");
      await request(makeApp()).post("/render-preview").set("Authorization", `Bearer ${ownerSid}`)
        .send({ factId, imageSource: photo, name: "Alex", pronouns: "they/them", textOptions: { topText: "{NAME} pushes", bottomText: "nothing at all" } })
        .expect(200);
      const [rec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.factId, factId));
      assert.equal((rec!.snapshot as { caption: string }).caption, "Alex pushes\nnothing at all");
    });

    // Until image tracing (#912) the property was that preview and download are byte-identical. Each is now
    // watermarked with its own provenance record id, so the property is what that equality stood for: the download
    // is the drawing the preview showed — the same composition, differing only in the invisible mark and stamp.
    it("preview and download are the same drawing, each marked with its own record id", async () => {
      const factId = await insertFact("{NAME} {pushes|push} the limit.");
      const body = { factId, imageSource: photo, name: "Alex", pronouns: "they/them" };
      const previewRes = await request(makeApp()).post("/render-preview").set("Authorization", `Bearer ${ownerSid}`).send(body).expect(200);
      const downloadRes = await request(makeApp()).post("/render-download").set("Authorization", `Bearer ${ownerSid}`).send(body).expect(200);

      const records = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.factId, factId));
      const preview = records.find((r) => r.kind === "preview")!;
      const download = records.find((r) => r.kind === "download")!;
      assert.ok(preview && download && preview.id !== download.id, "one record each");
      assert.equal(sha256(previewRes.body as Buffer), preview.sha256, "the preview sent is the one recorded");
      assert.equal(sha256(downloadRes.body as Buffer), download.sha256, "the download sent is the one recorded");
      assert.equal(
        (preview.snapshot as { recipeKey: string }).recipeKey,
        (download.snapshot as { recipeKey: string }).recipeKey,
        "both records name the same recipe",
      );

      const input = {
        factTextTemplate: `${FACT_TEXT_PREFIX}{NAME} {pushes|push} the limit.`, name: "Alex", pronouns: "they/them",
        imageSource: photo, aspectRatio: "landscape" as const, framingTransform: null,
      };
      for (const [res, rec] of [[previewRes, preview], [downloadRes, download]] as const) {
        const drawn = await composeMeme(input, { watermarkId: rec.id });
        assert.ok((res.body as Buffer).equals(stampImage(drawn.buffer, { id: rec.id, engine: null })!), `the ${rec.kind} is the composition marked with record ${rec.id}`);
      }
    });
  });

  function sha256(buf: Buffer): string {
    return createHash("sha256").update(buf).digest("hex");
  }

  async function countTransientRenders(): Promise<number> {
    const all = await db.select({ id: transientRendersTable.id }).from(transientRendersTable);
    return all.length;
  }
  });
});
