/**
 * What the locked tests of "How Overhype.me is changed, released, run and
 * recovered on AWS" share (docs/plans/PLAN_SDLC.md, Issue #2386). LOCKED with
 * them: .agents/acceptance/sdlc.json lists it.
 *
 * Nothing here reaches AWS or GitHub. A stand-in answers for GitHub, a folder
 * of records stands in for production, and a workflow is run here as GitHub
 * runs it. The tests hold the build to these names and to nothing behind them:
 *  - `.github/workflows/release.yml`, started by hand, whose job in the
 *    `production` environment is what David is asked to approve;
 *  - `infra/release.mjs`, which every step of it that decides or changes
 *    anything runs. Jobs hand each other facts as job outputs;
 *  - `node infra/release.mjs change --plan <terraform show -json>`, the public
 *    summary of a planned change;
 *  - the records of the `record` provider (awsHostingKit.ts), at `Records` below.
 */
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { parse, stringify } from "yaml";
import { expect } from "./fixture";
import { REPO, REPOSITORY, REVIEWER } from "./awsHostingKit";

// ── Everything made here is removed here ─────────────────────────────

const undo: Array<() => void> = [];
export function tidy(): void {
  for (const step of undo.splice(0).reverse()) { try { step(); } catch (err) { console.warn(`[sdlc kit] clean-up: ${String(err)}`); } }
}
export function folder(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `sdlc-${label}-`));
  undo.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const digest = (): string => `sha256:${randomBytes(32).toString("hex")}`;
export const commit = (): string => randomBytes(20).toString("hex");
export const HEAD = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }).trim();
const read = (file: string): string => fs.readFileSync(path.join(REPO, file), "utf8");

export interface Said { status: number; said: string }
/** Runs one of the repository's own commands. Never the synchronous call: the stand-in for GitHub answers from this process. */
export function command(file: string, args: string[], env: Record<string, string> = {}): Promise<Said> {
  expect(fs.existsSync(path.join(REPO, file)), `the command exists: ${file}`).toBe(true);
  return run("node", ["--import", "tsx/esm", path.join(REPO, file), ...args], env);
}
function run(bin: string, args: string[], env: Record<string, string>): Promise<Said> {
  return new Promise((resolve) => {
    // From the server's folder, where `tsx` is.
    execFile(bin, args, { cwd: bin === "node" ? path.join(REPO, "artifacts/api-server") : REPO, timeout: 120_000, maxBuffer: 64 * 1024 * 1024, env: { PATH: process.env["PATH"], HOME: process.env["HOME"], ...env } as NodeJS.ProcessEnv },
      (err, stdout, stderr) => resolve({ status: err ? Number(err.code) || 1 : 0, said: stdout + stderr }));
  });
}

/** This commit's tracked files in a folder of their own, to be changed. Documents' pictures and stored recordings are left out. */
export function copyOfRepository(): string {
  const dir = folder("repository");
  execFileSync("bash", ["-c", `git archive HEAD -- . ':!docs/plans/assets' ':!artifacts/*/scripts/fixtures' ':!artifacts/*/public' | tar -x -C "$0"`, dir], { cwd: REPO });
  return dir;
}

// ── Workflows, read as GitHub reads them ─────────────────────────────

type Json = Record<string, unknown>;
export interface Step { id?: string; name?: string; if?: unknown; uses?: string; run?: string; env?: Json; with?: Json; "continue-on-error"?: unknown }
export interface Job { name?: string; needs?: string | string[]; if?: unknown; environment?: unknown; uses?: string; env?: Json; steps?: Step[]; outputs?: Json; strategy?: { matrix?: unknown } }
export interface Workflow { name?: string; on: Json; env?: Json; jobs: Record<string, Job> }
export const workflow = (file: string, root = REPO): Workflow => parse(fs.readFileSync(path.join(root, ".github/workflows", file), "utf8")) as Workflow;
export const writeWorkflow = (root: string, file: string, w: unknown): void => fs.writeFileSync(path.join(root, ".github/workflows", file), stringify(w));
export const workflowFiles = (root = REPO): string[] => fs.readdirSync(path.join(root, ".github/workflows")).filter((f) => /\.ya?ml$/.test(f));
/** The environment a job names, as a value or as `{ name }`. */
export const environmentOf = (job: Job): string => { const e = job.environment; return String((typeof e === "object" && e ? (e as Json)["name"] : e) ?? ""); };
const needsOf = (job: Job): string[] => (job.needs === undefined ? [] : ([] as string[]).concat(job.needs));

interface Contexts extends Json { needs?: Record<string, { result: string; outputs: Json }> }
type Status = { failed: boolean };
/** One of GitHub's expressions: its operators, its literals, and the functions these workflows use. */
export function evaluate(source: string, contexts: Contexts, status: Status = { failed: false }): unknown {
  const tokens = source.match(/'(?:[^']|'')*'|==|!=|<=|>=|&&|\|\||[()[\],.!<>*]|-?\d+(?:\.\d+)?|[A-Za-z_][\w-]*/g) ?? [];
  let at = 0;
  const take = (t: string): boolean => (tokens[at] === t ? (at += 1, true) : false);
  const must = (t: string): void => { if (!take(t)) throw new Error(`GitHub's expression cannot be read at ${tokens[at] ?? "its end"}: ${source}`); };
  const text = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const number = (v: unknown): number => (typeof v === "number" ? v : typeof v === "boolean" ? Number(v) : v === null || v === undefined || v === "" ? 0 : Number(v));
  const same = (a: unknown, b: unknown): boolean => (typeof a === typeof b && typeof a !== "object" ? text(a).toLowerCase() === text(b).toLowerCase() : number(a) === number(b));
  const functions: Record<string, (...a: unknown[]) => unknown> = {
    success: () => !status.failed, failure: () => status.failed, always: () => true, cancelled: () => false,
    contains: (a, b) => (Array.isArray(a) ? a.some((x) => same(x, b)) : text(a).toLowerCase().includes(text(b).toLowerCase())),
    startswith: (a, b) => text(a).toLowerCase().startsWith(text(b).toLowerCase()), endswith: (a, b) => text(a).toLowerCase().endsWith(text(b).toLowerCase()),
    format: (f, ...a) => text(f).replace(/\{(\d+)\}/g, (_, i: string) => text(a[Number(i)])),
    join: (a, by = ",") => (Array.isArray(a) ? a.map(text).join(text(by)) : text(a)), tojson: (a) => JSON.stringify(a), fromjson: (a) => JSON.parse(text(a)) as unknown,
  };
  const list = (end: string): unknown[] => { const out: unknown[] = []; while (!take(end)) { out.push(or()); if (tokens[at] !== end) must(","); } return out; };
  function value(): unknown {
    const t = tokens[at];
    at += 1;
    if (t === undefined) throw new Error(`GitHub's expression ends too soon: ${source}`);
    if (t === "!") return !value();
    if (t === "(") { const v = or(); must(")"); return v; }
    if (t.startsWith("'")) return t.slice(1, -1).replaceAll("''", "'");
    if (/^-?\d/.test(t)) return Number(t);
    if (["true", "false", "null"].includes(t)) return JSON.parse(t) as unknown;
    if (take("(")) {
      const f = functions[t.toLowerCase()];
      if (!f) throw new Error(`the acceptance tests do not know GitHub's function ${t}: ${source}`);
      return f(...list(")"));
    }
    let v: unknown = contexts[t];
    for (;;) {
      if (take(".")) { const key = tokens[at++]!; v = key === "*" ? Object.values((v ?? {}) as Json) : Array.isArray(v) ? v.map((x) => (x as Json)[key]) : (v as Json | undefined)?.[key]; }
      else if (take("[")) { const key = or(); must("]"); v = (v as Json | undefined)?.[text(key)]; }
      else return v ?? null;
    }
  }
  function compare(): unknown {
    let v = value();
    for (;;) {
      if (take("==")) v = same(v, value()); else if (take("!=")) v = !same(v, value());
      else if (take(">=")) v = number(v) >= number(value()); else if (take("<=")) v = number(v) <= number(value());
      else if (take(">")) v = number(v) > number(value()); else if (take("<")) v = number(v) < number(value());
      else return v;
    }
  }
  function and(): unknown { let v = compare(); while (take("&&")) { const next = compare(); v = v ? next : v; } return v; }
  function or(): unknown { let v = and(); while (take("||")) { const next = and(); v = v ? v : next; } return v; }
  const v = or();
  if (at !== tokens.length) throw new Error(`GitHub's expression cannot be read at ${tokens[at]}: ${source}`);
  return v;
}
/** A value with every `${{ }}` in it worked out. */
const fill = (v: unknown, c: Contexts, s?: Status): string => String(v ?? "").replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e: string) => { const r = evaluate(e, c, s); return typeof r === "object" && r ? JSON.stringify(r) : String(r ?? ""); });
/** Whether a job or a step runs. Without a status function of its own, a condition also needs success. */
export function runs(condition: unknown, c: Contexts, s: Status): boolean {
  const e = condition === undefined ? "success()" : String(condition).replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, "$1");
  return Boolean(evaluate(/\b(success|failure|always|cancelled)\s*\(/i.test(e) ? e : `success() && (${e})`, c, s));
}
/** A workflow's jobs in an order their needs allow. */
export function inOrder(w: Workflow): Array<[string, Job]> {
  const out: Array<[string, Job]> = [];
  const visit = (id: string): void => { if (out.some(([x]) => x === id)) return; for (const n of needsOf(w.jobs[id]!)) visit(n); out.push([id, w.jobs[id]!]); };
  Object.keys(w.jobs).forEach(visit);
  return out;
}
/** Every job of a complete run, by the name GitHub shows, its matrix opened out. */
export function jobNames(file: string): string[] {
  const w = workflow(file);
  // acceptance.yml's own answer to "both".
  const needs = { plan: { result: "success", outputs: { variants: '["fresh","fixture"]', controls: "true" } } };
  return Object.entries(w.jobs).flatMap(([id, job]) => {
    const matrix = (job.strategy?.matrix ?? null) as Json | null;
    if (!matrix) return [job.name ?? id];
    const { include = [], ...axes } = matrix;
    let cells: Json[] = Object.keys(axes).length ? [{}] : [];
    for (const [k, v] of Object.entries(axes)) {
      const values = (typeof v === "string" ? evaluate(v.replace(/^\s*\$\{\{|\}\}\s*$/g, ""), { needs }) : v) as unknown[];
      cells = cells.flatMap((c) => values.map((x) => ({ ...c, [k]: x })));
    }
    return [...cells, ...(include as Json[])].map((cell) => fill(job.name ?? id, { matrix: cell, needs }));
  });
}

// ── A stand-in for GitHub ────────────────────────────────────────────

export interface RunJob { id: number; name: string; status: string; conclusion: string; run_attempt: number }
export interface Run { id: number; file: string; event: string; sha: string; attempt: number; conclusion: string; jobs: RunJob[]; earlier?: RunJob[]; reports?: unknown[] }
export const LABELS = ["main-red", "release-red", "acceptance-lock: default branch"];
const SUITES = { build: "build.yml", acceptance: "acceptance.yml", rendering: "rendering.yml" } as const;

/** The reports a complete Build of this commit leaves: every locked test accounted for, each in its manifest's own state. */
export function lockedReports(spoil?: (test: { status: string; expectedStatus: string; results: Array<{ status: string }> }) => void): unknown[] {
  const lock = execFileSync("node", ["scripts/acceptance-lock.mjs", "hash", "--ref", "HEAD"], { cwd: REPO, encoding: "utf8" }).match(/^[0-9a-f]{64}/)![0];
  const dir = ".agents/acceptance";
  const reported = new Set<string>(); // one test may answer for several items, and is reported once
  const suites = fs.readdirSync(path.join(REPO, dir)).filter((f) => f.endsWith(".json")).flatMap((f) =>
    Object.entries((JSON.parse(read(`${dir}/${f}`)) as { items: Record<string, { state: string; tests: Array<{ file: string; title: string }> }> }).items).flatMap(([item, it]) => it.tests.filter((t) => { const key = `${t.file} ${t.title}`; return reported.has(key) ? false : reported.add(key); }).map((t) => {
      const pending = it.state === "pending";
      const error = { message: "not built yet", location: { file: t.file, line: 1, column: 1 } };
      const test = { status: "expected", expectedStatus: pending ? "failed" : "passed", annotations: [{ type: "acceptance-lock", description: lock }],
        results: [{ status: pending ? "failed" : "passed", errors: pending ? [error] : [], steps: pending ? [{ title: `${item} obligation`, error }] : [] }] };
      const titles = t.title.split(" › ");
      const leaf = { title: titles.pop()!, file: t.file, ok: true, tests: [test] };
      const inner = titles.reduceRight<Json>((s, title) => ({ title, file: t.file, suites: [s] }), { title: "", file: t.file, specs: [leaf] });
      return { suite: { title: t.file, file: t.file, suites: [inner] }, test, pending };
    })));
  if (spoil) spoil(suites.find((s) => !s.pending)!.test);
  return [{ config: { metadata: { ci: { commitHash: HEAD } } }, suites: suites.map((s) => s.suite) }];
}
function zipOf(reports: unknown[]): Buffer {
  const dir = folder("reports");
  reports.forEach((r, i) => fs.writeFileSync(path.join(dir, `report-${i}.json`), JSON.stringify(r)));
  execFileSync("zip", ["-qr", "all.zip", "."], { cwd: dir });
  return fs.readFileSync(path.join(dir, "all.zip"));
}

/**
 * GitHub's API, as far as a release needs it: the runs, their jobs, attempts and
 * artifacts, issues, the repository's own files at this commit, environments and
 * approvals. What it does not know is a 404, and `unknown` says what was asked.
 */
export class GitHub {
  runs: Run[] = [];
  issues: Array<{ number: number; title: string; body: string; state: string; labels: string[] }> = [];
  approvals: Array<{ state: string; by: string }> = [];
  /** Everything anybody wrote to it, in full. */
  written: string[] = [];
  unknown = new Set<string>();
  /** Paths that answer with an error, as when GitHub is in trouble. */
  broken: RegExp | null = null;
  url = "";
  private next = 5_000;
  /** What a run started on request turns out like: by default the same as the one there is. */
  again: (file: string) => Run | null = (file) => { const last = this.runs.findLast((r) => r.file === file); return last ? { ...last, id: this.next++, event: "workflow_dispatch" } : this.complete(file); };
  static async open(): Promise<GitHub> {
    const hub = new GitHub();
    const server = http.createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (d: Buffer) => parts.push(d)).on("end", () => {
        const url = new URL(req.url ?? "/", "http://x");
        const [status, body] = hub.answer(req.method ?? "GET", url, Buffer.concat(parts).toString("utf8"));
        res.writeHead(status, { "content-type": Buffer.isBuffer(body) ? "application/zip" : "application/json" }).end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
      });
    });
    await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
    undo.push(() => { server.closeAllConnections(); server.close(); });
    hub.url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    return hub;
  }
  /** A complete run of a workflow on this commit, every job of it green. */
  complete(file: string, over: Partial<Run> = {}): Run {
    const id = over.id ?? this.next++;
    const jobs = jobNames(file).map((name, i) => ({ id: id * 100 + i, name, status: "completed", conclusion: "success", run_attempt: 1 }));
    return { id, file, event: "schedule", sha: HEAD, attempt: 1, conclusion: "success", jobs, ...(file === SUITES.build ? { reports: lockedReports() } : {}), ...over };
  }
  /** Every suite green on this commit, and the reconciliation that follows `Build` finished. */
  allGreen(): void { this.runs = [...Object.values(SUITES).map((f) => this.complete(f)), this.complete("review-gate.yml", { event: "workflow_run", reports: undefined })]; }
  of(suite: keyof typeof SUITES): Run { return this.runs.find((r) => r.file === SUITES[suite])!; }
  job(suite: keyof typeof SUITES, name: string): RunJob { const j = this.of(suite).jobs.find((x) => x.name === name); expect(j, `${SUITES[suite]} still has the job ${name}`).toBeDefined(); return j!; }
  hold(label: string): number { const number = 9_000 + this.issues.length; this.issues.push({ number, title: `held by ${label}`, body: "", state: "open", labels: [label] }); return number; }

  private shown(r: Run): Json {
    const w = workflow(r.file);
    const at = new Date(Date.UTC(2026, 11, 26, 9, 0, r.id % 60)).toISOString();
    return { id: r.id, name: w.name, path: `.github/workflows/${r.file}`, workflow_id: r.file, event: r.event, head_sha: r.sha, head_branch: "main", run_attempt: r.attempt, run_number: r.id, status: "completed", conclusion: r.conclusion,
      created_at: at, run_started_at: at, updated_at: at, html_url: `https://github.example/${REPOSITORY}/actions/runs/${r.id}`, head_repository: { full_name: REPOSITORY }, repository: { full_name: REPOSITORY }, pull_requests: [] };
  }
  private answer(method: string, url: URL, body: string): [number, Json | Json[] | Buffer] {
    const at = decodeURIComponent(url.pathname).replace(`/repos/${REPOSITORY}`, "") || "/";
    const q = url.searchParams;
    if (this.broken?.test(at)) return [502, { message: "Bad Gateway" }];
    if (method !== "GET") {
      this.written.push(`${method} ${at} ${body}`);
      const file = at.match(/^\/actions\/workflows\/([^/]+)\/dispatches$/)?.[1];
      if (file) { const r = this.again(file); if (r) this.runs.push(r); return [204, {}]; }
      const sent = (body ? JSON.parse(body) : {}) as { title?: string; body?: string; labels?: string[]; state?: string };
      if (at === "/issues") { const number = 9_000 + this.issues.length; this.issues.push({ number, title: sent.title ?? "", body: sent.body ?? "", state: "open", labels: sent.labels ?? [] }); return [201, { number, id: number }]; }
      const issue = this.issues.find((i) => at === `/issues/${i.number}`);
      if (issue) { Object.assign(issue, sent); return [200, { number: issue.number }]; }
      return [201, { id: this.next++, number: this.next++ }];
    }
    const page = <T,>(all: T[]): T[] => { const per = Number(q.get("per_page") ?? 30); return all.slice((Number(q.get("page") ?? 1) - 1) * per, Number(q.get("page") ?? 1) * per); };
    const listed = (runs: Run[]): [number, Json] => {
      const some = runs.map((r) => this.shown(r)).reverse().filter((r) => ([["branch", "head_branch"], ["event", "event"], ["head_sha", "head_sha"]] as const).every(([k, f]) => !q.get(k) || r[f] === q.get(k)) && (!q.get("status") || [r["status"], r["conclusion"]].includes(q.get("status"))));
      return [200, { total_count: some.length, workflow_runs: page(some) }];
    };
    const issueShown = (i: GitHub["issues"][number]): Json => ({ ...i, id: i.number, labels: i.labels.map((name) => ({ name })), html_url: `https://github.example/${REPOSITORY}/issues/${i.number}` });
    const git = (...args: string[]): string | null => { const r = spawnSync("git", args, { cwd: REPO, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); return r.status === 0 ? r.stdout : null; };
    const user = { login: REVIEWER, type: "User" };
    let m: RegExpMatchArray | null;
    if (at === "/") return [200, { full_name: REPOSITORY, default_branch: "main", private: false }];
    if (at === "/actions/runs") return listed(this.runs);
    if ((m = at.match(/^\/actions\/workflows\/([^/]+)\/runs$/))) return listed(this.runs.filter((r) => r.file === m![1]));
    if ((m = at.match(/^\/actions\/runs\/(\d+)(?:\/attempts\/(\d+))?(?:\/(jobs|artifacts|approvals|pending_deployments))?$/))) {
      const r = this.runs.find((x) => x.id === Number(m![1]));
      if (r && !m[3]) return [200, this.shown(r)];
      if (r && m[3] === "jobs") { const jobs = r.earlier && Number(m[2] ?? r.attempt) < r.attempt ? r.earlier : r.jobs; return [200, { total_count: jobs.length, jobs: page(jobs) as unknown as Json[] }]; }
      if (r && m[3] === "artifacts") { const all = r.reports ? [{ id: r.id, name: "acceptance-results", expired: false, created_at: new Date().toISOString(), archive_download_url: `${this.url}/repos/${REPOSITORY}/actions/artifacts/${r.id}/zip`, workflow_run: { id: r.id, head_sha: r.sha } }].filter((a) => !q.get("name") || q.get("name") === a.name) : []; return [200, { total_count: all.length, artifacts: all }]; }
      if (r && m[3] === "approvals") return [200, this.approvals.map((a) => ({ state: a.state, comment: "", user: { login: a.by, type: "User" }, environments: [{ name: "production" }] }))];
      if (r) return [200, []];
    }
    if ((m = at.match(/^\/actions\/artifacts\/(\d+)\/zip$/))) { const r = this.runs.find((x) => x.id === Number(m![1])); if (r?.reports) return [200, zipOf(r.reports)]; }
    if (at === "/issues") { const want = (q.get("labels") ?? "").split(",").filter(Boolean); return [200, page(this.issues.filter((i) => (q.get("state") === "all" || i.state === (q.get("state") ?? "open")) && want.every((l) => i.labels.includes(l)))).map(issueShown)]; }
    if ((m = at.match(/^\/issues\/(\d+)(\/comments)?$/))) { const i = this.issues.find((x) => x.number === Number(m![1])); if (i) return [200, m[2] ? [] : issueShown(i)]; }
    if (at === "/environments/production") return [200, { name: "production", protection_rules: [{ type: "required_reviewers", prevent_self_review: false, reviewers: [{ type: "User", reviewer: user }] }] }];
    if (/^\/(branches\/main|commits\/(main|HEAD))$/.test(at) || at === `/commits/${HEAD}`) return [200, { name: "main", sha: HEAD, commit: { sha: HEAD, message: "A change", tree: { sha: HEAD } }, parents: [] }];
    if (at === "/git/ref/heads/main" || at === "/git/refs/heads/main") return [200, { ref: "refs/heads/main", object: { sha: HEAD, type: "commit" } }];
    if (at === `/git/commits/${HEAD}`) return [200, { sha: HEAD, message: "A change", tree: { sha: HEAD }, parents: [] }];
    if (at.startsWith("/compare/")) return [200, { status: "ahead", ahead_by: 1, behind_by: 0, total_commits: 1, commits: [{ sha: HEAD, commit: { message: "A change (#1)" } }], files: [] }];
    if ((m = at.match(/^\/git\/trees\/(.+)$/)) && [HEAD, "main"].includes(m[1]!)) return [200, { sha: HEAD, truncated: false, tree: git("ls-tree", "-r", "--name-only", "HEAD")!.split("\n").filter(Boolean).map((p) => ({ path: p, type: "blob", mode: "100644" })) }];
    if ((m = at.match(/^\/contents\/(.+)$/)) && [HEAD, "main", null].includes(q.get("ref"))) {
      const text = git("show", `HEAD:${m[1]}`);
      if (text !== null && !text.startsWith("tree ")) return [200, { type: "file", path: m[1], encoding: "base64", content: Buffer.from(text).toString("base64") }];
      const names = git("ls-tree", "--name-only", "HEAD", `${m[1]}/`);
      if (names) return [200, names.split("\n").filter(Boolean).map((p) => ({ type: "file", path: p, name: p.split("/").pop()! }))];
    }
    this.unknown.add(at);
    return [404, { message: "Not Found" }];
  }
}

// ── What staging and production say of themselves ────────────────────

/**
 * The `record` provider's folder, which awsHostingKit.ts's controller also uses. For a release it holds:
 *  - `images/<commit>.json`: `{ image, worker }`, the digests this commit's build made;
 *  - `sites/staging.json`: the commit staging runs, `image`, `worker`, and `checks` and `migrations`, each `passed` or not;
 *  - `sites/production.json`: the commit production runs. A release writes it;
 *  - `production-answer.json`: production's one small answer: `{ release, migrated, settings: { <name>: <has a value> }, earlierVersion }`,
 *    or `{ error }` when it could not give one.
 */
export class Records {
  readonly dir = folder("records");
  readonly image = digest();
  readonly worker = digest();
  readonly before = commit();
  constructor() {
    const site = (which: string, sha: string) => ({ host: `${which}.overhype.me`, url: "http://127.0.0.1:9", commit: sha, database: which, bucket: which, prefix: "" });
    this.write(`images/${HEAD}.json`, { image: this.image, worker: this.worker });
    this.write("sites/staging.json", { ...site("staging", HEAD), image: this.image, worker: this.worker, checks: "passed", migrations: "passed" });
    this.write("sites/production.json", { ...site("production", this.before), image: digest(), worker: digest() });
    this.write("production-answer.json", { release: this.before, migrated: "0255", settings: { SITE_BASE_URL: true, DATABASE_URL: true }, earlierVersion: "passed" });
  }
  write(file: string, value: unknown): void { const to = path.join(this.dir, file); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, typeof value === "string" ? value : JSON.stringify(value)); }
  change(file: string, over: Json): void { this.write(file, { ...(JSON.parse(fs.readFileSync(path.join(this.dir, file), "utf8")) as Json), ...over }); }
  get released(): string { return (JSON.parse(fs.readFileSync(path.join(this.dir, "sites/production.json"), "utf8")) as { commit: string }).commit; }
}

// ── One run of the release workflow ──────────────────────────────────

/** A secret and a member's address no public place may show. */
export const PLANTED = { secret: "whsec_9f2kPLANTEDq7Zt0", address: "casey.planted@example.test" };
/** What changes production from outside `infra/release.mjs`. */
const REACHES = /\b(wrangler\s+(deploy|publish)|terraform\s+(apply|destroy)|controller\.mjs|aws\s+(ecs|lambda|s3|rds|ssm)\s)/;

/**
 * `release.yml`, run as GitHub runs it: its jobs in the order of their needs,
 * each when its condition holds; steps of a job until one fails. Steps that run
 * `infra/release.mjs` are run; the others, which fetch the code or sign in, are
 * taken to have worked. A job in the `production` environment whose turn comes
 * is a request in front of David, and waits.
 *
 * It says what GitHub is documented to do. That GitHub does it is shown on a
 * real protected environment (the plan's part 3), not here.
 */
export class Release {
  readonly id = 4_001;
  private attemptNumber = 0;
  private done = new Map<string, { result: string; outputs: Json }>();
  private waiting: Array<[string, Job]> = [];
  /** Everything the run printed, its summary included. */
  said = "";
  constructor(private readonly hub: GitHub, private readonly records: Records) {
    expect(fs.existsSync(path.join(REPO, ".github/workflows/release.yml")), "there is a release workflow: .github/workflows/release.yml").toBe(true);
    hub.runs.push({ id: this.id, file: "release.yml", event: "workflow_dispatch", sha: HEAD, attempt: 1, conclusion: "", jobs: [] });
  }
  private contexts(job: Job, env: Json, steps: Json): Contexts {
    return { github: { event_name: "workflow_dispatch", ref: "refs/heads/main", ref_name: "main", sha: HEAD, run_id: this.id, run_attempt: this.attemptNumber, repository: REPOSITORY, actor: "the-requester", token: "the-requester", server_url: "https://github.example", api_url: this.hub.url, workspace: REPO, event: { inputs: {}, repository: { full_name: REPOSITORY, default_branch: "main" } } },
      needs: Object.fromEntries(needsOf(job).map((n) => [n, this.done.get(n) ?? { result: "", outputs: {} }])), inputs: {}, vars: {}, secrets: new Proxy({}, { get: (_, k) => (k === "GITHUB_TOKEN" ? "the-requester" : PLANTED.secret) }), env, steps, matrix: {}, strategy: {}, runner: { temp: this.records.dir, os: "Linux" }, job: {} };
  }
  /** Starts the workflow, or re-runs all of it, or only the job David approves and what follows it. True when that puts a request in front of him. */
  async start(what: "all" | "approval alone" = "all"): Promise<boolean> {
    this.attemptNumber += 1;
    this.waiting = [];
    this.hub.runs.find((r) => r.id === this.id)!.attempt = this.attemptNumber;
    this.hub.approvals = [];
    const w = workflow("release.yml");
    const again = new Set(inOrder(w).filter(([, j]) => this.asks(j)).map(([id]) => id));
    expect(again.size, "a job of it is in the production environment").toBeGreaterThan(0);
    for (const [id, job] of inOrder(w)) if (needsOf(job).some((n) => again.has(n))) again.add(id);
    // Whatever is not run again keeps its earlier result and outputs.
    for (const [id] of inOrder(w)) if (what === "all" || again.has(id)) this.done.delete(id);
    await this.on(w);
    return this.waiting.length > 0;
  }
  /** David approves what waits. True when production is changed. */
  async approve(): Promise<boolean> {
    this.hub.approvals = [{ state: "approved", by: REVIEWER }];
    const w = workflow("release.yml");
    let reached = false;
    while (this.waiting.length) {
      for (const [id, job] of this.waiting.splice(0)) reached = (await this.run(id, job, w)) || reached;
      reached = (await this.on(w)) || reached;
    }
    return reached || this.records.released !== this.records.before;
  }
  private asks(job: Job): boolean { return fill(environmentOf(job), this.contexts(job, {}, {})) === "production"; }
  /** Runs every job whose turn has come, and holds the ones David must approve. */
  private async on(w: Workflow): Promise<boolean> {
    let reached = false;
    for (const [id, job] of inOrder(w)) {
      const needs = needsOf(job).map((n) => this.done.get(n));
      if (this.done.has(id) || this.waiting.some(([x]) => x === id) || needs.some((n) => !n)) continue;
      const failed = needs.some((n) => n!.result !== "success");
      if (!runs(job.if, this.contexts(job, {}, {}), { failed })) this.done.set(id, { result: "skipped", outputs: {} });
      else if (this.asks(job)) this.waiting.push([id, job]);
      else reached = (await this.run(id, job, w)) || reached;
    }
    return reached;
  }
  private async run(id: string, job: Job, w: Workflow): Promise<boolean> {
    expect(job.steps, `${id} has steps of its own, which these tests can run`).toBeDefined();
    const steps: Record<string, { outputs: Json; outcome: string; conclusion: string }> = {};
    const status = { failed: false };
    let reached = false;
    for (const step of job.steps!) {
      const outer = this.contexts(job, {}, steps);
      const filled = (e: Json | undefined): Json => Object.fromEntries(Object.entries(e ?? {}).map(([k, v]) => [k, fill(v, outer, status)]));
      const env = { ...filled(w.env), ...filled(job.env), ...filled(step.env) };
      const contexts = this.contexts(job, env, steps);
      if (!runs(step.if, contexts, status)) continue;
      const script = fill(step.run, contexts, status);
      if (REACHES.test(script) || REACHES.test(`wrangler ${String(step.with?.["command"] ?? "")}`)) reached = true;
      if (!script.includes("infra/release.mjs")) continue;
      const files = folder("step");
      const [output, summary] = [path.join(files, "output"), path.join(files, "summary")];
      [output, summary].forEach((f) => fs.writeFileSync(f, ""));
      const r = await run("bash", ["-e", "-o", "pipefail", "-c", script], { ...(env as Record<string, string>),
        CI: "true", GITHUB_ACTIONS: "true", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, GITHUB_ENV: path.join(files, "env"), GITHUB_API_URL: this.hub.url, GITHUB_REPOSITORY: REPOSITORY, GITHUB_SHA: HEAD, GITHUB_REF: "refs/heads/main", GITHUB_REF_NAME: "main",
        GITHUB_RUN_ID: String(this.id), GITHUB_RUN_ATTEMPT: String(this.attemptNumber), GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_JOB: id, GITHUB_ACTOR: "the-requester", GITHUB_WORKSPACE: REPO, GITHUB_SERVER_URL: "https://github.example", GITHUB_TOKEN: "the-requester", GH_TOKEN: "the-requester", RUNNER_TEMP: files,
        HOSTING_PROVIDER: "record", HOSTING_STATE_DIR: this.records.dir, RELEASE_POLL_MS: "50", RELEASE_WAIT_MS: "2000" });
      const outputs = outputsIn(fs.readFileSync(output, "utf8"));
      this.said += `${r.said}\n${fs.readFileSync(summary, "utf8")}\n${JSON.stringify(outputs)}\n`;
      const ok = r.status === 0;
      const allowed = !ok && step["continue-on-error"] !== undefined && fill(step["continue-on-error"], contexts) === "true";
      if (step.id) steps[step.id] = { outputs, outcome: ok ? "success" : "failure", conclusion: ok || allowed ? "success" : "failure" };
      if (!ok && !allowed) status.failed = true;
    }
    const at = this.contexts(job, {}, steps);
    this.done.set(id, { result: status.failed ? "failure" : "success", outputs: Object.fromEntries(Object.entries(job.outputs ?? {}).map(([k, v]) => [k, fill(v, at, status)])) });
    return reached;
  }
}
/** What a step wrote to GITHUB_OUTPUT, in either of its two forms. */
function outputsIn(text: string): Json {
  const out: Json = {};
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const long = lines[i]!.match(/^([\w-]+)<<(.+)$/);
    if (long) { const end = lines.indexOf(long[2]!, i + 1); out[long[1]!] = lines.slice(i + 1, end).join("\n"); i = end; continue; }
    const short = lines[i]!.match(/^([\w-]+)=(.*)$/);
    if (short) out[short[1]!] = short[2]!;
  }
  return out;
}

/** The operator's own code with every AWS client replaced by one that writes down what it was asked. */
export function askOperator(request: Json): { ok: boolean; calls: string[] } {
  const dir = folder("operator");
  fs.writeFileSync(path.join(dir, "boto3.py"), `calls = []
class Client:
    def __init__(self, name): self.name = name
    def __getattr__(self, act):
        def call(**kw):
            calls.append(self.name + "." + act)
            return {}
        return call
def client(name, *a, **k): return Client(name)
`);
  const names = [...read("infra/prod/operator/menu.py").matchAll(/os\.environ\["([A-Z_]+)"\]/g)].map((m) => m[1]!);
  const out = execFileSync("python3", ["-c", `import json, sys
sys.path[:0] = [sys.argv[1], sys.argv[2]]
import boto3, menu
context = type("Context", (), {"aws_request_id": "acceptance"})()
reply = menu.handler(json.loads(sys.argv[3]), context)
print(json.dumps({"ok": reply["ok"], "calls": [c for c in boto3.calls if not c.startswith("logs.")]}))`, dir, path.join(REPO, "infra/prod/operator"), JSON.stringify(request)],
  { encoding: "utf8", env: { PATH: process.env["PATH"], PYTHONDONTWRITEBYTECODE: "1", ...Object.fromEntries(names.map((n) => [n, "1"])) } as unknown as NodeJS.ProcessEnv });
  return JSON.parse(out) as { ok: boolean; calls: string[] };
}
