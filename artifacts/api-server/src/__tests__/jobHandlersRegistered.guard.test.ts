/**
 * @purpose Every job queue the code defines is registered when the server starts: a handler nothing calls at boot leaves its queue unworked, its jobs waiting for good, and the queue missing from Queue Health, which lists only what is registered.
 * @subsystem async-jobs
 *
 * Read from the source, so a new queue needs no line here: each exported
 * function under src/ that calls `registerJobHandler` must be called at the top
 * level of index.ts, before the worker starts. (The Queue Health browser test
 * held a hand-kept list of queues for this, which failed on every branch that
 * added one; Issue #1971.)
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const parse = (file: string) => ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
const calls = (n: ts.Node, name: string): boolean =>
  (ts.isCallExpression(n) && n.expression.getText() === name) || !!ts.forEachChild(n, (c) => calls(c, name) || undefined);

/** Each top-level statement under src/ that registers a queue: the function's name, or null when it is not a named function. */
function registrars(): { file: string; name: string | null }[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.startsWith("__tests__"))
    .flatMap((f) => parse(join(SRC, f)).statements
      .filter((s) => calls(s, "registerJobHandler"))
      .map((s) => ({ file: f, name: ts.isFunctionDeclaration(s) ? s.name?.text ?? null : null })));
}

describe("job queues at startup", () => {
  it("registers every queue the code defines, before the worker starts", () => {
    const found = registrars();
    assert.ok(found.length > 10, `the source scan should find the registering functions, found ${found.length}`);
    const boot = parse(join(SRC, "index.ts")).statements
      .filter((s) => ts.isExpressionStatement(s) && ts.isCallExpression(s.expression))
      .map((s) => ((s as ts.ExpressionStatement).expression as ts.CallExpression).expression.getText());
    const worker = boot.indexOf("runAsyncJobsWorker");
    assert.ok(worker >= 0, "index.ts starts the worker");
    const missing = found.filter((r) => !r.name || !boot.slice(0, worker).includes(r.name));
    assert.deepEqual(missing, [], "each is called at the top level of src/index.ts, above runAsyncJobsWorker()");
  });
});
