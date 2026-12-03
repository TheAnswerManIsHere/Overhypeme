/**
 * @purpose Issue #1475: a deletion request whose `requested_at` carries sub-millisecond digits (written by the column default, a SQL repair or a script — anything but the engine) still advances and purges, and failures on it are recorded; and a request whose compare-and-set can never match ends the attempt with a recorded error instead of spinning the deletion worker forever.
 * @subsystem security
 */
import { describe, it, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import { accountDeletionRequestsTable as adr, usersTable } from "@workspace/db/schema";
import { eq, like, sql } from "drizzle-orm";

import { advanceAccountDeletion, runAccountDeletionWorker, __setBeforePurgeClaimForTests } from "../lib/accountDeletion.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";

const PREFIX = "t1475-";

async function createUser(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Leaver", pronouns: "they/them",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  await acceptCurrentLegal(id);
  return id;
}

/** A request written by SQL, not the engine: `requested_at` has microseconds a JavaScript Date cannot hold. */
async function requestWithMicroseconds(userId: string, stage: string, purgeAfter: Date): Promise<void> {
  await db.execute(sql`
    INSERT INTO account_deletion_requests (user_id, requested_at, purge_after, requested_by, stage)
    VALUES (${userId}, '2026-11-30 12:00:00.123456+00', ${purgeAfter}, 'admin', ${stage})`);
}

async function rowOf(userId: string) {
  const [row] = await db.select().from(adr).where(eq(adr.userId, userId));
  return row;
}

async function cleanup(): Promise<void> {
  await db.delete(adr).where(like(adr.userId, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}

// A timeout, so a regression fails here instead of hanging the shard.
describe("account deletion with a sub-millisecond requested_at (#1475)", { timeout: 30_000 }, () => {
  afterEach(cleanup);
  after(cleanup);

  it("the stored generation really has microseconds (the fixture is the case it claims)", async () => {
    const userId = await createUser();
    await requestWithMicroseconds(userId, "notified", new Date(Date.now() + 86_400_000));
    const [r] = (await db.execute(sql`SELECT extract(microseconds FROM requested_at)::int % 1000 AS sub FROM account_deletion_requests WHERE user_id = ${userId}`)).rows as Array<{ sub: number }>;
    assert.equal(Number(r.sub), 456);
  });

  it("advances an admin purge-now request all the way to done (the worker does not spin)", async () => {
    const userId = await createUser();
    await requestWithMicroseconds(userId, "accepted", new Date(Date.now() - 1000));
    const reached = await advanceAccountDeletion(userId);
    assert.equal(reached, "done");
    const [user] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId));
    assert.equal(user, undefined, "the account was purged");
  });

  it("the daily worker run finishes and counts the purge", async () => {
    const userId = await createUser();
    await requestWithMicroseconds(userId, "accepted", new Date(Date.now() - 1000));
    const counts = await runAccountDeletionWorker({ userIds: [userId] });
    assert.equal(counts.purged, 1);
    assert.equal(counts.failed, 0);
  });

  it("records a stage failure against such a request", async () => {
    const userId = await createUser();
    await requestWithMicroseconds(userId, "notified", new Date(Date.now() - 1000));
    const restore = __setBeforePurgeClaimForTests(async () => { throw new Error("injected failure"); });
    try {
      await assert.rejects(advanceAccountDeletion(userId), /injected failure/);
    } finally {
      restore();
    }
    const row = await rowOf(userId);
    assert.equal(row.lastError, "injected failure");
    assert.equal(row.attempts, 1);
  });

  it("a compare-and-set that can never match ends with a recorded error, not an endless loop", async () => {
    const userId = await createUser();
    await requestWithMicroseconds(userId, "notified", new Date(Date.now() - 1000));
    // Just before every claim, the request's generation moves on by a microsecond,
    // so each claim is fenced to a generation that is already gone and each
    // re-read finds the row unchanged in every other respect.
    const restore = __setBeforePurgeClaimForTests(async (id) => {
      await db.update(adr).set({ requestedAt: sql`${adr.requestedAt} + interval '1 microsecond'` }).where(eq(adr.userId, id));
    });
    try {
      await assert.rejects(advanceAccountDeletion(userId), /made no progress/);
      // The daily run carries on past it, counting the request as failed.
      const counts = await runAccountDeletionWorker({ userIds: [userId] });
      assert.equal(counts.failed, 1);
    } finally {
      restore();
    }
    const row = await rowOf(userId);
    assert.equal(row.stage, "notified");
    // The bound trips on a fresh read, before the claim, so the error lands on the live generation.
    assert.match(row.lastError ?? "", /made no progress/);
    assert.equal(row.attempts, 2);
  });
});
