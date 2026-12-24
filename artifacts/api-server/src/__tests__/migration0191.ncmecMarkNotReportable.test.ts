/**
 * Migration 0191 (launch Phase 14, increment 7b.2; plan
 * docs/plans/PLAN_PHASE14_7B_NCMEC_API.md, A8): the audit vocabulary admits
 * 'mark_not_reportable'.
 *
 * The row-state matrix: no table row is read or changed (a ledger row of each
 * earlier action and a case of each status, planted, are identical after);
 * the constraint is rebuilt; the old vocabulary still inserts; the new action
 * inserts; an unknown action is refused; a second run changes nothing. Everything runs in one
 * transaction that is rolled back.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = path.resolve(__dirname, "../../../../lib/db/migrations");
const M0191 = readFileSync(path.join(MIGRATIONS, "0191_ncmec_mark_not_reportable.sql"), "utf8");

describe("migration 0191: the not-reportable audit action", () => {
  it("widens the vocabulary without touching a row, still refuses an unknown action, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Not the pre-0191 CHECK itself: rebuilding 0189's narrower vocabulary
      // fails on any audit row a later release wrote. 0191 must recreate the
      // constraint from nothing, so the test starts without one.
      await client.query(`ALTER TABLE ncmec_safety_audit_log DROP CONSTRAINT IF EXISTS ncmec_safety_audit_log_action_check`);
      // 0191's own CHECK is as narrow for the actions added after it (0249's
      // 'evidence_added'), and a suite sharing this database may have written
      // one. The ledger is append-only, so its trigger is off for the delete;
      // the rollback restores both.
      await client.query(`ALTER TABLE ncmec_safety_audit_log DISABLE TRIGGER USER`);
      await client.query(`DELETE FROM ncmec_safety_audit_log WHERE action = 'evidence_added'`);
      await client.query(`ALTER TABLE ncmec_safety_audit_log ENABLE TRIGGER USER`);

      const cases: number[] = [];
      for (const status of ["pending", "failed", "not_reportable"]) {
        const r = await client.query<{ id: string }>(
          `INSERT INTO ncmec_reports (match_source, evidence_uri, submission_status) VALUES ('arachnid', $1, $2) RETURNING id`,
          [`/objects/restricted/quarantine/m0191/${randomUUID()}.jpg`, status],
        );
        cases.push(Number(r.rows[0]!.id));
      }
      const ledger: number[] = [];
      for (const action of ["reopen", "retry", "submission_failed", "evidence_deleted"]) {
        const r = await client.query<{ id: string }>(`INSERT INTO ncmec_safety_audit_log (actor_label, action, reason) VALUES ('t', $1, 'before 0191') RETURNING id`, [action]);
        ledger.push(Number(r.rows[0]!.id));
      }
      const snapshot = async () => ({
        cases: (await client.query(`SELECT * FROM ncmec_reports WHERE id = ANY($1) ORDER BY id`, [cases])).rows,
        ledger: (await client.query(`SELECT * FROM ncmec_safety_audit_log WHERE id = ANY($1) ORDER BY id`, [ledger])).rows,
      });
      const before = await snapshot();

      await client.query(M0191);
      assert.deepEqual(await snapshot(), before, "no existing row is changed");
      await client.query(`INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t', 'mark_not_reportable')`);
      await client.query(`INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t', 'take_manual_handling')`);
      await client.query("SAVEPOINT s1");
      await assert.rejects(client.query(`INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t', 'not_an_action')`), /action_check/);
      await client.query("ROLLBACK TO SAVEPOINT s1");

      // Twice == once.
      const once = await snapshot();
      await client.query(M0191);
      assert.deepEqual(await snapshot(), once);
      await client.query(`INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t', 'mark_not_reportable')`);
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  });
});
