/**
 * Migrations 0206 and 0207 (launch Phase 9, increment 3; plan
 * docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, Data Model and Migration
 * Impact; Issue #1551).
 *
 * 0206's row-state matrix: a copyright report with no notice row gets one,
 * received when the report was made, by the form; one that has a notice row is
 * skipped; an upheld one gets no strike; other categories are untouched; a
 * second run changes nothing. Its rules: an accepted counter-notice must carry
 * its restoration window, and a notice has at most one accepted counter-notice
 * and one strike.
 *
 * 0207's: the column goes, a pending or rejected comment keeps its status, an
 * approved-and-flagged comment (which the drop would make visible) fails the
 * migration, and a second run is a no-op. The test database is already past
 * 0207, so the column is put back inside the transaction first.
 *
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
const M0206 = readFileSync(path.join(MIGRATIONS, "0206_copyright_notices.sql"), "utf8");
const M0207 = readFileSync(path.join(MIGRATIONS, "0207_drop_comments_flagged.sql"), "utf8");

async function refused(client: PoolClient, query: string, params: unknown[], pattern: RegExp): Promise<void> {
  await client.query("SAVEPOINT s");
  await assert.rejects(client.query(query, params), pattern);
  await client.query("ROLLBACK TO SAVEPOINT s");
}

async function report(client: PoolClient, tag: string, category: string, resolution: string | null): Promise<number> {
  return Number((await client.query<{ id: string }>(
    `INSERT INTO content_reports (target_kind, target_key, category, intake, status, resolution, created_at)
     VALUES ('fact', $1, $2, 'legal', $3, $4, now() - interval '3 days') RETURNING id`,
    [`${tag}-${category}-${resolution ?? "open"}`, category, resolution ? "closed" : "open", resolution],
  )).rows[0]!.id);
}

describe("migration 0206: copyright notices, counter-notices and strikes", () => {
  it("gives every copyright report one notice row, strikes nothing, enforces the window and the one-accepted rule, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tag = `m0205-${randomUUID().slice(0, 8)}`;
      const open = await report(client, tag, "copyright", null);
      const upheld = await report(client, tag, "copyright", "upheld");
      const spam = await report(client, tag, "spam", null);
      // One that already has its notice, as a re-run finds it.
      const had = await report(client, tag, "copyright", null);
      await client.query(`INSERT INTO copyright_notices (report_id, received_at, channel) VALUES ($1, now() - interval '9 days', 'post')`, [had]);

      await client.query(M0206);
      await client.query(M0206);

      const notices = (await client.query<{ report_id: string; channel: string; matches: boolean }>(
        `SELECT n.report_id, n.channel, n.received_at = r.created_at AS matches
           FROM copyright_notices n JOIN content_reports r ON r.id = n.report_id WHERE n.report_id = ANY($1::bigint[]) ORDER BY n.report_id`,
        [[open, upheld, spam, had]],
      )).rows;
      assert.deepEqual(notices.map((n) => [Number(n.report_id), n.channel, n.matches]), [
        [open, "form", true],
        [upheld, "form", true],
        [had, "post", false],
      ], "one row per copyright report; the existing row is left as it was; spam gets none");
      const strikes = await client.query(`SELECT 1 FROM copyright_strikes s JOIN copyright_notices n ON n.id = s.notice_id WHERE n.report_id = $1`, [upheld]);
      assert.equal(strikes.rowCount, 0, "an upheld report from before strikes existed gets no strike");

      const noticeId = Number((await client.query<{ id: string }>(`SELECT id FROM copyright_notices WHERE report_id = $1`, [open])).rows[0]!.id);
      await refused(client,
        `INSERT INTO copyright_counter_notices (notice_id, received_at, channel, status) VALUES ($1, now(), 'form', 'accepted')`, [noticeId],
        /copyright_counter_notices_window_chk/);
      await refused(client,
        `INSERT INTO copyright_counter_notices (notice_id, received_at, channel) VALUES ($1, now(), 'fax')`, [noticeId],
        /copyright_counter_notices_channel_chk/);
      const accepted = `INSERT INTO copyright_counter_notices (notice_id, received_at, channel, status, restore_after, restore_by)
                        VALUES ($1, now(), 'form', 'accepted', now() + interval '14 days', now() + interval '20 days')`;
      await client.query(accepted, [noticeId]);
      await refused(client, accepted, [noticeId], /uq_copyright_counter_notices_accepted/);
      // A second, rejected counter-notice on the same notice is fine.
      await client.query(`INSERT INTO copyright_counter_notices (notice_id, received_at, channel, status) VALUES ($1, now(), 'email', 'rejected')`, [noticeId]);

      await client.query(`INSERT INTO copyright_strikes (notice_id) VALUES ($1)`, [noticeId]);
      await refused(client, `INSERT INTO copyright_strikes (notice_id) VALUES ($1)`, [noticeId], /uq_copyright_strikes_notice/);
      await refused(client, `INSERT INTO copyright_notices (report_id, received_at, channel) VALUES ($1, now(), 'form')`, [open], /uq_copyright_notices_report/);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describe("migration 0207: drop comments.flagged", () => {
  it("drops the column, keeps every comment's status, refuses an approved-and-flagged comment, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tag = `m0206-${randomUUID().slice(0, 8)}`;
      await client.query(`ALTER TABLE comments ADD COLUMN flagged boolean NOT NULL DEFAULT false`);
      const userId = `${tag}-user`;
      await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [userId, `${userId}@example.test`]);
      const factId = Number((await client.query<{ id: string }>(`INSERT INTO facts (text) VALUES ($1) RETURNING id`, [`{NAME} ${tag}`])).rows[0]!.id);
      const rows = [["approved", false], ["pending", true], ["pending", false], ["rejected", true]] as const;
      const ids: number[] = [];
      for (const [status, flagged] of rows) {
        ids.push(Number((await client.query<{ id: string }>(
          `INSERT INTO comments (fact_id, author_id, text, status, flagged) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [factId, userId, `${tag} ${status}`, status, flagged],
        )).rows[0]!.id));
      }

      // The one state the drop would change: refused, and the column stays.
      const bad = Number((await client.query<{ id: string }>(
        `INSERT INTO comments (fact_id, author_id, text, status, flagged) VALUES ($1, $2, 'hidden', 'approved', true) RETURNING id`, [factId, userId],
      )).rows[0]!.id);
      await refused(client, M0207, [], /approved and flagged/);
      await client.query(`DELETE FROM comments WHERE id = $1`, [bad]);

      await client.query(M0207);
      await client.query(M0207);

      const col = await client.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'comments' AND column_name = 'flagged' AND table_schema = current_schema()`);
      assert.equal(col.rowCount, 0, "the column is gone");
      const after = (await client.query<{ status: string }>(`SELECT status FROM comments WHERE id = ANY($1::int[]) ORDER BY id`, [ids])).rows;
      assert.deepEqual(after.map((r) => r.status), rows.map(([s]) => s), "every comment keeps its status");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
