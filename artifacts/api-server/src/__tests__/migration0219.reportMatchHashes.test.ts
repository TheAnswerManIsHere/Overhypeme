/**
 * Migration 0219 (Issue #1635; plan docs/plans/PLAN_PHASE9_COPY_ON_ARRIVAL.md,
 * Data Model and Migration Impact). Row-state matrix: every existing report
 * keeps hash_state NULL (pending); the CHECK refuses any other state; a
 * report's match hashes go with it; a second run changes nothing. Everything
 * runs in one transaction that is rolled back.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M0219 = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0219_report_match_hashes.sql"), "utf8");

describe("migration 0219: report match hashes", () => {
  it("leaves every existing report pending, refuses other states, cascades hashes with the report, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tag = `m0219-${randomUUID().slice(0, 8)}`;
      const id = Number((await client.query<{ id: string }>(
        `INSERT INTO content_reports (target_kind, target_key, category, intimate, intake) VALUES ('photo', $1, 'about_me', true, 'legal') RETURNING id`, [tag],
      )).rows[0]!.id);
      const before = (await client.query(`SELECT count(*)::int AS n FROM content_reports WHERE hash_state IS NOT NULL`)).rows[0].n;

      await client.query(M0219);
      await client.query(M0219);
      const after = (await client.query(`SELECT count(*)::int AS n FROM content_reports WHERE hash_state IS NOT NULL`)).rows[0].n;
      assert.equal(after, before, "a re-run changes no report");
      assert.equal((await client.query(`SELECT hash_state FROM content_reports WHERE id = $1`, [id])).rows[0].hash_state, null, "pending");

      await client.query("SAVEPOINT s");
      await assert.rejects(client.query(`UPDATE content_reports SET hash_state = 'maybe' WHERE id = $1`, [id]), /content_reports_hash_state_chk/);
      await client.query("ROLLBACK TO SAVEPOINT s");

      await client.query(`INSERT INTO report_match_hashes (report_id, sha256) VALUES ($1, $2)`, [id, "a".repeat(64)]);
      await client.query(`DELETE FROM content_reports WHERE id = $1`, [id]);
      assert.equal((await client.query(`SELECT count(*)::int AS n FROM report_match_hashes WHERE report_id = $1`, [id])).rows[0].n, 0);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
