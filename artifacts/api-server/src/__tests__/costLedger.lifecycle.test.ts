/**
 * The AI cost record over time (launch Phase 11, increment 1; plan
 * docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md, *Two layers*, *One accounting
 * decision, shared by every writer*, *The completeness statement*; Issue #1435).
 *
 * Invariants proved here:
 *  - a day's totals follow its detail while open, and a late bill changes them
 *    once, never doubling;
 *  - a day is made final before its detail goes, keeps its unmatched amount,
 *    and its totals survive the detail;
 *  - the receipt repair counts a request once, whatever its outcome, never
 *    after the live write, never re-links a deleted account;
 *  - an account's purge leaves no spending row joinable to it through image
 *    provenance, and changes no total;
 *  - coverage needs every slot observed and no server start; a gap is unknown.
 *
 * Detail rows use days in 2001 and endpoints named "tcl-…", so nothing here
 * meets another test's rows.
 */
import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { db } from "@workspace/db";
import {
  aiCostDailyTotalsTable,
  aiCostDaysTable,
  aiCostRecordsTable,
  costRecordingObservationsTable,
  imageGenerationRequestsTable,
  serverStartsTable,
  usersTable,
} from "@workspace/db/schema";
import { and, eq, gte, like, lt, sql } from "drizzle-orm";

import { blankRequestIdsForAccount, writeSubmission } from "../lib/costLedger/record.js";
import { dayCoverage, finalizeDay, finalizeExpiredDays, recomputeOpenDays, repairRenderReceipts } from "../lib/costLedger/upkeep.js";
import { recoverLostReceipt } from "../lib/renderRequestRecovery.js";

const Y2001 = (d: number) => `2001-01-${String(d).padStart(2, "0")}`;
const created: { users: string[]; requests: number[]; starts: number[] } = { users: [], requests: [], starts: [] };

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("costLedger.lifecycle", () => {
afterEach(async () => {
  await db.delete(aiCostRecordsTable).where(like(aiCostRecordsTable.endpoint, "%tcl-%"));
  await db.delete(aiCostDailyTotalsTable).where(like(aiCostDailyTotalsTable.endpoint, "%tcl-%"));
  await db.delete(aiCostDaysTable).where(and(gte(aiCostDaysTable.day, "2001-01-01"), lt(aiCostDaysTable.day, "2002-01-01")));
  await db.delete(costRecordingObservationsTable).where(lt(costRecordingObservationsTable.slot, new Date("2002-01-01T00:00:00Z")));
  for (const id of created.requests.splice(0)) await db.delete(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id));
  for (const id of created.starts.splice(0)) await db.delete(serverStartsTable).where(eq(serverStartsTable.id, id));
  for (const id of created.users.splice(0)) await db.delete(usersTable).where(eq(usersTable.id, id));
});

const ctx = { kind: "member_picture" as const, initiator: "member" as const, funding: "unpaid" as const };

async function detail(day: string, endpoint: string, usd: number, extra: Partial<typeof aiCostRecordsTable.$inferInsert> = {}) {
  await db.insert(aiCostRecordsTable).values({
    occurredAt: new Date(`${day}T12:00:00Z`), day, provider: "fal", endpoint, kind: "member_picture", initiator: "member",
    funding: "unpaid", outcome: "answered", recordedCostUsd: usd.toFixed(6), costBasis: "estimate", ...extra,
  });
}

const totalsFor = (endpoint: string) => db.select().from(aiCostDailyTotalsTable).where(eq(aiCostDailyTotalsTable.endpoint, endpoint));

describe("daily totals", () => {
  it("follow the detail while the day is open, and a late bill changes them once", async () => {
    const endpoint = `tcl-${randomUUID()}`;
    // A recent day: only days within the detail's retention are recomputed.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    await detail(yesterday, endpoint, 0.05);
    await detail(yesterday, endpoint, 0.05);
    await recomputeOpenDays();
    let [t] = await totalsFor(endpoint);
    assert.equal(t!.submissions, 2);
    assert.equal(Number(t!.recordedUsd), 0.1);
    assert.equal(Number(t!.unmatchedRecordedUsd), 0.1);
    // A bill arrives for one: recompute twice, it counts once.
    const [one] = await db.select().from(aiCostRecordsTable).where(eq(aiCostRecordsTable.endpoint, endpoint)).limit(1);
    await db.update(aiCostRecordsTable).set({ billState: "billed", billedUsd: "0.070000" }).where(eq(aiCostRecordsTable.id, one!.id));
    await recomputeOpenDays();
    await recomputeOpenDays();
    [t] = await totalsFor(endpoint);
    assert.equal(t!.submissions, 2);
    assert.equal(Number(t!.billedUsd), 0.07);
    assert.equal(Number(t!.unmatchedRecordedUsd), 0.05);
  });

  it("a final day keeps its totals and its unmatched amount after its detail is gone", async () => {
    const endpoint = `tcl-${randomUUID()}`;
    await detail(Y2001(4), endpoint, 0.2);
    await detail(Y2001(4), endpoint, 0.3, { billState: "billed", billedUsd: "0.250000" });
    await finalizeExpiredDays(new Date("2026-12-02T00:00:00Z"));
    assert.equal((await db.select().from(aiCostRecordsTable).where(eq(aiCostRecordsTable.endpoint, endpoint))).length, 0, "detail removed");
    const [t] = await totalsFor(endpoint);
    assert.equal(t!.submissions, 2);
    assert.equal(Number(t!.billedUsd), 0.25);
    assert.equal(Number(t!.unmatchedRecordedUsd), 0.2, "final never reads as fully reconciled");
    const [d] = await db.select().from(aiCostDaysTable).where(eq(aiCostDaysTable.day, Y2001(4)));
    assert.ok(d!.finalizedAt);
    assert.equal(d!.coverage, "unknown", "no evidence for 2001");
    // A recompute afterwards cannot replace a final day's totals.
    await recomputeOpenDays();
    assert.equal((await totalsFor(endpoint))[0]!.submissions, 2);
  });
});

describe("a day made final by another run (PR #1436 round 1)", () => {
  it("is left exactly as it was when a run that selected it earlier reaches it", async () => {
    const endpoint = `tcl-${randomUUID()}`;
    await detail(Y2001(6), endpoint, 0.4);
    assert.equal(await finalizeDay(Y2001(6), new Date("2026-12-02T00:00:00Z")), true);
    const [dayBefore] = await db.select().from(aiCostDaysTable).where(eq(aiCostDaysTable.day, Y2001(6)));
    const totalsBefore = await totalsFor(endpoint);
    // The second, overlapping run: it selected the day before the first finished.
    assert.equal(await finalizeDay(Y2001(6), new Date("2026-12-03T00:00:00Z")), false);
    assert.deepEqual(await totalsFor(endpoint), totalsBefore, "totals kept, not rebuilt from the removed detail");
    const [dayAfter] = await db.select().from(aiCostDaysTable).where(eq(aiCostDaysTable.day, Y2001(6)));
    assert.deepEqual(dayAfter, dayBefore, "finalized_at and coverage frozen");
  });
});

describe("coverage", () => {
  it("is covered only with every slot observed and no server start; a gap or a start is unknown", async () => {
    const day = Y2001(5);
    const start = new Date(`${day}T00:00:00Z`).getTime();
    const slots = Array.from({ length: 144 }, (_, i) => ({ slot: new Date(start + i * 600_000), instanceId: "tcl-a", release: "x" }));
    await db.insert(costRecordingObservationsTable).values(slots);
    assert.equal(await dayCoverage(day), "covered");
    await db.delete(costRecordingObservationsTable).where(eq(costRecordingObservationsTable.slot, slots[70]!.slot));
    assert.equal(await dayCoverage(day), "unknown", "one gap: a server that did not record may have served it");
    await db.insert(costRecordingObservationsTable).values(slots[70]!);
    const [s] = await db.insert(serverStartsTable).values({ instanceId: "tcl-b", release: "y", recordsCosts: true, startedAt: new Date(start + 3_600_000) }).returning({ id: serverStartsTable.id });
    created.starts.push(s!.id);
    assert.equal(await dayCoverage(day), "unknown", "a start in the day");
  });
});

async function makeUser(): Promise<string> {
  const id = `tcl-${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@example.test` } as typeof usersTable.$inferInsert);
  created.users.push(id);
  return id;
}

async function makeRequest(actorUserId: string | null, fields: Partial<typeof imageGenerationRequestsTable.$inferInsert>): Promise<number> {
  const [r] = await db.insert(imageGenerationRequestsTable).values({
    producer: "product_render", endpointId: `tcl-${randomUUID()}`, request: { prompt: "p" },
    actorKind: actorUserId ? "member" : "system", actorUserId, createdAt: new Date(Date.now() - 2 * 3_600_000), ...fields,
  } as typeof imageGenerationRequestsTable.$inferInsert).returning({ id: imageGenerationRequestsTable.id });
  created.requests.push(r!.id);
  return r!.id;
}

async function recordingServerSince(at: Date): Promise<void> {
  const [s] = await db.insert(serverStartsTable).values({ instanceId: "tcl-start", release: null, recordsCosts: true, startedAt: at }).returning({ id: serverStartsTable.id });
  created.starts.push(s!.id);
}

const rowsForRequest = async (requestId: number) => {
  const [req] = await db.select({ endpointId: imageGenerationRequestsTable.endpointId }).from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, requestId));
  return db.select().from(aiCostRecordsTable).where(eq(aiCostRecordsTable.endpoint, req!.endpointId));
};

describe("the receipt repair and the live write share one decision", () => {
  it("records a confirmed, a possible and a failed request once each, as answered, uncertain and failed", async () => {
    await recordingServerSince(new Date(Date.now() - 24 * 3_600_000));
    const confirmed = await makeRequest(null, { vendorRequestId: `tcl-req-${randomUUID()}`, vendorStatus: "COMPLETED" });
    const possible = await makeRequest(null, { vendorStatus: "LOST" });
    const failed = await makeRequest(null, { vendorStatus: "FAILED" });
    await repairRenderReceipts();
    await repairRenderReceipts();
    assert.deepEqual((await rowsForRequest(confirmed)).map((r) => r.outcome), ["answered"]);
    assert.deepEqual((await rowsForRequest(possible)).map((r) => r.outcome), ["uncertain"]);
    assert.deepEqual((await rowsForRequest(failed)).map((r) => r.outcome), ["failed"]);
    assert.equal((await rowsForRequest(possible))[0]!.funding, "unpaid", "the repair cannot read funding back, so it errs towards the tripwire");
  });

  it("does not count a request the live write already recorded", async () => {
    await recordingServerSince(new Date(Date.now() - 24 * 3_600_000));
    const id = await makeRequest(null, { vendorRequestId: `tcl-req-${randomUUID()}`, vendorStatus: "COMPLETED" });
    const [req] = await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id));
    assert.equal(await writeSubmission({ provider: "fal", endpoint: req!.endpointId, outcome: "answered", usd: 0.05, basis: "estimate", providerRequestId: req!.vendorRequestId }, { ...ctx, generationRequestId: id }), true);
    assert.equal(await writeSubmission({ provider: "fal", endpoint: req!.endpointId, outcome: "answered", usd: 0.05, basis: "estimate" }, { ...ctx, generationRequestId: id }), false, "a second live write is refused");
    await repairRenderReceipts();
    assert.equal((await rowsForRequest(id)).length, 1);
  });

  it("a long pause's refused requests never fill the batch ahead of a request that is owed (launch Phase 11, increment 4)", async () => {
    await recordingServerSince(new Date(Date.now() - 24 * 3_600_000));
    // More refused requests than one batch holds (500), older than the one owed.
    const refused = await db.insert(imageGenerationRequestsTable).values(Array.from({ length: 501 }, () => ({
      producer: "product_render", endpointId: `tcl-refused-${randomUUID()}`, request: { prompt: "p" },
      actorKind: "system", actorUserId: null, vendorStatus: "REFUSED", createdAt: new Date(Date.now() - 3 * 3_600_000),
    } as typeof imageGenerationRequestsTable.$inferInsert))).returning({ id: imageGenerationRequestsTable.id });
    created.requests.push(...refused.map((r) => r.id));
    const owed = await makeRequest(null, {});
    await repairRenderReceipts();
    assert.deepEqual((await rowsForRequest(owed)).map((r) => r.outcome), ["uncertain"], "a request with no status is the uncertain case, and is repaired");
    assert.equal((await rowsForRequest(refused[0]!.id)).length, 0, "a refused request sent nothing and is never counted");
  });

  it("ignores requests from before the first recording server started", async () => {
    const id = await makeRequest(null, { vendorRequestId: `tcl-req-${randomUUID()}`, vendorStatus: "COMPLETED", createdAt: new Date("2001-01-10T00:00:00Z") });
    await recordingServerSince(new Date("2001-01-11T00:00:00Z"));
    await repairRenderReceipts();
    assert.equal((await rowsForRequest(id)).length, 0, "spending before the release is not reconstructed");
  });
});

describe("an account's purge", () => {
  it("leaves no spending row joinable to it through image provenance, and changes no total", async () => {
    const userId = await makeUser();
    const vendorId = `tcl-req-${randomUUID()}`;
    const id = await makeRequest(userId, { vendorRequestId: vendorId, vendorStatus: "COMPLETED" });
    const [req] = await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id));
    await writeSubmission({ provider: "fal", endpoint: req!.endpointId, outcome: "answered", usd: 0.05, basis: "estimate", providerRequestId: vendorId }, { ...ctx, generationRequestId: id });
    await recomputeOpenDays();
    const before = await totalsFor(req!.endpointId);
    await db.transaction(async (tx) => {
      await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
      await blankRequestIdsForAccount(tx, userId);
      await tx.delete(usersTable).where(eq(usersTable.id, userId));
    });
    const joinable = await db.execute(sql`
      SELECT 1 FROM ai_cost_records c JOIN image_generation_requests g ON g.vendor_request_id = c.provider_request_id
      WHERE g.actor_user_id = ${userId}
    `);
    assert.equal(joinable.rows.length, 0);
    await recomputeOpenDays();
    assert.deepEqual(await totalsFor(req!.endpointId), before);
  });

  it("a cost written before the receipt was saved publishes the receipt with it, so the purge still finds it (PR #1436 round 1)", async () => {
    const userId = await makeUser();
    const vendorId = `tcl-req-${randomUUID()}`;
    // The render's own receipt write has not happened yet.
    const id = await makeRequest(userId, { vendorStatus: null });
    const [req] = await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id));
    await writeSubmission({ provider: "fal", endpoint: req!.endpointId, outcome: "answered", usd: 0.05, basis: "estimate", providerRequestId: vendorId }, { ...ctx, generationRequestId: id });
    const [after] = await db.select({ v: imageGenerationRequestsTable.vendorRequestId }).from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id));
    assert.equal(after!.v, vendorId, "the receipt is on the request row with the cost");
    await db.transaction(async (tx) => {
      await blankRequestIdsForAccount(tx, userId);
      await tx.delete(usersTable).where(eq(usersTable.id, userId));
    });
    const joinable = await db.execute(sql`
      SELECT 1 FROM ai_cost_records c JOIN image_generation_requests g ON g.vendor_request_id = c.provider_request_id
      WHERE g.actor_user_id = ${userId}
    `);
    assert.equal(joinable.rows.length, 0);
  });

  it("a lost receipt the cost write published is found, not drawn again", async () => {
    const vendorId = `tcl-req-${randomUUID()}`;
    const id = await makeRequest(null, { vendorStatus: null });
    const [stale] = await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id));
    await writeSubmission({ provider: "fal", endpoint: stale!.endpointId, outcome: "answered", usd: 0.05, basis: "estimate", providerRequestId: vendorId }, { ...ctx, generationRequestId: id });
    // The recovering run holds the row as it read it, before the cost write.
    assert.equal(await recoverLostReceipt(stale!), vendorId);
    const [row] = await db.select({ s: imageGenerationRequestsTable.vendorStatus }).from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id));
    assert.notEqual(row!.s, "LOST");
  });

  it("a write that arrives after the account is gone stores no request id", async () => {
    const userId = await makeUser();
    const id = await makeRequest(userId, { vendorRequestId: `tcl-req-${randomUUID()}`, vendorStatus: "COMPLETED" });
    const [req] = await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id));
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    await writeSubmission({ provider: "fal", endpoint: req!.endpointId, outcome: "answered", usd: 0.05, basis: "estimate", providerRequestId: req!.vendorRequestId }, { ...ctx, generationRequestId: id });
    const [row] = await rowsForRequest(id);
    assert.equal(row!.providerRequestId, null);
  });
});
});
