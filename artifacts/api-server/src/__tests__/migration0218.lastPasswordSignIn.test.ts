/**
 * @purpose Migration 0218 (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 3): users gains a nullable last_password_sign_in_at that existing rows read as null ("not recorded"), and both email-choice tables' source CHECK accept `admin` while still refusing an unknown source. Run twice, it changes nothing and keeps every existing row as it was.
 * @subsystem accounts-auth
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
const MIGRATION_SQL = readFileSync(path.join(ROOT, "lib/db/migrations/0218_last_password_sign_in_and_admin_choice_source.sql"), "utf8");
const P = `t-0218-${randomUUID().slice(0, 8)}-`;
const M = `${P}m`;

/** The CHECK a refused write broke: the driver's error rides on the ORM's as its cause. */
const broke = (name: string) => (err: unknown) => (err as { cause?: { constraint?: string } }).cause?.constraint === name;

async function runMigration(): Promise<void> {
  const client = await pool.connect();
  try { await client.query(MIGRATION_SQL); } finally { client.release(); }
}

describe("migration 0218: last password sign-in and the admin choice source", () => {
  before(async () => {
    await db.execute(sql`INSERT INTO users (id, email) VALUES (${M}, ${`${M}@test.local`})`);
    await db.execute(sql`INSERT INTO email_list_choices (user_id, topic, subscribed, source) VALUES (${M}, 'fact_of_the_day', true, 'signup')`);
    await db.execute(sql`INSERT INTO email_list_choice_history (user_id, topic, subscribed, source) VALUES (${M}, 'fact_of_the_day', true, 'profile')`);
    await runMigration();
    await runMigration();
  });
  after(async () => {
    await db.execute(sql`DELETE FROM users WHERE id LIKE ${P + "%"}`);
  });

  it("adds a nullable timestamptz, and an existing member reads as not recorded", async () => {
    const [col] = (await db.execute(sql`
      SELECT data_type, is_nullable FROM information_schema.columns
      WHERE table_name = 'users' AND column_name = 'last_password_sign_in_at' AND table_schema = current_schema()`)).rows as Array<{ data_type: string; is_nullable: string }>;
    assert.deepEqual(col, { data_type: "timestamp with time zone", is_nullable: "YES" });
    const [row] = (await db.execute(sql`SELECT last_password_sign_in_at FROM users WHERE id = ${M}`)).rows as Array<{ last_password_sign_in_at: Date | null }>;
    assert.equal(row?.last_password_sign_in_at, null);
  });

  it("keeps existing choice rows, accepts `admin` in both tables, and still refuses an unknown source", async () => {
    const kept = (await db.execute(sql`SELECT source FROM email_list_choices WHERE user_id = ${M}`)).rows as Array<{ source: string }>;
    assert.deepEqual(kept, [{ source: "signup" }]);
    await db.execute(sql`UPDATE email_list_choices SET subscribed = false, source = 'admin' WHERE user_id = ${M}`);
    await db.execute(sql`INSERT INTO email_list_choice_history (user_id, topic, subscribed, source) VALUES (${M}, 'fact_of_the_day', false, 'admin')`);
    await assert.rejects(db.execute(sql`INSERT INTO email_list_choice_history (user_id, topic, subscribed, source) VALUES (${M}, 'product_news', false, 'nonsense')`), broke("email_list_choice_history_source_check"));
    await assert.rejects(db.execute(sql`UPDATE email_list_choices SET source = 'nonsense' WHERE user_id = ${M}`), broke("email_list_choices_source_check"));
  });
});
