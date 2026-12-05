/**
 * @purpose Migration 0218 (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4): content_restrictions accepts the `same_photo` cause and still refuses an unknown one, keeping every existing restriction; the two new tables hold at most one unlifted account restriction per account and one refusal per file and report; the account restriction dies with the account and a refusal with its report. A re-run changes nothing.
 * @subsystem legal-safety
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
const MIGRATION_SQL = readFileSync(path.join(ROOT, "lib/db/migrations/0218_someone_else_reports.sql"), "utf8");
const P = `t-0218-${randomUUID().slice(0, 8)}-`;
const SHA = randomUUID().replace(/-/g, "").padEnd(64, "a");

async function runMigration(): Promise<void> {
  const client = await pool.connect();
  try { await client.query(MIGRATION_SQL); } finally { client.release(); }
}

describe("migration 0218: Someone Else report consequences", () => {
  let existing = 0;
  let reportId = 0;

  before(async () => {
    await db.execute(sql`INSERT INTO users (id, email) VALUES (${`${P}m`}, ${`${P}m@test.local`})`);
    const r = await db.execute(sql`INSERT INTO content_reports (target_kind, target_key, category, intake) VALUES ('overhype', ${`${P}1`}, 'about_me', 'legal') RETURNING id`);
    reportId = (r.rows[0] as { id: number }).id;
    const x = await db.execute(sql`INSERT INTO content_restrictions (target_kind, target_key, cause, report_id) VALUES ('overhype', ${`${P}1`}, 'known_copy', ${reportId}) RETURNING id`);
    existing = (x.rows[0] as { id: number }).id;
    await runMigration();
    await runMigration();
  });
  after(async () => {
    await db.execute(sql`DELETE FROM content_restrictions WHERE target_key LIKE ${P + "%"}`);
    await db.execute(sql`DELETE FROM someone_else_refused_photos WHERE sha256 = ${SHA}`);
    await db.execute(sql`DELETE FROM content_reports WHERE id = ${reportId}`);
    await db.execute(sql`DELETE FROM users WHERE id LIKE ${P + "%"}`);
  });

  it("accepts same_photo, still refuses an unknown cause, and keeps existing restrictions", async () => {
    await db.execute(sql`INSERT INTO content_restrictions (target_kind, target_key, cause) VALUES ('meme', ${`${P}2`}, 'same_photo')`);
    await assert.rejects(db.execute(sql`INSERT INTO content_restrictions (target_kind, target_key, cause) VALUES ('meme', ${`${P}3`}, 'whatever')`));
    const [row] = (await db.execute(sql`SELECT cause FROM content_restrictions WHERE id = ${existing}`)).rows as Array<{ cause: string }>;
    assert.equal(row?.cause, "known_copy");
  });

  it("holds one unlifted account restriction per account, and it goes with the account", async () => {
    await db.execute(sql`INSERT INTO someone_else_account_restrictions (user_id, report_id) VALUES (${`${P}m`}, ${reportId})`);
    await assert.rejects(db.execute(sql`INSERT INTO someone_else_account_restrictions (user_id) VALUES (${`${P}m`})`), "a second unlifted row");
    await db.execute(sql`UPDATE someone_else_account_restrictions SET lifted_at = now() WHERE user_id = ${`${P}m`}`);
    await db.execute(sql`INSERT INTO someone_else_account_restrictions (user_id) VALUES (${`${P}m`})`);
    await db.execute(sql`DELETE FROM users WHERE id = ${`${P}m`}`);
    const rows = (await db.execute(sql`SELECT id FROM someone_else_account_restrictions WHERE user_id = ${`${P}m`}`)).rows;
    assert.equal(rows.length, 0);
  });

  it("keeps one refusal per file and report, and a report's refusal goes with the report", async () => {
    await db.execute(sql`INSERT INTO someone_else_refused_photos (sha256, report_id) VALUES (${SHA}, ${reportId})`);
    await assert.rejects(db.execute(sql`INSERT INTO someone_else_refused_photos (sha256, report_id) VALUES (${SHA}, ${reportId})`));
    await db.execute(sql`DELETE FROM content_restrictions WHERE report_id = ${reportId}`);
    await db.execute(sql`DELETE FROM content_reports WHERE id = ${reportId}`);
    const rows = (await db.execute(sql`SELECT 1 FROM someone_else_refused_photos WHERE sha256 = ${SHA}`)).rows;
    assert.equal(rows.length, 0);
  });
});
