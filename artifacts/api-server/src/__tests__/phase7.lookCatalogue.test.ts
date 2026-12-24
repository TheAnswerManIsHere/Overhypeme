/**
 * Launch Phase 7, increment 6 (Issue #1438; plan PLAN_PHASE7_IMAGE_OFFERING.md
 * §6): the look catalogue is David's short list (Issue #888, Q2 → 1) —
 * photoreal plus anime, 3D cartoon, caricature, retro photo and painting, in
 * that order — and nothing else. Migration 0188 writes it from IMAGE_STYLES;
 * these tests hold its copy and the code table to the same list. The public route reads the table as it stands
 * (phase4.videoRemoval.test.ts); the order it serves is the table's sort_order.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IMAGE_STYLES } from "../config/imageStyles";
import { resolveRenderStyle, RENDER_STYLE_COPY_MAX_CHARS } from "../lib/imagePrompt/styleResolution";

const SHORT_LIST = ["none", "anime", "3d-cartoon", "caricature", "retro-photo", "oil-painting"];

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = path.resolve(here, "../../../../lib/db/migrations/0188_look_catalogue_short_list.sql");
const MIGRATION_SQL = readFileSync(MIGRATION, "utf8");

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
