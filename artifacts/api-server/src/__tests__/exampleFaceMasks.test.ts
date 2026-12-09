/**
 * @purpose An example picture's face cut-out placement (prototype, Issue #1733; plan PLAN_EXAMPLE_MASK.md, ci lane): only an admin saves, reads or clears it; only a gag example takes one; a bad shape is refused; it belongs to the picture, so publishing a draft example keeps it and a newly drawn picture starts without one; and it reaches both public reads, the hero pictures and the fact page's examples.
 * @subsystem public-site
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";

import { db } from "@workspace/db";
import { exampleFaceMasksTable, factGagDescriptionsTable, factGagExamplesTable, factGagsTable, factsTable, imagePromptAttemptsTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";
import { and, eq, inArray, like } from "drizzle-orm";

import exampleFaceMasksRouter from "../routes/exampleFaceMasks.js";
import factsRouter from "../routes/facts.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { giveExampleSet, insertExampleRender } from "./helpers/gagExampleSets.js";

const PREFIX = "t-facemask-";
const factIds: number[] = [];
const scene = (text: string) => withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text });

const MASK = {
  oval: { x: 0.4, y: 0.1, w: 0.15, h: 0.3 },
  label: { x: 0.05, y: 0.7, w: 0.4, h: 0.1 },
  bend: { x: 0.3, y: 0.5 },
};

async function user(isAdmin: boolean): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, isAdmin, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" });
  return id;
}

async function gagFact(): Promise<{ factId: number; gagId: number }> {
  const f = await insertLiveFact({ text: `{NAME} wears a mask ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() }, scene("{NAME} poses."));
  factIds.push(f.id);
  return { factId: f.id, gagId: f.gags[0]!.id };
}

async function cleanup(): Promise<void> {
  if (factIds.length) {
    const attempts = db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
    await db.delete(exampleFaceMasksTable).where(inArray(exampleFaceMasksTable.attemptId, attempts));
    await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
    const gags = db.select({ id: factGagsTable.id }).from(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    await db.delete(factGagExamplesTable).where(inArray(factGagExamplesTable.gagId, gags));
    await db.delete(factGagDescriptionsTable).where(inArray(factGagDescriptionsTable.gagId, gags));
    await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
    await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  }
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}

const path = (attemptId: number) => `/api/admin/example-face-masks/${attemptId}`;

describe("an example picture's face cut-out placement (Issue #1733)", () => {
  before(cleanup);
  after(cleanup);

  it("an admin saves, reads and clears it; a member and a visitor are refused", async () => {
    const { factId, gagId } = await gagFact();
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved");
    const admin = buildTestApp({ kind: "authenticated", userId: await user(true) }, exampleFaceMasksRouter);
    const member = buildTestApp({ kind: "authenticated", userId: await user(false) }, exampleFaceMasksRouter);
    const visitor = buildTestApp({ kind: "unauthenticated" }, exampleFaceMasksRouter);

    for (const app of [member, visitor]) {
      assert.notEqual((await request(app).put(path(ids.male)).send(MASK)).status, 200);
      assert.notEqual((await request(app).get(path(ids.male))).status, 200);
      assert.notEqual((await request(app).delete(path(ids.male))).status, 200);
    }
    assert.equal((await db.select().from(exampleFaceMasksTable).where(eq(exampleFaceMasksTable.attemptId, ids.male))).length, 0);

    assert.deepEqual((await request(admin).get(path(ids.male))).body, { faceMask: null });
    const put = await request(admin).put(path(ids.male)).send(MASK);
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual((await request(admin).get(path(ids.male))).body, { faceMask: MASK });
    // Saving again replaces it; an oval alone, with no label, is a placement too.
    const ovalOnly = { oval: MASK.oval, label: null, bend: null };
    assert.equal((await request(admin).put(path(ids.male)).send(ovalOnly)).status, 200);
    assert.deepEqual((await request(admin).get(path(ids.male))).body, { faceMask: ovalOnly });
    // Version 2: a turned oval and a swung arrow tip are kept as given.
    const turned = { ...MASK, rotation: -25.5, tip: 140 };
    assert.equal((await request(admin).put(path(ids.male)).send(turned)).status, 200);
    assert.deepEqual((await request(admin).get(path(ids.male))).body, { faceMask: turned });
    assert.equal((await request(admin).delete(path(ids.male))).status, 200);
    assert.deepEqual((await request(admin).get(path(ids.male))).body, { faceMask: null });
  });

  it("a picture that is not a gag example is 404, and a bad shape is 400", async () => {
    const { factId, gagId } = await gagFact();
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved");
    const loose = await insertExampleRender(factId, gagId, scene("{NAME} poses."), "male");
    const admin = buildTestApp({ kind: "authenticated", userId: await user(true) }, exampleFaceMasksRouter);

    assert.equal((await request(admin).put(path(loose)).send(MASK)).status, 404);
    for (const bad of [
      { oval: { x: 0.9, y: 0.1, w: 0.3, h: 0.3 }, label: null, bend: null }, // runs off the picture
      { oval: { x: 0.1, y: 0.1, w: 0, h: 0.3 }, label: null, bend: null }, // no width
      { label: null, bend: null }, // no oval
      { ...MASK, extra: true },
      { ...MASK, rotation: 9999 }, // more than a full turn
      { ...MASK, tip: "left" },
    ]) {
      const res = await request(admin).put(path(ids.male)).send(bad);
      assert.equal(res.status, 400, `${JSON.stringify(bad)} → ${res.status}`);
    }
    assert.deepEqual((await request(admin).get(path(ids.male))).body, { faceMask: null });
  });

  it("publishing a draft example keeps the placement; a newly drawn picture starts without one", async () => {
    const { factId, gagId } = await gagFact();
    // A draft change to the gag, with its draft example set (a pending example needs pending content).
    const draft = scene("{NAME} poses again.");
    await db.update(factGagsTable).set({ pendingContent: draft as never }).where(eq(factGagsTable.id, gagId));
    const ids = await giveExampleSet(factId, gagId, draft, "pending");
    const admin = buildTestApp({ kind: "authenticated", userId: await user(true) }, exampleFaceMasksRouter);
    assert.equal((await request(admin).put(path(ids.male)).send(MASK)).status, 200);

    // Publishing, as lib/gags/publish.ts does it: the approved set goes, the draft set becomes approved, in one transaction.
    await db.transaction(async (tx) => {
      await tx.delete(factGagExamplesTable).where(and(eq(factGagExamplesTable.gagId, gagId), eq(factGagExamplesTable.stage, "approved")));
      await tx.update(factGagExamplesTable).set({ stage: "approved" }).where(and(eq(factGagExamplesTable.gagId, gagId), eq(factGagExamplesTable.stage, "pending")));
      await tx.update(factGagsTable).set({ approvedContent: draft as never, pendingContent: null }).where(eq(factGagsTable.id, gagId));
    });
    assert.deepEqual((await request(admin).get(path(ids.male)).then((r) => r.body)), { faceMask: MASK });

    // The next draft draws a new picture: it starts with no placement.
    await db.update(factGagsTable).set({ pendingContent: scene("{NAME} poses a third time.") as never }).where(eq(factGagsTable.id, gagId));
    const redrawn = await insertExampleRender(factId, gagId, scene("{NAME} poses a third time."), "male");
    await db.insert(factGagExamplesTable).values({ gagId, subjectKind: "male", stage: "pending", attemptId: redrawn });
    assert.deepEqual((await request(admin).get(path(redrawn))).body, { faceMask: null });
  });

  it("reaches the hero pictures and the fact page's examples", async () => {
    const { factId, gagId } = await gagFact();
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved");
    const bare = await gagFact();
    await giveExampleSet(bare.factId, bare.gagId, scene("{NAME} poses."), "approved");
    const admin = buildTestApp({ kind: "authenticated", userId: await user(true) }, exampleFaceMasksRouter);
    assert.equal((await request(admin).put(path(ids.male)).send(MASK)).status, 200);

    const visitor = buildTestApp({ kind: "unauthenticated" }, factsRouter);
    const hero = await request(visitor).get(`/api/facts/hero-pictures?ids=${factId},${bare.factId}`);
    assert.equal(hero.status, 200, JSON.stringify(hero.body));
    const pictures = (hero.body.pictures ?? hero.body) as { factId: number; source: string; faceMask: unknown }[];
    assert.deepEqual(pictures.map((p) => [p.factId, p.source, p.faceMask]), [[factId, "example", MASK], [bare.factId, "example", null]]);

    const detail = await request(visitor).get(`/api/facts/${factId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body).slice(0, 300));
    assert.deepEqual(detail.body.overhypeExamples.map((e: { faceMask: unknown }) => e.faceMask), [MASK]);
  });
});
