#!/usr/bin/env node
/**
 * Every way into production is listed, and only a release may choose what runs
 * there (docs/plans/PLAN_SDLC.md, part 1).
 *
 * GitHub's `production` environment holds the credentials that change the live
 * site, and David's approval stands in front of it. A workflow that names it
 * must be in infra/production-changes.json with its kind:
 *   - release: brings code, chooses an image or applies a migration. Its
 *     production jobs wait for the evidence of infra/release.mjs;
 *   - configuration, recovery: anything else. It never chooses what runs.
 *
 * It catches a mistake, not a session set on hiding one: it reads the commands
 * in a workflow and in the repository's own scripts it calls, no deeper.
 *
 * usage: check-production-changes.mjs [--root <folder>]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "yaml";

const LIST = "infra/production-changes.json";
const KINDS = ["release", "configuration", "recovery"];
/** What brings new code, or chooses which runs. Each is a release's to do. */
const CHOOSES = [
  [/\bwrangler\s+(deploy|publish|rollback|versions\s+(deploy|upload))\b/, "publishes a Worker"],
  [/\baws\s+ecs\s+(register-task-definition|create-service|(update-service|run-task|start-task)\b.*--(task-definition|overrides)\b)/, "chooses which image runs"],
  [/\baws\s+lambda\s+update-function-code\b/, "replaces a function's code"],
  [/\bterraform\s.*-var(-file)?[=\s]+["']?[\w./-]*(image|digest|worker|bundle)/i, "gives Terraform an image or a bundle"],
  [/\bTF_VAR_\w*(image|digest|worker|bundle)/i, "gives Terraform an image or a bundle"],
  [/\bcontroller\.mjs["']?\s+(release|event)\b/, "runs the deployment controller"],
  [/\binfra\/release\.mjs["']?\s+release\b/, "releases"],
];

const list = (v) => (v === undefined || v === null ? [] : [].concat(v));
const environmentOf = (job) => String((typeof job.environment === "object" ? job.environment?.name : job.environment) ?? "");
// GitHub does not tell an environment's name by its case, and one worked out while it runs could be any.
const reaches = (job) => environmentOf(job).toLowerCase() === "production" || environmentOf(job).includes("${{");

/** All a job runs: its steps, what it hands an action, the names it sets, and the repository's own scripts it calls. */
function commands(root, workflow, job) {
  const texts = [];
  const base = job.defaults?.run?.["working-directory"] ?? workflow.defaults?.run?.["working-directory"] ?? ".";
  const names = (env) => Object.keys(typeof env === "object" && env ? env : {}).join("\n");
  texts.push(names(workflow.env), names(job.env));
  for (const step of list(job.steps)) {
    texts.push(names(step.env));
    if (step.with?.command) texts.push(`wrangler ${step.with.command}`);
    if (!step.run) continue;
    texts.push(step.run);
    for (const word of step.run.match(/[\w./-]+\.(sh|mjs|js|ts|py)\b/g) ?? []) {
      const file = [step["working-directory"] ?? base, "."].map((from) => path.resolve(root, from, word)).find((f) => f.startsWith(`${root}${path.sep}`) && existsSync(f) && statSync(f).isFile());
      // The release's own code is what a release is for; that a workflow calls it is read in the step.
      if (file && !path.relative(root, file).startsWith("infra/release")) texts.push(readFileSync(file, "utf8"));
    }
  }
  return texts.map((t) => t.replace(/\\\n\s*/g, " ")).join("\n");
}

/** What is wrong with a job that says it releases: it must not be able to start without this attempt's evidence. */
function releaseProblems(workflow, id, job) {
  const waitsFor = list(job.needs).find((need) => evidenceStep(workflow.jobs[need]));
  if (!waitsFor) return [`its job ${id} does not wait for a job that runs \`infra/release.mjs eligible\``];
  const problems = [];
  const evidence = workflow.jobs[waitsFor];
  const step = evidenceStep(evidence);
  const condition = String(job.if ?? "").replace(/^\s*\$\{\{\s*|\s*\}\}\s*$/g, "").trim();
  if (condition !== `needs.${waitsFor}.outputs.attempt == github.run_attempt`) problems.push(`its job ${id} must run only if \`needs.${waitsFor}.outputs.attempt == github.run_attempt\`, and on no other condition`);
  if (evidence.outputs?.attempt !== `\${{ steps.${step.id}.outputs.attempt }}`) problems.push(`its job ${waitsFor} must hand on the attempt its evidence is for`);
  if (evidence["continue-on-error"] !== undefined || step["continue-on-error"] !== undefined) problems.push(`its job ${waitsFor} must fail when the evidence does`);
  if (!list(job.steps).some((s) => /^node infra\/release\.mjs release$/.test(String(s.run ?? "").trim()))) problems.push(`its job ${id} must run \`infra/release.mjs release\`, which reads the facts once more`);
  return problems;
}
const evidenceStep = (job) => list(job?.steps).find((s) => /^node infra\/release\.mjs eligible$/.test(String(s.run ?? "").trim()));

/** Every problem, each starting with the file it is in. */
export function check(root) {
  const problems = [];
  const listed = JSON.parse(readFileSync(path.join(root, LIST), "utf8"));
  const dir = path.join(root, ".github/workflows");
  const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  const naming = new Set();
  for (const file of files) {
    const say = (text) => problems.push(`${file}: ${text}`);
    let workflow;
    try { workflow = parse(readFileSync(path.join(dir, file), "utf8")); } catch { say("it cannot be read as a workflow"); continue; }
    const kind = listed[file]?.kind;
    for (const [id, job] of Object.entries(workflow?.jobs ?? {})) {
      if (job.uses && !String(job.uses).startsWith("./")) say(`its job ${id} runs another repository's workflow, whose environments cannot be read here`);
      if (!reaches(job)) continue;
      naming.add(file);
      if (environmentOf(job).includes("${{")) say(`its job ${id} works out its environment while it runs; name it, so what it can reach can be read`);
      if (!kind) { say(`its job ${id} can reach production, and ${LIST} does not list it. Add it with its kind: ${KINDS.join(", ")}`); continue; }
      if (kind === "release") { releaseProblems(workflow, id, job).forEach(say); continue; }
      const text = commands(root, workflow, job);
      for (const [pattern, what] of CHOOSES) if (text.split("\n").some((l) => pattern.test(l))) say(`it is listed as ${kind}, and its job ${id} ${what}. Only a release may, through release.yml`);
    }
    // Anything but a person starting it by hand could be somebody else's doing.
    const on = typeof workflow?.on === "string" ? [workflow.on] : Array.isArray(workflow?.on) ? workflow.on : Object.keys(workflow?.on ?? {});
    if (naming.has(file) && on.some((e) => e !== "workflow_dispatch")) say(`it can reach production, so it may only be started by hand (workflow_dispatch), not by ${on.filter((e) => e !== "workflow_dispatch").join(", ")}`);
  }
  for (const [file, entry] of Object.entries(listed)) {
    if (!KINDS.includes(entry?.kind)) problems.push(`${file}: ${LIST} gives it no kind it knows: ${KINDS.join(", ")}`);
    if (!naming.has(file)) problems.push(`${file}: ${LIST} lists it, and no job of it names production`);
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--root");
  const root = path.resolve(at > 0 ? process.argv[at + 1] : path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
  const problems = check(root);
  if (problems.length) {
    console.error(`Ways into production that are not as docs/plans/PLAN_SDLC.md, part 1, has them:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    process.exitCode = 1;
  } else console.log("Every way into production is listed, and only a release chooses what runs there.");
}
