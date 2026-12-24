/**
 * Pictures a meme can no longer be made from (launch Phase 4,
 * docs/plans/PLAN_PHASE4_CUT_AND_PRUNE.md): a stock photo and a gradient
 * template are refused by save and by both render routes, and a visitor who is
 * not signed in can render nothing.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, memesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { createApp } from "../app.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";

const SOURCES = {
  stock: { type: "stock", pexelsPhotoId: 42, photoUrl: "https://images.pexels.com/photos/42/x.jpeg" },
  template: { type: "template", templateId: "action" },
};
const userId = `t_retired_src_${randomUUID()}`;
const app = createApp();
let sid: string;
let factId: number;

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("retired image sources", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("retiredImageSources", () => {
  before(async () => {
    await db.insert(usersTable).values({ id: userId, email: `${userId}@test.local`, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date() });
    await acceptCurrentLegal(userId);
    await joinBySeedInvite(userId);
    sid = await createSession({ user: { id: userId, membershipTier: "registered" } as unknown as SessionData["user"], access_token: "test-token" }, userId);
    factId = (await insertLiveFact({ text: `${userId} fact`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag())).id;
  });
  after(async () => {
    await db.delete(memesTable).where(eq(memesTable.createdById, userId));
    await db.delete(factsTable).where(eq(factsTable.id, factId));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
  });

  describe("retired picture sources", () => {
    for (const [name, imageSource] of Object.entries(SOURCES)) {
      it(`a ${name} picture is refused by save, which writes no meme, and by both render routes`, async () => {
        const save = await request(app).post("/api/memes").set("Authorization", `Bearer ${sid}`).send({ factId, imageSource });
        assert.equal(save.status, 400);
        assert.equal(save.body.error, "Invalid input");
        assert.deepEqual(await db.select({ id: memesTable.id }).from(memesTable).where(eq(memesTable.createdById, userId)), []);
        for (const route of ["/api/render-preview", "/api/render-download"]) {
          const res = await request(app).post(route).set("Authorization", `Bearer ${sid}`).send({ factId, imageSource, name: "Alex", pronouns: "they/them" });
          assert.equal(res.status, 400, route);
          assert.equal(res.body.error, "invalid_input", route);
        }
      });
    }

    it("a visitor who is not signed in can render nothing, by either route", async () => {
      for (const route of ["/api/render-preview", "/api/render-download"]) {
        const res = await request(app).post(route)
          .send({ factId, imageSource: { type: "upload", uploadKey: "/objects/uploads/x.jpg" }, name: "Alex", pronouns: "they/them" });
        assert.equal(res.status, 403, route);
        assert.equal(res.body.error, "mode_requires_auth", route);
      }
    });
  });
  });
});
