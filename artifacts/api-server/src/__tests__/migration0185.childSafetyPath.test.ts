/**
 * Migration 0185 (launch Phase 14, increment 7; plan
 * docs/plans/PLAN_PHASE14_COMPLIANCE.md, "Data Model and Migration Impact").
 *
 * The row-state matrix, each planted on the pre-0185 shape and checked:
 * - a quarantine row with no intent: arachnid → owed; another source with a
 *   linked report → owed; another source with none → not owed; an intent
 *   already written → untouched;
 * - a report row unfiled with the old 90-day default → retention cleared;
 *   unfiled already empty → unchanged; manually filed → retention set from
 *   the filing; 'submitted' by the unwired client → untouched;
 * - the new CHECK holds; the audit vocabulary admits the four new actions;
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Without its audit-vocabulary block: a later migration (0189) widened the
// vocabulary, so rebuilding 0185's narrower CHECK fails on any audit row a
// later release wrote. That block's own lockstep is migrations.0097.test.ts's.
const M0185 = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0185_child_safety_path.sql"), "utf8")
  .replace(/-- >>> ncmec-0185 action check block \(start\)[\s\S]*?-- <<< ncmec-0185 action check block \(end\)/, "");

describe("migration 0185: the child-safety path", () => {
  it("backfills the report-owed marker, re-dates retention by filing, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // The pre-0185 shape: no later CHECK (0189's) and the old retention column.
      await client.query(`ALTER TABLE ncmec_reports DROP CONSTRAINT IF EXISTS ncmec_reports_submitted_is_filed_check`);
      await client.query(`ALTER TABLE ncmec_reports DROP CONSTRAINT IF EXISTS ncmec_reports_filed_has_retention_check`);
      await client.query(`ALTER TABLE ncmec_reports ALTER COLUMN evidence_retention_until SET DEFAULT now() + interval '90 days'`);

      const q = async (source: string, intent: boolean | null) =>
        (await client.query<{ id: string }>(
          `INSERT INTO quarantined_memes (evidence_object_path, source, report_intent) VALUES ($1, $2, $3) RETURNING id`,
          [`/objects/restricted/quarantine/t/${randomUUID()}.jpg`, source, intent],
        )).rows[0]!.id;
      const qArachnid = await q("arachnid", null);
      const qLinked = await q("classifier", null);
      const qNone = await q("classifier", null);
      const qWritten = await q("classifier", true);

      const r = async (fields: { quarantineId?: string; status?: string; filedAt?: string | null; retention?: "default" | null }) =>
        (await client.query<{ id: string }>(
          `INSERT INTO ncmec_reports (match_source, evidence_uri, quarantine_id, submission_status, manually_filed_at${fields.retention === null ? ", evidence_retention_until" : ""})
           VALUES ('arachnid', '/objects/restricted/x', $1, $2, $3${fields.retention === null ? ", NULL" : ""}) RETURNING id`,
          [fields.quarantineId ?? null, fields.status ?? "pending", fields.filedAt ?? null],
        )).rows[0]!.id;
      const rLinked = await r({ quarantineId: qLinked });
      // Under the old shape NOT NULL still holds, so "already empty" is planted after dropping it.
      await client.query(`ALTER TABLE ncmec_reports ALTER COLUMN evidence_retention_until DROP NOT NULL`);
      const rEmpty = await r({ retention: null });
      const rFiled = await r({ status: "filed_manually", filedAt: "2026-10-01T00:00:00Z" });
      const rSubmitted = await r({ status: "submitted" });
      const before = await client.query<{ id: string; at: Date }>(`SELECT id, evidence_retention_until AS at FROM ncmec_reports WHERE id = $1`, [rSubmitted]);

      await client.query(M0185);

      const intent = async (id: string) => (await client.query<{ v: boolean | null }>(`SELECT report_intent AS v FROM quarantined_memes WHERE id = $1`, [id])).rows[0]!.v;
      assert.equal(await intent(qArachnid), true);
      assert.equal(await intent(qLinked), true);
      assert.equal(await intent(qNone), false);
      assert.equal(await intent(qWritten), true);

      const ret = async (id: string) => (await client.query<{ at: Date | null }>(`SELECT evidence_retention_until AS at FROM ncmec_reports WHERE id = $1`, [id])).rows[0]!.at;
      assert.equal(await ret(rLinked), null, "an unfiled case loses the 90-day date");
      assert.equal(await ret(rEmpty), null);
      assert.equal((await ret(rFiled))!.toISOString(), "2027-10-31T00:00:00.000Z", "filing + 1 year 30 days");
      assert.equal((await ret(rSubmitted))!.getTime(), before.rows[0]!.at.getTime(), "the unwired client's rows are untouched");

      const col = await client.query<{ d: string | null; n: string }>(
        `SELECT column_default AS d, is_nullable AS n FROM information_schema.columns
          WHERE table_schema = current_schema() AND table_name = 'ncmec_reports' AND column_name = 'evidence_retention_until'`);
      assert.equal(col.rows[0]!.d, null, "no default");
      assert.equal(col.rows[0]!.n, "YES");

      await assert.rejects(client.query(`SAVEPOINT s1; UPDATE ncmec_reports SET manually_filed_at = now() WHERE id = ${Number(rLinked)}`), /filed_has_retention/);
      await client.query("ROLLBACK TO SAVEPOINT s1");
      for (const action of ["place_hold", "release_hold", "evidence_deleted", "evidence_transfer_started", "evidence_transferred"]) {
        await client.query(`INSERT INTO ncmec_safety_audit_log (actor_label, action) VALUES ('t', $1)`, [action]);
      }

      // Twice == once.
      const snapshot = async () => (await client.query(`SELECT id, evidence_retention_until FROM ncmec_reports WHERE id = ANY($1) ORDER BY id`, [[rLinked, rEmpty, rFiled, rSubmitted]])).rows;
      const once = await snapshot();
      await client.query(M0185);
      assert.deepEqual(await snapshot(), once);
      assert.equal(await intent(qNone), false);
    } finally {
      await client.query("ROLLBACK").catch(() => {});
      client.release();
    }
  });
});
