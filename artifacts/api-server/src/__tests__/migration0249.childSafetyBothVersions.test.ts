/**
 * @purpose Migration 0249 (Issue #2029): applied again over a schema that has it, it changes no row and leaves the same objects; the installed audit CHECK admits exactly the actions the code can write; a case's list is allowed on a member's report alone.
 * @subsystem legal-safety
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { NCMEC_AUDIT_ACTIONS } from "@workspace/db/schema";

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../lib/db/migrations/0249_child_safety_both_versions.sql");
const STATEMENTS = fs.readFileSync(FILE, "utf8").split("--> statement-breakpoint");

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
class Undo extends Error {}
/** Runs `fn` and undoes everything it did. */
async function undone(fn: (tx: Tx) => Promise<void>): Promise<void> {
  await db.transaction(async (tx) => { await fn(tx); throw new Undo(); }).catch((e: unknown) => { if (!(e instanceof Undo)) throw e; });
}

const checks = async (tx: Tx) => (await tx.execute<{ name: string; def: string }>(sql`
  SELECT conname AS name, pg_get_constraintdef(oid) AS def FROM pg_constraint
   WHERE conname IN ('quarantined_memes_evidence_versions_check', 'ncmec_safety_audit_log_action_check')
     AND conrelid IN (to_regclass('quarantined_memes'), to_regclass('ncmec_safety_audit_log')) ORDER BY conname`)).rows;

describe("migration 0249", () => {
  it("applied twice is applied once: no case changes, and the same constraints stand", async () => {
    await undone(async (tx) => {
      await tx.execute(sql`INSERT INTO quarantined_memes (evidence_object_path, source) VALUES ('/objects/restricted/a.jpg', 'arachnid'), ('/objects/restricted/b.jpg', 'human_report')`);
      const rows = async () => (await tx.execute(sql`SELECT to_jsonb(q) AS r FROM quarantined_memes q ORDER BY id`)).rows;
      const [before, constraints] = [await rows(), await checks(tx)];
      assert.equal(constraints.length, 2);
      for (let run = 0; run < 2; run++) for (const s of STATEMENTS) await tx.execute(sql.raw(s));
      assert.deepEqual(await rows(), before);
      assert.deepEqual(await checks(tx), constraints);
    });
  });

  it("the installed CHECK admits every action the code can write, and no other", async () => {
    await undone(async (tx) => {
      const def = (await checks(tx)).find((c) => c.name === "ncmec_safety_audit_log_action_check")!.def;
      const admitted = [...def.matchAll(/'([a-z_]+)'::/g)].map((m) => m[1]!);
      assert.deepEqual([...new Set(admitted)].sort(), [...NCMEC_AUDIT_ACTIONS].sort());
    });
  });
});
