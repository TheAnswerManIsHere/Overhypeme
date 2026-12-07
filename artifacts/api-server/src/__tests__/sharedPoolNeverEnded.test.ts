/**
 * @purpose A guard (bugfix, Tier A): no test file ends the shared database pool from `@workspace/db`. The sharded runner puts every file of a shard in one process (`--test-isolation=none`), so a top-level `after` that calls `pool.end()` runs before other files' own `after` hooks, which then fail on a closed pool and leave their rows behind for the next file — the shard's result then depends on which files land beside which. A file that needs its own pool makes one (`droppablePool`) and may end that.
 * @subsystem tooling
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "helpers" ? [] : testFiles(full);
    // This file quotes the shape it guards against, as fixtures.
    return name.endsWith(".test.ts") && full !== fileURLToPath(import.meta.url) ? [full] : [];
  });
}

/** Does the file import the shared `pool` binding from `@workspace/db`, and end it? */
export function endsSharedPool(source: string): boolean {
  const imports = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']@workspace\/db["']/g)];
  const local = imports
    .flatMap((m) => m[1]!.split(","))
    .map((s) => s.trim())
    .map((s) => /^pool(?:\s+as\s+(\w+))?$/.exec(s))
    .filter((m): m is RegExpExecArray => m != null)
    .map((m) => m[1] ?? "pool");
  return local.some((name) => new RegExp(`\\b${name}\\.end\\s*\\(`).test(source));
}

describe("no test ends the shared database pool", () => {
  it("recognises the shape it guards against, and leaves a file's own pool alone", () => {
    assert.equal(endsSharedPool(`import { db, pool } from "@workspace/db";\nafter(async () => { await pool.end(); });`), true);
    assert.equal(endsSharedPool(`import { pool as shared } from "@workspace/db";\nawait shared.end();`), true);
    assert.equal(endsSharedPool(`import { db } from "@workspace/db";\nconst pool = droppablePool(url);\nawait pool.end();`), false);
  });

  it("holds for every test file", () => {
    const offenders = testFiles(DIR).filter((f) => endsSharedPool(readFileSync(f, "utf8"))).map((f) => path.relative(DIR, f));
    assert.deepEqual(offenders, []);
  });
});
