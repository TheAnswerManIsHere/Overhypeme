// Every job queue resumes after a stop (plan PLAN_JOB_RESUME.md, Q12: 1, David
// 2026-11-17: "every queue, renders first"). #1129 found the Reading queue,
// added after that work, registered without it, so an interrupted Reading run
// waited about 30 minutes. This test reads every registration in the source,
// so a new queue that forgets the declaration fails here and names its file.
//
// And every queue is registered when the server starts: a handler nothing calls
// at boot leaves its queue unworked, its jobs waiting for good, and the queue
// missing from Queue Health, which lists only what is registered. Each exported
// function under src/ that calls `registerJobHandler` must be called at the top
// level of index.ts, before the worker starts. (The Queue Health browser test
// held a hand-kept list of queues for this, which failed on every branch that
// added one; Issue #1971.)
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const LIB = join(import.meta.dirname, "..", "lib");

// Queues that deliberately do not resume, each with its reason.
const EXCEPTIONS: Record<string, string> = {
  "operationsDrill.ts": "the drill stands in for a wedged job, so it must not be reclaimed fast",
  "moderation/ncmecSubmission.ts": "NCMEC filing keeps the full reclaim interval on purpose (moderation.ncmecWorker.test.ts, July gaps G11 and G15); its retries are hours apart, so the wait costs nothing",
};

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsFiles(path);
    return name.endsWith(".ts") && !name.endsWith(".d.ts") ? [path] : [];
  });
}

/** Each `registerJobHandler(...)` call's text, from the call to its closing `);`. */
function registrations(source: string): string[] {
  const calls: string[] = [];
  let at = source.indexOf("registerJobHandler(");
  while (at !== -1) {
    const lineStart = source.lastIndexOf("\n", at) + 1;
    const line = source.slice(lineStart, at);
    const isDefinitionOrComment = /export function\s*$|^\s*(\*|\/\/)/.test(line);
    const end = source.indexOf(");", at);
    if (!isDefinitionOrComment && end !== -1) calls.push(source.slice(at, end + 2));
    at = source.indexOf("registerJobHandler(", at + 1);
  }
  return calls;
}

describe("every job queue resumes after a stop", () => {
  it("each registerJobHandler call declares a recovery protocol, or is a named exception", () => {
    const missing: string[] = [];
    let seen = 0;
    for (const file of tsFiles(LIB)) {
      const rel = relative(LIB, file);
      for (const call of registrations(readFileSync(file, "utf8"))) {
        seen += 1;
        if (/RESUMES_FROM_CHECKPOINTS|recoveryProtocol\s*:/.test(call)) continue;
        if (EXCEPTIONS[rel]) continue;
        missing.push(`${rel}: ${call.split("\n")[0]}`);
      }
    }
    assert.ok(seen >= 10, `found only ${seen} registrations; the scan is broken`);
    assert.deepEqual(missing, []);
  });
});

const SRC = join(import.meta.dirname, "..");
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
    // The registrations run in every role, the worker in a block for its own.
    const statements = parse(join(SRC, "index.ts")).statements;
    const started = statements.findIndex((s) => ts.isIfStatement(s) && calls(s, "runAsyncJobsWorker"));
    assert.ok(started >= 0, "index.ts starts the worker");
    const boot = statements
      .slice(0, started)
      .filter((s) => ts.isExpressionStatement(s) && ts.isCallExpression(s.expression))
      .map((s) => ((s as ts.ExpressionStatement).expression as ts.CallExpression).expression.getText());
    const missing = found.filter((r) => !r.name || !boot.includes(r.name));
    assert.deepEqual(missing, [], "each is called at the top level of src/index.ts, above runAsyncJobsWorker()");
  });
});
