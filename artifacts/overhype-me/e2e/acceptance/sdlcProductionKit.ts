/**
 * What the locked tests of going back and of returning to service share
 * (docs/plans/PLAN_SDLC.md, Issue #2386, increments 3 and 4). LOCKED with
 * them: .agents/acceptance/sdlc.json lists it.
 *
 * Production here is this machine: the app's own image in its roles, a database
 * and an S3 server of the test's own, run by the AWS plan's controller
 * (awsHostingKit.ts) with its `containers` provider. The tests hold the
 * controller to these commands and settings, and to nothing behind them:
 *  - `watch --release <id>`: the check that follows one release, and what it does about it;
 *  - `operate <action>`: the operator's menu;
 *  - `return begin --point <pair> --reached <file>`, `return compare`, and
 *    `return switch --run <workflow run>`: at `Return` below;
 *  - HOSTING_GIT_DIR: the repository releases are commits of. The rollback floor
 *    is the newest commit of its `main` that changed `infra/rollback-floor.json`;
 *  - HOSTING_ALERT_URL: where David's phone is rung, one POST a ring;
 *  - HOSTING_WATCH_SECONDS: how long a release is watched;
 *    The app rings there too, for what its own daily work finds;
 *  - RESEND_API_KEY and RESEND_BASE_URL, app settings of today: mail goes to the test's own server, which counts it;
 *  - HOSTING_OWNER_EMAIL, an app setting: the account the recovery makes an admin again;
 *  - STRIPE_FAKE_PAYMENTS, an app setting: what the fake Stripe account was paid, whatever the database says of it;
 *  - a site's pictures are under `<its bucket>/<its prefix>`, in `private` and `public`;
 *  - every container it starts for a site carries the label `site=<the site's name>`.
 */
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import type { Browser, Page } from "@playwright/test";
import { expect } from "./fixture";
import {
  type Approval, Controller, type Database, REPO, REPOSITORY, REVIEWER, S3, type Settings, type SiteRecord, SOON, dropAfterwards, emptyDatabase, gitHub, image, merge, name, script, seedAccounts, siteSettings, sqlOnDatabase, visitor,
} from "./awsHostingKit";
import { type Said, folder } from "./sdlcKit";
import { csrfToken, signInThroughForm, submitLoginForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { type Account, makeAccount, makeFact, type Sql } from "./walkRemovalsKit";

const API = path.join(REPO, "artifacts/api-server");
const RECORDINGS = path.join(API, "src/lib/aiDouble/recordings");
const MIGRATIONS = path.join(REPO, "lib/db/migrations");

const undo: Array<() => void> = [];
/** Takes down what these tests started that the other kits did not. */
export function takeDown(): void {
  for (const step of undo.splice(0).reverse()) { try { step(); } catch (err) { console.warn(`[production kit] clean-up: ${String(err)}`); } }
}

// ── The releases' own repository ─────────────────────────────────────

/** A repository whose `main` gains one commit for each version. */
export class History {
  readonly dir = folder("history");
  constructor() { this.git("init", "-q", "-b", "main"); this.floor("The first versions."); }
  private git(...args: string[]): string { return execFileSync("git", ["-c", "user.name=acceptance", "-c", "user.email=acceptance@example.test", ...args], { cwd: this.dir, encoding: "utf8" }).trim(); }
  private commit(message: string): string { this.git("add", "-A"); this.git("commit", "-q", "--allow-empty", "-m", message); return this.git("rev-parse", "HEAD"); }
  version(message: string): string { return this.commit(message); }
  /** A version older code must never follow. */
  floor(why: string): string {
    const file = path.join(this.dir, "infra/rollback-floor.json");
    const was = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as unknown[]) : [];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify([...was, { why }], null, 2));
    return this.commit(why);
  }
}

// ── Versions of the app, good and bad ────────────────────────────────

/** The address that makes a version with `breaks` start failing, asked of each part. Until then it is as good as any. */
const TRIGGER = "acceptance-break-now";
export interface Version {
  commit: string;
  /** Every page and answer fails, but its health does not, once `breakNow` is called. */
  breaks?: boolean;
  /** This part ends as soon as it is started, in production alone: staging has already run it. */
  neverStarts?: "api" | "web" | "worker";
  /** SQL of migrations it brings beyond this checkout's, in order. */
  migrations?: string[];
}
/** The app's image once for each version, tagged with its commit: the same app, but for what is said of it. */
export function versions(site: Production, all: Version[]): void {
  const entry = JSON.parse(execFileSync("docker", ["inspect", "-f", "{{json .Config.Entrypoint}}", image()], { encoding: "utf8" })) as string[] | null;
  for (const v of all) {
    const dir = folder("version");
    fs.cpSync(RECORDINGS, path.join(dir, "recordings"), { recursive: true });
    fs.writeFileSync(path.join(dir, "fault.mjs"), `import http from "node:http";
const emit = http.Server.prototype.emit;
let broken = false;
http.Server.prototype.emit = function (name, req, res) {
  if (name !== "request") return emit.apply(this, arguments);
  if (req.url.includes(${JSON.stringify(TRIGGER)})) { broken = true; res.writeHead(204).end(); return true; }
  if (broken && !/health/.test(req.url)) { res.writeHead(500, { "content-type": "text/plain" }).end("broken by the acceptance test"); return true; }
  return emit.apply(this, arguments);
};\n`);
    fs.writeFileSync(path.join(dir, "stop.mjs"), `if ((await fetch(${JSON.stringify(site.stopping)}).then((r) => r.text(), () => "")) === "stop") process.exit(1);\n`);
    // The role is the last argument, as every role is started.
    fs.writeFileSync(path.join(dir, "as.sh"), `#!/bin/sh\nfor role; do :; done\n${v.neverStarts ? `[ "$role" = ${v.neverStarts} ] && export NODE_OPTIONS="$NODE_OPTIONS --import=/acceptance/stop.mjs"\n` : ""}${v.breaks ? `case "$role" in api|web) export NODE_OPTIONS="$NODE_OPTIONS --import=/acceptance/fault.mjs" ;; esac\n` : ""}exec "$@"\n`);
    const folder_ = path.join(dir, "migrations");
    fs.cpSync(MIGRATIONS, folder_, { recursive: true });
    const journal = JSON.parse(fs.readFileSync(path.join(folder_, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }> };
    for (const sql of v.migrations ?? []) {
      const last = journal.entries.at(-1)!;
      const tag = `${String(last.idx + 1).padStart(4, "0")}_acceptance`;
      fs.writeFileSync(path.join(folder_, `${tag}.sql`), sql);
      journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 100_000, tag });
    }
    fs.writeFileSync(path.join(folder_, "meta/_journal.json"), JSON.stringify(journal));
    fs.writeFileSync(path.join(dir, "Dockerfile"), `FROM ${image()}\nCOPY recordings /hosting/recordings\nCOPY migrations /acceptance/migrations\nCOPY fault.mjs stop.mjs /acceptance/\nCOPY --chmod=755 as.sh /acceptance/as.sh\nENV DRIZZLE_MIGRATIONS_FOLDER=/acceptance/migrations\nLABEL commit=${v.commit}\nENTRYPOINT ${JSON.stringify(["/acceptance/as.sh", ...(entry ?? [])])}\n`);
    const r = spawnSync("docker", ["build", "-q", "-t", `${site.repository}:${v.commit}`, dir], { encoding: "utf8" });
    expect(r.status, `an image for ${v.commit}: ${r.stderr}`).toBe(0);
    undo.push(() => { for (const c of containersOf(v.commit, null)) spawnSync("docker", ["rm", "-f", c.id]); spawnSync("docker", ["rmi", "-f", `${site.repository}:${v.commit}`]); });
  }
}
/** A version's containers for one site, or for every site. */
function containersOf(commit: string, site: string | null = "production"): Array<{ id: string; role: string; running: boolean }> {
  const ids = execFileSync("docker", ["ps", "-aq", "--filter", `label=commit=${commit}`, ...(site ? ["--filter", `label=site=${site}`] : [])], { encoding: "utf8" }).split("\n").filter(Boolean);
  return ids.flatMap((id) => {
    const r = spawnSync("docker", ["inspect", "-f", '{"args":{{json .Args}},"running":{{.State.Running}}}', id], { encoding: "utf8" });
    if (r.status !== 0) return [];
    const { args, running } = JSON.parse(r.stdout) as { args: string[]; running: boolean };
    return [{ id, role: args.at(-1) ?? "", running }];
  });
}
/** The parts of a version that run in production now. */
export const partsOf = (commit: string): string[] => [...new Set(containersOf(commit).filter((c) => c.running && c.role !== "migrate").map((c) => c.role))].sort();
export const restart = (commit: string): void => { for (const c of containersOf(commit)) if (c.running) execFileSync("docker", ["restart", "-t", "5", c.id], { stdio: "pipe" }); };

// ── Production ───────────────────────────────────────────────────────

/** Production's record says more than a test site's. */
export interface Live extends SiteRecord { release: string; wayBack: { commit: string } | null }
const PART_TIMEOUT = 600_000;

export class Production {
  readonly history = new History();
  readonly repository = name("image");
  readonly rings: string[] = [];
  /** Whom the app has sent an email to, one entry a time, as the mail service received it: whatever any database says of it. */
  readonly mail: string[] = [];
  /** Asked by a version with `neverStarts`, of each part it starts. */
  stopping = "";
  private stop = false;
  private runs = 700;
  private readonly staged = new Set<string>();
  private readonly controller: Controller;
  private readonly settings: Settings;
  private constructor(readonly s3: S3, extra: Settings) {
    this.settings = { ...siteSettings(s3), HOSTING_IMAGE_REPOSITORY: this.repository, HOSTING_GIT_DIR: this.history.dir, HOSTING_WATCH_SECONDS: "20", ...extra };
    this.controller = new Controller(this.settings);
  }
  static async open(extra: Settings = {}): Promise<Production> {
    // First, and at once: without it there is nothing to build an image or a database for.
    expect(fs.existsSync(path.join(REPO, "infra/controller.mjs")), "the deployment controller exists: infra/controller.mjs").toBe(true);
    const p = new Production(await S3.open(), extra);
    const server = http.createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (d: Buffer) => parts.push(d)).on("end", () => {
        if (req.url === "/stopping") { res.end(p.stop ? "stop" : "go"); return; }
        if (req.url?.endsWith("/emails")) {
          p.mail.push(...[(JSON.parse(Buffer.concat(parts).toString("utf8")) as { to: string | string[] }).to].flat());
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: randomUUID() }));
          return;
        }
        p.rings.push(Buffer.concat(parts).toString("utf8"));
        res.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
    undo.push(() => { server.closeAllConnections(); server.close(); });
    const at = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
    p.stopping = `${at}/stopping`;
    p.settings["HOSTING_ALERT_URL"] = `${at}/ring`;
    // The app's own mail client, sending to this process: its key is made up, and not one of the kind the app keeps from sending.
    p.tell({ RESEND_API_KEY: "acceptance-made-up", RESEND_BASE_URL: at });
    return p;
  }
  /** More of the app's own settings, from the next time a part is started. */
  tell(more: Settings): void {
    this.settings["HOSTING_SITE_SETTINGS"] = JSON.stringify({ ...(JSON.parse(this.settings["HOSTING_SITE_SETTINGS"]!) as Settings), ...more });
  }
  get live(): Live | null { return this.controller.site("production") as Live | null; }
  get sql(): Sql { return sqlOnDatabase(this.live!.database); }
  /** The app's settings as production has them now: a return to service changes its database and its bucket. */
  get appSettings(): Settings {
    const { bucket, prefix } = this.live!;
    const at = path.posix.join("/", bucket, prefix);
    return { ...(JSON.parse(this.settings["HOSTING_SITE_SETTINGS"]!) as Settings), HOSTING_ALERT_URL: this.settings["HOSTING_ALERT_URL"]!, PRIVATE_OBJECT_DIR: `${at}/private`, PUBLIC_OBJECT_SEARCH_PATHS: `${at}/public` };
  }
  file<T>(which: string): T | null { const f = path.join(this.controller.state, which); return fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as T) : null; }
  run(args: string[], env: Settings = {}): Promise<Said> {
    return new Promise((resolve) => {
      execFile("node", [path.join(REPO, "infra/controller.mjs"), ...args], { cwd: REPO, timeout: PART_TIMEOUT, maxBuffer: 64 * 1024 * 1024, env: this.environment(env) },
        (err, stdout, stderr) => resolve({ status: err ? Number(err.code) || 1 : 0, said: (stdout + stderr).slice(-4000) }));
    });
  }
  /** Starts it and kills it as soon as `when` holds, as a machine that died would. */
  async interrupted(args: string[], env: Settings, when: () => boolean): Promise<void> {
    const child = spawn("node", [path.join(REPO, "infra/controller.mjs"), ...args], { cwd: REPO, stdio: "ignore", env: this.environment(env) });
    const ended = new Promise<string>((r) => child.once("exit", () => r("it ended by itself")));
    const reached = (async () => { for (const until = Date.now() + PART_TIMEOUT; Date.now() < until; await new Promise((r) => setTimeout(r, 20))) if (when()) return "reached"; return "never reached"; })();
    const how = await Promise.race([ended, reached]);
    child.kill("SIGKILL");
    expect(how, `${args.join(" ")} is stopped half-way`).toBe("reached");
    await ended;
  }
  private environment(env: Settings): NodeJS.ProcessEnv {
    return { PATH: process.env["PATH"], HOME: process.env["HOME"], HOSTING_STATE_DIR: this.controller.state, GITHUB_REPOSITORY: REPOSITORY, ...this.settings, ...env } as NodeJS.ProcessEnv;
  }
  /** GitHub's word that David approved a run, or did not. */
  async approval(commit: string, approved = true): Promise<{ run: string; env: Settings }> {
    const id = this.runs++;
    const yes: Approval = { state: "approved", by: REVIEWER, environment: "production" };
    return { run: String(id), env: { GITHUB_API_URL: await gitHub({ id, commit, approvals: approved ? [yes] : [] }), GITHUB_TOKEN: "the-requester" } };
  }
  /** Staging, and then production, as a merge and an approved release do. */
  async release(commit: string, approved = true): Promise<Said> {
    if (!this.staged.has(commit)) {
      const event = path.join(folder("event"), "push.json");
      fs.writeFileSync(event, JSON.stringify(merge(commit)));
      const merged = await this.run(["event", "push", event]);
      const staging = this.controller.site("staging");
      if (staging) dropAfterwards(staging.database);
      expect(merged.status, `the merge reaches staging:\n${merged.said}`).toBe(0);
      this.staged.add(commit);
    }
    const { run, env } = await this.approval(commit, approved);
    this.stop = true;
    const said = await this.run(["release", "--run", run, "--commit", commit], env);
    this.stop = false;
    if (this.live) dropAfterwards(this.live.database);
    return said;
  }
  async serves(commit: string): Promise<Live> {
    const r = await this.release(commit);
    expect(r.status, `${commit.slice(0, 7)} is released:\n${r.said}`).toBe(0);
    expect(this.live, "and is production").toMatchObject({ commit });
    return this.live!;
  }
  async breakNow(): Promise<void> {
    // Each part, more than once: there may be several of each.
    for (let i = 0; i < 8; i += 1) for (const at of ["/api/", "/"]) await fetch(`${this.live!.url}${at}${TRIGGER}`).catch(() => undefined);
    await expect.poll(() => this.status("/api/facts"), { ...SOON, message: "the version now fails" }).toBe(500);
  }
  status(at: string): Promise<number> { return fetch(`${this.live!.url}${at}`).then((r) => r.status, () => 0); }
  /** The fact's words, or null where it is not served. */
  async factShown(fact: string): Promise<boolean> {
    return fetch(`${this.live!.url}/api/facts/${fact}`).then(async (r) => r.ok && /parallel parked the moon/i.test(await r.text()), () => false);
  }
}

// ── People, and what they and David's admins do ──────────────────────

export class Person {
  private constructor(readonly page: Page, readonly who: Account) {}
  static async signedIn(browser: Browser, base: string, who: Account): Promise<Person> {
    const page = await visitor(browser, base);
    await signInThroughForm(page, who.email, TEST_ACCOUNT_PASSWORD);
    return new Person(page, who);
  }
  async ask(method: string, at: string, body: unknown = {}): Promise<{ status: number; body: Record<string, unknown> }> {
    const r = await this.page.request.fetch(at, { method, data: body, headers: { "X-CSRF-Token": await csrfToken(this.page) } });
    return { status: r.status(), body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  }
  async does(method: string, at: string, body: unknown = {}): Promise<Record<string, unknown>> {
    const r = await this.ask(method, at, body);
    expect(r.status, `${method} ${at}: ${JSON.stringify(r.body)}`).toBe(200);
    return r.body;
  }
}
/** Whether the right password gets them in. */
export async function canSignIn(browser: Browser, base: string, who: Account): Promise<boolean> {
  const page = await visitor(browser, base);
  try {
    await submitLoginForm(page, who.email, TEST_ACCOUNT_PASSWORD);
    return await page.waitForURL((u) => u.pathname !== "/login", { timeout: 15_000 }).then(() => true, () => false);
  } finally { await page.context().close(); }
}
export function administrator(sql: Sql): Account {
  const who = makeAccount(sql, "free");
  sql("UPDATE users SET is_admin = true WHERE id = :'id';", { id: who.id });
  return who;
}
/** Another member's own copy of an Overhype somebody made through the site: the same picture, its own address. */
export function another(sql: Sql, of: string, owner: Account): string {
  const slug = randomUUID().replace(/-/g, "").slice(0, 10);
  const made = sql(`INSERT INTO overhypes SELECT (jsonb_populate_record(NULL::overhypes, to_jsonb(o) || jsonb_build_object('id', nextval(pg_get_serial_sequence('overhypes', 'id')), 'permalink_slug', :'slug', 'created_by_id', :'owner', 'image_url', '/api/overhypes/' || :'slug' || '/image'))).*
    FROM overhypes o WHERE permalink_slug = :'of' RETURNING permalink_slug;`, { slug, of, owner: owner.id });
  expect(made, "the member has an Overhype").toBe(slug);
  return slug;
}
export const picture = (slug: string): string => `/api/overhypes/${slug}/image`;

const databaseUrl = (db: string): string => { const url = new URL(process.env["E2E_DATABASE_URL"] ?? process.env["DATABASE_URL"]!); url.pathname = `/${db}`; return url.href; };
/** Code of the app's own, run from this checkout on a site's database and pictures. It returns what `code` does. Not synchronous: the phone it may ring is in this process. */
export async function inApp<T>(site: { database: string }, settings: Settings, code: string): Promise<T> {
  const file = path.join(folder("app"), "run.mjs");
  fs.writeFileSync(file, `const app = (f) => import(${JSON.stringify(`${API}/src/`)} + f);\nconst out = await (async () => { ${code} })();\nconsole.log("ANSWER " + JSON.stringify(out ?? null));\nprocess.exit(0);\n`);
  const { err, said } = await new Promise<{ err: Error | null; said: string }>((resolve) => {
    execFile("node", ["--import", "tsx/esm", file], { cwd: API, timeout: 180_000, maxBuffer: 64 * 1024 * 1024, env: { PATH: process.env["PATH"], HOME: process.env["HOME"], NODE_ENV: "test", ...settings, APP_ENVIRONMENT: "preview", DATABASE_URL: databaseUrl(site.database) } as NodeJS.ProcessEnv },
      (e, stdout, stderr) => resolve({ err: e, said: stdout + stderr }));
  });
  const answer = said.match(/^ANSWER (.*)$/m);
  if (err || !answer) throw new Error(`the app's own code failed:\n${said.slice(-3000)}`);
  return JSON.parse(answer[1]!) as T;
}

// ── A case for the child-safety authority ────────────────────────────

/** A preserved upload waiting to be reported, with its file in the restricted area. */
export async function openCase(site: { database: string }, settings: Settings): Promise<string> {
  const at = `restricted/quarantine/2026/12/${randomUUID()}.png`;
  await inApp(site, settings, `const { ObjectStorageService } = await app("lib/objectStorage.ts"); await new ObjectStorageService().uploadRestrictedObjectBuffer({ subPath: ${JSON.stringify(at)}, buffer: Buffer.from("made up"), contentType: "image/png" });`);
  return sqlOnDatabase(site.database)(
    `WITH q AS (INSERT INTO quarantined_overhypes (evidence_object_path, source, match_type, report_intent, content_origin, reporter_snapshot)
       VALUES ('/objects/' || :'at', 'arachnid', 'exact', true, 'user_upload', '{"email":"casey@example.test","espIdentifier":"acceptance"}') RETURNING id, evidence_object_path, reporter_snapshot)
     INSERT INTO ncmec_reports (match_source, evidence_uri, quarantine_id, submission_status, reporter_snapshot, content_origin, last_alerted_at)
     SELECT 'arachnid', evidence_object_path, id, 'pending', reporter_snapshot, 'user_upload', now() FROM q RETURNING id;`, { at });
}
/** The authority has it, under this number. */
export const filed = (sql: Sql, caseId: string): string =>
  sql(`UPDATE ncmec_reports SET submission_status = 'submitted', report_id = '9001', submitted_at = now(), finished_at = now(), filing_time_basis = 'finish', evidence_retention_until = now() + interval '1 year' WHERE id = :'id'::int;`, { id: caseId });
/**
 * The cases the app would send now, with filing switched on for real: its
 * reconciler is run once, and what waits in the filing queue is listed. Nothing is sent.
 */
export async function wouldFile(site: { database: string }, settings: Settings): Promise<string[]> {
  await inApp(site, settings, `const jobs = await app("lib/moderation/ncmecJobs.ts");
    const filing = await app("lib/moderation/ncmecSubmission.ts");
    await jobs.runInSubmissionTestContext(async () => {
      jobs._setSubmissionConfigForTests({ submissionEnabled: true, environment: "production" });
      // Production as Replit names it, and as AWS will.
      filing._setSubmissionDepsForTests({ env: { REPLIT_DEPLOYMENT: "1", APP_ENVIRONMENT: "production", NCMEC_REPORTING_CONTACT_EMAIL: "reporting@example.test" } });
      await filing.reconcileSubmissions();
    });`);
  return sqlOnDatabase(site.database)("SELECT payload->>'caseId' FROM async_jobs WHERE queue LIKE 'ncmec%' AND status IN ('pending', 'processing', 'recovering') ORDER BY 1;").split("\n").filter(Boolean);
}
/** The app's daily pass over accounts asked to be deleted. */
export const deletionPass = (site: { database: string }, settings: Settings): Promise<{ purged: number }> =>
  inApp(site, settings, `return await (await app("lib/accountDeletion.ts")).runAccountDeletionWorker();`);

// ── The recovery itself ──────────────────────────────────────────────

/** A permission a restored copy could wrongly give back. */
export type Permission = "show" | "sign-in" | "send" | "use" | "destroy";
/** What is known of the damage: since when, and what it could have reached, one member's or, with no `account`, everyone's. */
export interface Reached { since: string; reached: Array<{ permission: Permission; account?: string }> }

/**
 * `return begin` closes the site, restores the point beside what there is, and compares; it goes on from where it was
 * stopped. `return compare` compares again. `return switch` serves the result, once David approved it. What they know
 * is in `<state>/return.json`: `state`, one of the plan's own six, and `point`.
 *
 * The newest surviving copy is, in this order: the damaged database, when it can be read; HOSTING_LAST_MOMENT, the name
 * of the database as AWS's continuous backup last had it; and neither, when all of AWS is gone.
 */
export class Return {
  constructor(private readonly site: Production, private readonly point: string, private readonly damage: Reached, private readonly env: Settings) {}
  private get args(): string[] { const f = path.join(folder("reached"), "reached.json"); fs.writeFileSync(f, JSON.stringify(this.damage)); return ["return", "begin", "--point", this.point, "--reached", f]; }
  get state(): string { return this.site.file<{ state: string }>("return.json")?.state ?? "none"; }
  stoppedWhile(state: string): Promise<void> { return this.site.interrupted(this.args, this.env, () => { try { return this.state === state; } catch { return false; /* being written */ } }); }
  async begin(): Promise<void> {
    const r = await this.site.run(this.args, this.env);
    expect(r.status, `production is restored and compared:\n${r.said}`).toBe(0);
    expect(this.state, "and waits for David").toBe("reconciled");
  }
  async again(): Promise<void> { const r = await this.site.run(["return", "compare"], this.env); expect(r.status, `compared again:\n${r.said}`).toBe(0); }
  async switch(approved = true): Promise<Said> {
    const { run, env } = await this.site.approval(this.site.live!.commit, approved);
    const r = await this.site.run(["return", "switch", "--run", run], { ...this.env, ...env });
    if (this.site.live) dropAfterwards(this.site.live.database);
    return r;
  }
}

/** A recovery point of production, by the backup's own command. Its database is a dump of exactly that moment. */
export async function capture(site: Production): Promise<string> {
  for (let left = 5; ; left -= 1) {
    const out = script(API, "scripts/media-backup.ts", ["capture", "--environment", "preview"], { ...site.appSettings, APP_ENVIRONMENT: "preview", DATABASE_URL: databaseUrl(site.live!.database) });
    const pair = JSON.parse(out.slice(out.search(/^\{/m))) as { status: string; pairId: string; dumpError?: string };
    // A picture stored while it was being taken leaves it incomplete, and the next hour's stands instead.
    if (pair.status !== "completed" && left > 1) { await new Promise((r) => setTimeout(r, 5_000)); continue; }
    expect(pair, "a recovery point is taken").toMatchObject({ status: "completed" });
    expect(pair.dumpError ?? null, "its database included").toBeNull();
    return pair.pairId;
  }
}
/** A decision whose transaction is open, and is finished when the caller says. */
export function inFlight(site: Production, statement: string): { finish: () => Promise<void> } {
  const child = spawn("psql", [databaseUrl(site.live!.database), "-qAt", "-v", "ON_ERROR_STOP=1"], { stdio: ["pipe", "ignore", "inherit"] });
  undo.push(() => { child.kill(); });
  const ended = new Promise<number | null>((r) => child.once("exit", r));
  child.stdin.write(`SET application_name = 'acceptance-in-flight';\nBEGIN;\n${statement}\n`);
  return { finish: async () => { child.stdin.end("COMMIT;\n"); expect(await ended, "the decision is made").toBe(0); } };
}
export const waitsInFlight = (site: Production): Promise<void> =>
  expect.poll(() => site.sql("SELECT count(*) FROM pg_stat_activity WHERE application_name = 'acceptance-in-flight' AND state = 'idle in transaction';"), { ...SOON, message: "the decision is in flight" }).toBe("1");

/** The database as it is now, under another name: what AWS's continuous backup gives back. */
export function lastMoment(site: Production): Database {
  const copy = emptyDatabase();
  execFileSync("bash", ["-o", "pipefail", "-c", 'pg_dump --no-owner --no-privileges "$0" | psql -q -v ON_ERROR_STOP=1 "$1" > /dev/null', databaseUrl(site.live!.database), copy.url], { stdio: ["ignore", "ignore", "inherit"] });
  return copy;
}
/** Nobody can read production's database any more. */
export function destroyed(site: Production): void {
  const server = process.env["E2E_DATABASE_URL"] ?? process.env["DATABASE_URL"]!;
  const db = site.live!.database;
  execFileSync("psql", [server, "-q", "-v", "ON_ERROR_STOP=1", "-c", `ALTER DATABASE "${db}" WITH ALLOW_CONNECTIONS false`, "-c", `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${db}'`], { stdio: ["ignore", "ignore", "inherit"] });
}
export { makeAccount, makeFact, seedAccounts };
export const token = (): string => randomBytes(4).toString("hex");
