/**
 * Migration 0196 (launch Phase 6, increment 2; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md, Data Model and Migration Impact): the
 * share log names a meme, an Overhype or a fact, by any of eight ways.
 *
 * The row-state matrix, on a table that starts as the previous release left
 * it (meme_id NOT NULL, no kind, no platform check):
 *   - an existing meme row is unchanged and becomes a meme row by the default;
 *   - an existing row whose platform is outside the eight is kept as it is,
 *     and the check is added NOT VALID so it still holds for new writes;
 *   - the previous release's insert (no kind) still lands, as a meme row;
 *   - an Overhype row and a fact row insert; a row naming the wrong column,
 *     or two, is refused; an unknown platform is refused;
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
const M0196 = readFileSync(path.join(MIGRATIONS, "0196_share_intents_three_kinds.sql"), "utf8");

async function refused(client: PoolClient, query: string, params: unknown[], pattern: RegExp): Promise<void> {
  await client.query("SAVEPOINT s");
  await assert.rejects(client.query(query, params), pattern);
  await client.query("ROLLBACK TO SAVEPOINT s");
}

describe("migration 0196: the share log names three kinds of item", () => {
  it("keeps every existing row, widens the vocabulary, enforces one target, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Put the table back as the previous release had it.
      await client.query(`ALTER TABLE share_intents DROP CONSTRAINT IF EXISTS share_intents_target_check`);
      await client.query(`ALTER TABLE share_intents DROP CONSTRAINT IF EXISTS share_intents_platform_check`);
      // Another file in the same test process may have logged an Overhype or a
      // fact share (no meme) and not removed it yet; the previous release had
      // none, so they go too — inside this transaction, which is rolled back.
      await client.query(`DELETE FROM share_intents WHERE meme_id IS NULL`);
      await client.query(`ALTER TABLE share_intents DROP COLUMN IF EXISTS item_kind`);
      await client.query(`ALTER TABLE share_intents DROP COLUMN IF EXISTS overhype_id`);
      await client.query(`ALTER TABLE share_intents DROP COLUMN IF EXISTS fact_id`);
      await client.query(`ALTER TABLE share_intents ALTER COLUMN meme_id SET NOT NULL`);

      const tag = `m0196-${randomUUID().slice(0, 8)}`;
      const userId = `${tag}-user`;
      await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [userId, `${userId}@example.test`]);
      const factId = Number((await client.query<{ id: string }>(`INSERT INTO facts (text, is_active) VALUES ($1, true) RETURNING id`, [tag])).rows[0]!.id);
      const memeId = Number((await client.query<{ id: string }>(
        `INSERT INTO memes (fact_id, template_id, image_url, permalink_slug) VALUES ($1, 'classic', '/x.png', $2) RETURNING id`,
        [factId, tag.replace(/-/g, "").slice(0, 16)],
      )).rows[0]!.id);
      const overhypeId = Number((await client.query<{ id: string }>(
        `INSERT INTO user_ai_images (user_id, fact_id, gender, storage_path) VALUES ($1, $2, 'male', '/o.png') RETURNING id`,
        [userId, factId],
      )).rows[0]!.id);

      const ok = Number((await client.query<{ id: string }>(`INSERT INTO share_intents (meme_id, user_id, platform) VALUES ($1, $2, 'twitter') RETURNING id`, [memeId, userId])).rows[0]!.id);
      const odd = Number((await client.query<{ id: string }>(`INSERT INTO share_intents (meme_id, user_id, platform) VALUES ($1, $2, 'odd') RETURNING id`, [memeId, userId])).rows[0]!.id);
      const snapshot = async () => (await client.query(
        `SELECT id, meme_id, user_id, platform, created_at FROM share_intents WHERE id = ANY($1) ORDER BY id`, [[ok, odd]],
      )).rows;
      const before = await snapshot();

      await client.query(M0196);
      assert.deepEqual(await snapshot(), before, "no existing row is changed");
      const kinds = (await client.query<{ item_kind: string }>(`SELECT item_kind FROM share_intents WHERE id = ANY($1)`, [[ok, odd]])).rows;
      assert.deepEqual(kinds.map((r) => r.item_kind), ["meme", "meme"], "existing rows are meme rows");
      const platformCheck = (await client.query<{ convalidated: boolean }>(
        `SELECT convalidated FROM pg_constraint WHERE conname = 'share_intents_platform_check' AND conrelid = 'share_intents'::regclass`,
      )).rows[0];
      assert.equal(platformCheck?.convalidated, false, "an odd existing platform leaves the check NOT VALID rather than rewriting the row");

      // The previous release's insert, during a rollout.
      await client.query(`INSERT INTO share_intents (meme_id, user_id, platform) VALUES ($1, $2, 'copy_link')`, [memeId, userId]);
      // The new kinds and ways.
      await client.query(`INSERT INTO share_intents (item_kind, overhype_id, user_id, platform) VALUES ('overhype', $1, $2, 'whatsapp')`, [overhypeId, userId]);
      await client.query(`INSERT INTO share_intents (item_kind, fact_id, user_id, platform) VALUES ('fact', $1, $2, 'linkedin')`, [factId, userId]);
      await refused(client, `INSERT INTO share_intents (item_kind, meme_id, user_id, platform) VALUES ('fact', $1, $2, 'twitter')`, [memeId, userId], /target_check/);
      await refused(client, `INSERT INTO share_intents (item_kind, fact_id, meme_id, user_id, platform) VALUES ('fact', $1, $2, $3, 'twitter')`, [factId, memeId, userId], /target_check/);
      await refused(client, `INSERT INTO share_intents (item_kind, fact_id, user_id, platform) VALUES ('fact', $1, $2, 'myspace')`, [factId, userId], /platform_check/);

      const all = async () => (await client.query(`SELECT * FROM share_intents WHERE user_id = $1 ORDER BY id`, [userId])).rows;
      const once = await all();
      await client.query(M0196);
      assert.deepEqual(await all(), once, "a second run changes nothing");

      // Each parent's deletion takes its rows with it.
      await client.query(`DELETE FROM user_ai_images WHERE id = $1`, [overhypeId]);
      assert.equal((await client.query(`SELECT 1 FROM share_intents WHERE overhype_id = $1`, [overhypeId])).rowCount, 0);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
