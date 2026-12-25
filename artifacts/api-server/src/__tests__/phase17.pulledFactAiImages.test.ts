/**
 * @purpose Proves Phase 17 plan 1, Amendment 1 (David's Q61: 1, Q92, Q93: 1; increment 5b): an AI Image whose fact is off the site — deactivated, held by a report, or removed by a decided report — stays its owner's (page, picture never shared-cached, statement link) and answers exactly as before to everyone else, admins included; a report-restricted fact's words are withheld from the owner too; while the fact is off, the visibility switch and the Overhype save are refused and the stored visibility is kept; a decided removal of the picture itself returns its credit once, to the spend's lot, in the removal's own transaction (an upheld report over a hold placed at intake, every AI Image restricted under it, a restriction placed under an already decided report, child safety, a takedown), and a hold, a dismissal, a fact's removal and the owner's own delete return nothing; the return is its own statement line; and delivery records what actually happened.
 * @subsystem studio
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";

import { db, pool } from "@workspace/db";
import {
  accountDeletionRequestsTable, activityFeedTable, contentReportsTable, contentRestrictionsTable, creditLedgerTable, factsTable,
  imagePromptAttemptsTable, itemStatusRecordsTable, overhypesTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import aiImagesRouter from "../routes/aiImages.js";
import shareCopyRouter from "../routes/shareCopy.js";
import ogRouter from "../routes/og.js";
import usersRouter from "../routes/users.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { liftRestrictions, placeRestriction, removedByDecisionSql } from "../lib/reports/restrictions.js";

const liftRestrictionsIn = (tx: Parameters<typeof liftRestrictions>[0], reportId: number) => liftRestrictions(tx, { reportId }, { liftedBy: null, reason: "test" });
import { dismissReport, liftOneRestriction, upholdReport } from "../lib/reports/actions.js";
import { deactivateFact } from "../lib/factLifecycle.js";
import { settleFactStatus } from "../lib/itemStatus.js";
import { takeDownContent } from "../lib/contentTakedown.js";
import { memberCreditStatement } from "../lib/credits/statement.js";
import { ownedAiImageServedPath } from "../lib/objectAccess.js";
import { createOverhypeRecord, CreateOverhypeError, type OverhypeAuthorizationDecisions } from "../lib/createOverhypeRecord.js";
import { deleteAiImage } from "../lib/myContent.js";
import { deliverMemberPicture } from "../lib/memberPictures/settlement.js";
import { lockFactForChange } from "../lib/factWriteGuard.js";

const PREFIX = "t-p17pulled-";
const ALLOW_ALL: OverhypeAuthorizationDecisions = { overhype_private_visibility: true, overhype_rate_limit_high: true, remove_watermark: false };
const photos = photoBackgrounds();
const factIds: number[] = [];
const reportIds: number[] = [];
const aiImageIds: number[] = [];
let owner = "";
let admin = "";
let stranger = "";
let lot = 0;

async function user(name: string, isAdmin = false): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: name, pronouns: "they/them", membershipTier: "legendary", isAdmin,
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

function app(userId: string | null): express.Express {
  const auth = userId ? { kind: "authenticated" as const, userId } : { kind: "unauthenticated" as const };
  return buildTestApp(auth, express.Router().use(usersRouter, aiImagesRouter, shareCopyRouter, ogRouter));
}

async function newFact(): Promise<number> {
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} outlasts the tide ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: `${PREFIX}They outlast the tide`, legacyAiImages: null }, buildPlaceholderGag());
  factIds.push(f!.id);
  return f!.id;
}

/** A delivered AI Image on a fact, paid for with one credit from the owner's lot. */
async function newAiImage(onFact: number, isPublic = true): Promise<{ id: number; slug: string; attemptId: number }> {
  const [att] = await db.insert(imagePromptAttemptsTable).values({
    factId: onFact, userId: owner, generationMode: "i2i", subjectRenderMode: "human_identity_i2i", targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x", memberSubject: { kind: "me", name: "Owner", pronouns: "they/them" },
  } as never).returning({ id: imagePromptAttemptsTable.id });
  await db.insert(creditLedgerTable).values({ userId: owner, kind: "picture_spend", credits: -1, ref: `picture:${att!.id}`, lotId: lot });
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const [img] = await db.insert(userAiImagesTable).values({
    userId: owner, factId: onFact, gender: "neutral", storagePath: `/objects/${slug}.png`, imageType: "member_picture", attemptId: att!.id, permalinkSlug: slug, isPublic,
  } as never).returning({ id: userAiImagesTable.id });
  aiImageIds.push(img!.id);
  return { id: img!.id, slug, attemptId: att!.id };
}

/** Back on the site, as Reactivate leaves it (its go-live check aside, which this fixture's gag does not meet). */
async function reactivate(factId: number): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(factsTable).set({ isActive: true }).where(eq(factsTable.id, factId));
    await settleFactStatus(tx, factId);
  });
}

async function openReport(kind: "ai_image" | "fact", key: number, category = "harassment"): Promise<number> {
  const [r] = await db.insert(contentReportsTable).values({
    targetKind: kind, targetKey: String(key), targetSnapshot: { existed: true } as never, category, intimate: false,
    intake: "member", status: "open", reporterEmail: "r@test.local", addressHash: `addr-${randomUUID()}`,
  } as never).returning({ id: contentReportsTable.id });
  reportIds.push(r!.id);
  return r!.id;
}

/** The removed-picture returns written for this attempt. */
async function returns(attemptId: number): Promise<Array<{ credits: number; lotId: number | null }>> {
  return db.select({ credits: creditLedgerTable.credits, lotId: creditLedgerTable.lotId }).from(creditLedgerTable)
    .where(and(eq(creditLedgerTable.kind, "picture_removed_return"), eq(creditLedgerTable.ref, `picture:${attemptId}`)));
}

const get = (who: string | null, path: string) => request(app(who)).get(path);

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("an Overhype whose fact was pulled", () => {
  before(async () => {
    photos.setUp();
    owner = await user("Owner");
    admin = await user("Admin", true);
    stranger = await user("Stranger");
    const [g] = await db.insert(creditLedgerTable).values({ userId: owner, kind: "admin_grant", credits: 50, ref: `admin_grant-${randomUUID()}`, note: "test", actorLabel: "test" }).returning({ id: creditLedgerTable.id });
    lot = g!.id;
  });

  after(async () => {
    if (aiImageIds.length) {
      await db.delete(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, "ai_image"), inArray(contentRestrictionsTable.targetKey, aiImageIds.map(String))));
      await db.delete(itemStatusRecordsTable).where(and(eq(itemStatusRecordsTable.itemKind, "ai_image"), inArray(itemStatusRecordsTable.itemKey, aiImageIds.map(String))));
    }
    if (factIds.length) {
      await db.delete(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, "fact"), inArray(contentRestrictionsTable.targetKey, factIds.map(String))));
      await db.delete(itemStatusRecordsTable).where(and(eq(itemStatusRecordsTable.itemKind, "fact"), inArray(itemStatusRecordsTable.itemKey, factIds.map(String))));
    }
    if (reportIds.length) await db.delete(contentReportsTable).where(inArray(contentReportsTable.id, reportIds));
    await db.delete(overhypesTable).where(like(overhypesTable.createdById, `${PREFIX}%`));
    if (aiImageIds.length) await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.id, aiImageIds));
    await db.delete(imagePromptAttemptsTable).where(like(imagePromptAttemptsTable.userId, `${PREFIX}%`));
    if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
    // The ledger goes with its accounts (its only delete is that cascade).
    // Status changes tell owners in Activity (Phase 17, increment 6b); their entries go before they do.
    await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    await photos.tearDown();
  });

  describe("an Overhype whose fact is off the site stays its owner's (Amendment 1, A and B)", () => {
    it("a deactivated fact: the owner keeps the page, the words and an uncached picture; everyone else, an admin included, gets today's answer", async () => {
      const factId = await newFact();
      const o = await newAiImage(factId, true);
      await deactivateFact(factId, admin);
      const mine = await get(owner, `/api/ai-images/${o.slug}`);
      assert.equal(mine.status, 200);
      assert.equal(mine.body.factOff, "pulled");
      assert.ok(typeof mine.body.factText === "string" && mine.body.factText.length > 0, "a pulled fact's words stay with its Overhype's owner");
      for (const who of [stranger, admin, null]) {
        const page = await get(who, `/api/ai-images/${o.slug}`);
        assert.ok(page.status === 404 || page.status === 410, `page for ${who}: ${page.status}`);
        assert.equal((await get(who, `/api/ai-images/${o.slug}/image`)).status, 404, `image for ${who}`);
      }
      // Nothing that puts it in front of anyone else, for its owner either.
      assert.equal((await get(owner, `/api/share-copy/i/${o.slug}/copy_link`)).status, 404);
      assert.equal((await get(owner, `/api/og/i/${o.slug}`)).status, 404);
      // Its Library row says why.
      const lib = await get(owner, `/api/users/me/ai-images?imageType=member_picture&factId=${factId}`);
      assert.equal(lib.body.images.find((i: { id: number }) => i.id === o.id)?.factOff, "pulled");
      // The statement links to the page its owner can open.
      const s = await memberCreditStatement(owner, 200);
      assert.ok(JSON.stringify(s).includes(o.slug));
      await reactivate(factId);
      assert.equal((await get(stranger, `/api/ai-images/${o.slug}`)).status, 200, "back with its fact, to its stored audience");
    });

    it("a fact restricted by a report: the owner keeps the picture, and the fact's words and reading are withheld from them too", async () => {
      const factId = await newFact();
      const o = await newAiImage(factId, true);
      const reportId = await openReport("fact", factId);
      await db.transaction((tx) => placeRestriction(tx, { kind: "fact", key: factId, cause: "report", reportId }));
      const held = await get(owner, `/api/ai-images/${o.slug}`);
      assert.equal(held.status, 200);
      assert.equal(held.body.factOff, "held");
      assert.equal(held.body.factText, null);
      assert.equal(held.body.factReading, null);
      assert.equal((await get(admin, `/api/ai-images/${o.slug}`)).status === 200, false, "never an admin's on the ordinary page");
      // Library's text match reads no withheld words.
      const word = "outlasts";
      const lib = await get(owner, `/api/users/me/ai-images?imageType=member_picture&factId=${factId}&q=${word}`);
      assert.ok(!lib.body.images.some((i: { id: number }) => i.id === o.id), "a withheld fact's words never match");
      await upholdReport(reportId, admin, null);
      assert.equal((await get(owner, `/api/ai-images/${o.slug}`)).body.factOff, "removed");
      assert.deepEqual(await returns(o.attemptId), [], "a fact's removal is never the picture's");
    });

    it("while its fact is off, the visibility switch and an Overhype from it are refused, and the stored choice is kept", async () => {
      const factId = await newFact();
      const o = await newAiImage(factId, true);
      await deactivateFact(factId, admin);
      const patch = await request(app(owner)).patch(`/api/ai-images/${o.slug}/visibility`).send({ isPublic: false });
      assert.equal(patch.status, 409);
      assert.equal(patch.body.code, "FACT_OFF");
      const [row] = await db.select({ isPublic: userAiImagesTable.isPublic }).from(userAiImagesTable).where(eq(userAiImagesTable.id, o.id));
      assert.equal(row!.isPublic, true);
      await assert.rejects(
        createOverhypeRecord({ userId: owner, factId, imageSource: { type: "ai_picture", aiImageId: o.id } as never, textOptions: { topText: "{NAME}" }, aspectRatio: "square", decisions: ALLOW_ALL }),
        (err: unknown) => err instanceof CreateOverhypeError && err.status === 404,
      );
      await reactivate(factId);
      assert.equal((await request(app(owner)).patch(`/api/ai-images/${o.slug}/visibility`).send({ isPublic: false })).status, 200);
    });

    it("a fact taken off while a visibility change or an Overhype save waits is refused at the write, for both ways a fact comes off", async () => {
      for (const how of ["deactivate", "restrict"] as const) {
        const factId = await newFact();
        const o = await newAiImage(factId, true);
        const reportId = how === "restrict" ? await openReport("fact", factId) : 0;
        // Take the fact's row lock first, as a fact coming off does, then let the switch run behind it.
        let release!: () => void;
        const held = new Promise<void>((r) => { release = r; });
        const off = db.transaction(async (tx) => {
          if (how === "deactivate") await tx.execute(sql`SELECT 1 FROM facts WHERE id = ${factId} FOR UPDATE`);
          else await placeRestriction(tx, { kind: "fact", key: factId, cause: "report", reportId });
          await held;
          if (how === "deactivate") await tx.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
        });
        await new Promise((r) => setTimeout(r, 50));
        const patch = request(app(owner)).patch(`/api/ai-images/${o.slug}/visibility`).send({ isPublic: false }).then((r) => r);
        // An Overhype save on the same fact reaches its final write behind the same lock.
        const uploadKey = await photos.seed(owner);
        const save = createOverhypeRecord({ userId: owner, factId, imageSource: { type: "upload", uploadKey }, textOptions: { topText: "{NAME}" }, aspectRatio: "square", decisions: ALLOW_ALL })
          .then(() => "saved", (err: unknown) => (err instanceof CreateOverhypeError ? err.status : String(err)));
        await new Promise((r) => setTimeout(r, 300));
        release();
        await off;
        assert.equal((await patch).status, 409, how);
        assert.equal(await save, 404, `Overhype save: ${how}`);
      }
    });
  });

  describe("a fact's availability lock never blocks a foreign-key insert (PR #1887 round 2)", () => {
    it("while a fact is held for a change, a transaction that holds the submitter's account inserts a row naming the fact", async () => {
      // The cycle Codex traced: a report decision holds the fact (lockFactForChange) and will write an audit row
      // naming the submitter, while picture admission holds the submitter's account and inserts a row whose
      // foreign key takes KEY SHARE on the fact. FOR NO KEY UPDATE lets the KEY SHARE through.
      const factId = await newFact();
      let held!: () => void;
      let release!: () => void;
      const isHeld = new Promise<void>((r) => { held = r; });
      const released = new Promise<void>((r) => { release = r; });
      const change = db.transaction(async (tx) => {
        await lockFactForChange(tx, factId);
        held();
        await released;
      });
      const admission = await pool.connect();
      try {
        await isHeld;
        await admission.query("BEGIN");
        await admission.query("SET LOCAL lock_timeout = '2s'");
        await admission.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [owner]);
        const slug = randomUUID().replace(/-/g, "").slice(0, 10);
        await admission.query(
          `INSERT INTO overhypes (fact_id, template_id, image_url, permalink_slug, created_by_id, rendered_fact_text) VALUES ($1, 'photo_upload', $2, $3, $4, 't')`,
          [factId, `/api/overhypes/${slug}/image`, slug, owner],
        );
        await admission.query("COMMIT");
      } finally {
        await admission.query("ROLLBACK").catch(() => {});
        admission.release();
        release();
        await change;
      }
      const rows = await db.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.factId, factId));
      assert.equal(rows.length, 1, "the insert went through while the fact was held");
    });
  });

  describe("a removed picture returns its credit, once (Amendment 1, C; Q93: 1)", () => {
    it("an upheld report over a hold placed at intake returns one credit, to the spend's lot, for every Overhype under it, a private one included", async () => {
      const factId = await newFact();
      const target = await newAiImage(factId, true);
      const copy = await newAiImage(factId, false);
      const reportId = await openReport("ai_image", target.id);
      await db.transaction(async (tx) => {
        await placeRestriction(tx, { kind: "ai_image", key: target.id, cause: "report", reportId });
        await placeRestriction(tx, { kind: "ai_image", key: copy.id, cause: "same_photo", reportId });
      });
      assert.deepEqual(await returns(target.attemptId), [], "none at the hold");
      await upholdReport(reportId, admin, null);
      assert.deepEqual(await returns(target.attemptId), [{ credits: 1, lotId: lot }]);
      assert.deepEqual(await returns(copy.attemptId), [{ credits: 1, lotId: lot }], "a private same-photo picture too");
      // Reversed, then removed again under a new decision: still one return (Q93: 1).
      const [x] = await db.select({ id: contentRestrictionsTable.id }).from(contentRestrictionsTable)
        .where(and(eq(contentRestrictionsTable.targetKind, "ai_image"), eq(contentRestrictionsTable.targetKey, String(target.id)), eq(contentRestrictionsTable.reportId, reportId)));
      await liftOneRestriction(x!.id, admin, "reversed");
      const again = await openReport("ai_image", target.id);
      await upholdReport(again, admin, null);
      assert.equal((await returns(target.attemptId)).length, 1);
    });

    it("a restriction placed under an already decided report returns the credit at once (a picture arriving removed)", async () => {
      const factId = await newFact();
      const first = await newAiImage(factId, true);
      const reportId = await openReport("ai_image", first.id);
      await upholdReport(reportId, admin, null);
      const late = await newAiImage(factId, true);
      await db.transaction((tx) => placeRestriction(tx, { kind: "ai_image", key: late.id, cause: "same_photo", reportId, atAdmission: true }));
      assert.deepEqual(await returns(late.attemptId), [{ credits: 1, lotId: lot }]);
    });

    it("child safety returns it at confirmation; a takedown in its own transaction; a dismissal, a hold and the owner's delete return nothing", async () => {
      const factId = await newFact();
      const cs = await newAiImage(factId, true);
      const csReport = await openReport("ai_image", cs.id, "minor");
      await db.transaction((tx) => placeRestriction(tx, { kind: "ai_image", key: cs.id, cause: "child_safety", reportId: csReport }));
      assert.equal((await returns(cs.attemptId)).length, 1);

      const taken = await newAiImage(factId, true);
      await takeDownContent({ kind: "ai_image", key: taken.slug }, admin, "test");
      assert.equal((await returns(taken.attemptId)).length, 1);
      // Its owner's access ends with the takedown, not at the purge.
      assert.equal(await ownedAiImageServedPath(owner, `/objects/${taken.slug}.png`), null);

      const dismissed = await newAiImage(factId, true);
      const dReport = await openReport("ai_image", dismissed.id);
      await db.transaction((tx) => placeRestriction(tx, { kind: "ai_image", key: dismissed.id, cause: "report", reportId: dReport }));
      await dismissReport(dReport, admin, null);
      assert.equal((await returns(dismissed.attemptId)).length, 0);

      const mine = await newAiImage(factId, true);
      assert.equal(await deleteAiImage(owner, mine.id), "ok");
      assert.equal((await returns(mine.attemptId)).length, 0);
      // A restorable delete keeps its preview.
      assert.notEqual(await ownedAiImageServedPath(owner, `/objects/${mine.slug}.png`), null);
    });

    it("an account with deletion pending still gets the return", async () => {
      const factId = await newFact();
      const o = await newAiImage(factId, true);
      await db.insert(accountDeletionRequestsTable).values({ userId: owner, purgeAfter: new Date(Date.now() + 14 * 86_400_000), requestedBy: "self" });
      try {
        const reportId = await openReport("ai_image", o.id);
        await upholdReport(reportId, admin, null);
        assert.equal((await returns(o.attemptId)).length, 1);
      } finally {
        await db.delete(accountDeletionRequestsTable).where(eq(accountDeletionRequestsTable.userId, owner));
      }
    });

    it("the return is its own statement line, dated at removal; the spend line keeps its place", async () => {
      const s = await memberCreditStatement(owner, 500);
      const removed = s.lines.filter((l) => l.kind === "picture_removed_return");
      assert.ok(removed.length >= 4);
      assert.ok(removed.every((l) => l.credits === 1 && l.picture === null));
      const total = s.lines.reduce((n, l) => n + l.credits, 0);
      assert.equal(total, s.balance, "the lines still end at the balance");
    });

    it("the refund's predicate and the item status record's agree", async () => {
      // removedByDecisionSql is the test the status record's restrictionsSay applies; a decided removal reads removed in both.
      const factId = await newFact();
      const o = await newAiImage(factId, true);
      const reportId = await openReport("ai_image", o.id);
      await db.transaction((tx) => placeRestriction(tx, { kind: "ai_image", key: o.id, cause: "report", reportId }));
      const read = async () => (await db.execute<{ removed: boolean }>(sql`SELECT ${removedByDecisionSql("ai_image", sql`${String(o.id)}`)} AS removed`)).rows[0]!.removed;
      assert.equal(await read(), false);
      await upholdReport(reportId, admin, null);
      assert.equal(await read(), true);
      const [rec] = await db.select({ classification: itemStatusRecordsTable.classification }).from(itemStatusRecordsTable)
        .where(and(eq(itemStatusRecordsTable.itemKind, "ai_image"), eq(itemStatusRecordsTable.itemKey, String(o.id))));
      assert.equal(rec?.classification, "removed");
    });
  });

  describe("delivery records what actually happened (Amendment 1, D)", () => {
    async function requested(onFact: number, isPublic: boolean): Promise<number> {
      const [att] = await db.insert(imagePromptAttemptsTable).values({
        factId: onFact, userId: owner, generationMode: "i2i", subjectRenderMode: "human_identity_i2i", targetEngine: "test",
        sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
        memberRequestId: randomUUID(), memberRequestFingerprint: "x", memberIsPublic: isPublic, memberSubject: { kind: "me", name: "Owner", pronouns: "they/them" },
      } as never).returning({ id: imagePromptAttemptsTable.id });
      await db.insert(creditLedgerTable).values({ userId: owner, kind: "picture_spend", credits: -1, ref: `picture:${att!.id}`, lotId: lot });
      return att!.id;
    }
    async function deliver(attemptId: number): Promise<{ isPublic: boolean | null; reportId: number | null }> {
      await db.transaction((tx) => deliverMemberPicture(attemptId, `/objects/${randomUUID()}.png`, tx));
      const [img] = await db.select({ id: userAiImagesTable.id }).from(userAiImagesTable).where(eq(userAiImagesTable.attemptId, attemptId));
      aiImageIds.push(img!.id);
      const [row] = await db.select({ isPublic: imagePromptAttemptsTable.memberDeliveredPublic, reportId: imagePromptAttemptsTable.memberArrivalReportId })
        .from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, attemptId));
      return row!;
    }

    it("a fact coming off while the delivery commits: the record says not public, for a first Overhype and a repeat (PR #1887 round 1)", async () => {
      for (const repeat of [false, true]) {
        const factId = await newFact();
        if (repeat) await deliver(await requested(factId, true)); // the member's first "made" heat is spent
        const attemptId = await requested(factId, true);
        // A deactivation holding the fact's row with its real lock strength, uncommitted while the delivery runs.
        let release!: () => void;
        const held = new Promise<void>((r) => { release = r; });
        let locked!: () => void;
        const isLocked = new Promise<void>((r) => { locked = r; });
        const off = db.transaction(async (tx) => {
          await tx.execute(sql`SELECT 1 FROM facts WHERE id = ${factId} FOR NO KEY UPDATE`);
          await tx.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
          locked();
          await held;
        });
        await isLocked;
        const delivered = deliver(attemptId);
        await new Promise((r) => setTimeout(r, 150));
        release();
        await off;
        assert.deepEqual(await delivered, { isPublic: false, reportId: null }, repeat ? "a repeat" : "a first Overhype");
        await reactivate(factId);
      }
    });

    it("a fact's last hold lifted while the delivery commits: the record says public (PR #1887 round 1, the mirror case)", async () => {
      const factId = await newFact();
      const reportId = await openReport("fact", factId);
      await db.transaction((tx) => placeRestriction(tx, { kind: "fact", key: factId, cause: "report", reportId }));
      const attemptId = await requested(factId, true);
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      let lifted!: () => void;
      const isLifted = new Promise<void>((r) => { lifted = r; });
      const back = db.transaction(async (tx) => {
        await liftRestrictionsIn(tx, reportId);
        lifted();
        await held;
      });
      await isLifted;
      const delivered = deliver(attemptId);
      await new Promise((r) => setTimeout(r, 150));
      release();
      await back;
      assert.deepEqual(await delivered, { isPublic: true, reportId: null });
    });

    it("a public request on a live fact is recorded public; one whose fact went off while it drew is not; a private one is not", async () => {
      const factId = await newFact();
      assert.deepEqual(await deliver(await requested(factId, true)), { isPublic: true, reportId: null });
      assert.deepEqual(await deliver(await requested(factId, false)), { isPublic: false, reportId: null });
      const drawing = await requested(factId, true);
      await deactivateFact(factId, admin);
      assert.deepEqual(await deliver(drawing), { isPublic: false, reportId: null });
    });
  });
});
