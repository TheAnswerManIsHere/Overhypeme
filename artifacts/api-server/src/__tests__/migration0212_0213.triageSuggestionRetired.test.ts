/**
 * Migrations 0212 and 0213 (plan docs/plans/PLAN_REMOVE_TRIAGE_SUGGESTION.md,
 * *Data Model and Migration Impact*; Issue #1607): the review's seven
 * suggestion fields and their two checks are dropped, then every job on the
 * retired `triage_suggestion` queue is deleted. Other review fields, other
 * queues' jobs and cost records are untouched; a re-run changes nothing; and
 * an old producer overlapping the retirement leaves no suggestion job behind.
 *
 * The suggestion columns are put back first with 0206's own statements, so the
 * test starts from the schema the previous release ran on.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "@workspace/db";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../../../..");
const read = (f: string) => readFileSync(path.join(ROOT, "lib/db/migrations", f), "utf8");
const M0206 = read("0206_triage_suggestion.sql");
const M0212 = read("0212_drop_triage_suggestion_columns.sql");
const M0213 = read("0213_drop_triage_suggestion_jobs.sql");
const P = `t0212_${randomUUID().slice(0, 8)}_`;

async function q<T = Record<string, unknown>>(text: string, values: unknown[] = []): Promise<T[]> {
  return (await pool.query(text, values)).rows as T[];
}
/** One migration in its own transaction, as the runner applies each entry. */
async function apply(sqlText: string, client?: PoolClient): Promise<void> {
  const c = client ?? (await pool.connect());
  try {
    await c.query("BEGIN");
    await c.query(sqlText);
    await c.query("COMMIT");
  } catch (err) {
    await c.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    if (!client) c.release();
  }
}
const suggestionCols = async () =>
  (await q<{ column_name: string }>(`SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'pending_reviews' AND column_name LIKE 'ai_suggest%'`)).map((r) => r.column_name);
const suggestionChecks = async () =>
  (await q<{ conname: string }>(`SELECT conname FROM pg_constraint WHERE conname IN ('pending_reviews_ai_suggestion_check', 'pending_reviews_ai_suggestion_status_check')`)).map((r) => r.conname);
const jobsOn = async (queue: string) =>
  (await q<{ n: string }>(`SELECT count(*) AS n FROM async_jobs WHERE queue = $1`, [queue]))[0]!.n;

async function insertReview(text: string, suggestion: { verdict: string; status: string } | null): Promise<number> {
  const [r] = await q<{ id: number }>(
    suggestion
      ? `INSERT INTO pending_reviews (submitted_text, status, workflow_stage, duplicate_outcome, ai_suggestion, ai_suggestion_reason, ai_suggestion_status)
         VALUES ($1, 'pending', 'triage', 'distinct', $2, 'A reason.', $3) RETURNING id`
      : `INSERT INTO pending_reviews (submitted_text, status, workflow_stage, duplicate_outcome) VALUES ($1, 'pending', 'triage', 'distinct') RETURNING id`,
    suggestion ? [text, suggestion.verdict, suggestion.status] : [text],
  );
  return r!.id;
}
const insertJob = (queue: string, status: string, tag: string) =>
  q(`INSERT INTO async_jobs (queue, payload, status) VALUES ($1, $2::jsonb, $3)`, [queue, JSON.stringify({ tag }), status]);

describe("migrations 0212 and 0213: the triage suggestion retired", () => {
  const reviews: number[] = [];

  before(async () => {
    await apply(M0206);
    reviews.push(await insertReview(`${P}with`, { verdict: "duplicate", status: "ok" }));
    reviews.push(await insertReview(`${P}pending`, { verdict: "accept", status: "pending" }));
    reviews.push(await insertReview(`${P}without`, null));
    for (const status of ["pending", "running", "done", "failed"]) await insertJob("triage_suggestion", status, P);
    await insertJob("email", "pending", P);
  });
  after(async () => {
    await q(`DELETE FROM async_jobs WHERE payload->>'tag' = $1`, [P]);
    await q(`DELETE FROM pending_reviews WHERE submitted_text LIKE $1`, [`${P}%`]);
    // Leave the schema as the migrated code expects it.
    await apply(M0212);
    await apply(M0213);
  });

  it("drops the fields and checks, then deletes only the retired queue's jobs, and a re-run changes nothing", async () => {
    await apply(M0212);
    assert.deepEqual(await suggestionCols(), [], "the seven fields are gone");
    assert.deepEqual(await suggestionChecks(), [], "the two checks are gone");
    await apply(M0213);
    assert.equal(await jobsOn("triage_suggestion"), "0", "every suggestion job, whatever its status");
    const email = await q(`SELECT 1 FROM async_jobs WHERE queue = 'email' AND payload->>'tag' = $1`, [P]);
    assert.equal(email.length, 1, "another queue's job is untouched");
    const rows = await q<{ submitted_text: string; status: string; workflow_stage: string; duplicate_outcome: string }>(
      `SELECT submitted_text, status, workflow_stage, duplicate_outcome FROM pending_reviews WHERE id = ANY($1::int[]) ORDER BY id`, [reviews]);
    assert.deepEqual(rows.map((r) => [r.status, r.workflow_stage, r.duplicate_outcome]), [
      ["pending", "triage", "distinct"], ["pending", "triage", "distinct"], ["pending", "triage", "distinct"],
    ], "every other field of every review is unchanged");

    // A re-run of each drops and deletes nothing.
    await apply(M0212);
    await apply(M0213);
    assert.deepEqual(await suggestionCols(), []);
    assert.equal((await q(`SELECT 1 FROM async_jobs WHERE queue = 'email' AND payload->>'tag' = $1`, [P])).length, 1);
  });

  it("leaves no suggestion job behind when an old producer overlaps the retirement", async () => {
    await apply(M0206);
    const id = await insertReview(`${P}overlap`, null);
    // An old release's producer: it writes the suggestion fields and queues its
    // job in one transaction, holding the review's row lock.
    const producer = await pool.connect();
    const migrator = await pool.connect();
    try {
      await producer.query("BEGIN");
      await producer.query(`UPDATE pending_reviews SET ai_suggestion_status = 'pending' WHERE id = $1`, [id]);
      await producer.query(`INSERT INTO async_jobs (queue, payload, status) VALUES ('triage_suggestion', $1::jsonb, 'pending')`, [JSON.stringify({ tag: P })]);
      // The drop waits on the producer's lock; the producer commits first.
      const producerPid = (await producer.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
      const migratorPid = (await migrator.query("SELECT pg_backend_pid() AS pid")).rows[0].pid as number;
      const dropping = apply(M0212, migrator);
      for (let i = 0; ; i++) {
        const [b] = await q<{ blocked: boolean }>(`SELECT $1::int = ANY(pg_blocking_pids($2::int)) AS blocked`, [producerPid, migratorPid]);
        if (b!.blocked) break;
        assert.ok(i < 500, "the drop never waited on the producer's lock");
        await new Promise((r) => setTimeout(r, 10));
      }
      await producer.query("COMMIT");
      await dropping;
      assert.equal(await jobsOn("triage_suggestion"), "1", "the producer's job committed before the drop");

      // A producer of the old release that starts after the drop cannot queue.
      await producer.query("BEGIN");
      await assert.rejects(producer.query(`UPDATE pending_reviews SET ai_suggestion_status = 'pending' WHERE id = $1`, [id]));
      await producer.query("ROLLBACK");

      await apply(M0213, migrator);
      assert.equal(await jobsOn("triage_suggestion"), "0", "no suggestion job survives a completed retirement");
    } finally {
      producer.release();
      migrator.release();
    }
  });
});
