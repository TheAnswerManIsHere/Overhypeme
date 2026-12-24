/**
 * Integration tests for lib/activity.ts, the Activity feed's one writer (Phase 17 plan 1, increment 6).
 *
 * Tests talk to the real test DB. A dedicated test user (prefixed "t_act_") is created once for the suite
 * and removed in the after() hook.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import { usersTable, activityFeedTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

import { recordActivity, recordActivityAfterCommit, recordReaction, utcDay } from "../lib/activity.js";

const TEST_USER_ID = `t_act_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

async function cleanup(): Promise<void> {
  await db.delete(activityFeedTable).where(eq(activityFeedTable.userId, TEST_USER_ID));
  await db.delete(usersTable).where(eq(usersTable.id, TEST_USER_ID));
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("activity", () => {
before(async () => {
  await cleanup();
  await db.insert(usersTable).values({ id: TEST_USER_ID, email: `${TEST_USER_ID}@test.local`, isActive: true }).onConflictDoNothing();
});

after(cleanup);

const rows = () => db.select().from(activityFeedTable).where(eq(activityFeedTable.userId, TEST_USER_ID));

describe("recordActivity", () => {
  it("writes structured data with no stored words, unread, at the given time", async () => {
    const at = new Date("2026-12-01T10:00:00Z");
    assert.equal(await recordActivity(db, { userId: TEST_USER_ID, kind: "report_received", key: "t:1", data: { reportId: 1 }, at }), true);
    const row = (await rows()).find((r) => r.eventKey === "t:1");
    assert.ok(row);
    assert.equal(row.actionType, "report_received");
    assert.equal(row.message, null);
    assert.deepEqual(row.metadata, { reportId: 1 });
    assert.equal(row.read, false);
    assert.equal(row.createdAt.toISOString(), at.toISOString());
  });

  it("writes one row per occurrence, however often it is delivered", async () => {
    const o = { userId: TEST_USER_ID, kind: "report_outcome" as const, key: "t:2", data: {} };
    assert.equal(await recordActivity(db, o), true);
    assert.equal(await recordActivity(db, o), false);
    assert.equal((await rows()).filter((r) => r.eventKey === "t:2").length, 1);
  });

  it("is rolled back with the transaction it was written in", async () => {
    await db.transaction(async (tx) => {
      await recordActivity(tx, { userId: TEST_USER_ID, kind: "report_received", key: "t:3", data: {} });
      tx.rollback();
    }).catch(() => undefined);
    assert.equal((await rows()).some((r) => r.eventKey === "t:3"), false);
  });
});

describe("recordActivityAfterCommit", () => {
  it("swallows a failing write rather than throwing", async () => {
    // A kind the database's enum refuses. An unknown member would not do: that writes nothing, without an error.
    const o = { userId: TEST_USER_ID, kind: "not_a_kind" as "review_approved", key: "t:4", data: {} };
    await assert.rejects(() => recordActivity(db, o), "the write must really fail");
    await assert.doesNotReject(() => recordActivityAfterCommit(o));
  });
});

describe("recordReaction", () => {
  it("groups by item and UTC day: distinct people counted once each", async () => {
    const at = new Date("2026-12-02T23:30:00Z");
    const item = { kind: "fact" as const, id: 99, href: "/facts/99" };
    await recordReaction(db, { ownerId: TEST_USER_ID, reactorId: "a", item, at });
    await recordReaction(db, { ownerId: TEST_USER_ID, reactorId: "a", item, at });
    await recordReaction(db, { ownerId: TEST_USER_ID, reactorId: "b", item, at });
    await recordReaction(db, { ownerId: TEST_USER_ID, reactorId: "a", item, at: new Date("2026-12-03T00:10:00Z") });
    const mine = (await rows()).filter((r) => r.actionType === "reactions_received");
    assert.deepEqual(mine.map((r) => r.eventKey).sort(), [`reactions:fact:99:${utcDay(at)}`, "reactions:fact:99:2026-12-03"]);
    const first = mine.find((r) => r.eventKey === "reactions:fact:99:2026-12-02")!;
    assert.deepEqual(first.metadata!["reactors"], ["a", "b"]);
  });
});
});
