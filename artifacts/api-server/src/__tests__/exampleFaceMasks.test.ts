/**
 * @purpose An example picture's face cut-out placement (Issue #1733; plan PLAN_EXAMPLE_MASK_HARDENING.md): only an admin saves, reads or clears it; only a gag example takes one; a bad shape is refused; it belongs to the picture, so publishing a draft example keeps it and a newly drawn picture starts without one; it reaches both public reads, the hero pictures and the fact page's examples; the label colour (Issue #1780) is kept as given, refused when not #rrggbb, and a stored bad one left out; a stored placement is checked when read, a bad one left out (that example only) and never rewritten, version 1 and 2 ones passing unchanged; the admin routes take every attempt id up to Number.MAX_SAFE_INTEGER; and a fact cannot go live (Publish changes, Reactivate, the moderation readiness) while a gag's hero render has no placement, a Clear racing the check waiting for it.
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
import { giveExampleSet, givePlacement, insertExampleRender } from "./helpers/gagExampleSets.js";
import { clearFaceMask, loadFaceMasks } from "../lib/exampleFaceMasks.js";
import { checkGoLive, describeGoLive } from "../lib/gags/goLive.js";
import { deactivateFact, publishFactChanges, reactivateFact } from "../lib/factLifecycle.js";
import { buildFactGagsView } from "../lib/gags/gagView.js";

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
    // A gag published by the go-live tests is approved, and the database refuses an approved gag left without its male example; removing the gag first lifts that.
    await db.update(factGagsTable).set({ removedAt: new Date() }).where(inArray(factGagsTable.factId, factIds));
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
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved", db, { placement: false });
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
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved", db, { placement: false });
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
    await giveExampleSet(bare.factId, bare.gagId, scene("{NAME} poses."), "approved", db, { placement: false });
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

describe("the cut-out hardened for production (Issue #1733)", () => {
  before(cleanup);
  after(cleanup);

  it("checks a stored placement when read: a bad one is left out and kept as stored, version 1 and 2 ones pass unchanged", async () => {
    const a = await gagFact(), b = await gagFact(), c = await gagFact();
    const idsA = await giveExampleSet(a.factId, a.gagId, scene("{NAME} poses."), "approved", db, { placement: false });
    const idsB = await giveExampleSet(b.factId, b.gagId, scene("{NAME} poses."), "approved", db, { placement: false });
    const idsC = await giveExampleSet(c.factId, c.gagId, scene("{NAME} poses."), "approved", db, { placement: false });
    const broken = { oval: { x: 2, y: 0.1, w: 0.3, h: 0.3 }, label: null, bend: null };
    const v1 = { oval: { x: 0.4, y: 0.1, w: 0.15, h: 0.3 }, label: null, bend: null };
    const v2 = { ...MASK, rotation: 20, tip: -45 };
    await db.insert(exampleFaceMasksTable).values([
      { attemptId: idsA.male, mask: broken as never },
      { attemptId: idsB.male, mask: v1 },
      { attemptId: idsC.male, mask: v2 as never },
    ]);
    const got = await loadFaceMasks([idsA.male, idsB.male, idsC.male]);
    assert.equal(got.has(idsA.male), false, "the bad row is left out");
    assert.deepEqual(got.get(idsB.male), v1);
    assert.deepEqual(got.get(idsC.male), v2);
    // Never rewritten: the bad row is still there as stored.
    const [row] = await db.select().from(exampleFaceMasksTable).where(eq(exampleFaceMasksTable.attemptId, idsA.male));
    assert.deepEqual(row?.mask, broken);
    // The public answers still list every example; only the bad one loses its cut-out.
    const visitor = buildTestApp({ kind: "unauthenticated" }, factsRouter);
    const hero = await request(visitor).get(`/api/facts/hero-pictures?ids=${a.factId},${b.factId},${c.factId}`);
    assert.equal(hero.status, 200, JSON.stringify(hero.body));
    const pictures = (hero.body.pictures ?? hero.body) as { factId: number; source: string; faceMask: unknown }[];
    assert.deepEqual(pictures.map((p) => [p.factId, p.source, p.faceMask]), [[a.factId, "example", null], [b.factId, "example", v1], [c.factId, "example", v2]]);
    // The admin sees it as unplaced, so a moderator places it again.
    const admin = buildTestApp({ kind: "authenticated", userId: await user(true) }, exampleFaceMasksRouter);
    assert.deepEqual((await request(admin).get(path(idsA.male))).body, { faceMask: null });
  });

  it("takes every attempt id up to Number.MAX_SAFE_INTEGER, through GET, PUT and DELETE, and refuses one past it", async () => {
    const admin = buildTestApp({ kind: "authenticated", userId: await user(true) }, exampleFaceMasksRouter);
    const top = Number.MAX_SAFE_INTEGER;
    assert.equal(String(top).length, 16);
    // In range: reaches the handler, which finds no such gag example.
    assert.equal((await request(admin).get(path(top))).status, 404);
    assert.equal((await request(admin).put(path(top)).send(MASK)).status, 404);
    assert.equal((await request(admin).delete(path(top))).status, 404);
    assert.equal((await request(admin).get(path(2 ** 31))).status, 404, "above the 32-bit range");
    // Past it, or not a plain run of digits: refused before the handler.
    for (const bad of ["9007199254740992", "9999999999999999", "99999999999999999", "1e3", "0x10"]) {
      for (const method of ["get", "put", "delete"] as const) {
        const res = await request(admin)[method](`/api/admin/example-face-masks/${bad}`).send(method === "put" ? MASK : undefined);
        assert.equal(res.status, 400, `${method} ${bad} → ${res.status}`);
      }
    }
  });

  it("holds a fact back from going live while a gag's hero render has no cut-out: the published set, the draft's own pick, the words", async () => {
    const { factId, gagId } = await gagFact();
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved", db, { placement: false });
    const published = await checkGoLive(factId, "published");
    assert.equal(published.ok, false);
    assert.deepEqual(published.gaps.map((g) => [g.missing, g.outdated, g.needsFaceMask]), [[[], [], true]]);
    assert.equal(describeGoLive(published), "Gag 1 needs its face cut-out placed on the male render.");
    // A placement on a female or pet render does not count: it is the hero render's.
    await givePlacement(ids.female);
    assert.equal((await checkGoLive(factId, "published")).ok, false);
    await givePlacement(ids.male);
    assert.equal((await checkGoLive(factId, "published")).ok, true);

    // A draft change: its own pick is what is checked, not the published one.
    const draft = scene("{NAME} poses anew.");
    await db.update(factGagsTable).set({ pendingContent: draft as never }).where(eq(factGagsTable.id, gagId));
    const pending = await giveExampleSet(factId, gagId, draft, "pending", db, { placement: false });
    const d = await checkGoLive(factId, "draft");
    assert.equal(d.ok, false);
    assert.equal(d.gaps[0]?.needsFaceMask, true);
    await givePlacement(pending.male);
    assert.equal((await checkGoLive(factId, "draft")).ok, true);
  });

  it("Publish changes, Reactivate and the moderation readiness all follow the rule, and a Clear makes it refuse again", async () => {
    const adminId = await user(true);
    const { factId, gagId } = await gagFact();
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved");
    const draft = scene("{NAME} poses for the draft.");
    await db.update(factGagsTable).set({ pendingContent: draft as never }).where(eq(factGagsTable.id, gagId));
    const pending = await giveExampleSet(factId, gagId, draft, "pending", db, { placement: false });

    // The moderation readiness (what Approve for production and the batch list read).
    const view = await buildFactGagsView(factId);
    assert.deepEqual(view?.draftReady, { ok: false, reason: "Gag 1 needs its face cut-out placed on the male render." });
    // Publish changes.
    const refused = await publishFactChanges(factId, adminId);
    assert.equal(refused.kind, "go_live");
    await givePlacement(pending.male);
    assert.equal((await buildFactGagsView(factId))?.draftReady.ok, true);
    assert.notEqual((await publishFactChanges(factId, adminId)).kind, "go_live");

    // Reactivate: a live fact's cut-out can be cleared; it is held to the rule when it next goes live.
    assert.equal(await clearFaceMask(pending.male), true);
    assert.notEqual((await deactivateFact(factId, adminId)).kind, "go_live");
    const r = await reactivateFact(factId, adminId);
    assert.equal(r.kind, "go_live");
    await givePlacement(pending.male);
    assert.notEqual((await reactivateFact(factId, adminId)).kind, "go_live");
    void ids;
  });

  it("a Clear racing the check waits for the check's transaction to commit", async () => {
    const { factId, gagId } = await gagFact();
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved");
    let cleared = false;
    let clearing: Promise<boolean> | null = null;
    await db.transaction(async (tx) => {
      assert.equal((await checkGoLive(factId, "published", tx)).ok, true);
      clearing = clearFaceMask(ids.male).then((v) => { cleared = true; return v; });
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(cleared, false, "the Clear waits while the check's transaction is open");
    });
    assert.equal(await clearing!, true);
    assert.equal(cleared, true);
  });
});

describe("the label's colour (Issue #1780)", () => {
  before(cleanup);
  after(cleanup);

  it("is kept as given through the save, the admin read and both public reads; a bad one is refused, and a stored bad one left out", async () => {
    const { factId, gagId } = await gagFact();
    const ids = await giveExampleSet(factId, gagId, scene("{NAME} poses."), "approved", db, { placement: false });
    const admin = buildTestApp({ kind: "authenticated", userId: await user(true) }, exampleFaceMasksRouter);
    const coloured = { ...MASK, rotation: 10, tip: null, labelColor: "#1a237e" };
    const put = await request(admin).put(path(ids.male)).send(coloured);
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual((await request(admin).get(path(ids.male))).body, { faceMask: coloured });

    const visitor = buildTestApp({ kind: "unauthenticated" }, factsRouter);
    const hero = await request(visitor).get(`/api/facts/hero-pictures?ids=${factId}`);
    assert.equal(hero.status, 200, JSON.stringify(hero.body));
    const pictures = (hero.body.pictures ?? hero.body) as { faceMask: unknown }[];
    assert.deepEqual(pictures.map((p) => p.faceMask), [coloured]);
    const detail = await request(visitor).get(`/api/facts/${factId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body).slice(0, 300));
    assert.deepEqual(detail.body.overhypeExamples.map((e: { faceMask: unknown }) => e.faceMask), [coloured]);

    for (const labelColor of ["red", "#fff", "#1a237", "#1a237e0", "1a237e", 123, null]) {
      const res = await request(admin).put(path(ids.male)).send({ ...MASK, labelColor });
      assert.equal(res.status, 400, `${JSON.stringify(labelColor)} → ${res.status}`);
    }
    assert.deepEqual((await request(admin).get(path(ids.male))).body, { faceMask: coloured }, "a refused save changes nothing");

    // A bad colour put straight into the database is left out on read, and the row is not rewritten.
    const bad = { ...MASK, labelColor: "javascript:alert(1)" };
    await db.update(exampleFaceMasksTable).set({ mask: bad as never }).where(eq(exampleFaceMasksTable.attemptId, ids.male));
    assert.equal((await loadFaceMasks([ids.male])).has(ids.male), false);
    const [row] = await db.select().from(exampleFaceMasksTable).where(eq(exampleFaceMasksTable.attemptId, ids.male));
    assert.deepEqual(row?.mask, bad);
  });
});
