/**
 * @purpose T8 and 0121, NSFW readiness with nothing shipped (launch Phase 5, intent item 9, S13): no code reads the withdrawn NSFW opt-in, every classifier call is told false whatever the column holds, content has an `audience` ('general' by default, 'adult' the only other value), accounts have a dormant `adult_verified_at`, and the grid grants the `beta_overlay` feature to nobody.
 * @subsystem accounts-auth
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

import { getAllTierFeatureMatrix } from "../lib/featureAccess.js";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("the NSFW opt-in is withdrawn (T8)", () => {
  it("every classifier call is told false, whatever an account's old column holds", () => {
    // Every caller (the upload; the legacy Overhype generator's call went with it,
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
    for (const table of ["facts", "overhypes", "user_ai_images"]) {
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

  it("the beta overlay is granted to nobody", async () => {
    // The grid is in code since launch Phase 13, increment 6: nobody gets the
    // overlay until a beta ships and adds it there.
    const { permissions } = await getAllTierFeatureMatrix();
    assert.ok(permissions.length > 0);
    assert.deepEqual(permissions.filter((p) => p.featureKey === "beta_overlay"), []);
  });
});
