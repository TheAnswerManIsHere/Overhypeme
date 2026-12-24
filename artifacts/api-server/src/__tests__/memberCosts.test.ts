/**
 * The member's cost history (`memberCosts.ts`): what is recorded, with its
 * provenance, and the counter of rows that could not be. Nothing is refused
 * from it since Issue #2071.
 *
 * Each test creates its own users and rows tagged with the prefix "tbg-" and
 * cleans them up in afterEach.
 */

import { describe, it, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { db } from "@workspace/db";
import {
  usersTable,
  adminConfigTable,
  userGenerationCostsTable,
} from "@workspace/db/schema";
import { eq, like, sql, inArray } from "drizzle-orm";

import { noteLedgerWriteFailure, recordCost } from "../lib/memberCosts.js";


// ── Helpers ────────────────────────────────────────────────────────────────────

const USER_PREFIX = "tbg-";

function uid(): string {
  return `${USER_PREFIX}${randomUUID()}`;
}

async function createTestUser(): Promise<string> {
  const id = uid();
  await db.insert(usersTable).values({ id });
  return id;
}

async function cleanupTestRows(): Promise<void> {
  // USER_PREFIX uses `-` (not `_`) so SQL LIKE wildcards can't match other
  // test files' rows during parallel runs. See the file header comment.
  await db
    .delete(userGenerationCostsTable)
    .where(like(userGenerationCostsTable.userId, `${USER_PREFIX}%`));
  await db
    .delete(usersTable)
    .where(like(usersTable.id, `${USER_PREFIX}%`));
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("a member's costs", () => {
  // ── Lifecycle ──────────────────────────────────────────────────────────────────

  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("memberCosts", () => {
  after(cleanupTestRows);
  afterEach(cleanupTestRows);

  describe("recordCost", () => {
    it("inserts a row with all provided values", async () => {
      const userId = await createTestUser();
      const fetchedAt = new Date("2026-01-01T00:00:00Z");
      await recordCost({
        userId,
        jobType: "image",
        endpointId: "fal-ai/test-endpoint",
        unitPriceAtCreation: 0.05,
        billingUnits: 4,
        computedCostUsd: 0.20,
        pricingFetchedAt: fetchedAt,
        jobReferenceId: "ref_abc",
        isEstimated: false,
      });
      const rows = await db
        .select()
        .from(userGenerationCostsTable)
        .where(eq(userGenerationCostsTable.userId, userId));
      assert.equal(rows.length, 1);
      const r = rows[0]!;
      assert.equal(r.jobType, "image");
      assert.equal(r.endpointId, "fal-ai/test-endpoint");
      assert.equal(parseFloat(r.unitPriceAtCreation), 0.05);
      assert.equal(parseFloat(r.billingUnits), 4);
      assert.equal(parseFloat(r.computedCostUsd), 0.20);
      assert.equal(r.jobReferenceId, "ref_abc");
    });

    it("stores null jobReferenceId when not provided", async () => {
      const userId = await createTestUser();
      await recordCost({
        userId,
        jobType: "image",
        endpointId: "fal-ai/test-image",
        unitPriceAtCreation: 1.0,
        billingUnits: 100,
        computedCostUsd: 0.50,
        pricingFetchedAt: new Date(),
        isEstimated: false,
      });
      const [row] = await db
        .select()
        .from(userGenerationCostsTable)
        .where(eq(userGenerationCostsTable.userId, userId));
      assert.equal(row?.jobReferenceId, null);
    });

  });

  describe("recordCost — provenance", () => {
    it("persists is_estimated=false for a provider-resolved rate", async () => {
      const userId = await createTestUser();
      await recordCost({
        userId,
        jobType: "image",
        endpointId: "fal-ai/probe",
        unitPriceAtCreation: 0.04,
        billingUnits: 1,
        computedCostUsd: 0.04,
        pricingFetchedAt: new Date(),
        isEstimated: false,
        jobReferenceId: "probe-priced",
      });
      const [row] = await db
        .select({ isEstimated: userGenerationCostsTable.isEstimated })
        .from(userGenerationCostsTable)
        .where(eq(userGenerationCostsTable.userId, userId));
      assert.equal(row?.isEstimated, false);
    });

    it("persists is_estimated=true for an operator-configured estimate", async () => {
      const userId = await createTestUser();
      await recordCost({
        userId,
        jobType: "image",
        endpointId: "fal-ai/probe-image",
        unitPriceAtCreation: 0.05,
        billingUnits: 6,
        computedCostUsd: 0.3,
        pricingFetchedAt: new Date(),
        isEstimated: true,
        jobReferenceId: "probe-estimated",
      });
      const [row] = await db
        .select({ isEstimated: userGenerationCostsTable.isEstimated })
        .from(userGenerationCostsTable)
        .where(eq(userGenerationCostsTable.userId, userId));
      assert.equal(row?.isEstimated, true);
    });

    it("keeps unit_price * billing_units = computed_cost on an estimated row", async () => {
      // The decomposition invariant from the plan. It is what keeps Release C's
      // classifier meaningful for rows written AFTER this change: R3 keys on
      // billing_units = 1, which must be true because the writer chose it, not
      // by accident.
      const userId = await createTestUser();
      await recordCost({
        userId,
        jobType: "image",
        endpointId: "fal-ai/probe-image",
        unitPriceAtCreation: 0.05,
        billingUnits: 6,
        computedCostUsd: 0.3,
        pricingFetchedAt: new Date(),
        isEstimated: true,
        jobReferenceId: "probe-decomposition",
      });
      const [row] = await db
        .select({
          unitPrice: userGenerationCostsTable.unitPriceAtCreation,
          units: userGenerationCostsTable.billingUnits,
          total: userGenerationCostsTable.computedCostUsd,
        })
        .from(userGenerationCostsTable)
        .where(eq(userGenerationCostsTable.userId, userId));
      assert.ok(row);
      const product = Number(row.unitPrice) * Number(row.units);
      assert.ok(
        Math.abs(product - Number(row.total)) < 1e-6,
        `unit_price * billing_units (${product}) must equal computed_cost (${row.total})`,
      );
    });

  });

  describe("noteLedgerWriteFailure", () => {
    // These two keys are OPERATIONAL SIGNALS, not configuration, and this suite
    // is the only thing that creates them in a test database. `ledger_write_failures`
    // describes itself as warranting investigation when non-zero, so leaving a
    // count behind manufactures exactly the alarm it exists to raise — and the
    // per-DB runner caches and reuses its schema, so the residue accumulates
    // while the relative assertions below (`before + 1`) keep passing forever.
    //
    // DELETED rather than snapshot-and-restored, unlike the budget-limit keys.
    // Those are seeded configuration with a legitimate prior value; these exist
    // only because something failed, so restoring a previous count would preserve
    // an earlier run's residue instead of clearing it. Zero rows is the correct
    // state for a database in which nothing was actually lost.
    afterEach(async () => {
      await db
        .delete(adminConfigTable)
        .where(
          inArray(adminConfigTable.key, ["ledger_write_failures", "ledger_write_failure_last_at"]),
        );
    });

    it("increments the counter and stamps the timestamp", async () => {
      const before = await readCounter();
      await noteLedgerWriteFailure();
      const after = await readCounter();
      assert.equal(after, before + 1, "the lost-write counter must advance");

      const [stamp] = await db
        .select({ value: adminConfigTable.value })
        .from(adminConfigTable)
        .where(eq(adminConfigTable.key, "ledger_write_failure_last_at"));
      assert.ok(stamp?.value, "the most-recent-failure timestamp must be set");
    });

    it("is monotonic across repeated failures", async () => {
      const before = await readCounter();
      await noteLedgerWriteFailure();
      await noteLedgerWriteFailure();
      assert.equal(await readCounter(), before + 2);
    });
  });

  async function readCounter(): Promise<number> {
    const [row] = await db
      .select({ value: adminConfigTable.value })
      .from(adminConfigTable)
      .where(eq(adminConfigTable.key, "ledger_write_failures"));
    return Number(row?.value ?? "0");
  }
  });
});
