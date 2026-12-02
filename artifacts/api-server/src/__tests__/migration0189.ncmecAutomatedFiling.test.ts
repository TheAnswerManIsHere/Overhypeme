/**
 * Migration 0189 (launch Phase 14, increment 7b.1; plan
 * docs/plans/PLAN_PHASE14_7B_NCMEC_API.md, "Data Model and Migration Impact").
 *
 * The row-state matrix, each planted on the pre-0189 shape and checked:
 * - pending, in progress (an open report id), filed by hand, failed and not
 *   reportable rows: untouched, with attempt_generation 0 and the new columns
 *   empty;
 * - no 'submitted' row: the submitted-is-filed CHECK is validated;
 * - a 'submitted' row without a complete filing (none is expected): it is
 *   left as it is, the CHECK stays NOT VALID with a warning, and new writes
 *   are still checked;
 * - the audit vocabulary admits the seven new actions and keeps the old;
 * - a second run changes nothing.
 * Everything runs in one transaction that is rolled back.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";
import type { PoolClient } from "pg";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Without its audit-vocabulary block: a later migration (0190) widened the
// vocabulary, so rebuilding 0189's narrower CHECK fails on any audit row a
// later release wrote. That block's own lockstep is migrations.0097.test.ts's.
const M0189 = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0189_ncmec_automated_filing.sql"), "utf8")
  .replace(/-- >>> ncmec-0189 action check block \(start\)[\s\S]*?-- <<< ncmec-0189 action check block \(end\)/, "");

/** Back to the pre-0189 shape, inside the caller's transaction. */
async function pre0189(client: PoolClient): Promise<void> {
  await client.query(`ALTER TABLE ncmec_reports DROP CONSTRAINT IF EXISTS ncmec_reports_submitted_is_filed_check`);
  await client.query(`ALTER TABLE ncmec_reports DROP CONSTRAINT IF EXISTS ncmec_reports_filing_time_basis_check`);
  for (const col of ["manual_handling_since", "filing_time_basis", "attempt_generation", "last_error_generation"]) {
    await client.query(`ALTER TABLE ncmec_reports DROP COLUMN IF EXISTS ${col}`);
  }
}

async function plant(client: PoolClient, status: string, extra: Record<string, unknown> = {}): Promise<number> {
  const cols = ["match_source", "evidence_uri", "submission_status", ...Object.keys(extra)];
  const vals = ["arachnid", `/objects/restricted/quarantine/m0189/${randomUUID()}.jpg`, status, ...Object.values(extra)];
  const r = await client.query<{ id: string }>(
    `INSERT INTO ncmec_reports (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
    vals,
  );
  return Number(r.rows[0]!.id);
}

async function validated(client: PoolClient): Promise<boolean> {
  const r = await client.query<{ v: boolean }>(`SELECT convalidated AS v FROM pg_constraint WHERE conname = 'ncmec_reports_submitted_is_filed_check' AND conrelid = 'ncmec_reports'::regclass`);
  return r.rows[0]!.v;
}

describe("migration 0189: automated NCMEC filing", () => {
  it("leaves every existing row as it is, validates the CHECK, widens the vocabulary, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await pre0189(client);
      // No 'submitted' row may exist for the validation branch to be the one taken.
      await client.query(`UPDATE ncmec_reports SET submission_status = 'not_reportable' WHERE submission_status = 'submitted'`);
      const ids = [
        await plant(client, "pending"),
        await plant(client, "in_progress", { report_id: "123", attempt_count: 2 }),
        await plant(client, "filed_manually", { manually_filed_at: new Date(), manual_report_id: "456", evidence_retention_until: new Date(Date.now() + 86_400_000) }),
        await plant(client, "failed", { failed_at: new Date(), last_error_code: 4100 }),
        await plant(client, "not_reportable"),
      ];
      const snapshot = async () => (await client.query(`SELECT id, submission_status, report_id, attempt_count, manually_filed_at, evidence_retention_until, failed_at
        FROM ncmec_reports WHERE id = ANY($1) ORDER BY id`, [ids])).rows;
      const before = await snapshot();

      await client.query(M0189);

      assert.deepEqual(await snapshot(), before, "no existing row is changed");
      const fresh = await client.query(`SELECT attempt_generation, manual_handling_since, filing_time_basis, last_error_generation FROM ncmec_reports WHERE id = ANY($1)`, [ids]);
      for (const r of fresh.rows) assert.deepEqual(r, { attempt_generation: 0, manual_handling_since: null, filing_time_basis: null, last_error_generation: null });
      assert.equal(await validated(client), true);

      await client.query("SAVEPOINT s1");
      await assert.rejects(client.query(`UPDATE ncmec_reports SET submission_status = 'submitted' WHERE id = $1`, [ids[0]]), /submitted_is_filed/);
      await client.query("ROLLBACK TO SAVEPOINT s1");
      await assert.rejects(client.query(`UPDATE ncmec_reports SET filing_time_basis = 'guess' WHERE id = $1`, [ids[0]]), /filing_time_basis/);
      await client.query("ROLLBACK TO SAVEPOINT s1");
      await client.query(`UPDATE ncmec_reports SET submission_status = 'submitted', finished_at = now(), filing_time_basis = 'confirmed', evidence_retention_until = now() + interval '1 year 30 days'
        WHERE id = $1`, [ids[1]]);

      for (const action of ["take_manual_handling", "resume_automatic", "acknowledge_test_filing", "resolve_automated_id", "resolve_test_attempt", "submission_finished", "submission_failed", "mark_manually_filed", "evidence_transferred"]) {
        await client.query(`INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t', $1)`, [action]);
      }

      // Twice == once.
      const once = await snapshot();
      await client.query(M0189);
      assert.deepEqual(await snapshot(), once);
      assert.equal(await validated(client), true);
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  });

  it("leaves an incomplete 'submitted' row alone and the CHECK NOT VALID, still checking new writes", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await pre0189(client);
      const bad = await plant(client, "submitted");
      const ok = await plant(client, "pending");
      await client.query(M0189);
      assert.equal(await validated(client), false);
      const row = await client.query(`SELECT submission_status FROM ncmec_reports WHERE id = $1`, [bad]);
      assert.equal(row.rows[0]!.submission_status, "submitted", "reported, not changed");
      await assert.rejects(client.query(`UPDATE ncmec_reports SET submission_status = 'submitted' WHERE id = $1`, [ok]), /submitted_is_filed/);
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  });
});
