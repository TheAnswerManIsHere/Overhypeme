/**
 * Migration 0230 (launch Phase 17, increment 3; plan
 * docs/plans/PLAN_PHASE17_UX_POLISH.md, Data Model and Migration Impact and
 * Testing Plan): the reactions people gave their own content are removed, with
 * the heat those reactions credited, and the affected items recounted.
 *
 * The row-state matrix, written directly (the write route now refuses them):
 *   - an owner's reaction to their own fact, meme, Overhype and comment: removed;
 *   - an owner's reaction event on their own fact, meme and Overhype, including
 *     one whose reaction was later turned off (no reaction row): removed;
 *   - another member's reaction and reaction event on the same items: kept;
 *   - the owner's share and make events on their own items: kept;
 *   - a departed member's nameless reaction (user_id null): kept;
 *   - a fact with no submitter: nobody's own, so its reactions are kept;
 *   - the owner's reaction to someone else's meme on their own fact: kept;
 *   - stored numbers after the pass equal a recount from the remaining rows,
 *     and heat equals a recompute from the remaining events;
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

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const M0230 = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0230_remove_self_reactions.sql"), "utf8");

describe("migration 0230: self-reactions and their heat are removed", () => {
  it("removes only an owner's reactions to their own items and the heat they credited, recounts, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tag = `m0230-${randomUUID().slice(0, 8)}`;
      const [owner, other, third] = [`${tag}-owner`, `${tag}-other`, `${tag}-third`];
      for (const u of [owner, other, third]) await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [u, `${u}@example.test`]);
      const one = async (q: string, params: unknown[]) => Number((await client.query<{ id: string }>(q, params)).rows[0]!.id);

      const fact = await one(`INSERT INTO facts (text, is_active, submitted_by_id) VALUES ($1, false, $2) RETURNING id`, [`${tag} fact`, owner]);
      const ownerless = await one(`INSERT INTO facts (text, is_active) VALUES ($1, false) RETURNING id`, [`${tag} ownerless`]);
      const memeAt = (by: string) => one(
        `INSERT INTO memes (fact_id, template_id, rendered_fact_text, created_by_id, permalink_slug, image_url, is_public)
         VALUES ($1, 'photo_upload', 't', $2, $3, '/x', true) RETURNING id`, [fact, by, randomUUID().replace(/-/g, "").slice(0, 10)]);
      const meme = await memeAt(owner);
      const othersMeme = await memeAt(third);
      const overhype = await one(
        `INSERT INTO user_ai_images (user_id, fact_id, gender, storage_path, image_type, permalink_slug, is_public)
         VALUES ($1, $2, 'neutral', $3, 'member_picture', $4, true) RETURNING id`, [owner, fact, `${tag}.png`, randomUUID().replace(/-/g, "").slice(0, 10)]);
      const comment = await one(`INSERT INTO comments (fact_id, author_id, text, status) VALUES ($1, $2, 't', 'approved') RETURNING id`, [fact, owner]);

      const react = (u: string | null, type: string, id: number, set: string) =>
        client.query(`INSERT INTO reactions (user_id, target_type, target_id, reaction_types) VALUES ($1, $2, $3, $4)`, [u, type, id, set]);
      const heat = (u: string, kind: string, itemKind: string, itemId: number) =>
        client.query(`INSERT INTO heat_events (user_id, fact_id, kind, item_kind, item_id, created_at) VALUES ($1, $2, $3, $4, $5, now() - interval '1 day')`, [u, fact, kind, itemKind, itemId]);

      for (const [type, id] of [["fact", fact], ["meme", meme], ["overhype", overhype], ["comment", comment]] as const) {
        await react(owner, type, id, "{like,fire}"); // the owner's own: removed
        await react(other, type, id, "{love}"); // someone else's: kept
      }
      await react(null, "fact", fact, "{laugh}"); // a departed member: kept
      await react(owner, "fact", ownerless, "{like}"); // no owner: kept
      await react(owner, "meme", othersMeme, "{mindblown}"); // the owner on another's meme: kept
      await heat(owner, "reaction", "fact", fact); // removed
      await heat(owner, "reaction", "meme", meme); // removed
      await heat(owner, "reaction", "overhype", overhype); // removed, though no longer reacted to below
      await heat(owner, "share", "fact", fact); // kept
      await heat(owner, "made", "fact", fact); // kept
      await heat(other, "reaction", "fact", fact); // kept
      await heat(owner, "reaction", "meme", othersMeme); // kept
      // Stored numbers as the old writes left them: stale on purpose.
      await client.query(`UPDATE facts SET reaction_counts = '{"like": 9}', upvotes = 9, heat = 99 WHERE id = $1`, [fact]);

      await client.query("SET CONSTRAINTS ALL IMMEDIATE");
      await client.query(M0230);

      const rows = async () => (await client.query(
        `SELECT user_id, target_type, target_id, reaction_types FROM reactions WHERE target_id IN ($1, $2, $3, $4, $5, $6)
          AND (user_id IS NULL OR user_id LIKE $7) ORDER BY target_type, target_id, user_id NULLS LAST`,
        [fact, ownerless, meme, othersMeme, overhype, comment, `${tag}%`],
      )).rows;
      const remaining = await rows();
      assert.ok(!remaining.some((r) => r.user_id === owner && (
        (r.target_type === "fact" && Number(r.target_id) === fact) || (r.target_type === "meme" && Number(r.target_id) === meme)
        || r.target_type === "overhype" || r.target_type === "comment")), "no self-reaction remains");
      assert.equal(remaining.filter((r) => r.user_id === other).length, 4, "everyone else's reactions stay");
      assert.ok(remaining.some((r) => r.user_id === null && r.target_type === "fact"), "the departed member's stays");
      assert.ok(remaining.some((r) => r.user_id === owner && Number(r.target_id) === ownerless), "an ownerless fact's stays");
      assert.ok(remaining.some((r) => r.user_id === owner && Number(r.target_id) === othersMeme), "the owner's reaction to another's meme stays");

      const events = (await client.query(`SELECT user_id, kind, item_kind, item_id FROM heat_events WHERE fact_id = $1 ORDER BY id`, [fact])).rows;
      assert.deepEqual(
        events.map((e) => `${e.user_id === owner ? "owner" : "other"} ${e.kind} ${e.item_kind}${Number(e.item_id) === othersMeme ? " (another's)" : ""}`),
        ["owner share fact", "owner made fact", "other reaction fact", "owner reaction meme (another's)"],
        "only the owner's reaction events on their own items are removed",
      );

      const f = (await client.query(`SELECT reaction_counts, upvotes, downvotes, heat FROM facts WHERE id = $1`, [fact])).rows[0];
      assert.deepEqual(f.reaction_counts, { love: 1, laugh: 1 }, "the fact is recounted from its remaining rows");
      assert.equal(f.upvotes, 2);
      const expectedHeat = (await client.query(`SELECT sum((CASE kind WHEN 'reaction' THEN 1 WHEN 'share' THEN 3 WHEN 'made' THEN 5 END)
        * power(0.5, extract(epoch from (now() - created_at))::float8 / (90 * 86400.0)))::float8 AS h FROM heat_events WHERE fact_id = $1`, [fact])).rows[0].h;
      assert.ok(Math.abs(Number(f.heat) - Number(expectedHeat)) < 1e-9, `heat is the recompute of the remaining events (${f.heat} vs ${expectedHeat})`);
      for (const [table, id, people] of [["memes", meme, true], ["comments", comment, true], ["user_ai_images", overhype, false]] as const) {
        const r = (await client.query(`SELECT reaction_counts, reaction_total${people ? ", reaction_people" : ""} FROM ${table} WHERE id = $1`, [id])).rows[0];
        assert.deepEqual(r.reaction_counts, { love: 1 }, `${table} recounted`);
        assert.equal(r.reaction_total, 1);
        if (people) assert.equal(r.reaction_people, 1);
      }

      const before = JSON.stringify([await rows(), events, f]);
      await client.query(M0230);
      const after = JSON.stringify([
        await rows(),
        (await client.query(`SELECT user_id, kind, item_kind, item_id FROM heat_events WHERE fact_id = $1 ORDER BY id`, [fact])).rows,
        (await client.query(`SELECT reaction_counts, upvotes, downvotes, heat FROM facts WHERE id = $1`, [fact])).rows[0],
      ]);
      assert.equal(after, before, "a second run changes nothing");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
