/**
 * @purpose T8 and 0121, NSFW readiness with nothing shipped (launch Phase 5, intent item 9, S13): no code reads the withdrawn NSFW opt-in, every classifier call is told false whatever the column holds, and migration 0121 gives content an `audience` ('general' by default, 'adult' the only other value), accounts a dormant `adult_verified_at`, and the grid a `beta_overlay` feature off for every tier, idempotently.
 * @subsystem accounts-auth
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

import { getAllTierFeatureMatrix, GRID_TIERS } from "../lib/featureAccess.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATION = path.resolve(here, "../../../../lib/db/migrations/0121_nsfw_readiness.sql");

describe("the NSFW opt-in is withdrawn (T8)", () => {
  it("every classifier call is told false, whatever an account's old column holds", () => {
    // Every caller (the upload; the legacy meme generator's call went with it,
    // compiler review, Phase 2) passes a literal false; no code outside the
    // classifier module reads the column any more.
    const src = path.resolve(here, "..");
    const files = fs.readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts") && !f.startsWith("__tests__") && !f.includes("moderation/nsfwClassifier") && !f.includes("testing/legacyFixture"));
    const calls: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(path.join(src, f), "utf8");
      for (const m of text.matchAll(/classifyAndDecide\([^)]*\)/g)) calls.push(`${f}: ${m[0]}`);
      for (const line of text.split("\n")) {
        if (/nsfwModeEnabled/.test(line) && !/nsfwModeEnabled: false/.test(line) && !/^\s*\/\//.test(line)) {
          assert.fail(`${f} still reads the withdrawn opt-in: ${line.trim()}`);
        }
      }
    }
    assert.ok(calls.length >= 1, `the upload caller is found:\n${calls.join("\n")}`);
    for (const c of calls) assert.match(c, /\{ nsfwModeEnabled: false \}\)$/, c);
  });
});

describe("0121: audience, adult verification and the beta overlay, all dormant", () => {
  it("content defaults to the general audience, and only general or adult is accepted", async () => {
    for (const table of ["facts", "memes", "user_ai_images"]) {
      const { rows } = await db.execute<{ column_default: string; is_nullable: string }>(sql`
        SELECT column_default, is_nullable FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${table} AND column_name = 'audience'`);
      assert.equal(rows.length, 1, `${table}.audience exists`);
      assert.match(String(rows[0]!.column_default), /'general'/, `${table}.audience defaults to general`);
      assert.equal(rows[0]!.is_nullable, "NO");
      const { rows: checks } = await db.execute<{ def: string }>(sql`
        SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conname = ${`${table}_audience_check`} AND conrelid = ${table}::regclass`);
      assert.equal(checks.length, 1, `${table} carries its audience check`);
      assert.match(checks[0]!.def, /general/);
      assert.match(checks[0]!.def, /adult/);
    }
    const { rows } = await db.execute<{ data_type: string }>(sql`
      SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'adult_verified_at'`);
    assert.equal(rows[0]?.data_type, "timestamp with time zone");
  });

  it("the beta overlay rows are off for every tier, and the grid in code grants it to nobody", async () => {
    // 0222 (launch Phase 13, increment 6) retired the stored grid, so a re-run
    // of 0121 on this database writes its dormant rows again; nothing reads the
    // stored grid or its revision any more, so only the rows' values matter.
    await db.execute(sql.raw(fs.readFileSync(MIGRATION, "utf8")));

    // The rows 0121 writes are off for every tier; since launch Phase 13,
    // increment 6 the grid is in code, which does not name beta_overlay, so
    // nobody gets it until a beta ships and adds it there.
    const stored = await db.execute<{ tier: string; enabled: boolean }>(sql`SELECT tier, enabled FROM tier_feature_permissions WHERE feature_key = 'beta_overlay'`);
    assert.deepEqual(stored.rows.map((r) => r.tier).sort(), [...GRID_TIERS].sort());
    assert.ok(stored.rows.every((r) => r.enabled === false), "off for every tier");
    const { permissions } = await getAllTierFeatureMatrix();
    assert.equal(permissions.filter((p) => p.featureKey === "beta_overlay").length, 0, "the grid in code grants it to nobody");
    await db.execute(sql`DELETE FROM tier_feature_permissions WHERE feature_key = 'beta_overlay'`);
  });
});
