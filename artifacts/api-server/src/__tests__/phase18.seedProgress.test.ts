/**
 * The Seed progress report (launch Phase 18, increment 3; plan
 * docs/plans/PLAN_PHASE18_SEED.md, "The Seed progress report";
 * lib/seedProgress.ts). A fact counts only when it is approved, by an account
 * that joined through a roster invite and is not an admin, with every offered
 * gag's male example approved and at least one Overhype. Fixtures prove that none
 * of these counts: a fact by an admin; by an uninvited account; by an invited
 * account not on the roster; without its example; without an Overhype.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { inArray, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  exampleFaceMasksTable,
  factGagDescriptionsTable,
  factGagExamplesTable,
  factGagsTable,
  factsTable,
  imagePromptAttemptsTable,
  overhypesTable,
  seedInvitesTable,
  usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";

import { SEED_TARGET, parseRoster, seedProgress } from "../lib/seedProgress.js";
import { giveExampleSet } from "./helpers/gagExampleSets.js";

const PREFIX = "tsp-";
const scene = (s: string) => ({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: s });
const factIds: number[] = [];
const inviteIds: number[] = [];

async function user(isAdmin = false): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@example.test`, profileImageUrl: null, isAdmin });
  return id;
}

async function joinedInvite(userId: string): Promise<number> {
  const now = new Date();
  const [row] = await db.insert(seedInvitesTable).values({
    email: null,
    tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
    status: "joined",
    sentAt: now,
    joinedAt: now,
    joinedUserId: userId,
    expiresAt: new Date(now.getTime() + 30 * 86_400_000),
    blockToken: randomUUID().replace(/-/g, ""),
  }).returning({ id: seedInvitesTable.id });
  inviteIds.push(row!.id);
  return row!.id;
}

/** A live fact by `submitter`, with its male example approved and an Overhype, unless told otherwise. */
async function fact(submitter: string, opts: { example?: boolean; overhype?: boolean } = {}): Promise<number> {
  const content = scene("{NAME} poses.");
  const f = await insertLiveFact({ text: `{NAME} counts ${randomUUID().slice(0, 6)}`, submittedById: submitter, enrichment: buildPlaceholderFactEnrichment() }, content);
  factIds.push(f.id);
  if (opts.example !== false) await giveExampleSet(f.id, f.gags[0]!.id, content, "approved");
  if (opts.overhype !== false) {
    const slug = `${PREFIX}${randomUUID().slice(0, 8)}`;
    await db.insert(overhypesTable).values({
      factId: f.id, templateId: "photo_upload", renderedFactText: "t", createdById: submitter,
      permalinkSlug: slug, imageUrl: `/api/overhypes/${slug}/image`, isPublic: true,
    });
  }
  return f.id;
}

describe("the Seed progress report", () => {
  let counted: number;
  let byAdmin: number;
  let byUninvited: number;
  let offRoster: number;
  let noExample: number;
  let noOverhype: number;
  let notApproved: number;
  let roster: number[];
  let member: string;

  before(async () => {
    member = await user();
    const admin = await user(true);
    const uninvited = await user();
    const invitedElsewhere = await user();
    const memberInvite = await joinedInvite(member);
    const adminInvite = await joinedInvite(admin);
    await joinedInvite(invitedElsewhere); // joined by invite, but not on the roster
    roster = [memberInvite, adminInvite];

    counted = await fact(member);
    noExample = await fact(member, { example: false });
    noOverhype = await fact(member, { overhype: false });
    byAdmin = await fact(admin);
    byUninvited = await fact(uninvited);
    offRoster = await fact(invitedElsewhere);
    const [pending] = await db.insert(factsTable).values({ text: `{NAME} waits ${randomUUID().slice(0, 6)}`, submittedById: member }).returning({ id: factsTable.id });
    notApproved = pending!.id;
    factIds.push(notApproved);
  });

  after(async () => {
    if (factIds.length) {
      const attempts = db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      await db.delete(exampleFaceMasksTable).where(inArray(exampleFaceMasksTable.attemptId, attempts));
      await db.delete(overhypesTable).where(inArray(overhypesTable.factId, factIds));
      await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
      const gags = db.select({ id: factGagsTable.id }).from(factGagsTable).where(inArray(factGagsTable.factId, factIds));
      await db.update(factGagsTable).set({ removedAt: new Date() }).where(inArray(factGagsTable.factId, factIds));
      await db.delete(factGagExamplesTable).where(inArray(factGagExamplesTable.gagId, gags));
      await db.delete(factGagDescriptionsTable).where(inArray(factGagDescriptionsTable.gagId, gags));
      await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
      await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      await db.delete(factsTable).where(inArray(factsTable.id, factIds));
    }
    if (inviteIds.length) await db.delete(seedInvitesTable).where(inArray(seedInvitesTable.id, inviteIds));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  });

  it("counts only the fact that meets every condition, with its submitter and invite", async () => {
    const report = await seedProgress(roster);
    assert.equal(report.target, SEED_TARGET);
    assert.equal(report.counted, 1);
    assert.deepEqual(report.facts, [{ factId: counted, submitterId: member, inviteId: roster[0] }]);
  });

  it("never counts a fact by an admin, an uninvited account or an invited account off the roster", async () => {
    const report = await seedProgress(roster);
    const all = [...report.facts, ...report.notYet].map((f) => f.factId);
    assert.ok(!report.facts.some((f) => f.factId === byAdmin));
    assert.deepEqual(report.notYet.find((f) => f.factId === byAdmin)?.missing, ["submitter_is_admin"]);
    assert.ok(!all.includes(byUninvited), "an uninvited account's fact is not the roster's");
    assert.ok(!all.includes(offRoster), "an invited account off the roster is not the roster's");
  });

  it("says what a roster member's fact still lacks: the example, the Overhype, the approval", async () => {
    const report = await seedProgress(roster);
    const missing = (id: number) => report.notYet.find((f) => f.factId === id)?.missing;
    assert.deepEqual(missing(noExample), ["gag_example"]);
    assert.deepEqual(missing(noOverhype), ["overhype"]);
    assert.deepEqual(missing(notApproved), ["not_approved", "gag_example", "overhype"]);
  });

  it("a deleted Overhype does not count", async () => {
    await db.update(overhypesTable).set({ deletedAt: new Date() }).where(inArray(overhypesTable.factId, [counted]));
    try {
      const report = await seedProgress(roster);
      assert.equal(report.counted, 0);
      assert.deepEqual(report.notYet.find((f) => f.factId === counted)?.missing, ["overhype"]);
    } finally {
      await db.update(overhypesTable).set({ deletedAt: null }).where(inArray(overhypesTable.factId, [counted]));
    }
  });

  it("an Overhype whose maker's account is being deleted does not count, and cancelling the deletion restores it (PR #1810 round 1)", async () => {
    await db.execute(sql`
      INSERT INTO account_deletion_requests (user_id, requested_at, purge_after, requested_by, stage)
      VALUES (${member}, now(), now() + interval '14 days', 'self', 'accepted')`);
    try {
      const leaving = await seedProgress(roster);
      assert.equal(leaving.counted, 0);
      assert.deepEqual(leaving.notYet.find((f) => f.factId === counted)?.missing, ["overhype"]);
      await db.execute(sql`UPDATE account_deletion_requests SET cancelled_at = now() WHERE user_id = ${member}`);
      const kept = await seedProgress(roster);
      assert.deepEqual(kept.facts.map((f) => f.factId), [counted]);
    } finally {
      await db.execute(sql`DELETE FROM account_deletion_requests WHERE user_id = ${member}`);
    }
  });

  it("an empty roster counts nothing; the roster parser takes ids only", async () => {
    assert.deepEqual((await seedProgress([])).facts, []);
    assert.deepEqual(parseRoster("12, 3 12\n7"), [3, 7, 12]);
    assert.throws(() => parseRoster(""), /empty/);
    assert.throws(() => parseRoster("12,abc"), /not an invite id/);
  });
});
