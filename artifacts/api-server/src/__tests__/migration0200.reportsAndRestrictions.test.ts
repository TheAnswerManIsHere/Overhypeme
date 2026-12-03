/**
 * Migration 0200 (launch Phase 9, increment 2; plan
 * docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, Data Model and Migration
 * Impact): reports, restrictions, preservation claims and handling copies,
 * and the human-confirmed child-safety source.
 *
 * The row-state matrix: the four tables are new, so the only existing rows
 * are the child-safety ones, whose CHECKs gain a value:
 *   - an existing scanner case and report row stay valid;
 *   - a `human_report` case and report row now insert; an unknown source is
 *     still refused;
 *   - a member reports an item once per category; a legal (signed-out)
 *     report repeats freely;
 *   - one active restriction per (target, cause, report); a lifted one frees it;
 *   - a handling copy must hold material;
 *   - a second run changes nothing.
 * Everything runs in one transaction that is rolled back.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS = path.resolve(__dirname, "../../../../lib/db/migrations");
const M0200 = readFileSync(path.join(MIGRATIONS, "0200_reports_and_restrictions.sql"), "utf8");

async function refused(client: PoolClient, query: string, params: unknown[], pattern: RegExp): Promise<void> {
  await client.query("SAVEPOINT s");
  await assert.rejects(client.query(query, params), pattern);
  await client.query("ROLLBACK TO SAVEPOINT s");
}

describe("migration 0200: reports and restrictions", () => {
  it("keeps existing child-safety rows valid, admits the human-confirmed source, enforces the new rules, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tag = `m0200-${randomUUID().slice(0, 8)}`;
      const userId = `${tag}-user`;
      await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [userId, `${userId}@example.test`]);

      // An existing scanner case, written before the migration's CHECKs are rebuilt.
      const q = (await client.query<{ id: string }>(
        `INSERT INTO quarantined_memes (evidence_object_path, source) VALUES ($1, 'arachnid') RETURNING id`, [`/objects/restricted/${tag}`],
      )).rows[0]!.id;
      await client.query(`INSERT INTO ncmec_reports (match_source, evidence_uri, quarantine_id) VALUES ('arachnid', $1, $2)`, [`/objects/restricted/${tag}`, q]);

      await client.query(M0200);
      await client.query(M0200);

      const hq = (await client.query<{ id: string }>(
        `INSERT INTO quarantined_memes (evidence_object_path, source, report_intent) VALUES ($1, 'human_report', true) RETURNING id`, [`/objects/restricted/${tag}-h`],
      )).rows[0]!.id;
      await client.query(`INSERT INTO ncmec_reports (match_source, evidence_uri, quarantine_id) VALUES ('human_report', $1, $2)`, [`/objects/restricted/${tag}-h`, hq]);
      await refused(client, `INSERT INTO quarantined_memes (evidence_object_path, source) VALUES ($1, 'rumour')`, [`/x/${tag}`], /quarantined_memes_source_check/);
      await refused(client, `INSERT INTO ncmec_reports (match_source, evidence_uri) VALUES ('rumour', $1)`, [`/x/${tag}`], /ncmec_reports_match_source_check/);

      const report = `INSERT INTO content_reports (target_kind, target_key, category, intake, reporter_user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`;
      const r1 = (await client.query<{ id: string }>(report, ["meme", "42", "spam", "member", userId])).rows[0]!.id;
      await client.query(report, ["meme", "42", "harassment", "member", userId]);
      await refused(client, report, ["meme", "42", "spam", "member", userId], /uq_content_reports_member_once/);
      await client.query(report, ["meme", "42", "minor", "legal", null]);
      await client.query(report, ["meme", "42", "minor", "legal", null]);
      await refused(client, report, ["video", "42", "spam", "member", null], /content_reports_target_kind_chk/);
      await refused(client, report, ["meme", "42", "rude", "member", null], /content_reports_category_chk/);

      const restrict = `INSERT INTO content_restrictions (target_kind, target_key, cause, report_id) VALUES ('meme', '42', $1, $2) RETURNING id`;
      const x1 = (await client.query<{ id: string }>(restrict, ["report", r1])).rows[0]!.id;
      await refused(client, restrict, ["report", r1], /uq_content_restrictions_active/);
      await client.query(`UPDATE content_restrictions SET lifted_at = now() WHERE id = $1`, [x1]);
      await client.query(restrict, ["report", r1]);
      await client.query(restrict, ["member_threshold", null]);
      await refused(client, restrict, ["vibes", null], /content_restrictions_cause_chk/);

      const claim = (await client.query<{ id: string }>(
        `INSERT INTO preservation_claims (target_kind, target_key, report_id, kind) VALUES ('meme', '42', $1, 'copy') RETURNING id`, [r1],
      )).rows[0]!.id;
      await refused(client, `INSERT INTO handling_copies (claim_id, target_kind, target_key) VALUES ($1, 'meme', '42')`, [claim], /handling_copies_has_material/);
      await client.query(`INSERT INTO handling_copies (claim_id, target_kind, target_key, text_content) VALUES ($1, 'comment', '7', 'the words')`, [claim]);
      await refused(client, `INSERT INTO preservation_claims (target_kind, target_key, kind) VALUES ('meme', '42', 'maybe')`, [], /preservation_claims_kind_chk/);

      const { rows } = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ncmec_reports WHERE evidence_uri LIKE $1`, [`/objects/restricted/${tag}%`]);
      assert.equal(Number(rows[0]!.n), 2, "the scanner row and the human-confirmed row both stand");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
