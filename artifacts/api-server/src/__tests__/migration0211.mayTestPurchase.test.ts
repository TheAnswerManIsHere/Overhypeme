/**
 * Migration 0211 (plan docs/plans/PLAN_TEST_PURCHASE_PERMISSION.md, "Data Model
 * and Migration Impact"): users.may_test_purchase is added nullable, with no
 * default and no backfill. A re-run changes nothing and keeps every explicit
 * choice an admin made.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, pool } from "@workspace/db";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../..");
const MIGRATION_SQL = readFileSync(path.join(ROOT, "lib/db/migrations/0211_may_test_purchase.sql"), "utf8");
const P = `t_0211_${randomUUID().slice(0, 8)}_`;

async function runMigration(): Promise<void> {
  const client = await pool.connect();
  try { await client.query(MIGRATION_SQL); } finally { client.release(); }
}

const valueOf = async (id: string) =>
  ((await db.execute(sql`SELECT may_test_purchase AS v FROM users WHERE id = ${id}`)).rows[0] as { v: boolean | null }).v;

describe("migration 0211: users.may_test_purchase", () => {
  const u = { plain: `${P}plain`, admin: `${P}admin`, on: `${P}on`, off: `${P}off` };

  before(async () => {
    for (const id of Object.values(u)) {
      await db.execute(sql`INSERT INTO users (id, email, is_admin) VALUES (${id}, ${`${id}@test.local`}, ${id === u.admin})`);
    }
    await db.execute(sql`UPDATE users SET may_test_purchase = true WHERE id = ${u.on}`);
    await db.execute(sql`UPDATE users SET may_test_purchase = false WHERE id = ${u.off}`);
    await runMigration();
    await runMigration();
  });
  after(async () => {
    await db.execute(sql`DELETE FROM users WHERE id LIKE ${P + "%"}`);
  });

  it("is a nullable boolean with no default", async () => {
    const [col] = (await db.execute(sql`
      SELECT data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_name = 'users' AND column_name = 'may_test_purchase'`)).rows as Array<{ data_type: string; is_nullable: string; column_default: string | null }>;
    assert.deepEqual(col, { data_type: "boolean", is_nullable: "YES", column_default: null });
  });

  it("backfills nothing (admins included) and a re-run keeps explicit choices", async () => {
    assert.equal(await valueOf(u.plain), null);
    assert.equal(await valueOf(u.admin), null, "the admin default is computed at read time, never written");
    assert.equal(await valueOf(u.on), true);
    assert.equal(await valueOf(u.off), false);
  });
});
