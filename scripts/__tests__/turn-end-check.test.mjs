import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

import {
  turnEndCheck,
  countSendBacks,
  earlierTurnEnds,
  marker,
  needsTypecheck,
  isCheckable,
  PLAIN_GUARDS,
  TS_GUARDS,
  MAX_SEND_BACKS,
  appendRecord,
} from "../turn-end-check.mjs";

const CLOUD = { CLAUDE_CODE_REMOTE: "true" };
const PLAIN_MSG = "Wrote the hook and opened the PR; its CI is running and wakes me when it finishes.";

// ── fixtures ────────────────────────────────────────────────────────────────

const sh = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function write(root, path, body) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), body);
}

/** A clone whose origin/main holds src/a.ts, src/b.mjs and docs/x.md, on a feature branch. */
function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), "tec-repo-"));
  const up = join(dir, "up");
  mkdirSync(up);
  sh(up, "init", "-q", "-b", "main");
  sh(up, "config", "user.email", "t@example.com");
  sh(up, "config", "user.name", "t");
  write(up, "src/a.ts", "export const a = 1;\n");
  write(up, "src/b.mjs", "export const b = 1;\n");
  write(up, "docs/x.md", "# x\n");
  write(up, ".gitignore", "ignored/\n");
  sh(up, "add", ".");
  sh(up, "commit", "-q", "-m", "base");
  const work = join(dir, "work");
  execFileSync("git", ["clone", "-q", up, work]);
  sh(work, "config", "user.email", "t@example.com");
  sh(work, "config", "user.name", "t");
  sh(work, "checkout", "-q", "-b", "feature");
  return work;
}

function commit(root, msg = "c") {
  sh(root, "add", "-A");
  sh(root, "commit", "-q", "-m", msg);
}

/** The records the harness writes for one send-back, as measured on Claude Code 2.1.353. */
function sendBackRecords(n, extra = "") {
  const text = `[command hook]: ${marker(n, "feature", "abc123")}\n${extra}`;
  return [
    { type: "user", isMeta: true, rowSource: "hook", hookFeedback: { event: "Stop", text_at: 20 }, message: { role: "user", content: `Stop hook feedback:\n${text}` } },
    { type: "system", subtype: "stop_hook_summary", hookCount: 2, hookErrors: [text], preventedContinuation: false },
  ];
}

const endTurn = (id) => ({ type: "assistant", message: { id, stop_reason: "end_turn", content: [{ type: "text", text: "x" }] } });

function transcript(dir, records) {
  const path = join(dir, `t-${Math.random().toString(36).slice(2)}.jsonl`);
  writeFileSync(path, records.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n") + "\n");
  return path;
}

/** A command runner stub: per check name, a result or a function. Records what ran. */
function stubRunner(results = {}) {
  const calls = [];
  const fn = async (cmd, args, opts) => {
    const name = args[0] === "run" ? "typecheck" : args[0].replace(/^scripts\//, "").replace(/\.mjs$/, "");
    calls.push(name);
    const r = results[name];
    if (typeof r === "function") return r(opts);
    return r ?? { code: 0, output: "ok\n" };
  };
  fn.calls = calls;
  return fn;
}

/** One Stop through the check, with a fresh state dir unless one is given. */
async function stop(root, { message = PLAIN_MSG, records = [endTurn("m1")], env = CLOUD, runner = stubRunner(), ts = true, stateDir, input = {}, deadlineMs } = {}) {
  const sd = stateDir ?? mkdtempSync(join(tmpdir(), "tec-state-"));
  const tp = records === null ? join(sd, "missing.jsonl") : transcript(sd, records);
  const result = await turnEndCheck(
    { hook_event_name: "Stop", session_id: "s1", transcript_path: tp, last_assistant_message: message, ...input },
    { env, root, stateDir: sd, runCommand: runner, typescriptResolves: () => ts, fetchMain: false, deadlineMs },
  );
  return { ...result, runner, stateDir: sd };
}

const withCodeChange = () => {
  const root = makeRepo();
  write(root, "src/a.ts", "export const a = 2;\n");
  return root;
};

// ── 1. the gates ────────────────────────────────────────────────────────────

test("outside a cloud session nothing runs and nothing is recorded", async () => {
  const root = withCodeChange();
  for (const env of [{}, { CLAUDE_CODE_REMOTE: "false" }, { CLAUDE_CODE_REMOTE: "1" }]) {
    const r = await stop(root, { env, runner: stubRunner({ "check-tracked-env": { code: 1, output: "bad" } }) });
    assert.equal(r.exitCode, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.record, null);
    assert.deepEqual(r.runner.calls, []);
  }
});

test("a subagent's Stop is never checked", async () => {
  const r = await stop(withCodeChange(), { input: { agent_id: "a1" }, runner: stubRunner({ "check-tracked-env": { code: 1 } }) });
  assert.equal(r.exitCode, 0);
  assert.equal(r.record, null, "nor recorded as a turn of the session");
  assert.deepEqual(r.runner.calls, []);
});

// ── 2. stand-down on every ask shape, through the alert's own decide() ────────

const ASK = "Done the first part.\n\n---\n\n🛑 **NEED YOU** — Q4: pick the price\n\n1. $5\n2. $9\n\nRecommendation: 1.\n\n---";
const OPEN_ASK = "Pushed the fix.\n\nStill waiting on you: Q4, the price, above.";
const DONE = "Merged the last increment.\n\n✅ **PLAN DONE** — the caption editor is built and live";

for (const [name, message] of [
  ["a new ask", ASK],
  ["a repeated ask", ASK],
  ["an open-ask line", OPEN_ASK],
  ["the plan-done line", DONE],
  ["a bulleted ask", "- 🛑 **NEED YOU** — sign in"],
]) {
  test(`a turn ending on ${name} is never sent back`, async () => {
    const r = await stop(withCodeChange(), { message, runner: stubRunner({ "check-tracked-env": { code: 1, output: "bad" } }) });
    assert.equal(r.exitCode, 0);
    assert.match(r.stdout, /stood down: the turn ends on an ask or plan-done/);
    assert.deepEqual(r.runner.calls, []);
  });
}

for (const [name, message] of [
  ["a quoted banner", "The ask shape is `🛑 **NEED YOU** — <ask>`, mid-sentence."],
  ["a fenced banner", "Example:\n\n```\n🛑 **NEED YOU** — Q1: example\n```\n\nNothing waits on you."],
  ["a blockquoted plan-done", "> ✅ **PLAN DONE** — quoted from the docs"],
]) {
  test(`${name} is an ordinary hand-back and is checked`, async () => {
    const r = await stop(withCodeChange(), { message, runner: stubRunner({ "check-tracked-env": { code: 1, output: "bad" } }) });
    assert.equal(r.exitCode, 2);
  });
}

// ── 3. the changed set ───────────────────────────────────────────────────────

test("docs-only work runs nothing", async () => {
  const root = makeRepo();
  write(root, "docs/x.md", "# changed\n");
  write(root, "docs/new.md", "# new\n");
  commit(root);
  write(root, "README.md", "top-level prose\n");
  const r = await stop(root);
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /nothing checkable changed/);
  assert.deepEqual(r.runner.calls, []);
});

test("no change at all runs nothing", async () => {
  const r = await stop(makeRepo());
  assert.match(r.stdout, /nothing checkable changed/);
  assert.deepEqual(r.runner.calls, []);
});

for (const [name, change] of [
  ["committed", (root) => (write(root, "src/b.mjs", "export const b = 2;\n"), commit(root))],
  ["staged", (root) => (write(root, "src/b.mjs", "export const b = 2;\n"), sh(root, "add", "src/b.mjs"))],
  ["unstaged", (root) => write(root, "src/b.mjs", "export const b = 2;\n")],
  ["untracked", (root) => write(root, "src/new.mjs", "export const n = 1;\n")],
  ["deleted", (root) => rmSync(join(root, "src/b.mjs"))],
  ["renamed into docs/", (root) => (sh(root, "mv", "src/b.mjs", "docs/b.mjs"), commit(root))],
]) {
  test(`a ${name} code change is checked`, async () => {
    const root = makeRepo();
    change(root);
    const r = await stop(root);
    assert.equal(r.exitCode, 0);
    assert.match(r.stdout, /passed \(14 checks\)/);
    assert.deepEqual(r.runner.calls.sort(), [...PLAIN_GUARDS, ...TS_GUARDS].sort(), "no typecheck: only .mjs changed");
  });
}

test("an ignored file is not a change", async () => {
  const root = makeRepo();
  write(root, "ignored/thing.ts", "x");
  const r = await stop(root);
  assert.match(r.stdout, /nothing checkable changed/);
});

test("a TypeScript, tsconfig or package.json change adds the type check", async () => {
  for (const path of ["src/a.ts", "web/c.tsx", "lib/tsconfig.json", "tsconfig.base.json", "pkg/package.json"]) {
    const root = makeRepo();
    write(root, path, "{}\n");
    const r = await stop(root);
    assert.ok(r.runner.calls.includes("typecheck"), path);
  }
  assert.equal(needsTypecheck("scripts/x.mjs"), false);
  assert.equal(isCheckable("docs/x.md"), false);
  assert.equal(isCheckable("scripts/x.mjs"), true);
});

test("the changes cannot be read: skipped and said, never sent back", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tec-nogit-"));
  const r = await stop(dir, { runner: stubRunner({ "check-tracked-env": { code: 1 } }) });
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /skipped: could not read the changes/);
});

// ── 4. typescript present or not ─────────────────────────────────────────────

test("without typescript the four TypeScript guards and the type check are skipped, not failed", async () => {
  const r = await stop(withCodeChange(), { ts: false });
  assert.equal(r.exitCode, 0);
  assert.deepEqual(r.runner.calls.sort(), [...PLAIN_GUARDS].sort());
  for (const g of [...TS_GUARDS, "typecheck"]) assert.ok(r.record.skipped.some((s) => s.startsWith(g)), g);
  assert.match(r.stdout, /passed what ran; skipped/);
});

test("with typescript all fourteen guards and the type check run", async () => {
  const r = await stop(withCodeChange(), { ts: true });
  assert.deepEqual(r.runner.calls.sort(), [...PLAIN_GUARDS, ...TS_GUARDS, "typecheck"].sort());
  assert.match(r.stdout, /passed \(15 checks\)/);
});

test("a genuine guard failure beside an unavailable check is sent back", async () => {
  const r = await stop(withCodeChange(), {
    ts: false,
    runner: stubRunner({ "check-no-new-tab": { code: 1, output: "src/x.tsx:3 opens a new tab\n" }, "check-docs-accuracy": { error: "ENOENT" } }),
  });
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, /── check-no-new-tab \(exit 1\)/);
  assert.match(r.stderr, /src\/x\.tsx:3 opens a new tab/);
  assert.match(r.stderr, /Skipped \(not failures\): .*check-docs-accuracy \(could not start: ENOENT\)/);
});

test("a check that cannot start lets the turn end", async () => {
  const r = await stop(withCodeChange(), { runner: stubRunner({ "check-tracked-env": { error: "ENOENT" } }) });
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /skipped check-tracked-env \(could not start: ENOENT\)/);
});

test("the cycle check's missing madge is skipped, not failed", async () => {
  const madge = { code: 1, output: "Done\n[check-cycles] madge invocation failed:\nnpx: command not found: madge\n" };
  const r = await stop(withCodeChange(), { runner: stubRunner({ typecheck: madge }) });
  assert.equal(r.exitCode, 0);
  assert.ok(r.record.skipped.some((s) => /typecheck \(madge/.test(s)));
  const real = await stop(withCodeChange(), { runner: stubRunner({ typecheck: { code: 1, output: "src/a.ts(1,1): error TS2322: no\n[check-cycles] madge invocation failed:\n" } }) });
  assert.equal(real.exitCode, 2, "a type error beside a madge failure is still a failure");
});

// ── 5. the send-back's output ────────────────────────────────────────────────

test("a send-back writes the marker first, the last 40 lines and a nonblank stdout line", async () => {
  const long = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  const r = await stop(withCodeChange(), { runner: stubRunner({ "check-currency-word": { code: 1, output: long } }) });
  assert.equal(r.exitCode, 2);
  const first = r.stderr.split("\n")[0];
  assert.match(first, /^turn-end-check: send-back 1 of 3 \(feature, [0-9a-f]{12}\)$/);
  assert.match(r.stderr, /line 99/);
  assert.match(r.stderr, /line 60\n/);
  assert.doesNotMatch(r.stderr, /line 59\n/);
  assert.match(r.stdout, /\S/);
  assert.equal(r.record.outcome, "sent back (1 of 3)");
  assert.deepEqual(r.record.failed, ["check-currency-word"]);
});

for (const phrase of ["No such file or directory", "can't open file '/x/gone.mjs'"]) {
  test(`a diagnostic containing "${phrase}" is still sent back, with stdout nonblank`, async () => {
    const r = await stop(withCodeChange(), { runner: stubRunner({ "check-docs-accuracy": { code: 1, output: `ENOENT: ${phrase}\n` } }) });
    assert.equal(r.exitCode, 2);
    assert.ok(r.stderr.includes(phrase));
    assert.notEqual(r.stdout.trim(), "");
  });
}

// ── 6. fingerprint ───────────────────────────────────────────────────────────

test("a complete pass is cached; the same code skips; a further code edit runs again", async () => {
  const root = withCodeChange();
  const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
  const first = await stop(root, { stateDir });
  assert.match(first.stdout, /passed/);
  const second = await stop(root, { stateDir });
  assert.match(second.stdout, /unchanged since the last complete pass/);
  assert.deepEqual(second.runner.calls, []);

  write(root, "docs/x.md", "# prose\n");
  commit(root, "prose");
  const third = await stop(root, { stateDir });
  assert.match(third.stdout, /unchanged since the last complete pass/, "a prose-only commit keeps the fingerprint");

  write(root, "src/b.mjs", "export const b = 3;\n");
  const fourth = await stop(root, { stateDir });
  assert.match(fourth.stdout, /passed/);
  assert.ok(fourth.runner.calls.length > 0);
});

test("committing an already-passed change keeps the fingerprint", async () => {
  const root = withCodeChange();
  const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
  await stop(root, { stateDir });
  commit(root);
  assert.match((await stop(root, { stateDir })).stdout, /unchanged since/);
});

test("a failure is never cached", async () => {
  const root = withCodeChange();
  const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
  const bad = { "check-tracked-env": { code: 1, output: "bad" } };
  assert.equal((await stop(root, { stateDir, runner: stubRunner(bad) })).exitCode, 2);
  const again = await stop(root, { stateDir, runner: stubRunner(bad), records: [...sendBackRecords(1), endTurn("m1"), endTurn("m2")] });
  assert.equal(again.exitCode, 2);
  assert.match(again.stderr.split("\n")[0], /send-back 2 of 3/);
});

test("a partial run (anything skipped) is never cached", async () => {
  const root = withCodeChange();
  const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
  await stop(root, { stateDir, ts: false });
  const again = await stop(root, { stateDir, ts: true });
  assert.match(again.stdout, /passed \(15 checks\)/);
});

// ── 7. failures, timeouts and the deadline ───────────────────────────────────

test("a guard failure followed by a type check timeout is sent back", async () => {
  const r = await stop(withCodeChange(), { runner: stubRunner({ "check-provider-seams": { code: 1, output: "seam" }, typecheck: { timedOut: true, output: "" } }) });
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, /typecheck \(timed out\)/);
});

test("the deadline alone never sends back", async () => {
  const runner = stubRunner(Object.fromEntries([...PLAIN_GUARDS, ...TS_GUARDS, "typecheck"].map((g) => [g, { timedOut: true, output: "" }])));
  const r = await stop(withCodeChange(), { runner });
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /skipped/);
});

test("the real runner kills a check at the deadline", async () => {
  const { runCommand } = await import("../turn-end-check.mjs");
  const t0 = Date.now();
  const r = await runCommand(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { cwd: tmpdir(), deadlineAt: Date.now() + 300 });
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 < 5000);
  const missing = await runCommand("definitely-not-a-command-xyz", [], { cwd: tmpdir(), deadlineAt: Date.now() + 5000 });
  assert.ok(missing.error);
  const ok = await runCommand(process.execPath, ["-e", "console.log('hi'); process.exit(3)"], { cwd: tmpdir(), deadlineAt: Date.now() + 5000 });
  assert.equal(ok.code, 3);
  assert.match(ok.output, /hi/);
});

// ── 8. counting send-backs ───────────────────────────────────────────────────

const failing = () => stubRunner({ "check-tracked-env": { code: 1, output: "bad" } });

test("send-backs are counted from the hook's continuation records and stop at three", async () => {
  const root = withCodeChange();
  for (let used = 0; used < MAX_SEND_BACKS; used++) {
    const records = [];
    for (let i = 1; i <= used; i++) records.push(endTurn(`m${i}`), ...sendBackRecords(i));
    records.push(endTurn("now"));
    const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
    writeFileSync(join(stateDir, "s1.json"), JSON.stringify({ v: 1, unknown: false, sendBacks: used }));
    const r = await stop(root, { records, stateDir, runner: failing() });
    assert.equal(r.exitCode, 2, `after ${used}`);
    assert.match(r.stderr.split("\n")[0], new RegExp(`send-back ${used + 1} of 3`));
  }
  const records = [];
  for (let i = 1; i <= 3; i++) records.push(endTurn(`m${i}`), ...sendBackRecords(i));
  records.push(endTurn("now"));
  const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
  writeFileSync(join(stateDir, "s1.json"), JSON.stringify({ v: 1, unknown: false, sendBacks: 3 }));
  const r = await stop(root, { records, stateDir, runner: failing() });
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /stood down: 3 of 3 send-backs used/);
  assert.deepEqual(r.runner.calls, []);
});

test("quoted markers are not counted", async () => {
  const quoted = `[command hook]: ${marker(1, "feature", "abc")}`;
  const records = [
    { type: "assistant", message: { id: "q1", stop_reason: "tool_use", content: [{ type: "text", text: quoted }] } },
    { type: "user", message: { role: "user", content: [{ type: "tool_result", content: quoted }] } },
    { type: "user", message: { role: "user", content: quoted } },
    { type: "user", isMeta: true, rowSource: "hook", hookFeedback: { event: "Stop" }, message: { content: `Stop hook feedback:\n[command hook]: tests failed\n${quoted}` } },
    { type: "system", subtype: "stop_hook_summary", hookErrors: [`[command hook]: tests failed\n${quoted}`] },
  ];
  assert.equal(countSendBacks(records.map((r) => JSON.stringify(r)).join("\n")), 0);
  assert.equal(countSendBacks([...records, ...sendBackRecords(1)].map((r) => JSON.stringify(r)).join("\n")), 1);
});

test("another hook's Stop feedback in the same record still counts once", () => {
  const text = `[command hook]: other hook said no\n[command hook]: ${marker(1, "f", "a")}\n`;
  const recs = [
    { type: "user", isMeta: true, rowSource: "hook", hookFeedback: { event: "Stop" }, message: { content: `Stop hook feedback:\n${text}` } },
    { type: "system", subtype: "stop_hook_summary", hookErrors: ["[command hook]: other hook said no\n", `[command hook]: ${marker(1, "f", "a")}\n`] },
  ];
  assert.equal(countSendBacks(recs.map((r) => JSON.stringify(r)).join("\n")), 1);
});

test("the count is unknown, and the turn ends, when the records cannot be trusted", async () => {
  const cases = {
    "no transcript": null,
    "a corrupt line mid-file": ["{not json", endTurn("now")],
    "feedback without its summary": [sendBackRecords(1)[0], endTurn("now")],
    "a summary without its feedback": [sendBackRecords(1)[1], endTurn("now")],
    "a hook record of another shape": [{ type: "user", isMeta: true, rowSource: "hook", hookFeedback: { event: "Stop" }, message: { content: [{ type: "text", text: "x" }] } }, endTurn("now")],
    "summary errors not a list": [{ type: "system", subtype: "stop_hook_summary", hookErrors: "x" }, endTurn("now")],
  };
  for (const [name, records] of Object.entries(cases)) {
    const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
    writeFileSync(join(stateDir, "s1.json"), JSON.stringify({ v: 1, unknown: false, sendBacks: 0 }));
    const r = await stop(withCodeChange(), { records, stateDir, runner: failing() });
    assert.equal(r.exitCode, 0, name);
    assert.match(r.stdout, /skipped: count unknown/, name);
    assert.deepEqual(r.runner.calls, [], name);
  }
});

test("a trailing half-written line does not make the count unknown", () => {
  const text = [...sendBackRecords(1), endTurn("now")].map((r) => JSON.stringify(r)).join("\n") + '\n{"type":"assi';
  assert.equal(countSendBacks(text), 1);
});

test("a count below this VM's own record of send-backs is unknown, and stays unknown", async () => {
  const root = withCodeChange();
  const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
  writeFileSync(join(stateDir, "s1.json"), JSON.stringify({ v: 1, unknown: false, sendBacks: 2 }));
  const r = await stop(root, { stateDir, records: [endTurn("m1"), ...sendBackRecords(1), endTurn("now")], runner: failing() });
  assert.match(r.stdout, /count unknown/);
  const again = await stop(root, { stateDir, records: [endTurn("m1"), ...sendBackRecords(1), ...sendBackRecords(2), endTurn("now")], runner: failing() });
  assert.match(again.stdout, /count unknown/);
});

test("a new VM never grants a fresh allowance", async () => {
  const root = withCodeChange();
  const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
  // No state on this VM, yet turns already ended in the transcript: the hook ran elsewhere first.
  const records = [endTurn("m1"), endTurn("m2"), endTurn("now")];
  const r = await stop(root, { stateDir, records, runner: failing() });
  assert.equal(r.exitCode, 0);
  assert.match(r.stdout, /count unknown/);
  // It stays unknown for the rest of the session on this VM.
  const later = await stop(root, { stateDir, records: [...records, endTurn("later")], runner: failing() });
  assert.match(later.stdout, /count unknown/);
  // An ask on the new VM still stands down first, and still marks the VM.
  const sd2 = mkdtempSync(join(tmpdir(), "tec-state-"));
  await stop(root, { stateDir: sd2, records, message: ASK });
  assert.equal(JSON.parse(readFileSync(join(sd2, "s1.json"), "utf8")).unknown, true);
});

test("a session's first turn on its first VM gets the full allowance", async () => {
  const r = await stop(withCodeChange(), { records: [endTurn("now")], runner: failing() });
  assert.equal(r.exitCode, 2);
});

test("earlier turn ends count distinct messages, less the one ending now", () => {
  const recs = [endTurn("a"), endTurn("a"), endTurn("b"), endTurn("b")].map((r) => JSON.stringify(r)).join("\n");
  assert.equal(earlierTurnEnds(recs), 1);
  assert.equal(earlierTurnEnds(""), 0);
  assert.equal(earlierTurnEnds(null), null);
});

// ── 9. nothing tracked is touched ────────────────────────────────────────────

test("a passing and a failing run leave tracked files and existing edits untouched", async () => {
  const root = makeRepo();
  write(root, "src/a.ts", "export const a = 9; // edit in progress\n");
  write(root, "src/new.mjs", "untracked\n");
  sh(root, "add", "src/a.ts");
  write(root, "src/b.mjs", "unstaged\n");
  const before = sh(root, "status", "--porcelain=v1", "-uall") + sh(root, "diff") + sh(root, "diff", "--cached");
  await stop(root);
  await stop(root, { runner: failing() });
  const after = sh(root, "status", "--porcelain=v1", "-uall") + sh(root, "diff") + sh(root, "diff", "--cached");
  assert.equal(after, before);
});

// ── 10. trial evidence ───────────────────────────────────────────────────────

test("every run appends one JSONL record per session", async () => {
  const stateDir = mkdtempSync(join(tmpdir(), "tec-state-"));
  const r = await stop(withCodeChange(), { stateDir });
  appendRecord(r.record, stateDir);
  appendRecord(r.record, stateDir);
  const lines = readFileSync(join(stateDir, "s1.runs.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  const rec = JSON.parse(lines[0]);
  assert.equal(rec.branch, "feature");
  assert.match(rec.outcome, /passed/);
  assert.equal(typeof rec.seconds, "number");
  appendRecord(null, stateDir);
  assert.ok(existsSync(join(stateDir, "s1.runs.jsonl")));
});
