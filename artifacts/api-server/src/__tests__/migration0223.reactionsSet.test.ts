/**
 * Migration 0223 (Issue #1625; plan docs/plans/PLAN_REACTIONS_MULTI.md, Data
 * Model and Migration Impact): a person's reaction becomes a set on their one
 * row, and every target's stored numbers are derived from the sets.
 *
 * The row-state matrix, on rows as the previous release wrote them
 * (reaction_type set, the set empty):
 *   - a row with one reaction converts to a one-element set;
 *   - a departed member's row (user_id null) converts and is still one person;
 *   - a row with no reaction at all is removed;
 *   - a row already holding a set is untouched;
 *   - every stored number equals what it was, since each row held one value:
 *     emotion counts and totals, a fact's upvotes and downvotes and Wilson,
 *     and the new reaction_people equals the old total on a meme and a comment;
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
const M0223 = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0223_reactions_set.sql"), "utf8");

describe("migration 0223: a person's reactions become a set", () => {
  it("converts each row, keeps every stored number, removes empty rows, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // The previous release's shape: the single reaction_type, which 0225 dropped.
      await client.query(`ALTER TABLE reactions ADD COLUMN reaction_type varchar(16)`);
      const tag = `m0223-${randomUUID().slice(0, 8)}`;
      const a = `${tag}-a`, b = `${tag}-b`, c = `${tag}-c`;
      for (const u of [a, b, c]) await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [u, `${u}@example.test`]);
      const factId = Number((await client.query<{ id: string }>(`INSERT INTO facts (text, is_active, upvotes, downvotes) VALUES ($1, false, 9, 9) RETURNING id`, [tag])).rows[0]!.id);
      const quietFact = Number((await client.query<{ id: string }>(`INSERT INTO facts (text, is_active, upvotes) VALUES ($1, false, 4) RETURNING id`, [`${tag}-quiet`])).rows[0]!.id);
      const memeId = Number((await client.query<{ id: string }>(
        `INSERT INTO memes (fact_id, template_id, image_url, permalink_slug, reaction_total) VALUES ($1, 'classic', '/x.png', $2, 7) RETURNING id`,
        [factId, tag.replace(/-/g, "").slice(0, 16)],
      )).rows[0]!.id);
      const commentId = Number((await client.query<{ id: string }>(
        `INSERT INTO comments (fact_id, author_id, text, status) VALUES ($1, $2, 'c', 'approved') RETURNING id`, [factId, a],
      )).rows[0]!.id);

      // As the previous release wrote them: reaction_type, the set empty.
      const old = (u: string | null, type: string, id: number, r: string | null) =>
        client.query(`INSERT INTO reactions (user_id, target_type, target_id, reaction_type, reaction_types) VALUES ($1, $2, $3, $4, '{}')`, [u, type, id, r]);
      await old(a, "fact", factId, "like");
      await old(b, "fact", factId, "dislike");
      await old(null, "fact", factId, "fire"); // a departed member
      await old(c, "fact", factId, null); // no reaction at all
      await old(a, "meme", memeId, "love");
      await old(b, "meme", memeId, "laugh");
      await old(b, "comment", commentId, "mindblown");
      // A row this release already wrote.
      await client.query(`INSERT INTO reactions (user_id, target_type, target_id, reaction_types) VALUES ($1, 'comment', $2, '{like,fire}')`, [c, commentId]);

      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await client.query(M0223);

      const rows = async () => (await client.query<{ user_id: string | null; target_type: string; reaction_types: string[] }>(
        `SELECT user_id, target_type, reaction_types FROM reactions WHERE target_id = ANY($1) AND (user_id = ANY($2) OR user_id IS NULL) ORDER BY target_type, user_id NULLS LAST`,
        [[factId, memeId, commentId], [a, b, c]],
      )).rows;
      const once = await rows();
      const factRows = once.filter((r) => r.target_type === "fact");
      assert.deepEqual(factRows.find((r) => r.user_id === a)?.reaction_types, ["like"]);
      assert.deepEqual(factRows.find((r) => r.user_id === b)?.reaction_types, ["dislike"]);
      assert.deepEqual(factRows.find((r) => r.user_id === null)?.reaction_types, ["fire"], "a departed member's row converts and stays");
      assert.equal(factRows.find((r) => r.user_id === c), undefined, "a row with no reaction is removed");
      assert.deepEqual(once.find((r) => r.target_type === "comment" && r.user_id === c)?.reaction_types, ["like", "fire"], "a set is untouched");

      const fact = async (id: number) => (await client.query(`SELECT upvotes, downvotes, score, wilson_score, reaction_counts FROM facts WHERE id = $1`, [id])).rows[0];
      const f1 = await fact(factId);
      assert.deepEqual({ up: f1.upvotes, down: f1.downvotes, score: f1.score }, { up: 2, down: 1, score: 1 });
      assert.ok(Math.abs(f1.wilson_score - computeWilsonScore(2, 1)) < 1e-9);
      assert.deepEqual(f1.reaction_counts, { like: 1, fire: 1 });
      const q = await fact(quietFact);
      assert.deepEqual({ up: q.upvotes, down: q.downvotes, counts: q.reaction_counts }, { up: 0, down: 0, counts: {} }, "a target with no reactions counts zero");
      const meme = (await client.query(`SELECT reaction_total, reaction_people, reaction_counts FROM memes WHERE id = $1`, [memeId])).rows[0];
      assert.deepEqual({ total: meme.reaction_total, people: meme.reaction_people, counts: meme.reaction_counts }, { total: 2, people: 2, counts: { love: 1, laugh: 1 } });
      const comment = (await client.query(`SELECT reaction_total, reaction_people, reaction_counts FROM comments WHERE id = $1`, [commentId])).rows[0];
      assert.deepEqual({ total: comment.reaction_total, people: comment.reaction_people, counts: comment.reaction_counts },
        { total: 3, people: 2, counts: { like: 1, fire: 1, mindblown: 1 } }, "emotions add; people count once");

      // The rules are constraints.
      for (const bad of ["{like,dislike}", "{heart}"]) {
        await client.query("SAVEPOINT s");
        await assert.rejects(client.query(`INSERT INTO reactions (user_id, target_type, target_id, reaction_types) VALUES ($1, 'meme', $2, $3)`, [c, memeId, bad]), /reactions_types_/);
        await client.query("ROLLBACK TO SAVEPOINT s");
      }

      const snapshot = async () => JSON.stringify([await rows(), await fact(factId), await fact(quietFact),
        (await client.query(`SELECT reaction_total, reaction_people, reaction_counts FROM memes WHERE id = $1`, [memeId])).rows,
        (await client.query(`SELECT reaction_total, reaction_people, reaction_counts FROM comments WHERE id = $1`, [commentId])).rows]);
      const before = await snapshot();
      await client.query(M0223);
      assert.equal(await snapshot(), before, "a re-run is a no-op");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  });
});
