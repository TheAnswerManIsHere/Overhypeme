/**
 * @purpose Issue #2172: a row written for a member while their account is being deleted never fails the deletion, and an Activity entry for a member whose account has just gone is nothing written, never an error that ends the Activity pass or the heart, decision or Overhype it belongs to.
 * @subsystem security
 *
 * Every test orders the two sides with a row lock it holds itself, and waits until the other side is waiting
 * on that lock, so nothing here relies on timing.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db, pool } from "@workspace/db";
import {
  accountDeletionRequestsTable, activityFeedTable, creditLedgerTable, membershipHistoryTable, stripeCheckoutRequestLedgerTable,
  userGenerationCostsTable, usersTable,
} from "@workspace/db/schema";
import { eq, inArray, sql } from "drizzle-orm";

import { acceptAccountDeletion, advanceAccountDeletion } from "../lib/accountDeletion.js";
import { recordActivity, recordReaction } from "../lib/activity.js";
import { recordSpan } from "../lib/activityPass.js";

const PREFIX = "t-2172-";
const ids: string[] = [];

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  ids.push(id);
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Leaver", pronouns: "they/them", membershipTier: "registered",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  return id;
}

const exists = async (id: string) => (await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, id))).length === 1;
const keysOf = async (id: string) => (await db.select({ key: activityFeedTable.eventKey }).from(activityFeedTable).where(eq(activityFeedTable.userId, id))).map((r) => r.key);

/**
 * Hold the rows `lock` takes, start `work`, wait until something is waiting on them, run `during`, then
 * end the holding transaction with `end` and return what `work` came to.
 */
async function whileHeld<T>(lock: { text: string; values: unknown[] }, work: () => Promise<T>, during: () => Promise<void> = async () => {}): Promise<PromiseSettledResult<T>> {
  const holder = await pool.connect();
  let running: Promise<PromiseSettledResult<T>> | null = null;
  try {
    const { rows: [me] } = await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
    await holder.query("BEGIN");
    await holder.query(lock.text, lock.values);
    running = Promise.allSettled([work()]).then(([r]) => r!);
    const deadline = Date.now() + 20_000;
    for (;;) {
      const { rows } = await db.execute<{ waiting: boolean }>(sql`
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND ${me!.pid} = ANY(pg_blocking_pids(pid))) AS waiting`);
      if (rows[0]!.waiting) break;
      assert.ok(Date.now() < deadline, "nothing came to wait on the held row");
      await new Promise((r) => setTimeout(r, 25));
    }
    await during();
    await holder.query("COMMIT");
    return await running;
  } catch (err) {
    await holder.query("ROLLBACK").catch(() => {});
    await running;
    throw err;
  } finally {
    holder.release();
  }
}

const deleting = (id: string) => ({ text: "DELETE FROM users WHERE id = $1", values: [id] });

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("issue2172.deleteDuringActivity", () => {
after(async () => {
  if (ids.length === 0) return;
  await db.delete(accountDeletionRequestsTable).where(inArray(accountDeletionRequestsTable.userId, ids));
  await db.delete(activityFeedTable).where(inArray(activityFeedTable.userId, ids));
  await db.delete(membershipHistoryTable).where(inArray(membershipHistoryTable.userId, ids));
  await db.delete(stripeCheckoutRequestLedgerTable).where(inArray(stripeCheckoutRequestLedgerTable.userId, ids));
  await db.delete(usersTable).where(inArray(usersTable.id, ids));
});

describe("a row written for a member while their account is being deleted", () => {
  it("an Activity entry, a membership record and a checkout record written mid-purge go with the account", async () => {
    const id = await member();
    await db.insert(userGenerationCostsTable).values({
      userId: id, jobType: "image", endpointId: "test/model", unitPriceAtCreation: "0.01", billingUnits: "1", computedCostUsd: "0.01", pricingFetchedAt: new Date(),
    });
    await acceptAccountDeletion(id, { requestedBy: "admin", purgeAfter: new Date(Date.now() - 60_000), kick: false });

    // The purge stops at the member's cost row, past the point where it used to have cleared these three.
    const purge = await whileHeld(
      { text: "SELECT 1 FROM user_generation_costs WHERE user_id = $1 FOR UPDATE", values: [id] },
      () => advanceAccountDeletion(id),
      async () => {
        assert.equal(await recordActivity(db, { userId: id, kind: "membership_ended", key: "membership:2172", data: { event: "admin_revoke" } }), true, "the entry is committed while the purge runs");
        await db.insert(membershipHistoryTable).values({ userId: id, event: "admin_revoke" } as never);
        await db.insert(stripeCheckoutRequestLedgerTable).values({ userId: id, priceId: "price_2172", requestKey: randomUUID(), sessionId: `cs_test_${randomUUID()}` });
      },
    );
    assert.equal(purge.status === "rejected" ? String((purge.reason as { cause?: unknown }).cause ?? purge.reason) : purge.value, "done");
    assert.equal(await exists(id), false, "the account is gone");
    assert.deepEqual(await keysOf(id), [], "and so is the entry");
  });
});

describe("an Activity entry for a member whose account has just gone", () => {
  it("is nothing written, for one occurrence and for a reaction alike", async () => {
    const gone = await member();
    const one = await whileHeld(deleting(gone), () => recordActivity(db, { userId: gone, kind: "membership_ended", key: "membership:1", data: {} }));
    assert.deepEqual(one, { status: "fulfilled", value: false });

    const goneToo = await member();
    const heart = await whileHeld(deleting(goneToo), () =>
      recordReaction(db, { ownerId: goneToo, reactorId: "someone", item: { kind: "fact", id: 1, href: "/facts/1" } }));
    assert.equal(heart.status, "fulfilled", "the reaction it belongs to is kept");
  });

  it("does not end the Activity pass: the other members' entries are still written", async () => {
    const startedAt = new Date(Date.now() - 1000);
    const [gone, ...others] = [await member(), await member(), await member()] as const;
    const users = [gone, ...others];
    for (const userId of users) {
      await db.insert(creditLedgerTable).values({ userId, kind: "admin_grant", credits: 5, ref: `admin_grant-${randomUUID()}`, note: "test", actorLabel: "test" });
    }
    const pass = await whileHeld(deleting(gone), () => recordSpan({ from: startedAt, to: new Date(Date.now() + 1000), users }));
    assert.equal(pass.status, "fulfilled", pass.status === "rejected" ? String(pass.reason) : "");
    for (const id of others) assert.ok((await keysOf(id)).length > 0, "a member who is still here has their entry");
    assert.equal(await exists(gone), false);
  });
});

describe("an Activity entry for a member who is here", () => {
  it("is written once, and a repeat writes nothing, as before", async () => {
    const id = await member();
    const occurrence = { userId: id, kind: "membership_ended" as const, key: "membership:2", data: {} };
    assert.equal(await recordActivity(db, occurrence), true);
    assert.equal(await recordActivity(db, occurrence), false);
    assert.deepEqual(await keysOf(id), ["membership:2"]);
  });
});
});
