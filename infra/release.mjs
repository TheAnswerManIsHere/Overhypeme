#!/usr/bin/env node
/**
 * What may be released, and the release itself (docs/plans/PLAN_SDLC.md,
 * part 3). .github/workflows/release.yml runs it; `tested` and `change` are
 * also run by hand.
 *
 *   tested [--commit <sha>] [--start]  did every suite pass on this commit?
 *   eligible                           that, and staging ran this exact image: David may be asked
 *   release                            after he approved: the facts once more, then production
 *   record                             the public entry of how it ended
 *   change --plan <file>               the public summary of a `terraform show -json`
 *
 * GitHub is read with GITHUB_TOKEN. Whatever cannot be read counts as missing.
 * There is no waiver.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { client } from "../scripts/review-gate.mjs";
import { summarise } from "./release/change.mjs";
import { hosting, judgeHosting } from "./release/hosting.mjs";
import { changesSince, pendingMigrations, request } from "./release/request.mjs";
import { judge } from "./release/tested.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = process.env;
const POLL_MS = Number(env.RELEASE_POLL_MS ?? 60_000);
const WAIT_MS = Number(env.RELEASE_WAIT_MS ?? 90 * 60_000);

const say = (text) => {
  console.log(text);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`);
};
const output = (values) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join("")); };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** A refusal: said in full, and nothing goes on. */
class Refused extends Error {
  constructor(title, reasons) { super(title); this.reasons = reasons; }
}

function github() {
  const repo = env.GITHUB_REPOSITORY ?? "TheAnswerManIsHere/Overhypeme";
  return { repo, gh: client({ token: env.GITHUB_TOKEN, api: env.GITHUB_API_URL ?? "https://api.github.com" }) };
}

/** One look at everything, with whatever cannot be read as a reason. A read GitHub fails at is tried three times. */
async function steady(look) {
  for (let left = 2; ; left -= 1) {
    try { return await look(); } catch (e) {
      if (!left) return { problems: [`GitHub could not be read, so nothing is known: ${e.message}`], waiting: [], missing: [], evidence: [] };
      await sleep(Math.min(POLL_MS, 5_000));
    }
  }
}

async function start({ gh, repo }, sha, files) {
  const head = (await gh.get(`repos/${repo}/commits/main`)).sha;
  if (head !== sha) return [`${files.join(", ")} cannot be started on ${sha.slice(0, 7)}: main has moved on. Start again from the newest commit`];
  for (const file of files) {
    await gh.post(`repos/${repo}/actions/workflows/${file}/dispatches`, { ref: "main" });
    console.log(`Started ${file} on ${sha.slice(0, 7)}.`);
  }
  return [];
}

/**
 * Looks until nothing is left to wait for, and gives back the evidence. With a
 * `provider`, null included, the hosting side is asked too, at every look: 40
 * minutes of tests are not run for a version that is refused anyway.
 */
async function settle(hub, sha, { starts = false, waits = false, provider }) {
  const look = await judge({ ...hub, sha, root: ROOT });
  const until = Date.now() + (waits ? WAIT_MS : 0);
  const started = new Set();
  for (;;) {
    const now = await steady(look);
    const hosted = provider === undefined ? { problems: [], facts: null } : judgeHosting(provider, sha);
    const problems = [...now.problems, ...hosted.problems];
    if (!problems.length && !now.waiting.length) return { evidence: now.evidence, facts: hosted.facts };
    const missing = now.missing.filter((f) => !started.has(f));
    if (!problems.length && starts && missing.length) {
      problems.push(...await start(hub, sha, missing).catch((e) => [`GitHub would not start ${missing.join(", ")}: ${e.message}`]));
      missing.forEach((f) => started.add(f));
    }
    if (problems.length || Date.now() >= until) throw new Refused(`${sha.slice(0, 7)} is not ready to release`, [...problems, ...now.waiting]);
    console.log(`Waiting: ${now.waiting.join("; ")}`);
    await sleep(POLL_MS);
  }
}

const passed = (sha, evidence) => [`## Every suite passed on ${sha.slice(0, 7)}`, "", ...evidence.map((e) => `- [${e.name}](${e.url})${e.attempts > 1 ? `, on attempt ${e.attempts}` : ""}`)].join("\n");

async function tested(args) {
  const given = args[args.indexOf("--commit") + 1];
  const asked = args.includes("--commit") && given ? given : "HEAD";
  let sha;
  try { sha = execFileSync("git", ["rev-parse", "--verify", "--end-of-options", `${asked}^{commit}`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { throw new Refused("That version is unknown", ["this checkout does not hold the commit asked about; fetch it first"]); }
  const starts = args.includes("--start");
  say(passed(sha, (await settle(github(), sha, { starts, waits: starts })).evidence));
}

/** The commit a release run is for: the head of `main` it was started from, and no other. */
function candidate() {
  if (env.GITHUB_REF !== "refs/heads/main") throw new Refused("Nothing is released", ["a release starts from main"]);
  return env.GITHUB_SHA;
}

async function eligible() {
  const sha = candidate();
  const hub = github();
  const { evidence, facts } = await settle(hub, sha, { starts: true, waits: true, provider: hosting(env) });
  let changes, migrations;
  try {
    migrations = pendingMigrations(ROOT, sha, facts.migrated);
    changes = await changesSince(hub.gh, hub.repo, ROOT, facts.serving, sha);
  } catch (e) {
    throw new Refused(`${sha.slice(0, 7)} is not ready to release`, [`what it changes could not be worked out: ${e.message.split("\n")[0]}`]);
  }
  say(request({ sha, facts, evidence, changes, migrations }));
  // The approval waits for these, and holds only while `attempt` is this run's own (release.yml).
  output({ attempt: env.GITHUB_RUN_ATTEMPT, commit: sha, image: facts.image, worker: facts.worker, serving: facts.serving, evidence: evidence.map((e) => e.url).join(" ") });
}

async function release() {
  const sha = candidate();
  const hub = github();
  const provider = hosting(env);
  const stopped = (reasons) => { throw new Refused(`${sha.slice(0, 7)} was approved, and is not released: something changed`, reasons); };
  if (env.ASKED_ATTEMPT !== env.GITHUB_RUN_ATTEMPT || env.ASKED_COMMIT !== sha) stopped(["the approval was for another attempt or another commit"]);
  // GitHub makes a missing environment, unprotected, the first time a workflow names it. An approval that is not on record is none.
  const approvals = await hub.gh.get(`repos/${hub.repo}/actions/runs/${env.GITHUB_RUN_ID}/approvals`).catch(() => []);
  if (!approvals.some((a) => a.state === "approved" && a.environments?.some((e) => e.name === "production"))) stopped(["GitHub has no record that it was approved"]);
  const { facts } = await settle(hub, sha, { provider }).catch((e) => (e instanceof Refused ? stopped(e.reasons) : Promise.reject(e)));
  const moved = [["image", "the image is not the one that was approved"], ["worker", "the Worker is not the one that was approved"], ["serving", "production now serves another version than when it was asked"]]
    .filter(([fact]) => facts[fact] !== env[`ASKED_${fact.toUpperCase()}`]).map(([, says]) => says);
  if (moved.length) stopped(moved);
  await provider.release({ commit: sha, image: facts.image, worker: facts.worker });
  say(`## Released ${sha.slice(0, 7)}\n\nImage \`${facts.image}\`, Worker \`${facts.worker}\`.`);
}

/** How a run of the workflow ended, in the words of its public entry. `reviews` are of the whole run, earlier attempts included. */
export function outcome({ evidence, release: ended, reviews = [] }) {
  if (evidence !== "success") return { state: "error", says: "Not released: the evidence was not complete, and nobody was asked." };
  if (ended === "success") return { state: "success", says: "Approved and released." };
  if (ended === "skipped") return { state: "error", says: "Not released: the evidence was from an earlier attempt, and nobody was asked." };
  const [approved, rejected] = ["approved", "rejected"].map((state) => reviews.some((r) => r.state === state));
  if (approved && rejected) return { state: "failure", says: "Not released. The run says why." };
  if (approved) return { state: "failure", says: "Approved, then stopped before or during the release. The run says why." };
  return { state: "error", says: rejected ? "Not released: rejected." : "Not released: nobody answered." };
}

async function record() {
  const { gh, repo } = github();
  const run = `${env.GITHUB_SERVER_URL}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
  const reviews = env.EVIDENCE_RESULT === "success" ? (await gh.get(`repos/${repo}/actions/runs/${env.GITHUB_RUN_ID}/approvals`)).map((a) => ({ state: a.state, by: a.user?.login })) : [];
  const { state, says } = outcome({ evidence: env.EVIDENCE_RESULT, release: env.RELEASE_RESULT, reviews });
  const entry = await gh.post(`repos/${repo}/deployments`, {
    ref: env.GITHUB_SHA, task: "release", environment: "production", auto_merge: false, required_contexts: [], description: says,
    payload: { commit: env.GITHUB_SHA, run, attempt: Number(env.GITHUB_RUN_ATTEMPT), evidence: (env.EVIDENCE ?? "").split(" ").filter(Boolean), reviews, result: says },
  });
  await gh.post(`repos/${repo}/deployments/${entry.id}/statuses`, { state, description: says, log_url: run, auto_inactive: state === "success" });
  say(says);
}

function change(args) {
  const file = args[args.indexOf("--plan") + 1];
  if (!args.includes("--plan") || !file) throw new Refused("No planned change was named", ["usage: change --plan <the output of terraform show -json>"]);
  let text;
  try { text = readFileSync(file, "utf8"); } catch { throw new Refused("The planned change is not shown", ["its file could not be read"]); }
  try { say(summarise(text)); } catch (e) { throw new Refused("The planned change is not shown", [e.message]); }
}

const COMMANDS = { tested, eligible, release, record, change };

async function main([name, ...args]) {
  if (!Object.hasOwn(COMMANDS, name ?? "")) throw new Refused("Nothing was asked for", [`it answers ${Object.keys(COMMANDS).join(", ")}`]);
  await COMMANDS[name](args);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    say(e instanceof Refused ? [`## ${e.message}`, "", ...e.reasons.map((r) => `- ${r}`)].join("\n") : `## Stopped: ${e.message.split("\n")[0]}`);
    process.exitCode = 1;
  });
}
