/**
 * @purpose A guard (Issue #1971): no server test file puts a before, beforeEach, after or afterEach outside a describe. The sharded runner puts every file of a shard in one process (`--test-isolation=none`), so a hook at file level runs for every test of every file in it: one file's stubs and storage settings failed five of another's tests, and only when the two shared a shard.
 * @subsystem tooling
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const HOOKS = new Set(["before", "beforeEach", "after", "afterEach"]);

/** The lines of hooks that no describe encloses. A hook inside any function is that function's caller's concern. */
export function fileLevelHooks(source: string): number[] {
  const file = ts.createSourceFile("t.ts", source, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && HOOKS.has(node.expression.text)) {
      lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return testFiles(full);
    return name.endsWith(".test.ts") ? [full] : [];
  });
}

describe("a test file's hooks stay inside it", () => {
  it("recognises a hook at file level, and leaves one inside a describe alone", () => {
    assert.deepEqual(fileLevelHooks(`before(setUp);\ndescribe("x", () => { it("y", () => {}); });\nafterEach(() => {});`), [1, 3]);
    assert.deepEqual(fileLevelHooks(`for (const k of ["A"]) {\n  beforeEach(() => {});\n}`), [2]);
    assert.deepEqual(fileLevelHooks(`describe("x", () => {\nbefore(setUp);\ndescribe("y", () => { afterEach(() => {}); });\n});`), []);
  });

  it("holds for every server test file", () => {
    const files = testFiles(DIR);
    assert.ok(files.length > 100, `only ${files.length} test files were read`);
    const offenders = files.flatMap((f) => fileLevelHooks(readFileSync(f, "utf8")).map((line) => `${path.relative(DIR, f)}:${line}`));
    assert.deepEqual(offenders, [], "wrap the file's tests and hooks in one describe: a shard runs its files in one process, so these run for every test in it");
  });
});
