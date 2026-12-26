// The finer cases of the release gate (docs/plans/PLAN_SDLC.md, part 3). That a request
// reaches David only on complete evidence is the locked tests' to prove
// (artifacts/overhype-me/e2e/acceptance/sdlcRelease.spec.ts).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { outcome } from "../../infra/release.mjs";
import { nameOf, summarise } from "../../infra/release/change.mjs";
import { hosting, judgeHosting } from "../../infra/release/hosting.mjs";
import { changesSince, pendingMigrations, request } from "../../infra/release/request.mjs";
import { jobsOf, judge, judgeRun, pages, RECONCILES, SUITES } from "../../infra/release/tested.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HEAD = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
const workflow = (file) => parse(readFileSync(path.join(ROOT, ".github/workflows", file), "utf8"));

test("the jobs a complete run must show are read from the workflows as they are", () => {
  for (const file of SUITES) assert.ok(jobsOf(workflow(file)).length > 1, file);
  assert.ok(jobsOf(workflow("acceptance.yml")).includes("Acceptance (fixture)"));
  assert.ok(Object.values(workflow("review-gate.yml").jobs).some((j) => j.name === RECONCILES), "the review gate still has the job this waits for");
});

test("a matrix or a name it cannot open out stops it, and is never passed over", () => {
  const job = (over) => ({ jobs: { a: { name: "A (${{ matrix.x }})", ...over } } });
  assert.deepEqual(jobsOf(job({ strategy: { matrix: { x: [1, 2] } } })), ["A (1)", "A (2)"]);
  for (const matrix of [{ x: "${{ fromJSON(needs.a.outputs.b) }}" }, { x: [1], exclude: [{ x: 1 }] }, { x: [1], include: [{ x: 2 }] }]) assert.throws(() => jobsOf(job({ strategy: { matrix } })));
  assert.throws(() => jobsOf({ jobs: { a: { name: "A ${{ github.ref }}" } } }));
});

test("a job nobody expected counts too, and so does a run that ended badly with every job green", () => {
  const run = { name: "Build", head_sha: HEAD, conclusion: "success" };
  assert.deepEqual(judgeRun(run, [{ name: "Test", conclusion: "success" }], ["Test"]), []);
  assert.match(judgeRun(run, [{ name: "Test", conclusion: "success" }, { name: "New", conclusion: "cancelled" }], ["Test"])[0], /New ended as cancelled/);
  assert.match(judgeRun({ ...run, conclusion: "cancelled" }, [{ name: "Test", conclusion: "success" }], ["Test"])[0], /ended as cancelled/);
});

test("a paged answer is read to its end", async () => {
  const all = Array.from({ length: 230 }, (_, i) => i);
  const gh = { get: async (p) => { const page = Number(new URL(p, "http://x").searchParams.get("page")); return { total_count: all.length, jobs: all.slice((page - 1) * 100, page * 100) }; } };
  assert.equal((await pages(gh, "x", "jobs")).length, 230);
  await assert.rejects(pages({ get: async () => ({}) }, "x", "jobs"));
});

/** GitHub with these runs, and every job of each as its workflow has it. */
function github(runs) {
  const jobs = (run) => run.jobs ?? jobsOf(workflow(run.file)).map((name) => ({ name, conclusion: "success", completed_at: run.run_started_at }));
  return { get: async (p) => {
    if (p.includes("/issues?")) return [];
    const file = p.match(/workflows\/([^/]+)\/runs/)?.[1];
    if (file) { const some = runs.filter((r) => r.file === file); return { total_count: some.length, workflow_runs: some }; }
    const run = runs.find((r) => p.includes(`/runs/${r.id}/`));
    return { total_count: 1, jobs: jobs(run) };
  } };
}
const run = (file, id, over = {}) => ({ file, id, name: file, event: "schedule", head_sha: HEAD, head_branch: "main", status: "completed", conclusion: "success", run_attempt: 1, run_started_at: "2026-12-26T09:00:00Z", html_url: `https://x/${id}`, ...over });

test("the run started last decides: a later failure is not hidden by an earlier pass, nor by a higher number", async () => {
  const failed = { conclusion: "failure", jobs: [{ name: "Rendering (webkit)", conclusion: "failure" }] };
  const look = async (...runs) => (await judge({ gh: github(runs), repo: "o/r", sha: HEAD, root: ROOT }))();
  const later = await look(run("rendering.yml", 1), run("rendering.yml", 2, { ...failed, run_started_at: "2026-12-26T10:00:00Z" }));
  assert.ok(later.problems.some((p) => p.includes("webkit")));
  const again = await look(run("rendering.yml", 1, { ...failed, run_attempt: 2, run_started_at: "2026-12-26T11:00:00Z" }), run("rendering.yml", 2));
  assert.ok(again.problems.some((p) => p.includes("webkit")));
  const mended = await look(run("rendering.yml", 1, failed), run("rendering.yml", 2, { run_started_at: "2026-12-26T10:00:00Z", run_attempt: 3 }));
  assert.deepEqual(mended.problems, []);
  assert.deepEqual(mended.evidence, [{ name: "rendering.yml", url: "https://x/2", attempts: 3 }]);
  assert.deepEqual(mended.missing, ["build.yml", "acceptance.yml"]);
  const elsewhere = await look(run("rendering.yml", 1, { head_branch: "a-branch" }), run("rendering.yml", 2, { event: "push" }));
  assert.ok(elsewhere.missing.includes("rendering.yml"), "only a complete run on main counts");
});

test("with no hosting there is nothing to release, and an unknown one is refused", () => {
  assert.equal(hosting({}), null);
  assert.match(judgeHosting(null, HEAD).problems[0], /AWS has no staging/);
  assert.throws(() => hosting({ HOSTING_PROVIDER: "record" }));
  assert.throws(() => hosting({ HOSTING_PROVIDER: "elsewhere" }));
});

const DIGEST = `sha256:${"a".repeat(64)}`;
const provider = (production = {}) => ({
  built: () => ({ image: DIGEST, worker: DIGEST }),
  staging: () => ({ commit: HEAD, image: DIGEST, worker: DIGEST, checks: "passed", migrations: "passed" }),
  production: () => ({ release: "b".repeat(40), migrated: "0255", settings: { DATABASE_URL: true }, earlierVersion: "passed", ...production }),
});

test("an answer from production that is not whole is missing evidence, and none of it is repeated", () => {
  assert.deepEqual(judgeHosting(provider(), HEAD).problems, []);
  for (const over of [{ release: "x" }, { migrated: undefined }, { migrated: "none" }, { settings: undefined }, { settings: {} }, { settings: { DATABASE_URL: "postgres://app:hunter2@db" } }, { earlierVersion: undefined }]) {
    const { problems, facts } = judgeHosting(provider(over), HEAD);
    assert.equal(problems.length, 1, JSON.stringify(over));
    assert.equal(facts, null);
    assert.ok(!problems[0].includes("hunter2"));
  }
  assert.ok(!judgeHosting(provider({ settings: { "casey@example.test": false } }), HEAD).problems[0].includes("casey"));
});

test("the request lists the migrations still to run, and refuses a database ahead of this version", () => {
  const pending = pendingMigrations(ROOT, HEAD, 255);
  assert.deepEqual(pending.slice(0, 2).map((m) => m.file.slice(0, 4)), ["0256", "0257"]);
  assert.equal(pending[1].removes, false, "0257 only adds, and says so only in a comment");
  const early = pendingMigrations(ROOT, HEAD, 0);
  assert.equal(early.find((m) => m.file.startsWith("0002_")).removes, false, "adding a value to a type removes nothing");
  assert.equal(early.find((m) => m.file.startsWith("0004_")).removes, true, "dropping one does");
  assert.throws(() => pendingMigrations(ROOT, HEAD, 9999), /further than this version/);
});

test("a version that does not follow from the one serving cannot be asked about", async () => {
  await assert.rejects(changesSince({ get: async () => ({ status: "diverged" }) }, "o/r", ROOT, "b", HEAD), /does not follow/);
});

test("a title is shown as text, and a request that cannot be gone back from says so", () => {
  const said = request({ sha: HEAD, facts: { image: DIGEST, worker: DIGEST, serving: "b".repeat(40), back: false }, evidence: [{ name: "Build", url: "https://x", attempts: 2 }], changes: [{ title: "[x](javascript:1) @someone", app: true }], migrations: [{ file: "0300_x.sql", removes: true }] });
  assert.ok(!said.includes("[x](") && !said.includes("@someone"));
  assert.match(said, /on attempt 2/);
  assert.match(said, /0300_x\.sql: \*\*removes/);
  assert.match(said, /go back afterwards\?\*\*\n\nNo\./);
});

test("every way a run can end has its own public words", () => {
  const says = (evidence, release, ...reviews) => outcome({ evidence, release, reviews: reviews.map((state) => ({ state })) });
  assert.equal(says("success", "success", "approved").state, "success");
  assert.match(says("failure", "skipped").says, /evidence was not complete/);
  assert.match(says("success", "skipped").says, /earlier attempt/);
  assert.match(says("success", "failure", "rejected").says, /rejected/);
  assert.match(says("success", "failure", "approved").says, /Approved, then stopped/);
  assert.match(says("success", "failure").says, /nobody answered/);
  assert.match(says("success", "failure", "rejected", "approved").says, /The run says why/);
});

test("the key of a repeated resource is not shown, and an unknown action is not left out", () => {
  assert.equal(nameOf('module.a["x@y.z"].aws_x.b["he said \\"]\\" z"]'), "module.a[…].aws_x.b[…]");
  assert.equal(nameOf("aws_x.b[3]"), "aws_x.b[3]");
  assert.equal(nameOf("aws_x.b[casey@example.test]"), "a resource whose name cannot be shown");
  const plan = (...changes) => JSON.stringify({ format_version: "1.2", resource_changes: changes.map(([address, ...actions]) => ({ address, change: { actions } })) });
  assert.match(summarise(plan(["aws_x.a", "delete", "create"])), /destroys and makes again: aws_x\.a/);
  assert.match(summarise(plan(["aws_x.a", "forget"])), /stops managing: aws_x\.a/);
  assert.match(summarise(plan(["aws_x.a", "transmute"])), /does not know to: aws_x\.a/);
  assert.match(summarise(plan(["aws_x.a", "no-op"], ["data.b", "read"])), /destroys nothing[\s\S]*changes nothing else/);
  assert.throws(() => summarise(plan(["aws_x.a"])));
  assert.throws(() => summarise("{}"));
});

test("a release is refused off main, and without David's approval on record", () => {
  const ask = (command, env) => spawnSync("node", ["infra/release.mjs", command], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, GITHUB_SHA: HEAD, GITHUB_RUN_ID: "1", GITHUB_RUN_ATTEMPT: "2", GITHUB_REPOSITORY: "o/r", GITHUB_API_URL: "http://127.0.0.1:9", ...env } });
  const branch = ask("eligible", { GITHUB_REF: "refs/heads/other" });
  assert.equal(branch.status, 1);
  assert.match(branch.stdout, /starts from main/);
  const main = { GITHUB_REF: "refs/heads/main", ASKED_COMMIT: HEAD };
  assert.match(ask("release", { ...main, ASKED_ATTEMPT: "1" }).stdout, /another attempt/);
  const unapproved = ask("release", { ...main, ASKED_ATTEMPT: "2" });
  assert.equal(unapproved.status, 1);
  assert.match(unapproved.stdout, /no record that it was approved/);
});
