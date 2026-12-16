// Issue #1864: a job installs system packages from Ubuntu's archive only, so a
// third-party package source being down cannot fail it.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = join(ROOT, "scripts/apt-ubuntu-sources-only.sh");
const WORKFLOWS = join(ROOT, ".github/workflows");

/** A step that reads every package source: an update, or Playwright installing its system libraries. */
const READS_SOURCES = /apt-get\s+update|playwright\s+install\s+--with-deps|playwright\s+install-deps/;
const NARROWS = /scripts\/apt-ubuntu-sources-only\.sh/;

function run(dir) {
  return execFileSync("bash", [SCRIPT], { env: { ...process.env, APT_SOURCES_DIR: dir }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

test("every source but Ubuntu's archive is set aside, and named", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "apt-")), "sources.list.d");
  mkdirSync(dir);
  for (const f of ["ubuntu.sources", "microsoft-prod.list", "azure-cli.sources", ".hidden.list"]) writeFileSync(join(dir, f), "x");
  const out = run(dir);
  assert.deepEqual(readdirSync(dir), ["ubuntu.sources"]);
  assert.deepEqual(readdirSync(`${dir}.off`).sort(), [".hidden.list", "azure-cli.sources", "microsoft-prod.list"]);
  assert.match(out, /microsoft-prod\.list/);
  assert.match(out, /3 other source\(s\) set aside/);
  // Running it again changes nothing and still succeeds.
  assert.match(run(dir), /0 other source\(s\) set aside/);
});

test("a runner without Ubuntu's archive where expected is refused, untouched", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "apt-")), "sources.list.d");
  mkdirSync(dir);
  writeFileSync(join(dir, "microsoft-prod.list"), "x");
  assert.throws(() => run(dir), /ubuntu\.sources is missing/);
  assert.deepEqual(readdirSync(dir), ["microsoft-prod.list"]);
  assert.equal(existsSync(`${dir}.off`), false);
});

/** The jobs of a workflow file, each as its name and its lines. */
export function jobsOf(source) {
  const lines = source.split("\n");
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start < 0) return [];
  const jobs = [];
  for (const line of lines.slice(start + 1)) {
    const head = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (head) jobs.push({ name: head[1], lines: [] });
    else if (/^\S/.test(line)) break;
    else jobs.at(-1)?.lines.push(line);
  }
  return jobs;
}

/** Jobs that read every package source before narrowing them to Ubuntu's archive. */
export function unguarded(source) {
  const out = [];
  for (const job of jobsOf(source)) {
    const code = job.lines.map((l) => l.replace(/^\s*#.*$/, ""));
    const first = code.findIndex((l) => READS_SOURCES.test(l));
    if (first < 0) continue;
    const narrowed = code.slice(0, first).some((l) => NARROWS.test(l));
    if (!narrowed) out.push(job.name);
  }
  return out;
}

test("the guard reads a job's order, and ignores comments", () => {
  const wf = (steps) => `on: push\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n${steps}\n  b:\n    steps:\n      - run: echo hi\n`;
  assert.deepEqual(unguarded(wf("      - run: sudo apt-get update")), ["a"]);
  assert.deepEqual(unguarded(wf("      - run: pnpm exec playwright install --with-deps chromium")), ["a"]);
  assert.deepEqual(unguarded(wf("      - run: sudo bash scripts/apt-ubuntu-sources-only.sh\n      - run: sudo apt-get update")), []);
  assert.deepEqual(unguarded(wf("      - run: sudo apt-get update\n      - run: sudo bash scripts/apt-ubuntu-sources-only.sh")), ["a"]);
  assert.deepEqual(unguarded(wf("      # sudo bash scripts/apt-ubuntu-sources-only.sh\n      - run: sudo apt-get update")), ["a"]);
});

test("every workflow job narrows its package sources before reading them", () => {
  const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f));
  assert.ok(files.length > 3, "the workflows were read");
  const found = files.flatMap((f) => unguarded(readFileSync(join(WORKFLOWS, f), "utf8")).map((j) => `${f}: ${j}`));
  assert.deepEqual(found, []);
});
