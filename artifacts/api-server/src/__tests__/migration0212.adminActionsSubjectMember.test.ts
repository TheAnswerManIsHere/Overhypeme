/**
 * @purpose Migration 0212 (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, "History recording"): admin_actions gains a nullable subject_member_id referencing users with ON DELETE SET NULL, and an index on (subject_member_id, created_at). A re-run changes nothing and keeps every existing row as it was.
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
const MIGRATION_SQL = readFileSync(path.join(ROOT, "lib/db/migrations/0212_admin_actions_subject_member.sql"), "utf8");
const P = `t-0212-${randomUUID().slice(0, 8)}-`;

async function runMigration(): Promise<void> {
  const client = await pool.connect();
  try { await client.query(MIGRATION_SQL); } finally { client.release(); }
}

describe("migration 0212: admin_actions.subject_member_id", () => {
  let rowId: number;

  before(async () => {
    await db.execute(sql`INSERT INTO users (id, email) VALUES (${`${P}m`}, ${`${P}m@test.local`})`);
    const res = await db.execute(sql`INSERT INTO admin_actions (action, detail, subject_member_id) VALUES ('member_edit', '{"k":1}'::jsonb, ${`${P}m`}) RETURNING id`);
    rowId = (res.rows[0] as { id: number }).id;
    await runMigration();
    await runMigration();
  });
  after(async () => {
    await db.execute(sql`DELETE FROM admin_actions WHERE id = ${rowId}`);
    await db.execute(sql`DELETE FROM users WHERE id LIKE ${P + "%"}`);
  });

  it("is a nullable varchar with its index, and a re-run keeps existing rows", async () => {
    const [col] = (await db.execute(sql`
      SELECT data_type, is_nullable FROM information_schema.columns
      WHERE table_name = 'admin_actions' AND column_name = 'subject_member_id' AND table_schema = current_schema()`)).rows as Array<{ data_type: string; is_nullable: string }>;
    assert.deepEqual(col, { data_type: "character varying", is_nullable: "YES" });
    const idx = (await db.execute(sql`SELECT indexdef FROM pg_indexes WHERE indexname = 'admin_actions_subject_member_idx' AND schemaname = current_schema()`)).rows as Array<{ indexdef: string }>;
    assert.equal(idx.length, 1);
    assert.match(idx[0]!.indexdef, /\(subject_member_id, created_at\)/);
    const [row] = (await db.execute(sql`SELECT subject_member_id, detail FROM admin_actions WHERE id = ${rowId}`)).rows as Array<{ subject_member_id: string; detail: unknown }>;
    assert.deepEqual(row, { subject_member_id: `${P}m`, detail: { k: 1 } });
  });

  it("removing the member clears the subject and keeps the row", async () => {
    await db.execute(sql`DELETE FROM users WHERE id = ${`${P}m`}`);
    const [row] = (await db.execute(sql`SELECT subject_member_id FROM admin_actions WHERE id = ${rowId}`)).rows as Array<{ subject_member_id: string | null }>;
    assert.equal(row?.subject_member_id, null);
  });
});
