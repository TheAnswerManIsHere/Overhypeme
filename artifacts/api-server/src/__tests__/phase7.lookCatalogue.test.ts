/**
 * Launch Phase 7, increment 6 (Issue #1438; plan PLAN_PHASE7_IMAGE_OFFERING.md
 * §6): the look catalogue is David's short list (Issue #888, Q2 → 1) —
 * photoreal plus anime, 3D cartoon, caricature, retro photo and painting, in
 * that order — and nothing else. Migration 0188 writes it from IMAGE_STYLES;
 * these tests hold the database, the code table and the public route to the
 * same list. The public route reads the table as it stands
 * (phase4.videoRemoval.test.ts); the order it serves is the table's sort_order.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pool } from "@workspace/db";
import { IMAGE_STYLES } from "../config/imageStyles";
import { resolveRenderStyle, RENDER_STYLE_COPY_MAX_CHARS } from "../lib/imagePrompt/styleResolution";

const SHORT_LIST = ["none", "anime", "3d-cartoon", "caricature", "retro-photo", "oil-painting"];
const DELETED = [
  "cinematic", "epic", "comic", "cyberpunk", "pixel-art", "propaganda", "pop-art", "watercolor",
  "photorealistic", "graffiti", "sketch", "pulp-fiction", "stained-glass", "claymation", "ukiyo-e", "neon-noir",
];

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = path.resolve(here, "../../../../lib/db/migrations/0188_look_catalogue_short_list.sql");
/** The migration text with drizzle's statement separators removed, ready to execute. */
const MIGRATION_SQL = readFileSync(MIGRATION, "utf8").split("--> statement-breakpoint").join("\n");

describe("the look catalogue is the short list (Issue #888, Q2 → 1)", () => {
  it("the code table lists photoreal and the five looks, in David's order", () => {
    assert.deepEqual(IMAGE_STYLES.map((s) => s.id), SHORT_LIST);
    assert.deepEqual(IMAGE_STYLES.map((s) => s.sortOrder), [1, 2, 3, 4, 5, 6]);
    assert.equal(IMAGE_STYLES.find((s) => s.id === "oil-painting")?.label, "Painting");
    const none = IMAGE_STYLES.find((s) => s.id === "none");
    assert.equal(none?.promptSuffix, "", "`none` applies no style copy");
    assert.equal(none?.promptSuffixReference, "");
    for (const s of IMAGE_STYLES.filter((s) => s.id !== "none")) {
      assert.ok(s.promptSuffix.trim() && s.promptSuffixReference.trim(), `${s.id} has copy on both variants`);
      assert.ok(s.promptSuffix.length <= RENDER_STYLE_COPY_MAX_CHARS, `${s.id} promptSuffix fits`);
      assert.ok(s.promptSuffixReference.length <= RENDER_STYLE_COPY_MAX_CHARS, `${s.id} promptSuffixReference fits`);
      assert.ok(s.description.trim(), `${s.id} has a picker line`);
    }
  });

  it("migration 0188 turns the old catalogue into exactly the code table, and a re-run changes nothing", async () => {
    // Shard databases are built structure-only, so the test seeds the world
    // 0188 meets (two kept looks with their older copy, a deleted look, no
    // retro photo) and applies the migration itself, inside a transaction it
    // rolls back so no other test file sees the catalogue change.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO look_styles (id, label, description, prompt_suffix, prompt_suffix_reference, sort_order, is_active, preview_image_path)
         VALUES ('anime', 'Anime', 'old', 'old copy', 'old copy', 4, true, '/objects/public/kept.jpg'),
                ('oil-painting', 'Oil Painting', 'old', 'old copy', 'old copy', 8, true, NULL),
                ('cinematic', 'Cinematic', 'old', 'old copy', 'old copy', 2, true, NULL)
         ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, prompt_suffix = EXCLUDED.prompt_suffix,
           sort_order = EXCLUDED.sort_order, preview_image_path = EXCLUDED.preview_image_path`,
      );
      const read = async () =>
        (await client.query<{
          id: string; label: string; description: string; sort_order: number; is_active: boolean;
          prompt_suffix: string; prompt_suffix_reference: string; preview_image_path: string | null;
        }>(`SELECT * FROM look_styles WHERE id = ANY($1) ORDER BY sort_order, id`, [[...SHORT_LIST, ...DELETED]])).rows;
      const expected = IMAGE_STYLES.map((s) => ({
        id: s.id, label: s.label, description: s.description, sortOrder: s.sortOrder, isActive: true,
        promptSuffix: s.promptSuffix, promptSuffixReference: s.promptSuffixReference,
      }));
      const shape = (rows: Awaited<ReturnType<typeof read>>) => rows.map((r) => ({
        id: r.id, label: r.label, description: r.description, sortOrder: r.sort_order, isActive: r.is_active,
        promptSuffix: r.prompt_suffix, promptSuffixReference: r.prompt_suffix_reference,
      }));

      await client.query(MIGRATION_SQL);
      const once = await read();
      assert.deepEqual(shape(once), expected, "the short list, in order, with the code's copy; cinematic is gone");
      assert.equal(once.find((r) => r.id === "anime")?.preview_image_path, "/objects/public/kept.jpg", "a sample already set is kept");

      await client.query(MIGRATION_SQL);
      assert.deepEqual(shape(await read()), expected, "a re-run leaves the same catalogue");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("the migration writes the same copy as the code table (no drift between the two sources)", () => {
    const sql = MIGRATION_SQL;
    for (const s of IMAGE_STYLES) {
      for (const text of [s.label, s.description, s.promptSuffix, s.promptSuffixReference]) {
        if (text) assert.ok(sql.includes(`'${text.replace(/'/g, "''")}'`), `0188 carries ${s.id}'s "${text.slice(0, 40)}…"`);
      }
    }
  });

  it("a deleted look is refused, never drawn as no style", async () => {
    for (const id of ["cinematic", "neon-noir"]) {
      const r = await resolveRenderStyle(id, "i2i");
      assert.deepEqual(r, { selection: "invalid", styleId: id, reason: "not_found" });
    }
  });

});
