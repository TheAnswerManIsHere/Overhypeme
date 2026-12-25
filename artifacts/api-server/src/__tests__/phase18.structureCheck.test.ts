/**
 * The post-publish structure check (launch Phase 18, increment 2; plan
 * docs/plans/PLAN_PHASE18_SEED.md, "The post-publish structure check";
 * lib/productionStructureCheck.ts):
 *  - against a database built from the code it reports no difference;
 *  - so does a database restored from a dump, which is what a CHECK constraint
 *    written in a form PostgreSQL prints differently after a restore would fail;
 *  - a trigger disabled or dropped (the child-safety guards are the case the
 *    check exists for) is named, with the audit boundary's state beside it;
 *  - a migration production has not applied is named by its journal tag;
 *  - production is only read, and the scratch reference is dropped.
 *
 * "Production" here is a full restore of a database the runner built: its
 * rows, its ledger and its structure, as a migrated production would have.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { databaseUrl } from "../lib/devRebuild.js";
import { checkProductionStructure, structure } from "../lib/productionStructureCheck.js";
import { pgCommandConnection } from "../lib/pgCommandLine.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const suffix = crypto.randomBytes(3).toString("hex");
const srcName = `p18_struct_src_${suffix}`;
const url = (db: string) => databaseUrl(process.env.DATABASE_URL!, db);

let control: pg.Pool;
let workDir: string;
let fullDump: string;
let creatable = true;
let cases = 0;

function restore(dump: string, target: string): void {
  const conn = pgCommandConnection(target);
  execFileSync("pg_restore", ["--no-owner", "--no-acl", "--exit-on-error", "-d", conn.url, dump], { env: conn.env, stdio: "pipe" });
}

/** A migrated production: the code's build, rows and ledger included. */
async function newProduction(): Promise<string> {
  const name = `p18_struct_prod_${suffix}_${++cases}`;
  await control.query(`CREATE DATABASE "${name}" TEMPLATE "${srcName}"`);
  return name;
}

async function run(db: string, statement: string): Promise<void> {
  const c = new pg.Client({ connectionString: url(db) });
  await c.connect();
  try {
    await c.query(statement);
  } finally {
    await c.end();
  }
}

async function structureOf(db: string): Promise<string[]> {
  const c = new pg.Client({ connectionString: url(db) });
  await c.connect();
  try {
    return (await structure(c)).lines;
  } finally {
    await c.end();
  }
}

const check = (prod: string) =>
  checkProductionStructure({ productionUrl: url(prod), devUrl: url(srcName), migrate: (u) => restore(fullDump, u) });

describe("the post-publish structure check", () => {
  before(async () => {
    control = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "structure-check-test-"));
    try {
      await control.query(`CREATE DATABASE "${srcName}" TEMPLATE template0`);
    } catch {
      creatable = false;
      return;
    }
    // The code's build: the runner and nothing else.
    execFileSync("pnpm", ["--filter", "@workspace/db", "run", "migrate"], { cwd: repoRoot, env: { ...process.env, DATABASE_URL: url(srcName), PGOPTIONS: "" }, stdio: "pipe" });
    const conn = pgCommandConnection(url(srcName));
    fullDump = path.join(workDir, "full.dump");
    execFileSync("pg_dump", ["-Fc", "--no-owner", "--no-acl", "-f", fullDump, conn.url], { env: conn.env, stdio: "pipe" });
  });

  after(async () => {
    if (creatable) {
      const { rows } = await control.query<{ d: string }>("SELECT datname AS d FROM pg_database WHERE datname LIKE $1", [`p18_struct_%${suffix}%`]);
      for (const { d } of rows) await control.query(`DROP DATABASE IF EXISTS "${d}" WITH (FORCE)`);
    }
    await control.end();
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("reports clean against a database built from the code, and leaves no scratch reference behind", async (t) => {
    if (!creatable) return t.skip("CREATE DATABASE is not permitted here; CI runs per-database");
    const prod = await newProduction();
    const report = await check(prod);
    assert.deepEqual(report.structure.onlyInProduction, []);
    assert.deepEqual(report.structure.onlyInReference, []);
    assert.deepEqual(report.ledger.onlyInProduction, []);
    assert.deepEqual(report.ledger.onlyInReference, []);
    assert.equal(report.verdict, "clean");
    assert.ok(report.structure.productionLines > 1000);
    assert.equal(report.auditBoundary.status, "ok");
    if (report.auditBoundary.status === "ok") {
      assert.equal(report.auditBoundary.triggersEnabled, true);
      assert.equal(report.auditBoundary.guardFunctionIntact, true);
    }
    const { rows } = await control.query("SELECT 1 FROM pg_database WHERE datname LIKE 'structure_reference_%'");
    assert.equal(rows.length, 0, "the scratch reference is dropped");
  });

  it("names a disabled child-safety guard trigger, and the boundary reads it as damaged", async (t) => {
    if (!creatable) return t.skip("CREATE DATABASE is not permitted here; CI runs per-database");
    const prod = await newProduction();
    await run(prod, "ALTER TABLE ncmec_safety_audit_log DISABLE TRIGGER ncmec_safety_audit_log_no_mutate");
    const report = await check(prod);
    assert.equal(report.verdict, "different");
    assert.deepEqual(report.structure.onlyInProduction, ["public: trigger-mode ncmec_safety_audit_log.ncmec_safety_audit_log_no_mutate D"]);
    assert.deepEqual(report.structure.onlyInReference, ["public: trigger-mode ncmec_safety_audit_log.ncmec_safety_audit_log_no_mutate A"], "the guard fires ALWAYS in the code's build");
    assert.ok(report.auditBoundary.status === "ok" && report.auditBoundary.triggersEnabled === false);
  });

  it("names a dropped trigger", async (t) => {
    if (!creatable) return t.skip("CREATE DATABASE is not permitted here; CI runs per-database");
    const prod = await newProduction();
    await run(prod, "DROP TRIGGER ncmec_safety_audit_log_no_truncate ON ncmec_safety_audit_log");
    const report = await check(prod);
    assert.equal(report.verdict, "different");
    assert.deepEqual(report.structure.onlyInProduction, []);
    assert.ok(report.structure.onlyInReference.some((l) => l.includes("ncmec_safety_audit_log_no_truncate")), report.structure.onlyInReference.join("\n"));
  });

  it("names a migration production has not applied by its journal tag", async (t) => {
    if (!creatable) return t.skip("CREATE DATABASE is not permitted here; CI runs per-database");
    const prod = await newProduction();
    await run(prod, "DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations)");
    const report = await check(prod);
    assert.equal(report.verdict, "different");
    const journal = JSON.parse(fs.readFileSync(path.join(repoRoot, "lib/db/migrations/meta/_journal.json"), "utf8")) as { entries: Array<{ tag: string }> };
    assert.deepEqual(report.ledger.onlyInReference, [journal.entries.at(-1)!.tag]);
    assert.deepEqual(report.ledger.onlyInProduction, []);
  });

  it("only reads production: its structure is the same after the check", async (t) => {
    if (!creatable) return t.skip("CREATE DATABASE is not permitted here; CI runs per-database");
    const prod = await newProduction();
    await run(prod, "ALTER TABLE ncmec_safety_audit_log DISABLE TRIGGER ncmec_safety_audit_log_no_mutate");
    const before = await structureOf(prod);
    await check(prod);
    assert.deepEqual(await structureOf(prod), before);
  });
});
