/**
 * Whether every suite passed on one commit: the *tested* verdict of
 * docs/plans/PLAN_SDLC.md, part 3. It is worked out from GitHub's records of
 * the runs each time it is asked, never from an issue that says so or from the
 * colour of the job that judged the locked tests.
 */
import { gitTree, MAIN_LABEL, OVERLAY_PATH, parseOverlay, reconcileCommit } from "../../scripts/acceptance-lock.mjs";
import { ISSUES } from "../../scripts/main-health.mjs";
import { readRun } from "../../scripts/review-gate.mjs";

/** The workflows that make up a complete run. The jobs each must show come from its own file, at the commit judged. */
export const SUITES = ["build.yml", "acceptance.yml", "rendering.yml"];
/** Only these run every suite: a push runs `Build` alone. */
const COMPLETE = ["schedule", "workflow_dispatch"];
/** An open issue with one of these holds the release. */
export const HOLDS = [ISSUES.build.label, ISSUES.suites.label, MAIN_LABEL];
/** The job of review-gate.yml that judges a finished `Build` on `main` against the lock. */
export const RECONCILES = "Reconcile main with the lock";
/** Who GitHub says started a run that a workflow's own token started. */
const BOT = "github-actions[bot]";
/** A matrix GitHub works out while it runs, and what a complete run makes of it. One not listed here cannot be judged. */
const WORKED_OUT = { "fromJSON(needs.plan.outputs.variants)": ["fresh", "fixture"] };

const short = (sha) => sha.slice(0, 7);

/** The name GitHub shows for every job of a complete run of this workflow, its matrix opened out. */
export function jobsOf(parsed) {
  return Object.entries(parsed.jobs).flatMap(([id, job]) => {
    const name = String(job.name ?? id);
    const matrix = job.strategy?.matrix;
    if (!matrix) return [plain(name)];
    const { include = [], exclude, ...axes } = matrix;
    if (exclude || (include.length && Object.keys(axes).length)) throw new Error(`the matrix of ${id} is of a kind this check cannot open out`);
    let cells = Object.keys(axes).length ? [{}] : [];
    for (const [key, given] of Object.entries(axes)) {
      const values = Array.isArray(given) ? given : WORKED_OUT[String(given).replace(/^\s*\$\{\{\s*|\s*\}\}\s*$/g, "")];
      if (!values) throw new Error(`the matrix of ${id} is worked out while it runs, and infra/release/tested.mjs does not know how`);
      cells = cells.flatMap((cell) => values.map((value) => ({ ...cell, [key]: value })));
    }
    return [...cells, ...include].map((cell) => plain(name.replace(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g, (_, key) => String(cell[key] ?? ""))));
  });
}
function plain(name) {
  if (name.includes("${{")) throw new Error(`the job name ${name} is worked out while it runs`);
  return name;
}

/** Every item of a paged answer that GitHub wraps in an object. */
export async function pages(gh, path, key) {
  const out = [];
  for (let page = 1; ; page += 1) {
    const answer = await gh.get(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    const some = answer[key];
    if (!Array.isArray(some)) throw new Error(`GitHub's answer holds no ${key}`);
    out.push(...some);
    if (!some.length || out.length >= (answer.total_count ?? answer.total_commits ?? 0)) return out;
  }
}

const jobsRan = (gh, repo, run) => pages(gh, `repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, "jobs");
const at = (when) => Date.parse(when ?? "") || 0;

/** The last complete run of a workflow on this commit; a run started again counts from when it was. */
async function lastRun(gh, repo, file, sha) {
  const runs = await pages(gh, `repos/${repo}/actions/workflows/${file}/runs?branch=main&head_sha=${sha}`, "workflow_runs");
  return runs.filter((r) => COMPLETE.includes(r.event) && r.head_sha === sha && r.head_branch === "main")
    .sort((a, b) => at(b.run_started_at) - at(a.run_started_at) || b.id - a.id)[0] ?? null;
}

/** What is wrong with a finished run: each job it should have and did not pass, by name. */
export function judgeRun(run, jobs, expected) {
  const which = `${run.name} on ${short(run.head_sha)}`;
  const problems = expected.filter((name) => !jobs.some((j) => j.name === name)).map((name) => `${which}: ${name} did not run`);
  for (const job of jobs) if (job.conclusion !== "success") problems.push(`${which}: ${job.name} ended as ${job.conclusion ?? "unfinished"}, not success`);
  if (!problems.length && run.conclusion !== "success") problems.push(`${which} ended as ${run.conclusion}, though each of its jobs passed`);
  return problems;
}

/** A judge of one commit. It can be asked again and again while runs finish, and reads each finished run's reports once. */
export async function judge({ gh, repo, sha, root }) {
  const { parse } = await import("yaml"); // the one thing here that needs an install; the rest of infra/release.mjs does without
  const tree = (() => {
    try { return gitTree(root, sha); } catch { throw new Error(`this checkout does not hold commit ${short(sha)}; fetch it first`); }
  })();
  const overlay = parseOverlay(tree.read(OVERLAY_PATH));
  const expected = Object.fromEntries(SUITES.map((file) => {
    const text = tree.read(`.github/workflows/${file}`);
    if (text === null) throw new Error(`commit ${short(sha)} has no .github/workflows/${file}`);
    return [file, jobsOf(parse(text))];
  }));
  const locks = new Map();

  /** The locked tests against that commit's own lock, from the run's own reports. */
  async function locked(run) {
    const key = `${run.id}.${run.run_attempt}`;
    if (!locks.has(key)) {
      const verdict = overlay.enabled ? reconcileCommit(tree, await readRun(gh, repo, run, overlay), overlay) : { state: "failure", problems: ["the acceptance lock is switched off"] };
      const said = verdict.problems.map((p) => p.split("\n")[0].slice(0, 300));
      locks.set(key, verdict.state === "success" ? [] : [`the locked acceptance tests do not hold on ${short(sha)}: ${said.slice(0, 10).join("; ") || "no result to judge"}${said.length > 10 ? `; and ${said.length - 10} more` : ""}`]);
    }
    return locks.get(key);
  }

  /**
   * The review gate's own judgement of a `Build` opens or closes the issue read
   * below, so it has to have finished. GitHub starts none after a run that a
   * workflow's own token started, as this one's does (tried 2026-12-26, run
   * 52020564056): that `Build` stands on the judgement above, which is the same
   * one, and an issue still open holds the release whoever opened it.
   */
  async function reconciled(finished) {
    const since = encodeURIComponent(`>=${new Date(finished).toISOString().slice(0, 19)}Z`);
    const after = (await pages(gh, `repos/${repo}/actions/workflows/review-gate.yml/runs?event=workflow_run&created=${since}`, "workflow_runs"))
      .filter((r) => r.event === "workflow_run" && at(r.created_at) >= finished).sort((a, b) => at(a.created_at) - at(b.created_at));
    for (const run of after) {
      const job = (await jobsRan(gh, repo, run)).find((j) => j.name === RECONCILES);
      if (job?.conclusion === "success") return true;
    }
    return false;
  }

  /**
   * `problems` cannot be waited out. `waiting` can: a run that is under way or,
   * with `missing`, one nobody has started. `evidence` is what was found good.
   */
  return async function look() {
    const problems = [], waiting = [], missing = [], evidence = [];
    for (const label of HOLDS) {
      const open = (await gh.get(`repos/${repo}/issues?state=open&labels=${encodeURIComponent(label)}&per_page=100`)).filter((i) => !i.pull_request);
      for (const i of open) problems.push(`Issue #${i.number}, labelled ${label}, is open and holds every release`);
    }
    for (const file of SUITES) {
      const run = await lastRun(gh, repo, file, sha);
      if (!run) { missing.push(file); waiting.push(`no complete run of ${file} exists on ${short(sha)}`); continue; }
      if (run.status !== "completed") { waiting.push(`${run.name} is still running on ${short(sha)}: ${run.html_url}`); continue; }
      const jobs = await jobsRan(gh, repo, run);
      const wrong = judgeRun(run, jobs, expected[file]);
      if (!wrong.length && file === "build.yml") {
        wrong.push(...await locked(run));
        const finished = Math.max(...jobs.map((j) => at(j.completed_at))) || at(run.updated_at);
        if (!wrong.length && run.actor?.login !== BOT && !await reconciled(finished)) waiting.push(`the review gate has not finished reconciling ${run.name} on ${short(sha)} with the lock`);
      }
      problems.push(...wrong);
      if (!wrong.length) evidence.push({ name: run.name, url: run.html_url, attempts: run.run_attempt ?? 1 });
    }
    return { problems, waiting, missing, evidence };
  };
}
