/**
 * @purpose A guard (bugfix, Tier A, #2149): the shards together stay inside one Postgres server's connection limit. They run at once against one server, and a non-superuser login (phase15.appRoleRetire connects as one) is refused first when only the reserved slots are left. Two things used it up: each shard's app pool filling to production's 20, and suites that dropped a cached Stripe sync without closing its pool, so each held a connection for ten more seconds.
 * @subsystem tooling
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { pool } from "@workspace/db";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const HOOKS = new Set(["before", "beforeEach", "after", "afterEach"]);

/** Connections kept for everything that is not a shard's app pool: scratch databases, child processes, Stripe syncs, psql. */
const RESERVE = 25;

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return testFiles(full);
    return name.endsWith(".test.ts") ? [full] : [];
  });
}

/** Lines where a set-up or tear-down hook calls invalidateStripeSync(), which forgets the cached sync without closing its pool. */
export function hooksDroppingAnOpenSync(source: string): number[] {
  const file = ts.createSourceFile("t.ts", source, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node, inHook: boolean): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      if (inHook && node.expression.text === "invalidateStripeSync") {
        lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
      }
      if (HOOKS.has(node.expression.text)) inHook = true;
    }
    ts.forEachChild(node, (child) => visit(child, inHook));
  };
  visit(file, false);
  return lines;
}

describe("the test suite's database connections (#2149)", () => {
  it("every shard's app pool, full at once, leaves the reserve free", async () => {
    const { rows } = await pool.query<{ usable: number }>(
      `SELECT current_setting('max_connections')::int - current_setting('superuser_reserved_connections')::int AS usable`,
    );
    // Set by run-tests-sharded.sh; a single-file run is one process.
    const shards = Number(process.env.TEST_SHARD_COUNT ?? 1);
    const demand = shards * pool.options.max;
    assert.ok(
      demand + RESERVE <= rows[0]!.usable,
      `${shards} shard(s) × ${pool.options.max} pooled connections + ${RESERVE} in reserve exceeds the server's ${rows[0]!.usable} usable`,
    );
  });

  it("recognises a hook that drops an open sync, and leaves a test's own toggle alone", () => {
    assert.deepEqual(hooksDroppingAnOpenSync(`afterEach(async () => {\n  invalidateStripeSync();\n  await __endCachedSyncForTests();\n});`), [2]);
    assert.deepEqual(hooksDroppingAnOpenSync(`beforeEach(() => { invalidateStripeSync(); });`), [1]);
    assert.deepEqual(hooksDroppingAnOpenSync(`afterEach(async () => { await __endCachedSyncForTests(); });`), []);
    assert.deepEqual(hooksDroppingAnOpenSync(`it("toggles", async () => { invalidateStripeSync(); });`), []);
  });

  it("no hook drops a Stripe sync without closing it: they call __endCachedSyncForTests()", () => {
    const offenders = testFiles(DIR).flatMap((f) =>
      hooksDroppingAnOpenSync(readFileSync(f, "utf8")).map((line) => `${path.relative(DIR, f)}:${line}`));
    assert.deepEqual(offenders, []);
  });
});
