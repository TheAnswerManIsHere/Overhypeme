/**
 * @purpose The redo (launch Phase 17, plan 2, increment 3, section C; PLAN_PHASE17_HYPIUM_PRICES.md, Testing Plan "Redo"): once each membership month a Legendary member returns one of their Overhypes for 1 Hy. Proves the rule and each refusal with its reason, once per month under concurrency, a retry answered with the original success, the anniversary's continuity across sources and its restart after a lapse, the lot's stored funding and Stripe mode, deficit repayment, the routes, and migration 0236's initialisation.
 * @subsystem membership
 */
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { and, eq, inArray, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  creditLedgerTable, creditPurchasesTable, factsTable, membershipEntitlementsTable, membershipHistoryTable,
  userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";

import overhypesRouter from "../routes/overhypes.js";
import usersRouter from "../routes/users.js";
import { creditBalance, lotsWithRemaining } from "../lib/credits/ledger.js";
import { pictureFunding } from "../lib/credits/pictures.js";
import { memberCreditStatement } from "../lib/credits/statement.js";
import { membershipMonthAt, redoAllowance, redoEligibility, returnForRedo, RedoRefusedError, type RedoRefusal } from "../lib/credits/redo.js";
import { recomputeMembership } from "../lib/membershipSources.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { setStoredMode } from "./helpers/stripeGuardHarness.js";

const PREFIX = `t-redo-${randomUUID().slice(0, 6)}-`;
const factIds: number[] = [];
let factId = 0;

const DAY = 24 * 60 * 60 * 1000;
const token = async () => Number((await db.execute<{ t: string }>(sql`SELECT nextval('membership_source_state_seq') AS t`)).rows[0]!.t);

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Member", pronouns: "they/them",
    emailVerifiedAt: null, onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  return id;
}

async function adminGrant(userId: string): Promise<number> {
  const [row] = await db.insert(membershipEntitlementsTable).values({
    userId, sourceType: "admin_grant", lifecycleStatus: "active", grantedByAdminLabel: "test admin", grantReason: "redo test",
    sourceStateAsOf: await token(),
  }).returning({ id: membershipEntitlementsTable.id });
  return row!.id;
}

async function lifetime(userId: string, livemode: boolean): Promise<number> {
  const [row] = await db.insert(membershipEntitlementsTable).values({
    userId, sourceType: "stripe_lifetime_payment", providerRef: `pi_${userId}_${randomUUID().slice(0, 6)}`,
    isMembershipProduct: true, lifecycleStatus: "active", amount: 9900, currency: "usd", livemode, sourceStateAsOf: await token(),
  }).returning({ id: membershipEntitlementsTable.id });
  return row!.id;
}

async function revoke(sourceId: number): Promise<void> {
  await db.update(membershipEntitlementsTable).set({
    lifecycleStatus: "revoked", revokedAt: new Date(), revokedByAdminLabel: "test admin", revokedReason: "redo test", sourceStateAsOf: await token(),
  }).where(eq(membershipEntitlementsTable.id, sourceId));
}

async function recompute(userId: string, asOf = new Date()): Promise<void> {
  await db.transaction((tx) => recomputeMembership(tx, userId, { asOf }));
}

/** A Legendary member by an admin grant, recomputed through the single tier writer at `since`. */
async function legendary(since = new Date()): Promise<string> {
  const id = await member();
  await adminGrant(id);
  await recompute(id, since);
  return id;
}

async function since(userId: string): Promise<Date | null> {
  const [u] = await db.select({ s: usersTable.legendarySince }).from(usersTable).where(eq(usersTable.id, userId));
  return u!.s;
}

/** A delivered Overhype of `userId`, delivered at `at`. */
async function overhype(userId: string, at = new Date()): Promise<{ id: number; slug: string }> {
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const [row] = await db.insert(userAiImagesTable).values({
    userId, factId, gender: "neutral", storagePath: `/objects/${randomUUID()}.png`, imageType: "member_picture",
    permalinkSlug: slug, isPublic: true, createdAt: at,
  } as never).returning({ id: userAiImagesTable.id });
  return { id: row!.id, slug };
}

async function refusal(p: Promise<unknown>): Promise<RedoRefusal> {
  try { await p; } catch (err) { if (err instanceof RedoRefusedError) return err.reason; throw err; }
  assert.fail("expected the redo to be refused");
}

async function redoRows(userId: string) {
  return db.select().from(creditLedgerTable).where(and(eq(creditLedgerTable.userId, userId), eq(creditLedgerTable.kind, "redo_grant")));
}

const rid = () => randomUUID().replace(/-/g, "");

describe("the redo (Phase 17 plan 2, C)", () => {
  before(async () => {
    await setStoredMode(false);
    const f = await insertLiveFact(
      { text: `{NAME} returns the sun for a refund ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} audits the sun." }),
    );
    factIds.push(f.id);
    factId = f.id;
  });
  afterEach(async () => { await setStoredMode(false); });
  after(async () => {
    await db.delete(membershipHistoryTable).where(like(membershipHistoryTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  });

  describe("the membership month", () => {
    it("turns on the start's day of each month in UTC, on the last day of a shorter month", () => {
      const start = new Date("2026-01-31T15:00:00Z");
      assert.deepEqual(membershipMonthAt(start, new Date("2026-02-10T00:00:00Z")), { index: 0, start, next: new Date("2026-02-28T00:00:00Z") });
      const feb = membershipMonthAt(start, new Date("2026-02-28T00:00:00Z"));
      assert.equal(feb.index, 1);
      assert.equal(feb.start.toISOString(), "2026-02-28T00:00:00.000Z");
      assert.equal(feb.next.toISOString(), "2026-03-31T00:00:00.000Z");
      assert.equal(membershipMonthAt(start, new Date("2028-02-29T12:00:00Z")).start.toISOString(), "2028-02-29T00:00:00.000Z", "a leap February ends on the 29th");
      const twelve = membershipMonthAt(start, new Date("2027-01-31T00:00:00Z"));
      assert.equal(twelve.index, 12);
    });

    it("starts at the membership's own instant, and steps exactly at each boundary", () => {
      const start = new Date("2026-03-15T09:30:00Z");
      assert.equal(membershipMonthAt(start, start).start.getTime(), start.getTime());
      assert.equal(membershipMonthAt(start, new Date("2026-04-14T23:59:59Z")).index, 0);
      assert.equal(membershipMonthAt(start, new Date("2026-04-15T00:00:00Z")).index, 1);
    });
  });

  describe("who may return what", () => {
    it("grants 1 Hy for a Legendary member's picture of this month, at any balance, and keeps the picture", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      assert.equal(await creditBalance(id), 0);
      const before = await redoEligibility(id, pic.id);
      assert.equal(before.eligible, true);
      const result = await returnForRedo({ userId: id, imageId: pic.id, requestId: rid() });
      assert.equal(result.applied, true);
      assert.equal(result.balance, 1);
      const [row] = await redoRows(id);
      assert.equal(row!.credits, 1);
      assert.equal(row!.redoImageId, pic.id);
      const [still] = await db.select({ deletedAt: userAiImagesTable.deletedAt, isPublic: userAiImagesTable.isPublic }).from(userAiImagesTable).where(eq(userAiImagesTable.id, pic.id));
      assert.deepEqual(still, { deletedAt: null, isPublic: true }, "the returned Overhype stays as it was (Q69: 2)");
      const after = await redoEligibility(id, pic.id);
      assert.equal(after.reason, "used");
      assert.ok(after.nextAt && after.nextAt.getTime() > Date.now());
    });

    it("refuses each case with its reason, and grants nothing", async () => {
      const registered = await member();
      const theirs = await overhype(registered);
      assert.equal(await refusal(returnForRedo({ userId: registered, imageId: theirs.id, requestId: rid() })), "not_legendary");

      const id = await legendary();
      const someoneElses = await overhype(registered);
      assert.equal(await refusal(returnForRedo({ userId: id, imageId: someoneElses.id, requestId: rid() })), "not_found");

      const deleted = await overhype(id);
      await db.update(userAiImagesTable).set({ deletedAt: new Date() }).where(eq(userAiImagesTable.id, deleted.id));
      assert.equal(await refusal(returnForRedo({ userId: id, imageId: deleted.id, requestId: rid() })), "not_found");

      const old = await overhype(id, new Date(Date.now() - 3 * DAY));
      assert.equal(await refusal(returnForRedo({ userId: id, imageId: old.id, requestId: rid() })), "before_month", "delivered before this membership month");

      const suspended = await legendary();
      const sp = await overhype(suspended);
      await db.update(usersTable).set({ suspendedAt: new Date(), suspendedReason: "test" }).where(eq(usersTable.id, suspended));
      assert.equal(await refusal(returnForRedo({ userId: suspended, imageId: sp.id, requestId: rid() })), "suspended");

      for (const u of [registered, id, suspended]) assert.equal((await redoRows(u)).length, 0);
    });

    it("an admin-granted member and a lifetime member are both eligible", async () => {
      const granted = await legendary();
      assert.equal((await redoEligibility(granted, (await overhype(granted)).id)).eligible, true);
      const life = await member();
      await lifetime(life, false);
      await recompute(life);
      assert.equal((await redoEligibility(life, (await overhype(life)).id)).eligible, true);
    });

    it("a picture delivered in the previous membership month is refused once the month turns", async () => {
      const start = new Date(Date.now() - 40 * DAY);
      const id = await legendary(start);
      const lastMonth = await overhype(id, new Date(Date.now() - 20 * DAY));
      const month = membershipMonthAt(start, new Date());
      assert.ok(month.index >= 1);
      assert.ok(month.start.getTime() > Date.now() - 20 * DAY, "test setup: the picture predates this month");
      assert.equal(await refusal(returnForRedo({ userId: id, imageId: lastMonth.id, requestId: rid() })), "before_month");
    });
  });

  describe("exactly once", () => {
    it("one redo a membership month under concurrent requests for different pictures", async () => {
      const id = await legendary();
      const pics = await Promise.all([overhype(id), overhype(id), overhype(id)]);
      const results = await Promise.allSettled(pics.map((p) => returnForRedo({ userId: id, imageId: p.id, requestId: rid() })));
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      for (const r of results) if (r.status === "rejected") assert.equal((r.reason as RedoRefusedError).reason, "used");
      assert.equal((await redoRows(id)).length, 1);
      assert.equal(await creditBalance(id), 1);
    });

    it("a retry after a committed return reports the original success, also after the month turns", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const requestId = rid();
      assert.equal((await returnForRedo({ userId: id, imageId: pic.id, requestId })).applied, true);
      const again = await returnForRedo({ userId: id, imageId: pic.id, requestId });
      assert.deepEqual([again.applied, again.balance], [false, 1]);
      const later = await returnForRedo({ userId: id, imageId: pic.id, requestId }, new Date(Date.now() + 45 * DAY));
      assert.deepEqual([later.applied, later.balance], [false, 1], "answered with the original success, not a second grant");
      await db.update(userAiImagesTable).set({ deletedAt: new Date() }).where(eq(userAiImagesTable.id, pic.id));
      assert.equal((await returnForRedo({ userId: id, imageId: pic.id, requestId })).applied, false, "and after the picture is gone");
      assert.equal((await redoRows(id)).length, 1);
    });

    it("a request id reused for another picture is refused and leaves that picture untouched", async () => {
      const id = await legendary();
      const [a, b] = [await overhype(id), await overhype(id)];
      const requestId = rid();
      await returnForRedo({ userId: id, imageId: a.id, requestId });
      assert.equal(await refusal(returnForRedo({ userId: id, imageId: b.id, requestId })), "request_reused");
      assert.equal(await refusal(returnForRedo({ userId: id, imageId: b.id, requestId: rid() })), "used");
      assert.deepEqual((await redoRows(id)).map((r) => r.redoImageId), [a.id]);
    });

    it("the next membership month brings the next redo", async () => {
      const start = new Date(Date.now() - 31 * DAY);
      const id = await legendary(start);
      const pic = await overhype(id, new Date(Date.now() - 1000));
      assert.equal((await returnForRedo({ userId: id, imageId: pic.id, requestId: rid() })).applied, true);
      const next = membershipMonthAt(start, new Date()).next;
      const later = await overhype(id, new Date(next.getTime() + 1000));
      assert.equal((await returnForRedo({ userId: id, imageId: later.id, requestId: rid() }, new Date(next.getTime() + 2000))).applied, true);
      assert.equal((await redoRows(id)).length, 2);
    });
  });

  describe("the anniversary follows the uninterrupted membership (C2)", () => {
    it("an admin grant withdrawn while a lifetime purchase continues keeps it and does not restore a used redo", async () => {
      const start = new Date(Date.now() - 5 * DAY);
      const id = await member();
      const grant = await adminGrant(id);
      await recompute(id, start);
      assert.equal((await since(id))?.getTime(), start.getTime());
      await lifetime(id, false);
      await recompute(id);
      const pic = await overhype(id);
      await returnForRedo({ userId: id, imageId: pic.id, requestId: rid() });
      await revoke(grant);
      await recompute(id);
      assert.equal((await since(id))?.getTime(), start.getTime(), "a change of source does not move it");
      assert.equal((await redoAllowance(id)).available, false, "the used redo stays used");
    });

    it("overlapping sources keep it; a real lapse and a rejoin start a new one", async () => {
      const start = new Date(Date.now() - 3 * DAY);
      const id = await member();
      const a = await adminGrant(id);
      await recompute(id, start);
      const l = await lifetime(id, false);
      await recompute(id);
      assert.equal((await since(id))?.getTime(), start.getTime());
      const pic = await overhype(id);
      await returnForRedo({ userId: id, imageId: pic.id, requestId: rid() });

      await revoke(a);
      await db.update(membershipEntitlementsTable).set({ lifecycleStatus: "refunded", sourceStateAsOf: await token() }).where(eq(membershipEntitlementsTable.id, l));
      await recompute(id);
      assert.equal(await since(id), null, "no longer Legendary");
      assert.equal((await redoAllowance(id)).legendary, false);

      await adminGrant(id);
      const rejoined = new Date();
      await recompute(id, rejoined);
      assert.equal((await since(id))?.getTime(), rejoined.getTime());
      const fresh = await overhype(id, new Date(rejoined.getTime() + 1000));
      assert.equal((await returnForRedo({ userId: id, imageId: fresh.id, requestId: rid() }, new Date(rejoined.getTime() + 2000))).applied, true, "a new membership, a new redo");
    });

    it("a stored Legendary whose horizon had passed is a lapse: rejoining starts anew", async () => {
      const id = await member();
      const old = new Date(Date.now() - 60 * DAY);
      await db.update(usersTable).set({ membershipTier: "legendary", membershipValidUntil: new Date(Date.now() - DAY), legendarySince: old }).where(eq(usersTable.id, id));
      await adminGrant(id);
      const now = new Date();
      await recompute(id, now);
      assert.equal((await since(id))?.getTime(), now.getTime());
    });

    it("recovery within grace keeps it", async () => {
      const id = await member();
      const start = new Date(Date.now() - 10 * DAY);
      await db.update(usersTable).set({ membershipTier: "legendary", membershipValidUntil: new Date(Date.now() + 2 * DAY), legendarySince: start }).where(eq(usersTable.id, id));
      await adminGrant(id);
      await recompute(id);
      assert.equal((await since(id))?.getTime(), start.getTime());
    });

    it("a Legendary member with no recorded start (the deploy window) has it recorded at their first try, as the migration's no-record rule", async () => {
      const id = await member();
      await adminGrant(id);
      await db.update(usersTable).set({ membershipTier: "legendary", legendarySince: null }).where(eq(usersTable.id, id));
      assert.equal((await redoAllowance(id)).available, true, "read as starting now");
      const pic = await overhype(id);
      const now = new Date(Date.now() + 1000);
      assert.equal(await refusal(returnForRedo({ userId: id, imageId: pic.id, requestId: rid() }, now)), "before_month");
      assert.equal((await since(id))?.getTime(), now.getTime(), "recorded by the single tier writer");
      assert.equal((await redoRows(id)).length, 0);
    });
  });

  describe("funding and Stripe mode, fixed at the grant (C4)", () => {
    it("a redo earned on a bought membership is paid and follows its mode; one on an admin grant is unpaid and neutral", async () => {
      const bought = await member();
      await lifetime(bought, false);
      await recompute(bought);
      await returnForRedo({ userId: bought, imageId: (await overhype(bought)).id, requestId: rid() });
      const [b] = await redoRows(bought);
      assert.deepEqual([b!.lotPaid, b!.lotLivemode], [true, false]);
      assert.equal(await pictureFunding(b!.id, db), "paid");

      const granted = await legendary();
      await returnForRedo({ userId: granted, imageId: (await overhype(granted)).id, requestId: rid() });
      const [g] = await redoRows(granted);
      assert.deepEqual([g!.lotPaid, g!.lotLivemode], [false, null]);
      assert.equal(await pictureFunding(g!.id, db), "unpaid");

      // The stored values survive the source's later revocation and a mode switch.
      await db.update(membershipEntitlementsTable).set({ lifecycleStatus: "refunded", sourceStateAsOf: await token() }).where(eq(membershipEntitlementsTable.userId, bought));
      await recompute(bought);
      assert.equal(await pictureFunding(b!.id, db), "paid");

      assert.equal(await creditBalance(bought, db, false), 1);
      assert.equal(await creditBalance(bought, db, true), 0, "a test-mode redo is invisible in live");
      assert.equal(await creditBalance(granted, db, true), 1, "an admin-granted redo is neutral");
      assert.equal(await creditBalance(granted, db, false), 1);
    });

    it("a spend drawn on a redo lot follows the lot's mode, and the statement reconciles in both modes", async () => {
      const id = await member();
      await lifetime(id, false);
      await recompute(id);
      await returnForRedo({ userId: id, imageId: (await overhype(id)).id, requestId: rid() });
      const [lot] = await redoRows(id);
      await db.insert(creditLedgerTable).values({ userId: id, kind: "picture_spend", credits: -1, ref: `picture:${9_300_000_000 + Math.floor(Math.random() * 1e6)}`, lotId: lot!.id });
      for (const live of [false, true]) {
        const s = await memberCreditStatement(id, 50, db, live);
        assert.equal(s.balance, 0);
        const lines = [...s.lines].reverse();
        for (let i = 1; i < lines.length; i++) assert.equal(lines[i]!.balanceAfter, lines[i - 1]!.balanceAfter + lines[i]!.credits);
      }
      const testLines = (await memberCreditStatement(id, 50, db, false)).lines;
      assert.ok(testLines.some((l) => l.kind === "redo_grant"), "the redo is its own line");
      assert.equal((await memberCreditStatement(id, 50, db, true)).lines.length, 0, "nothing of it shows in live");
    });
  });

  describe("refunds and disputes (C6)", () => {
    it("a redo repays a deficit at once", async () => {
      const id = await legendary();
      const providerRef = `pi_${id}`;
      const [lot] = await db.insert(creditLedgerTable).values({ userId: id, kind: "membership_grant", credits: 20, ref: providerRef }).returning({ id: creditLedgerTable.id });
      await db.insert(creditPurchasesTable).values({ userId: id, kind: "membership", providerRef, credits: 20, amountCents: 499, currency: "usd", livemode: false, lotId: lot!.id });
      for (let i = 0; i < 20; i++) {
        await db.insert(creditLedgerTable).values({ userId: id, kind: "picture_spend", credits: -1, ref: `picture:${9_400_000_000 + Math.floor(Math.random() * 1e8)}`, lotId: lot!.id });
      }
      await db.insert(creditLedgerTable).values({ userId: id, kind: "reversal", credits: -20, ref: `${providerRef}#1`, lotId: lot!.id });
      assert.equal(await creditBalance(id), -20);
      const result = await returnForRedo({ userId: id, imageId: (await overhype(id)).id, requestId: rid() });
      assert.equal(result.balance, -19, "the redo's Hy covered one of the 20 owed");
      const lots = await lotsWithRemaining(id, false, db);
      const [redo] = await redoRows(id);
      assert.equal(lots.find((l) => l.lotId === redo!.id)?.remaining, 0, "spent on the deficit, not spendable");
    });
  });

  describe("the routes", () => {
    it("the owner's page carries the redo; the return answers, then refuses with the reason and the date", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const app = buildTestApp({ kind: "authenticated", userId: id }, overhypesRouter);
      const page = await request(app).get(`/api/overhypes/${pic.slug}`);
      assert.equal(page.status, 200, JSON.stringify(page.body));
      assert.equal(page.body.redo.eligible, true);
      const requestId = rid();
      const done = await request(app).post(`/api/overhypes/${pic.slug}/redo`).send({ requestId });
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.deepEqual([done.body.applied, done.body.balance], [true, 1]);
      const retry = await request(app).post(`/api/overhypes/${pic.slug}/redo`).send({ requestId });
      assert.deepEqual([retry.status, retry.body.applied], [200, false]);
      const second = await overhype(id);
      const refused = await request(app).post(`/api/overhypes/${second.slug}/redo`).send({ requestId: rid() });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.reason, "used");
      assert.ok(refused.body.nextAt);
      const after = await request(app).get(`/api/overhypes/${second.slug}`);
      assert.equal(after.body.redo.reason, "used");
    });

    it("someone else's Overhype is not found, a stranger's page carries no redo, and a body without a request id is refused", async () => {
      const owner = await legendary();
      const pic = await overhype(owner);
      const other = await legendary();
      const app = buildTestApp({ kind: "authenticated", userId: other }, overhypesRouter);
      assert.equal((await request(app).post(`/api/overhypes/${pic.slug}/redo`).send({ requestId: rid() })).status, 404);
      assert.equal((await request(app).get(`/api/overhypes/${pic.slug}`)).body.redo, undefined);
      const mine = buildTestApp({ kind: "authenticated", userId: owner }, overhypesRouter);
      assert.equal((await request(mine).post(`/api/overhypes/${pic.slug}/redo`).send({})).status, 400);
      assert.equal((await request(buildTestApp({ kind: "unauthenticated" }, overhypesRouter)).post(`/api/overhypes/${pic.slug}/redo`).send({ requestId: rid() })).status, 401);
      assert.equal((await redoRows(owner)).length, 0);
    });

    it("a committed return retried after the picture is purged answers the original success; nothing else at that address grants", async () => {
      // C3: "even after ... the picture is gone" (Codex, PR #1951 round 2).
      const id = await legendary();
      const pic = await overhype(id);
      const other = await overhype(id);
      const app = buildTestApp({ kind: "authenticated", userId: id }, overhypesRouter);
      const requestId = rid();
      assert.equal((await request(app).post(`/api/overhypes/${pic.slug}/redo`).send({ requestId })).status, 200);
      await db.delete(userAiImagesTable).where(eq(userAiImagesTable.id, pic.id));
      const retry = await request(app).post(`/api/overhypes/${pic.slug}/redo`).send({ requestId });
      assert.deepEqual([retry.status, retry.body.applied, retry.body.balance], [200, false, 1], JSON.stringify(retry.body));
      assert.equal((await redoRows(id)).length, 1, "exactly one grant");
      assert.equal((await request(app).post(`/api/overhypes/${pic.slug}/redo`).send({ requestId: rid() })).status, 404, "a fresh id at the dead address");
      const reused = await request(app).post(`/api/overhypes/${other.slug}/redo`).send({ requestId });
      assert.deepEqual([reused.status, reused.body.reason], [409, "request_reused"], "the committed id against another own picture");
      // Someone else's address answers as a dead one does, and grants nothing.
      const stranger = await legendary();
      const theirs = buildTestApp({ kind: "authenticated", userId: stranger }, overhypesRouter);
      assert.equal((await request(theirs).post(`/api/overhypes/${other.slug}/redo`).send({ requestId: rid() })).status, 404);
      assert.equal((await request(theirs).post(`/api/overhypes/${pic.slug}/redo`).send({ requestId: rid() })).status, 404);
      assert.equal((await redoRows(stranger)).length, 0);
    });

    it("the Library's list says when this membership month began while its redo is still to use, and nothing once used or when not Legendary", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const app = buildTestApp({ kind: "authenticated", userId: id }, usersRouter);
      const list = async () => (await request(app).get("/api/users/me/ai-images?imageType=member_picture")).body;
      const before = await list();
      assert.equal(before.redoSince, (await since(id))!.toISOString());
      assert.ok(before.images.some((i: { id: number }) => i.id === pic.id));
      await returnForRedo({ userId: id, imageId: pic.id, requestId: rid() });
      assert.equal((await list()).redoSince, null);
      const free = await member();
      assert.equal((await request(buildTestApp({ kind: "authenticated", userId: free }, usersRouter)).get("/api/users/me/ai-images?imageType=member_picture")).body.redoSince, null);
    });
  });

  describe("migration 0236's initialisation", () => {
    const migration = readFileSync(fileURLToPath(new URL("../../../../lib/db/migrations/0236_membership_redo.sql", import.meta.url)), "utf8");
    const initialisation = migration.slice(migration.lastIndexOf("DO $$\nDECLARE"));

    it("starts each Legendary member from the first gain after their last possible break, else now; a re-run changes nothing", async () => {
      const fromHistory = await member();
      const noRecord = await member();
      const notLegendary = await member();
      const rejoined = await member();
      const sourceEnded = await member();
      const ids = [fromHistory, noRecord, notLegendary, rejoined, sourceEnded];
      await db.update(usersTable).set({ membershipTier: "legendary", legendarySince: null }).where(inArray(usersTable.id, [fromHistory, noRecord, rejoined, sourceEnded]));
      const base = Date.now();
      const t = (days: number) => new Date(base - days * DAY);
      await db.insert(membershipHistoryTable).values([
        { userId: fromHistory, event: "admin_grant", createdAt: t(90) },
        { userId: fromHistory, event: "grace_expired", createdAt: t(60) },
        { userId: fromHistory, event: "subscription_activated", createdAt: t(30) },
        { userId: fromHistory, event: "lifetime_purchase", createdAt: t(10) },
        // Cancelled, then rejoined: the start is the rejoin (Codex, PR #1951 round 1).
        { userId: rejoined, event: "subscription_activated", createdAt: t(90) },
        { userId: rejoined, event: "subscription_cancelled", createdAt: t(60) },
        { userId: rejoined, event: "subscription_activated", createdAt: t(20) },
        // A subscription ended while an admin grant continued: history cannot tell, so starting now (a later
        // start, never an extra redo).
        { userId: sourceEnded, event: "admin_grant", createdAt: t(90) },
        { userId: sourceEnded, event: "subscription_activated", createdAt: t(60) },
        { userId: sourceEnded, event: "subscription_cancelled", createdAt: t(30) },
      ]);
      const before = Date.now();
      await db.execute(sql.raw(initialisation));
      const first = await db.select({ id: usersTable.id, s: usersTable.legendarySince }).from(usersTable).where(inArray(usersTable.id, ids));
      const of = (id: string) => first.find((r) => r.id === id)!.s;
      assert.equal(of(fromHistory)?.getTime(), t(30).getTime(), "the first gain after the last loss");
      assert.ok(of(noRecord) && of(noRecord)!.getTime() >= before - 1000, "no verifiable record: starting now");
      assert.equal(of(notLegendary), null);
      assert.equal(of(rejoined)?.getTime(), t(20).getTime(), "a cancellation is a break: the rejoin starts it");
      assert.ok(of(sourceEnded) && of(sourceEnded)!.getTime() >= before - 1000, "a source ending with no later gain: starting now");
      await db.execute(sql.raw(initialisation));
      const second = await db.select({ id: usersTable.id, s: usersTable.legendarySince }).from(usersTable).where(inArray(usersTable.id, ids));
      assert.deepEqual(second.map((r) => [r.id, r.s?.getTime() ?? null]).sort(), first.map((r) => [r.id, r.s?.getTime() ?? null]).sort(), "twice == once");
    });
  });
});
