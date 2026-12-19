#!/usr/bin/env node
/**
 * turn-end-check — a cloud session whose turn ends with code changes that
 * fail Build's fast checks is sent back to fix them, at most three times per
 * session (KITT #370, change 5; plan docs/plans/PLAN_TURN_END_CHECK.md).
 *
 * WHY: Build's median run is about 13 minutes. A session hands back, or goes
 * to wait on GitHub, before then, so a type error or a rule-check failure is
 * found a full CI cycle late. The type check and the rule checks Build runs
 * take well under two minutes locally. This hook runs them at turn end. CI
 * stays the merge gate: this check gates nothing and only gives the session
 * an earlier chance to fix the change.
 *
 * THE ORDER, each step letting the turn end unless it says otherwise:
 *   1. Cloud sessions only (`CLAUDE_CODE_REMOTE=true`), and never a
 *      subagent's event (`agent_id`).
 *   2. Only a hand-back that waits on nothing: the alert hook's own pure
 *      `decide()` must return `{ clear: true }`. A 🛑 ask, an open-ask line
 *      and the plan-done line are never sent back. Nothing here reads the
 *      banner shapes a second time, and `alertFor()` (which writes the alert's
 *      dedup state) is never called.
 *   3. At most three send-backs per session, counted from this hook's own
 *      continuation records in the transcript (see `countSendBacks`). If the
 *      count cannot be established, the turn ends ("count unknown"). A new VM
 *      never grants a fresh allowance (see `sessionState`).
 *   4. The changed set: every path differing between the merge base with
 *      origin/main and the working tree (committed, staged, unstaged,
 *      untracked-not-ignored, deletions, both sides of a rename).
 *   5. Nothing checkable changed (Build's own inert list,
 *      `classify-ci-paths.mjs`'s `isInertPath`) → the turn ends at no cost.
 *   6. The checkable state's fingerprint matches the last complete pass →
 *      the turn ends without running anything.
 *   7. The checks: the ten dependency-free guards always; the four that
 *      import `typescript`, and `pnpm run typecheck` when a TypeScript, a
 *      tsconfig or a package.json file changed, only when `typescript`
 *      resolves. Whatever cannot run is skipped and named. The hook never
 *      installs anything.
 *   8. Any completed check failed → exit 2: the marker on stderr's FIRST line
 *      (the transcript prefixes only that line, which is what the count
 *      reads), then each failure's last 40 lines, and a nonblank stdout
 *      line. Claude Code takes a Stop hook with blank stdout and a stderr
 *      containing "No such file" or "can't open" for a missing script and
 *      ends the turn; a diagnostic can carry those phrases, and the stdout
 *      line keeps the send-back working. A failure found before the deadline
 *      is still sent back when a later check times out. The deadline alone
 *      never sends back. Only a complete pass, with nothing skipped, is
 *      cached.
 *
 * TRIAL EVIDENCE: every send-back's marker names the branch and HEAD sha, so
 * it can be matched to the next commit and that branch's CI. Every run,
 * passing ones included, appends one JSONL record (outcome, checks run,
 * failed and skipped, seconds) to `<os tmp>/turn-end-check/<session>.runs.jsonl`.
 * The harness does not keep a successful hook's stderr, so that file is the
 * cost evidence.
 *
 * It writes nothing tracked, commits nothing and pushes nothing. `tsc --build`
 * writes its ordinary ignored outputs.
 */

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve, basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { decide } from "./needs-you-alert.mjs";
import { isInertPath } from "./classify-ci-paths.mjs";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const MAX_SEND_BACKS = 3;
export const DEADLINE_MS = 150_000;
export const TAIL_LINES = 40;

/** Build's guards that need nothing installed. */
export const PLAIN_GUARDS = [
  "check-permission-chokepoint",
  "check-permission-chokepoint-frontend",
  "check-member-error-text",
  "check-no-new-tab",
  "check-async-status-spinner",
  "check-credit-ledger-writer",
  "check-provider-seams",
  "check-manual-tuning-language",
  "check-docs-accuracy",
  "check-tracked-env",
];

/** Build's guards that `import ts from "typescript"`. */
export const TS_GUARDS = [
  "check-currency-word",
  "check-budget-gate-unconditional",
  "check-record-cost-unconditional",
  "check-budget-gate-thunk",
];

/** The send-back marker, written as stderr's first line. */
export const marker = (n, branch, sha) => `turn-end-check: send-back ${n} of ${MAX_SEND_BACKS} (${branch}, ${sha})`;

// How the harness records a Stop hook's exit-2 stderr, measured on Claude Code
// 2.1.353 (PR build notes): a `user` record with `isMeta: true`,
// `hookFeedback.event: "Stop"`, content "Stop hook feedback:\n[<hook>]: <stderr>",
// and a `system` `stop_hook_summary` record whose `hookErrors` holds the same
// "[<hook>]: <stderr>" text. Only stderr's first line carries the prefix.
const FEEDBACK_MARK = /^\[[^\]\n]*\]: turn-end-check: send-back \d+ of \d+ \(/m;
const SUMMARY_MARK = /^\[[^\]\n]*\]: turn-end-check: send-back \d+ of \d+ \(/;

/**
 * This session's earlier send-backs, from the transcript, or null when they
 * cannot be established. The harness writes, for each Stop that a hook
 * blocks, a hook-feedback record and then a `stop_hook_summary` with one
 * `hookErrors` entry per hook, each beginning "[<hook>]: " and the hook's
 * stderr. A send-back is a summary entry that BEGINS with the marker, paired
 * with the feedback record just before it, which must contain that entry.
 * Not counted: the marker quoted anywhere else (an assistant message, a tool
 * result, a user message, or deeper inside a hook's own stderr). A marker in
 * a feedback record with no summary after it, a summary entry with no
 * feedback before it, a corrupt line or a hook record of a shape this was not
 * built against means the format is not what was measured, so the count is
 * unknown.
 */
export function countSendBacks(text) {
  if (typeof text !== "string") return null;
  const lines = text.split("\n");
  let count = 0;
  let pending = null; // the last Stop feedback's text, awaiting its summary
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      if (i === lines.length - 1) continue; // a record still being written
      return null;
    }
    if (rec?.type === "user" && (rec.hookFeedback || rec.rowSource === "hook")) {
      if (rec.hookFeedback && typeof rec.hookFeedback !== "object") return null;
      if (rec.hookFeedback?.event !== "Stop") continue;
      const content = rec.message?.content;
      if (typeof content !== "string" || rec.isMeta !== true) return null;
      if (pending !== null && FEEDBACK_MARK.test(pending)) return null;
      pending = content;
    } else if (rec?.type === "system" && rec.subtype === "stop_hook_summary") {
      if (!Array.isArray(rec.hookErrors)) return null;
      const ours = rec.hookErrors.filter((e) => typeof e === "string" && SUMMARY_MARK.test(e));
      if (ours.length > 0) {
        if (pending === null || !ours.every((e) => pending.includes(e.trimEnd()))) return null;
        count++;
      }
      pending = null;
    }
  }
  if (pending !== null && FEEDBACK_MARK.test(pending)) return null;
  return count;
}

/** How many turns ended before the current one, from distinct end_turn assistant messages. */
export function earlierTurnEnds(text) {
  if (typeof text !== "string") return null;
  const ids = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec?.type === "assistant" && rec.message?.stop_reason === "end_turn") {
      const id = rec.message.id ?? rec.uuid;
      if (ids[ids.length - 1] !== id) ids.push(id);
    }
  }
  return Math.max(0, new Set(ids).size - 1);
}

const safeId = (input) =>
  String(input?.session_id || basename(String(input?.transcript_path || ""), ".jsonl") || "session").replace(/[^A-Za-z0-9._-]/g, "_");

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

/**
 * This VM's record of the session. The first run on a VM writes it. If that
 * first run finds turns already ended in the transcript, this hook ran
 * somewhere else first (the session moved to a new VM, or the temp dir was
 * cleared), and whether the transcript kept every send-back record is not
 * something this VM can know: the allowance is unknown for the rest of the
 * session here. A new VM never grants a fresh allowance.
 */
export function sessionState(input, transcript, stateDir) {
  const path = join(stateDir, `${safeId(input)}.json`);
  const existing = readJson(path);
  if (existing) return { path, state: existing };
  const earlier = earlierTurnEnds(transcript);
  const state = { v: 1, unknown: earlier === null || earlier > 0, sendBacks: 0 };
  try {
    writeJson(path, state);
  } catch {
    state.unknown = true;
  }
  return { path, state };
}

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256 * 1024 * 1024 });
}

const splitZ = (s) => s.split("\0").filter(Boolean);

/**
 * The changed set against the merge base with origin/main, or null when it
 * cannot be read. A cloud session's clone holds only its own branch, shallow
 * (measured on this PR's own session: no origin/main, 50 commits). When
 * origin/main is missing it is fetched once, without tags and within 20 s:
 * that writes a remote-tracking ref, never a tracked file or a branch.
 */
export function changedSet(root, { fetchMain = true } = {}) {
  try {
    try {
      git(root, ["rev-parse", "--verify", "--quiet", "origin/main^{commit}"]);
    } catch {
      if (!fetchMain) return null;
      execFileSync("git", ["fetch", "--no-tags", "--quiet", "--depth=200", "origin", "main:refs/remotes/origin/main"], {
        cwd: root,
        stdio: "ignore",
        timeout: 20_000,
      });
    }
    const base = git(root, ["merge-base", "HEAD", "origin/main"]).trim();
    const tracked = splitZ(git(root, ["diff", "--name-only", "--no-renames", "-z", base]));
    const untracked = splitZ(git(root, ["ls-files", "--others", "--exclude-standard", "-z"]));
    const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    const head = git(root, ["rev-parse", "--short=12", "HEAD"]).trim();
    return { base, tracked: [...new Set(tracked)], untracked: [...new Set(untracked)], branch, head };
  } catch {
    return null;
  }
}

export const isCheckable = (path) => !isInertPath(path);

/** True when the change can move the type check's answer. */
export const needsTypecheck = (path) => /\.(ts|tsx|mts|cts)$/.test(path) || /(^|\/)tsconfig[^/]*\.json$/.test(path) || /(^|\/)package\.json$/.test(path);

/** The merge base plus the checkable paths' diff and untracked checkable contents. Prose commits leave it unchanged. */
export function fingerprint(root, changes) {
  const h = createHash("sha256");
  h.update(`base ${changes.base}\n`);
  const tracked = changes.tracked.filter(isCheckable).sort();
  for (let i = 0; i < tracked.length; i += 500) {
    const chunk = tracked.slice(i, i + 500).map((p) => `:(literal)${p}`);
    h.update(git(root, ["diff", "--binary", "--no-renames", "--no-color", "--no-ext-diff", changes.base, "--", ...chunk]));
  }
  for (const p of changes.untracked.filter(isCheckable).sort()) {
    h.update(`\0untracked ${p}\0`);
    try {
      h.update(readFileSync(join(root, p)));
    } catch (e) {
      h.update(`unreadable ${e.code}`);
    }
  }
  return h.digest("hex");
}

/** Whether `typescript` resolves from the repository root, without installing anything. */
export function typescriptResolves(root) {
  try {
    createRequire(join(root, "package.json")).resolve("typescript");
    return true;
  } catch {
    return false;
  }
}

/**
 * Run one command in its own process group. Resolves to
 * { code, output } | { error } (could not start) | { timedOut }.
 */
export function runCommand(cmd, args, { cwd, deadlineAt }) {
  return new Promise((done) => {
    let output = "";
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(r);
    };
    let child;
    try {
      child = spawn(cmd, args, { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FORCE_COLOR: "0" } });
    } catch (error) {
      return finish({ error: error.message });
    }
    const keep = (d) => {
      output += d;
      if (output.length > 400_000) output = output.slice(-200_000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (error) => finish({ error: error.code || error.message }));
    child.on("close", (code, signal) => finish(signal && code === null ? { timedOut: true, output } : { code, output }));
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
      finish({ timedOut: true, output });
    }, Math.max(0, deadlineAt - Date.now()));
  });
}

const tail = (text, n = TAIL_LINES) => String(text ?? "").replace(/\s+$/, "").split("\n").slice(-n).join("\n");

/** The madge prerequisite missing in the cycle check is an unavailable tool, not a failed check. */
export const typecheckUnavailable = (output) => /\[check-cycles\] madge invocation failed/.test(output) && !/error TS\d+/.test(output);

/**
 * The whole decision, free of process I/O so the tests drive it. Returns
 * { exitCode, stdout, stderr, record } where record is the trial's JSONL line
 * (null when this is not a cloud session).
 */
export async function turnEndCheck(input, opts = {}) {
  const env = opts.env ?? process.env;
  const root = opts.root ?? ROOT;
  const stateDir = opts.stateDir ?? join(tmpdir(), "turn-end-check");
  const now = opts.now ?? Date.now;
  const run = opts.runCommand ?? runCommand;
  const tsResolves = opts.typescriptResolves ?? typescriptResolves;
  const started = now();
  const deadlineAt = started + (opts.deadlineMs ?? DEADLINE_MS);

  if (env.CLAUDE_CODE_REMOTE !== "true" || input?.agent_id) return { exitCode: 0, stdout: "", stderr: "", record: null };

  const record = { at: new Date(started).toISOString(), session: safeId(input), outcome: "", ran: [], failed: [], skipped: [], seconds: 0 };
  const end = (outcome, extra = {}) => {
    record.outcome = outcome;
    record.seconds = Math.round((now() - started) / 100) / 10;
    Object.assign(record, extra);
    return { exitCode: 0, stdout: `turn-end-check: ${outcome}\n`, stderr: "", record };
  };

  let transcript = null;
  try {
    if (input?.transcript_path) transcript = readFileSync(input.transcript_path, "utf8");
  } catch {}

  // Recorded on every cloud Stop, before any stand-down, so a later first
  // run on another VM is recognisable.
  const { path: statePath, state } = sessionState(input, transcript, stateDir);

  if (decide(input, env)?.clear !== true) return end("stood down: the turn ends on an ask or plan-done");

  if (state.unknown) return end("skipped: count unknown (the session ran on another VM first, or its state was lost)");
  const counted = countSendBacks(transcript);
  if (counted === null || counted < (state.sendBacks ?? 0)) {
    try {
      writeJson(statePath, { ...state, unknown: true });
    } catch {}
    return end("skipped: count unknown (the transcript's send-back records could not be read)");
  }
  if (counted >= MAX_SEND_BACKS) return end(`stood down: ${counted} of ${MAX_SEND_BACKS} send-backs used`);

  const changes = changedSet(root, { fetchMain: opts.fetchMain ?? true });
  if (!changes) return end("skipped: could not read the changes against origin/main");
  Object.assign(record, { branch: changes.branch, head: changes.head });
  const checkable = [...changes.tracked, ...changes.untracked].filter(isCheckable);
  if (checkable.length === 0) return end("nothing checkable changed");

  let print;
  try {
    print = fingerprint(root, changes);
  } catch {
    return end("skipped: could not fingerprint the changes");
  }
  const passPath = join(stateDir, `pass-${createHash("sha1").update(root).digest("hex").slice(0, 16)}`);
  let lastPass = null;
  try {
    lastPass = readFileSync(passPath, "utf8");
  } catch {}
  if (lastPass === print) return end("unchanged since the last complete pass");

  const checks = PLAIN_GUARDS.map((g) => ({ name: g, cmd: process.execPath, args: [join("scripts", `${g}.mjs`)] }));
  const skipped = [];
  if (tsResolves(root)) {
    checks.push(...TS_GUARDS.map((g) => ({ name: g, cmd: process.execPath, args: [join("scripts", `${g}.mjs`)] })));
    if (checkable.some(needsTypecheck)) checks.push({ name: "typecheck", cmd: "pnpm", args: ["run", "typecheck"], typecheck: true });
  } else {
    skipped.push(...TS_GUARDS.map((g) => `${g} (typescript is not installed)`));
    if (checkable.some(needsTypecheck)) skipped.push("typecheck (typescript is not installed)");
  }

  const results = await Promise.all(
    checks.map(async (c) => {
      let r;
      try {
        r = await run(c.cmd, c.args, { cwd: root, deadlineAt });
      } catch (e) {
        r = { error: e?.message ?? String(e) };
      }
      return { check: c, r };
    }),
  );

  const failed = [];
  for (const { check, r } of results) {
    record.ran.push(check.name);
    if (r.error) skipped.push(`${check.name} (could not start: ${r.error})`);
    else if (r.timedOut) skipped.push(`${check.name} (timed out)`);
    else if (r.code === 0) continue;
    else if (check.typecheck && typecheckUnavailable(r.output ?? "")) skipped.push(`${check.name} (madge is not available for the cycle check)`);
    else failed.push({ check, r });
  }
  record.failed = failed.map((f) => f.check.name);
  record.skipped = skipped;

  if (failed.length > 0) {
    const n = counted + 1;
    try {
      writeJson(statePath, { ...state, sendBacks: n });
    } catch {}
    const parts = [
      marker(n, changes.branch, changes.head),
      `The fast checks Build runs failed on this branch's changes. Fix these before handing back; CI would fail on them.`,
    ];
    for (const { check, r } of failed) parts.push("", `── ${check.name} (exit ${r.code}) ── last ${TAIL_LINES} lines`, tail(r.output));
    if (skipped.length) parts.push("", `Skipped (not failures): ${skipped.join("; ")}`);
    record.outcome = `sent back (${n} of ${MAX_SEND_BACKS})`;
    record.seconds = Math.round((now() - started) / 100) / 10;
    return { exitCode: 2, stdout: `turn-end-check: sending the session back (${failed.length} check(s) failed)\n`, stderr: `${parts.join("\n")}\n`, record };
  }

  if (skipped.length === 0) {
    try {
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(passPath, print);
    } catch {}
    return end(`passed (${record.ran.length} checks)`);
  }
  return end(`passed what ran; skipped ${skipped.join("; ")}`);
}

/** Append the run's record to the per-session trial file. */
export function appendRecord(record, stateDir = join(tmpdir(), "turn-end-check")) {
  if (!record) return;
  try {
    mkdirSync(stateDir, { recursive: true });
    appendFileSync(join(stateDir, `${record.session}.runs.jsonl`), `${JSON.stringify(record)}\n`);
  } catch {}
}

async function main() {
  let raw = "";
  for await (const chunk of process.stdin) raw += chunk;
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return 0;
  }
  const result = await turnEndCheck(input);
  appendRecord(result.record);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Any failure of the check itself lets the turn end: it never sends back on its own error.
  main().then(
    (code) => process.exit(code),
    () => process.exit(0),
  );
}
