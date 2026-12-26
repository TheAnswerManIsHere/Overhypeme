// The finer cases of the check on ways into production (docs/plans/PLAN_SDLC.md, part 1).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { check } from "../check-production-changes.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RELEASE = parse(readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8"));
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** What the check says of a repository with this one workflow. */
function says(workflow, { listed = { "x.yml": { kind: "configuration" } }, files = {} } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "production-changes-"));
  made.push(root);
  const all = { ".github/workflows/x.yml": typeof workflow === "string" ? workflow : stringify(workflow), "infra/production-changes.json": JSON.stringify(listed), ...files };
  for (const [file, text] of Object.entries(all)) { mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); writeFileSync(path.join(root, file), text); }
  return check(root).join("\n");
}
const change = (run, job = {}, on = { workflow_dispatch: null }) => ({ on, jobs: { change: { environment: "production", steps: [{ run }], ...job } } });

test("an ordinary change passes, and what is not listed or no longer there does not", () => {
  assert.equal(says(change("terraform apply -var removing=true")), "");
  assert.match(says(change("true"), { listed: {} }), /x\.yml: .*does not list it/);
  assert.match(says(change("true", { environment: "Production" }), { listed: {} }), /does not list it/, "GitHub ignores case in an environment's name");
  assert.match(says(change("true", { environment: "nonprod" })), /no job of it names production/);
  assert.match(says(change("true"), { listed: { "x.yml": { kind: "urgent" } } }), /no kind it knows/);
  assert.match(says("jobs: ["), /cannot be read/);
});

test("it is started by hand and by nothing else", () => {
  for (const on of ["push", ["workflow_dispatch", "pull_request_target"], { schedule: [{ cron: "0 0 * * *" }] }]) assert.match(says(change("true", {}, on)), /only be started by hand/);
});

test("a way round it is refused too", () => {
  assert.match(says({ on: "push", jobs: { a: { uses: "someone/else/.github/workflows/x.yml@v1" } } }, { listed: {} }), /another repository's workflow/);
  assert.match(says(change("aws ecs update-service \\\n  --cluster a \\\n  --task-definition b")), /chooses which image runs/);
  assert.match(says(change("terraform apply", { env: { TF_VAR_app_image: "x" } })), /gives Terraform an image/);
  assert.match(says(change("terraform apply -var-file=image.tfvars")), /gives Terraform an image/);
  assert.match(says({ on: { workflow_dispatch: null }, jobs: { a: { environment: "production", steps: [{ uses: "cloudflare/wrangler-action@v3", with: { command: "deploy" } }] } } }), /publishes a Worker/);
  assert.match(says(change("./ship.sh", { defaults: { run: { "working-directory": "infra" } } }), { files: { "infra/ship.sh": "npx wrangler deploy\n" } }), /publishes a Worker/);
});

test("a release cannot be loosened by one line", () => {
  const listed = { "x.yml": { kind: "release" } };
  const loosened = (edit) => { const w = structuredClone(RELEASE); edit(w.jobs); return says(w, { listed }); };
  assert.equal(loosened(() => {}), "");
  assert.match(loosened((j) => { j.release.if = `${j.release.if} || inputs.task == 'release'`; }), /on no other condition/);
  assert.match(loosened((j) => { delete j.release.if; }), /on no other condition/);
  assert.match(loosened((j) => { j.release.needs = []; }), /does not wait/);
  assert.match(loosened((j) => { j.evidence["continue-on-error"] = true; }), /must fail when the evidence does/);
  assert.match(loosened((j) => { j.evidence.steps.at(-1)["continue-on-error"] = true; }), /must fail when the evidence does/);
  assert.match(loosened((j) => { j.evidence.steps.at(-1).run += " || true"; }), /does not wait/);
  assert.match(loosened((j) => { j.evidence.outputs.attempt = "${{ github.run_attempt }}"; }), /hand on the attempt/);
  assert.match(loosened((j) => { j.release.steps.at(-1).run = "node infra/controller.mjs release"; }), /reads the facts once more/);
});
