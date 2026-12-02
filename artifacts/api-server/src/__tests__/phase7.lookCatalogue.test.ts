/**
 * Launch Phase 7, increment 6 (Issue #1438; plan PLAN_PHASE7_IMAGE_OFFERING.md
 * §6): the look catalogue is David's short list (Issue #888, Q2 → 1) —
 * photoreal plus anime, 3D cartoon, caricature, retro photo and painting, in
 * that order — and nothing else. Migration 0188 writes it from IMAGE_STYLES;
 * these tests hold the database, the code table and the public route to the
 * same list.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { asc } from "drizzle-orm";
import { db, lookStylesTable } from "@workspace/db";
import { createApp } from "../app.js";
import { IMAGE_STYLES } from "../config/imageStyles";
import { resolveRenderStyle, RENDER_STYLE_COPY_MAX_CHARS } from "../lib/imagePrompt/styleResolution";

const SHORT_LIST = ["none", "anime", "3d-cartoon", "caricature", "retro-photo", "oil-painting"];
const DELETED = [
  "cinematic", "epic", "comic", "cyberpunk", "pixel-art", "propaganda", "pop-art", "watercolor",
  "photorealistic", "graffiti", "sketch", "pulp-fiction", "stained-glass", "claymation", "ukiyo-e", "neon-noir",
];

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = path.resolve(here, "../../../../lib/db/migrations/0188_look_catalogue_short_list.sql");

/** The catalogue as the migrations leave it (tests may add their own prefixed rows; those are ignored). */
async function catalogue() {
  const rows = await db.select().from(lookStylesTable).orderBy(asc(lookStylesTable.sortOrder), asc(lookStylesTable.id));
  return rows.filter((r) => SHORT_LIST.includes(r.id) || DELETED.includes(r.id));
}

describe("the look catalogue is the short list (Issue #888, Q2 → 1)", () => {
  it("the code table lists photoreal and the five looks, in David's order", () => {
    assert.deepEqual(IMAGE_STYLES.map((s) => s.id), SHORT_LIST);
    assert.deepEqual(IMAGE_STYLES.map((s) => s.sortOrder), [1, 2, 3, 4, 5, 6]);
    assert.equal(IMAGE_STYLES.find((s) => s.id === "oil-painting")?.label, "Painting");
    for (const s of IMAGE_STYLES.filter((s) => s.id !== "none")) {
      assert.ok(s.promptSuffix.trim() && s.promptSuffixReference.trim(), `${s.id} has copy on both variants`);
      assert.ok(s.promptSuffix.length <= RENDER_STYLE_COPY_MAX_CHARS, `${s.id} promptSuffix fits`);
      assert.ok(s.promptSuffixReference.length <= RENDER_STYLE_COPY_MAX_CHARS, `${s.id} promptSuffixReference fits`);
      assert.ok(s.description.trim(), `${s.id} has a picker line`);
    }
  });

  it("the database holds exactly the code table after the migrations, row for row", async () => {
    const rows = await catalogue();
    assert.deepEqual(
      rows.map((r) => ({
        id: r.id, label: r.label, description: r.description, sortOrder: r.sortOrder, isActive: r.isActive,
        promptSuffix: r.promptSuffix, promptSuffixReference: r.promptSuffixReference,
      })),
      IMAGE_STYLES.map((s) => ({
        id: s.id, label: s.label, description: s.description, sortOrder: s.sortOrder, isActive: true,
        promptSuffix: s.promptSuffix, promptSuffixReference: s.promptSuffixReference,
      })),
    );
  });

  it("the migration writes the same copy as the code table (no drift between the two sources)", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    for (const s of IMAGE_STYLES) {
      for (const text of [s.label, s.description, s.promptSuffix, s.promptSuffixReference]) {
        if (text) assert.ok(sql.includes(`'${text.replace(/'/g, "''")}'`), `0188 carries ${s.id}'s "${text.slice(0, 40)}…"`);
      }
    }
  });

  it("GET /api/look-styles offers the short list in order, without prompt copy", async () => {
    const res = await request(createApp()).get("/api/look-styles");
    assert.equal(res.status, 200);
    const listed = (res.body as Array<Record<string, unknown>>).filter((s) => SHORT_LIST.includes(String(s.id)) || DELETED.includes(String(s.id)));
    assert.deepEqual(listed.map((s) => s.id), SHORT_LIST);
    for (const s of listed) assert.equal("promptSuffix" in s, false);
  });

  it("a deleted look is refused, never drawn as no style", async () => {
    for (const id of ["cinematic", "neon-noir"]) {
      const r = await resolveRenderStyle(id, "i2i");
      assert.deepEqual(r, { selection: "invalid", styleId: id, reason: "not_found" });
    }
  });

  it("every kept look resolves to its own copy, a chosen look and not the photoreal default", async () => {
    for (const s of IMAGE_STYLES.filter((s) => s.id !== "none")) {
      const r = await resolveRenderStyle(s.id, "i2i");
      assert.equal(r.selection, "selected", s.id);
      if (r.selection === "selected") assert.equal(r.prompt, s.promptSuffixReference);
    }
  });
});
