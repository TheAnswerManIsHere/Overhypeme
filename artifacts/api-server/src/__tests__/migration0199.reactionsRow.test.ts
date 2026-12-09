/**
 * Migration 0199 (launch Phase 6, increment 4; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md, Data Model and Migration Impact): the
 * reaction row's vocabulary, one row per person per item, and stored counts.
 *
 * The row-state matrix, on tables put back as the previous release left them
 * (heart_count, the four-column unique index, no stored counts):
 *   - up, heart and down rows convert to like, love and dislike;
 *   - a person holding an up and a down on one fact keeps only the newer;
 *   - a departed member's row (user_id null) converts and keeps counting;
 *   - heart_count becomes reaction_total, recounted; reaction_counts holds the five;
 *   - a fact's upvotes/downvotes become the five's sum and the 👎 count, with
 *     score and Wilson from them (Q8);
 *   - a target with no reactions counts zero;
 *   - a second run changes nothing.
 * Everything runs in one transaction that is rolled back.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";
import { computeWilsonScore } from "../lib/reactions.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M0199 = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0199_reactions_row.sql"), "utf8");

describe("migration 0199: the reaction row", () => {
  it("converts the vocabulary, keeps one row per person per item, derives every count, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // The previous release's shape: the single reaction_type (0225 dropped it),
      await client.query(`ALTER TABLE reactions ADD COLUMN reaction_type varchar(16)`);
      await client.query(`DROP INDEX IF EXISTS "UQ_reactions_user_target"`);
      await client.query(`ALTER TABLE reactions DROP CONSTRAINT IF EXISTS reactions_target_type_check`);
      await client.query(`CREATE UNIQUE INDEX "UQ_reactions_user_target_type" ON reactions (user_id, target_type, target_id, reaction_type)`);
      for (const t of ["memes", "comments"]) {
        await client.query(`ALTER TABLE ${t} DROP COLUMN reaction_counts`);
        await client.query(`ALTER TABLE ${t} RENAME COLUMN reaction_total TO heart_count`);
      }
      await client.query(`ALTER INDEX "IDX_memes_reaction_total" RENAME TO "IDX_memes_heart_count"`);
      await client.query(`ALTER TABLE facts DROP COLUMN reaction_counts`);
      await client.query(`ALTER TABLE user_ai_images DROP COLUMN reaction_counts, DROP COLUMN reaction_total`);

      const tag = `m0199-${randomUUID().slice(0, 8)}`;
      const a = `${tag}-a`, b = `${tag}-b`;
      for (const u of [a, b]) await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [u, `${u}@example.test`]);
      const factId = Number((await client.query<{ id: string }>(`INSERT INTO facts (text, is_active, upvotes, downvotes) VALUES ($1, false, 9, 9) RETURNING id`, [tag])).rows[0]!.id);
      const quietFact = Number((await client.query<{ id: string }>(`INSERT INTO facts (text, is_active, upvotes) VALUES ($1, false, 4) RETURNING id`, [`${tag}-quiet`])).rows[0]!.id);
      const memeId = Number((await client.query<{ id: string }>(
        `INSERT INTO memes (fact_id, template_id, image_url, permalink_slug, heart_count) VALUES ($1, 'classic', '/x.png', $2, 7) RETURNING id`,
        [factId, tag.replace(/-/g, "").slice(0, 16)],
      )).rows[0]!.id);
      const commentId = Number((await client.query<{ id: string }>(
        `INSERT INTO comments (fact_id, author_id, text, status) VALUES ($1, $2, 'c', 'approved') RETURNING id`, [factId, a],
      )).rows[0]!.id);

      const ins = (u: string | null, type: string, id: number, r: string, at: string) =>
        client.query(`INSERT INTO reactions (user_id, target_type, target_id, reaction_type, created_at) VALUES ($1, $2, $3, $4, $5)`, [u, type, id, r, at]);
      await ins(a, "fact", factId, "up", "2026-01-01");
      await ins(a, "fact", factId, "down", "2026-02-01"); // a's newer row wins
      await ins(b, "fact", factId, "up", "2026-01-01");
      await ins(null, "fact", factId, "up", "2026-01-01"); // a departed member
      await ins(null, "fact", factId, "down", "2026-01-01");
      await ins(a, "meme", memeId, "heart", "2026-01-01");
      await ins(b, "meme", memeId, "heart", "2026-01-01");
      await ins(b, "comment", commentId, "heart", "2026-01-01");

      // The facts just inserted queued the deferred live-fact trigger, and an
      // ALTER refuses a table with pending trigger events: run those first.
      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await client.query(M0199);

      const rows = async () => (await client.query<{ user_id: string | null; target_type: string; target_id: number; reaction_type: string }>(
        `SELECT user_id, target_type, target_id, reaction_type FROM reactions WHERE target_id = ANY($1) AND (user_id IN ($2, $3) OR user_id IS NULL) ORDER BY target_type, user_id NULLS LAST, reaction_type`,
        [[factId, memeId, commentId], a, b],
      )).rows.filter((r) => [factId, memeId, commentId].includes(r.target_id));
      const afterOnce = await rows();
      const factRows = afterOnce.filter((r) => r.target_type === "fact" && r.target_id === factId);
      assert.deepEqual(factRows.filter((r) => r.user_id === a).map((r) => r.reaction_type), ["dislike"], "a keeps only the newer row");
      assert.deepEqual(factRows.filter((r) => r.user_id === b).map((r) => r.reaction_type), ["like"]);
      assert.deepEqual(factRows.filter((r) => r.user_id === null).map((r) => r.reaction_type).sort(), ["dislike", "like"], "a departed member's rows convert and stay");
      assert.ok(afterOnce.filter((r) => r.target_type !== "fact").every((r) => r.reaction_type === "love"), "hearts become ❤️");

      const fact = async (id: number) => (await client.query(`SELECT upvotes, downvotes, score, wilson_score, reaction_counts FROM facts WHERE id = $1`, [id])).rows[0];
      const f1 = await fact(factId);
      assert.deepEqual({ up: f1.upvotes, down: f1.downvotes, score: f1.score }, { up: 2, down: 2, score: 0 });
      assert.ok(Math.abs(f1.wilson_score - computeWilsonScore(2, 2)) < 1e-9);
      assert.deepEqual(f1.reaction_counts, { like: 2 });
      const q = await fact(quietFact);
      assert.deepEqual({ up: q.upvotes, down: q.downvotes, counts: q.reaction_counts }, { up: 0, down: 0, counts: {} }, "a target with no reactions counts zero");
      const meme = (await client.query(`SELECT reaction_total, reaction_counts FROM memes WHERE id = $1`, [memeId])).rows[0];
      assert.deepEqual({ total: meme.reaction_total, counts: meme.reaction_counts }, { total: 2, counts: { love: 2 } }, "heart_count becomes reaction_total, recounted");
      const comment = (await client.query(`SELECT reaction_total, reaction_counts FROM comments WHERE id = $1`, [commentId])).rows[0];
      assert.deepEqual({ total: comment.reaction_total, counts: comment.reaction_counts }, { total: 1, counts: { love: 1 } });

      // One row per person per item, now enforced.
      await client.query("SAVEPOINT s");
      await assert.rejects(client.query(`INSERT INTO reactions (user_id, target_type, target_id, reaction_type) VALUES ($1, 'fact', $2, 'fire')`, [b, factId]), /UQ_reactions_user_target/);
      await client.query("ROLLBACK TO SAVEPOINT s");

      // A second run changes nothing.
      const snapshot = async () => JSON.stringify([await rows(), await fact(factId), await fact(quietFact),
        (await client.query(`SELECT reaction_total, reaction_counts FROM memes WHERE id = $1`, [memeId])).rows]);
      const before = await snapshot();
      await client.query(M0199);
      assert.equal(await snapshot(), before, "a re-run is a no-op");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  });
});
