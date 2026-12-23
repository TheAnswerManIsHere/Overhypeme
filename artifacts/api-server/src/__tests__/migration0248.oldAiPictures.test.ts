/**
 * Migration 0248 (plan docs/plans/PLAN_WALK_REMOVALS.md, W24, Data Model and
 * Migration Impact): the old AI pictures go, except the ones a meme or anything
 * else still needs, and the retired CAPTCHA setting goes with them.
 *
 * The row-state matrix, one member owning all of it, so a rule that judged by
 * the member and not by the picture would fail:
 *   - reference and generic pictures nothing names: row, retired upload record
 *     and file (queued) go;
 *   - pictures named by a live, a private, a deleted and a quarantined meme's
 *     recipe path, by a recipe id, and by a meme's image address: kept whole;
 *   - a picture that is also an ordinary upload, a profile photo or someone's
 *     profile picture, or a quarantined meme's evidence: kept whole;
 *   - a picture whose file an Overhype, a kept picture or a recorded render also
 *     has: the row goes, the file is not queued;
 *   - Overhypes, ordinary uploads, and another photo styled from one: untouched;
 *   - a file already waiting in the queue: still one open row;
 *   - a second run: nothing changes.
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
const M0248 = readFileSync(path.resolve(__dirname, "../../../../lib/db/migrations/0248_old_ai_pictures.sql"), "utf8");

describe("migration 0248: the old AI pictures go, except the ones something needs", () => {
  it("deletes by the picture, keeps everything named, queues each file once, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tag = `m0248-${randomUUID().slice(0, 8)}`;
      const owner = `${tag}-owner`;
      const other = `${tag}-other`;
      for (const u of [owner, other]) await client.query(`INSERT INTO users (id, email) VALUES ($1, $2)`, [u, `${u}@example.test`]);
      const one = async (q: string, params: unknown[]) => Number((await client.query<{ id: string }>(q, params)).rows[0]!.id);
      const fact = await one(`INSERT INTO facts (text, is_active) VALUES ($1, false) RETURNING id`, [tag]);
      const at = (name: string) => `/objects/ai-backgrounds/ff/${tag}-${name}.png`;
      const picture = (name: string, type: string, file = at(name)) => one(
        `INSERT INTO user_ai_images (user_id, fact_id, gender, storage_path, image_type) VALUES ($1, $2, 'neutral', $3, $4) RETURNING id`, [owner, fact, file, type]);
      const upload = (file: string, extra: { transform?: string; source?: string; profile?: boolean } = {}) => client.query(
        `INSERT INTO upload_image_metadata (object_path, width, height, file_size_bytes, user_id, transform, source_object_path, is_profile) VALUES ($1, 1, 1, 1, $2, $3, $4, $5)`,
        [file, owner, extra.transform ?? null, extra.source ?? null, extra.profile ?? false]);
      const meme = (source: unknown, extra: { deleted?: boolean; status?: string; isPublic?: boolean; url?: string; by?: string } = {}) => one(
        `INSERT INTO memes (fact_id, template_id, rendered_fact_text, created_by_id, permalink_slug, image_url, is_public, image_source, deleted_at, status)
         VALUES ($1, 'photo_upload', 't', $2, $3, $4, $5, $6, CASE WHEN $7 THEN now() END, $8) RETURNING id`,
        [fact, extra.by ?? owner, randomUUID().replace(/-/g, "").slice(0, 10), extra.url ?? "/x", extra.isPublic ?? true, source ? JSON.stringify(source) : null, extra.deleted ?? false, extra.status ?? "live"]);
      const from = (name: string) => ({ type: "upload", uploadKey: at(name) });

      // Go.
      await picture("plain-ref", "reference");
      await upload("/objects/uploads/" + tag + ".jpg");
      await upload(at("plain-ref"), { transform: "pulid", source: "/objects/uploads/" + tag + ".jpg" });
      await picture("plain-gen", "generic");
      await picture("queued", "generic");
      await client.query(`INSERT INTO stored_file_deletions (path, reason) VALUES ($1, 'render_delete')`, [at("queued")]);

      // Kept by a meme.
      for (const name of ["live", "private", "deleted", "quarantined", "someone-elses"]) await picture(name, "reference");
      await upload(at("live"), { transform: "pulid" });
      await meme(from("live"));
      await meme(from("private"), { isPublic: false });
      await meme(from("deleted"), { deleted: true });
      await meme(from("quarantined"), { status: "quarantined" });
      await meme(from("someone-elses"), { by: other });
      const byId = await picture("by-id", "generic");
      await meme({ type: "ai_picture", aiImageId: byId });
      await picture("still", "generic");
      await meme({ type: "video", still: { path: at("still") } }, { deleted: true });
      await picture("address", "generic");
      await meme(null, { url: `/api/storage${at("address")}` });

      // Kept by something else.
      await picture("ordinary", "reference");
      await upload(at("ordinary"));
      await picture("profile-photo", "reference");
      await upload(at("profile-photo"), { transform: "pulid", profile: true });
      await picture("face", "generic");
      await client.query(`UPDATE users SET profile_image_url = $2 WHERE id = $1`, [other, `/api/storage${at("face")}`]);

      // The row goes; the file stays, for the row that still has it.
      await picture("shared-overhype", "reference");
      const overhype = await picture("shared-overhype", "member_picture");
      await picture("live", "generic", at("live")); // a second row of a kept file is itself named, so kept
      await picture("render", "generic");
      await client.query(
        `INSERT INTO image_prompt_attempts (fact_id, generation_mode, subject_render_mode, target_engine, source_image_analysis, identity_policy, render_controls, fact_enrichment_snapshot, archetype_strategy_version, generated_image_object_path)
         VALUES ($1, 't2i', 't2i_fallback', 'nano-banana-2', '{}', '{}', '{}', '{}', '1', $2)`, [fact, at("render")]);

      const state = async () => ({
        pictures: (await client.query<{ p: string }>(`SELECT storage_path || ' ' || image_type AS p FROM user_ai_images WHERE user_id = $1 ORDER BY 1`, [owner])).rows.map((r) => r.p.replace(`/objects/ai-backgrounds/ff/${tag}-`, "").replace(".png", "")),
        uploads: (await client.query<{ p: string }>(`SELECT object_path AS p FROM upload_image_metadata WHERE user_id = $1 ORDER BY 1`, [owner])).rows.map((r) => r.p),
        queued: (await client.query<{ p: string }>(`SELECT path AS p FROM stored_file_deletions WHERE path LIKE $1 AND done_at IS NULL ORDER BY 1`, [`%${tag}%`])).rows.map((r) => r.p),
        memes: Number((await client.query<{ n: string }>(`SELECT count(*) AS n FROM memes WHERE fact_id = $1`, [fact])).rows[0]!.n),
      });
      const memesBefore = (await state()).memes;

      await client.query(M0248);
      const after = await state();
      assert.deepEqual(after.pictures, [
        "address generic", "by-id generic", "deleted reference", "face generic", "live generic", "live reference", "ordinary reference", "private reference",
        "profile-photo reference", "quarantined reference", "shared-overhype member_picture", "someone-elses reference", "still generic",
      ]);
      assert.deepEqual(after.uploads, [at("live"), at("ordinary"), at("profile-photo"), `/objects/uploads/${tag}.jpg`], "only the unneeded picture's retired record went");
      assert.deepEqual(after.queued, [at("plain-gen"), at("plain-ref"), at("queued")], "each unneeded file once; none a remaining row has");
      assert.equal(after.memes, memesBefore, "no meme is touched");
      assert.ok(overhype);
      assert.equal((await client.query(`SELECT 1 FROM feature_flags WHERE key = 'comment_captcha_bypass'`)).rowCount, 0);
      assert.equal((await client.query(`SELECT 1 FROM tier_feature_permissions WHERE feature_key = 'comment_captcha_bypass'`)).rowCount, 0);

      await client.query(M0248);
      assert.deepEqual(await state(), after, "a second run changes nothing");
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  });
});
