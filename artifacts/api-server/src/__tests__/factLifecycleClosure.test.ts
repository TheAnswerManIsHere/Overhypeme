/**
 * Phase 2 fact-lifecycle closure — core invariant tests.
 *
 * 1. The DB backstop (since migration 0139, the deferred trigger
 *    enforce_live_fact_has_approved_gag: an active fact must have an approved
 *    gag in fact_gags) is tested by raw SQL in factGags.dbRules.test.ts. It
 *    replaced the facts_active_requires_concept CHECK on the enrichment blob.
 * 2. The activation chokepoint: activateFact is the sole is_active false->true
 *    writer. It requires an approved gag (ConceptMissingError) and is a
 *    compare-and-set on the validated text (ActivationConflictError). Never
 *    activates on failure.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

import { db, factsTable, factGagsTable, usersTable } from "@workspace/db";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { eq, inArray, like } from "drizzle-orm";

import {
  activateFact,
  recordFirstApproval,
  ConceptMissingError,
  ActivationConflictError,
} from "../lib/factActivation.js";

import { giveExampleSet } from "./helpers/gagExampleSets";
const PREFIX = "t_lifecycle_closure_";
const ids: number[] = [];

async function cleanup() {
  const rows = await db.select({ id: factsTable.id }).from(factsTable).where(like(factsTable.text, `${PREFIX}%`));
  if (rows.length) await db.delete(factsTable).where(inArray(factsTable.id, rows.map((r) => r.id)));
}

const ADMIN = `${PREFIX}admin`;
const OTHER_ADMIN = `${PREFIX}admin2`;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("factLifecycleClosure", () => {
before(async () => {
  await cleanup();
  await db.insert(usersTable).values([{ id: ADMIN }, { id: OTHER_ADMIN }]).onConflictDoNothing();
});
after(async () => {
  await cleanup();
  await db.delete(usersTable).where(inArray(usersTable.id, [ADMIN, OTHER_ADMIN]));
});

/**
 * An inactive fact, with a published gag unless `gag` says otherwise:
 * "approved" (the default: a published gag with its male, female and pet
 * examples, on a fact approved for production, which is what Approve for
 * production leaves before it activates), "pending" (a draft only) or null.
 */
async function insertInactive(text: string, opts: { gag?: "approved" | "pending" | null } = {}): Promise<number> {
  const gag = opts.gag === undefined ? "approved" : opts.gag;
  const content = buildPlaceholderGag("A hero stands tall.");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(factsTable)
      .values({ text, isActive: false, enrichment: buildPlaceholderFactEnrichment(), ...(gag === "approved" ? { approvedAt: new Date(), approvalSource: "legacy" as const } : {}) })
      .returning({ id: factsTable.id });
    ids.push(row.id);
    if (gag === "approved") {
      const [g] = await tx.insert(factGagsTable).values({ factId: row.id, slot: 1, approvedContent: content }).returning({ id: factGagsTable.id });
      await giveExampleSet(row.id, g!.id, content, "approved", tx);
    } else if (gag === "pending") {
      await tx.insert(factGagsTable).values({ factId: row.id, slot: 1, pendingContent: content });
    }
    return row.id;
  });
}

describe("activateFact — the sole activation chokepoint", () => {
  it("activates an inactive fact that has a concept + matching text", async () => {
    const text = `${PREFIX}activate-ok`;
    const id = await insertInactive(text);
    await db.transaction((tx) => activateFact(tx, { factId: id, expectedText: text }));
    const [row] = await db.select({ isActive: factsTable.isActive }).from(factsTable).where(eq(factsTable.id, id));
    assert.equal(row.isActive, true);
  });

  it("records the first approval, and a second never rewrites it", async () => {
    const text = `${PREFIX}approval-record`;
    const id = await insertInactive(text);
    await db.transaction(async (tx) => {
      // As Approve for production meets it: no approval on record yet (the
      // fixture's legacy one is cleared), recorded in the activating
      // transaction, before the deferred published-content check at commit.
      await tx.update(factsTable).set({ approvedAt: null, approvalSource: null }).where(eq(factsTable.id, id));
      await activateFact(tx, { factId: id, expectedText: text });
      await recordFirstApproval(tx, id, ADMIN);
    });
    const read = async () => (await db.select({ at: factsTable.approvedAt, by: factsTable.approvedById, source: factsTable.approvalSource })
      .from(factsTable).where(eq(factsTable.id, id)))[0];
    const first = await read();
    assert.ok(first.at, "approved_at is set");
    assert.equal(first.by, ADMIN);
    assert.equal(first.source, "moderator");
    await db.transaction((tx) => recordFirstApproval(tx, id, OTHER_ADMIN));
    assert.deepEqual(await read(), first, "the first approval stays on record");
  });

  it("throws ConceptMissingError and does NOT activate a fact with only a pending (never approved) gag", async () => {
    const text = `${PREFIX}activate-pending-gag`;
    const id = await insertInactive(text, { gag: "pending" });
    await assert.rejects(
      () => db.transaction((tx) => activateFact(tx, { factId: id, expectedText: text })),
      (err: unknown) => err instanceof ConceptMissingError,
    );
    const [row] = await db.select({ isActive: factsTable.isActive }).from(factsTable).where(eq(factsTable.id, id));
    assert.equal(row.isActive, false, "must remain inactive");
  });

  it("throws ConceptMissingError and does NOT activate a fact with no gag", async () => {
    const text = `${PREFIX}activate-noconcept`;
    const id = await insertInactive(text, { gag: null });
    await assert.rejects(
      () => db.transaction((tx) => activateFact(tx, { factId: id, expectedText: text })),
      (err: unknown) => err instanceof ConceptMissingError,
    );
    const [row] = await db.select({ isActive: factsTable.isActive }).from(factsTable).where(eq(factsTable.id, id));
    assert.equal(row.isActive, false, "must remain inactive");
  });

  it("throws ActivationConflictError when the text changed under it (compare-and-set)", async () => {
    const text = `${PREFIX}activate-cas`;
    const id = await insertInactive(text);
    await assert.rejects(
      () => db.transaction((tx) => activateFact(tx, { factId: id, expectedText: `${text}-STALE` })),
      (err: unknown) => err instanceof ActivationConflictError,
    );
    const [row] = await db.select({ isActive: factsTable.isActive }).from(factsTable).where(eq(factsTable.id, id));
    assert.equal(row.isActive, false);
  });

  it("activates whatever the taxonomy says: a change to it under the activation is not a conflict (Issue #1018, increment 1.2c-ii)", async () => {
    const text = `${PREFIX}activate-taxonomy-free`;
    const id = await insertInactive(text);
    await db.update(factsTable).set({ enrichment: null }).where(eq(factsTable.id, id));
    await db.transaction((tx) => activateFact(tx, { factId: id, expectedText: text }));
    const [after] = await db.select({ isActive: factsTable.isActive }).from(factsTable).where(eq(factsTable.id, id));
    assert.equal(after.isActive, true);
  });
});
});
