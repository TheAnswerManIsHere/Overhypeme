/**
 * Migration 0225 (Issue #1625, increment 2; plan
 * docs/plans/PLAN_REACTIONS_MULTI.md, Data Model and Migration Impact): the
 * contract step drops the single reaction_type that 0223 left unread.
 *
 * The row-state matrix, on the table put back as 0223's release left it:
 *   - a row 0223 converted (reaction_type and its one-element set) keeps its set;
 *   - a row written since 0223 (reaction_type null, several reactions) keeps its set;
 *   - a departed member's row (user_id null) keeps its set;
 *   - no row is removed, and no stored count moves;
 *   - the column is gone, and a second run (or a database where Replit's
 *     publish dropped it first) changes nothing.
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
const M0225 = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0225_reactions_drop_reaction_type.sql"), "utf8");

describe("migration 0225: the single reaction_type is dropped", () => {
  it("drops the column, keeps every row's set and every stored count, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // 0223's release: the column present, nullable, unread.
      await client.query(`ALTER TABLE reactions ADD COLUMN reaction_type varchar(16)`);
      const tag = `m0225-${randomUUID().slice(0, 8)}`;
      const a = `${tag}-a`, b = `${tag}-b`;
      for (const u of [a, b]) await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [u, `${u}@example.test`]);
      const factId = Number((await client.query<{ id: string }>(
        `INSERT INTO facts (text, is_active, upvotes, reaction_counts) VALUES ($1, false, 3, '{"like": 2, "fire": 1}') RETURNING id`, [tag],
      )).rows[0]!.id);
      const ins = (u: string | null, single: string | null, set: string) =>
        client.query(`INSERT INTO reactions (user_id, target_type, target_id, reaction_type, reaction_types) VALUES ($1, 'fact', $2, $3, $4)`, [u, factId, single, set]);
      await ins(a, "like", "{like}"); // converted by 0223
      await ins(b, null, "{like,fire}"); // written since 0223
      await ins(null, "dislike", "{dislike}"); // a departed member

      const rows = async () => (await client.query(
        `SELECT user_id, reaction_types FROM reactions WHERE target_type = 'fact' AND target_id = $1 ORDER BY user_id NULLS LAST`, [factId],
      )).rows;
      const fact = async () => (await client.query(`SELECT upvotes, downvotes, reaction_counts FROM facts WHERE id = $1`, [factId])).rows[0];
      const hasColumn = async () => (await client.query(
        `SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'reactions' AND column_name = 'reaction_type'`,
      )).rows.length > 0;

      const before = JSON.stringify([await rows(), await fact()]);
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await client.query(M0225);
      assert.equal(await hasColumn(), false, "the column is gone");
      assert.deepEqual((await rows()).map((r) => r.reaction_types), [["like"], ["like", "fire"], ["dislike"]], "every row keeps its set");
      assert.equal(JSON.stringify([await rows(), await fact()]), before, "no row and no stored count moves");

      await client.query(M0225);
      assert.equal(JSON.stringify([await rows(), await fact()]), before, "a re-run is a no-op");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  });
});
