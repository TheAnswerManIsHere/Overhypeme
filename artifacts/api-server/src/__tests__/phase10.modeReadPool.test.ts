/**
 * Launch Phase 10, increment 2, review round 1 (PR #1524, Codex finding
 * 4790181305): a credit operation inside a transaction reads the stored Stripe
 * mode through that transaction's own connection, never a second one from the
 * pool. The pool has no checkout deadline (`lib/db/src/index.ts`), so a
 * transaction waiting for a second connection while holding its first can stall
 * the instance once overlapping transactions fill the pool.
 *
 * The proof holds every pool connection but one, then runs each path with the
 * REAL strict read (no stub): it must complete on the one connection its
 * transaction holds. Against the read through the global pool, each case waits
 * forever and fails at the deadline here.
 *
 * Paths: the shared read itself, an admin adjustment, a picture's credit spend,
 * and the welcome email's "next picture is free" read in the sign-up
 * transaction. The pack's apply passes its transaction the same way, and the
 * executor being a required parameter of the mode read is what keeps a new
 * reader from forgetting it.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { inArray } from "drizzle-orm";
import { db, pool, usersTable } from "@workspace/db";
import { applyAdminAdjustment, nextPictureIsFree } from "../lib/credits/ledger.js";
import { lockAccountForSpend, spendPictureCredit } from "../lib/credits/pictures.js";
import { readCreditMode } from "../lib/credits/mode.js";
import { setStoredMode } from "./helpers/stripeGuardHarness.js";

const RUN = randomUUID().slice(0, 6);
const userIds: string[] = [];
const DEADLINE_MS = 4_000;

async function account(credits: number): Promise<string> {
  const id = `tp10p-${RUN}-${userIds.length}`;
  userIds.push(id);
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, membershipTier: "registered" });
  if (credits > 0) {
    await applyAdminAdjustment({ userId: id, credits, note: "seed", requestId: `seed-${id}`, admin: { id: "admin", label: "Admin" } });
  }
  return id;
}

/** Run `fn` with every pool connection held but one; it fails if `fn` has not finished by the deadline. */
async function withOneConnectionFree<T>(fn: () => Promise<T>): Promise<T> {
  const max = (pool as unknown as { options: { max: number } }).options.max;
  const held: pg.PoolClient[] = [];
  try {
    // Checked out = total minus idle; hold until exactly one connection is left for `fn`.
    while (pool.totalCount - pool.idleCount < max - 1) held.push(await pool.connect());
    // Every other connection is checked out: what `fn` gets is the last one.
    let timer: NodeJS.Timeout | undefined;
    const run = fn();
    const stalled = new Promise<"stalled">((resolve) => { timer = setTimeout(() => resolve("stalled"), DEADLINE_MS); });
    const outcome = await Promise.race([run.then((value) => ({ value })), stalled]);
    clearTimeout(timer);
    if (outcome === "stalled") {
      // Free the pool so the stalled work can finish before the next case starts: one case never leaks into another.
      for (const c of held.splice(0)) c.release();
      await run.catch(() => undefined);
      throw new Error(`still waiting after ${DEADLINE_MS} ms: it asked the pool for a second connection`);
    }
    return outcome.value;
  } finally {
    for (const c of held) c.release();
  }
}

describe("Phase 10, increment 2: a credit transaction reads the Stripe mode on its own connection", () => {
  before(async () => {
    await setStoredMode(false);
  });

  after(async () => {
    if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  });

  it("the strict mode read inside a transaction", async () => {
    assert.equal(await withOneConnectionFree(() => db.transaction((tx) => readCreditMode(tx))), false);
  });

  it("an admin adjustment", async () => {
    const u = await account(3);
    const r = await withOneConnectionFree(() => applyAdminAdjustment({
      userId: u, credits: -1, note: "pool test", requestId: `${RUN}-${randomUUID()}`, admin: { id: "admin", label: "Admin" },
    }));
    assert.equal(r.balance, 2);
  });

  it("a picture's credit spend", async () => {
    const u = await account(1);
    const attemptId = 9_200_000_000 + Math.floor(Math.random() * 1_000_000);
    await withOneConnectionFree(() => db.transaction(async (tx) => {
      await lockAccountForSpend(u, tx);
      await spendPictureCredit(u, attemptId, tx);
    }));
  });

  it("the welcome email's free-picture read in the sign-up transaction", async () => {
    const u = await account(0);
    assert.equal(await withOneConnectionFree(() => db.transaction((tx) => nextPictureIsFree(u, tx))), false);
  });
});
