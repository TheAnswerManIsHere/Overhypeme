/**
 * Provisional approval's second phase (lib/firstTimeStagingPrep.ts): the staged
 * fact gets one durable taxonomy job, marked pending on the fact, and asking
 * again reuses it.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { asyncJobsTable, factsTable } from "@workspace/db/schema";

import { ensureFirstTimeStagingPrepJobs } from "../lib/firstTimeStagingPrep.js";

describe("the staged fact's taxonomy job", () => {
  let factId = 0;
  const jobs = () => db.select({ queue: asyncJobsTable.queue }).from(asyncJobsTable).where(sql`${asyncJobsTable.payload}->>'factId' = ${String(factId)}`);

  after(async () => {
    await db.delete(asyncJobsTable).where(sql`${asyncJobsTable.payload}->>'factId' = ${String(factId)}`);
    await db.delete(factsTable).where(eq(factsTable.id, factId));
  });

  it("is made once, whatever is asked again, and the fact says it is pending", async () => {
    const [staging] = await db.insert(factsTable).values({ text: `staging ${randomUUID()}`, isActive: false }).returning({ id: factsTable.id });
    factId = staging!.id;

    assert.deepEqual(await ensureFirstTimeStagingPrepJobs(factId), { factId, enrichment: { status: "pending", inserted: true } });
    assert.deepEqual(await jobs(), [{ queue: "enrichment" }]);
    const [fact] = await db.select({ status: factsTable.enrichmentStatus }).from(factsTable).where(eq(factsTable.id, factId));
    assert.equal(fact!.status, "pending");

    assert.equal((await ensureFirstTimeStagingPrepJobs(factId)).enrichment.inserted, false);
    assert.equal((await jobs()).length, 1);
  });
});
