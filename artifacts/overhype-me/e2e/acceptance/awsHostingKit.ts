/**
 * What the locked tests of "Move Overhype.me from Replit to AWS" share
 * (docs/plans/PLAN_AWS_HOSTING.md, Issue #2386). LOCKED with them:
 * .agents/acceptance/aws-hosting.json lists it.
 *
 * They need Docker and PostgreSQL, and no AWS. They hold the app to these
 * names, and to nothing about how it is built behind them:
 *  - one image, built from the Dockerfile at the repository's root, whose
 *    start argument is the role: `web`, `api`, `worker` or `migrate`;
 *  - every setting an environment variable, `APP_ENVIRONMENT` saying which
 *    environment it is (these run as `preview`, where test doubles are allowed);
 *  - `STORAGE_BACKEND=s3`, with the AWS SDK's own variable names for the
 *    server's address and keys;
 *  - `artifacts/api-server/scripts/move-media.ts --from <backend> --to <backend>`,
 *    which copies every stored object, and the backup command as it is today;
 *  - `infra/controller.mjs`, whose two commands are at `controller` below.
 */
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "@playwright/test";
import { expect } from "./fixture";
import { confirmPhoto } from "../helpers/photoConfirmation";
import { dismissedNoticesState } from "../helpers/dismissedNotices";
import { signInThroughForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { passingTurnstile } from "../helpers/turnstile";
import { type Account, makeAccount, makeFact, type Sql, sqlOn } from "./walkRemovalsKit";

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const API = path.join(REPO, "artifacts/api-server");
/** The one photo the AI double's recordings know, so its safety check answers. */
export const PHOTO = path.join(API, "scripts/fixtures/ai-baseline/photo.jpg");
export const SOON = { timeout: 20_000 };
export const JOURNEY_MS = 600_000;

// ── Everything made here is removed here ─────────────────────────────

const undo: Array<() => void> = [];
/** Takes down what a test started, newest first, whatever became of it. */
export function cleanUp(): void {
  for (const step of undo.splice(0).reverse()) { try { step(); } catch (err) { console.warn(`[hosting kit] clean-up: ${String(err)}`); } }
}
export function scratch(label: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `hosting-${label}-`));
  // A container writes as its own user, so what it left is removed from inside one.
  undo.push(() => {
    if (built) spawnSync("docker", ["run", "--rm", "--user", "0", "-v", `${dir}:/d`, "--entrypoint", "sh", built, "-c", "rm -rf /d/* /d/.[!.]*"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.chmodSync(dir, 0o777);
  return dir;
}
export const name = (label: string): string => `hosting-${label}-${process.pid}-${randomBytes(3).toString("hex")}`;

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().on("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

// ── A database of the test's own ─────────────────────────────────────

const serverUrl = (): string => {
  const url = process.env["E2E_DATABASE_URL"] ?? process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set: it names a marked test database, beside which these tests make their own.");
  return url;
};
const addressOf = (db: string): string => { const url = new URL(serverUrl()); url.pathname = `/${db}`; return url.href; };
const MIGRATIONS = path.join(REPO, "lib/db/migrations");

/** One of the repository's own scripts, run from this checkout with nothing but these settings. */
export function script(cwd: string, file: string, args: string[], env: Record<string, string>): string {
  const r = spawnSync("node", ["--import", "tsx/esm", file, ...args], { cwd, encoding: "utf8", env: { PATH: process.env["PATH"], HOME: process.env["HOME"], NODE_ENV: "test", ...env } as NodeJS.ProcessEnv });
  if (r.status !== 0) throw new Error(`${file} ${args.join(" ")} exited ${r.status}:\n${(r.stderr + r.stdout).slice(-3000)}`);
  return r.stdout;
}

export const sqlOnDatabase = (db: string): Sql => sqlOn(() => addressOf(db));

export interface Database { url: string; sql: Sql; name: string }
/** Empty but for the marks that make it a test database, and one the fake Stripe may use. */
export function emptyDatabase(): Database {
  const db = name("db").replaceAll("-", "_");
  script(path.join(REPO, "lib/db"), "src/createStripeFakeDatabase.ts", [db], { DATABASE_URL: serverUrl() });
  undo.push(() => execFileSync("psql", [serverUrl(), "-qc", `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`]));
  return { url: addressOf(db), sql: sqlOnDatabase(db), name: db };
}
const migrate = (db: Database, folder = MIGRATIONS) => script(path.join(REPO, "lib/db"), "src/migrate-cli.ts", [], { DATABASE_URL: db.url, DRIZZLE_MIGRATIONS_FOLDER: folder });

/** At this checkout's schema, with the seeded accounts. */
export function seededDatabase(): Database {
  const db = emptyDatabase();
  migrate(db);
  seedAccounts(db.name);
  return db;
}
/** The accounts these tests' own are copied from. */
export function seedAccounts(db: string): void {
  script(API, "scripts/seed-e2e-test-accounts.ts", [], { DATABASE_URL: addressOf(db), BCRYPT_SALT_ROUNDS: "4" });
}

interface Journal { entries: Array<{ tag: string }> }
const journal = (): Journal => JSON.parse(fs.readFileSync(path.join(MIGRATIONS, "meta/_journal.json"), "utf8")) as Journal;
/** What the migration ledger holds when every migration has run, oldest first. */
export const fullLedger = (): string[] => journal().entries.map((e) => createHash("sha256").update(fs.readFileSync(path.join(MIGRATIONS, `${e.tag}.sql`), "utf8")).digest("hex"));
export const ledgerOf = (db: Database): string[] => db.sql("SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id").split("\n").filter(Boolean);
/** As the release before this one left it: this checkout's last migration has not run. */
export function databaseOneMigrationBehind(): Database {
  const db = emptyDatabase();
  const folder = scratch("migrations");
  fs.cpSync(MIGRATIONS, folder, { recursive: true });
  const all = journal();
  fs.writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify({ ...all, entries: all.entries.slice(0, -1) }));
  migrate(db, folder);
  return db;
}

// ── The image and its roles ──────────────────────────────────────────

let built = process.env["E2E_HOSTING_IMAGE"] ?? "";
/** The app's image, built once by each worker from this checkout. Docker's own cache makes a second build short. */
export function image(): string {
  if (built) return built;
  expect(fs.existsSync(path.join(REPO, "Dockerfile")), "the app ships as one container image: there is a Dockerfile at the repository's root").toBe(true);
  const tag = "overhype-hosting-acceptance";
  const r = spawnSync("docker", ["build", "-q", "-t", tag, "."], { cwd: REPO, encoding: "utf8" });
  expect(r.status, `the image builds:\n${r.stderr?.slice(-3000)}`).toBe(0);
  return (built = tag);
}

export type Role = "web" | "api" | "worker" | "migrate";
export type Settings = Record<string, string>;
export interface Mount { from: string; to: string }

export class Container {
  constructor(readonly id: string) {}
  private inspect(field: string): string { return execFileSync("docker", ["inspect", "-f", `{{${field}}}`, this.id], { encoding: "utf8" }).trim(); }
  get running(): boolean { return this.inspect(".State.Running") === "true"; }
  get exitCode(): number { return Number(this.inspect(".State.ExitCode")); }
  logs(): string { const r = spawnSync("docker", ["logs", "--tail", "60", this.id], { encoding: "utf8" }); return r.stdout + r.stderr; }
  stop(): void { spawnSync("docker", ["rm", "-f", this.id]); }
  /** Waits for it to end by itself, and says how it did. */
  async ended(within = 120_000): Promise<number> {
    await expect.poll(() => this.running, { timeout: within, message: `${this.id} ends by itself` }).toBe(false);
    return this.exitCode;
  }
}
export function start(role: string | null, settings: Settings, mounts: Mount[] = []): Container {
  const id = name(role ?? "none");
  undo.push(() => { spawnSync("docker", ["rm", "-f", id]); });
  const r = spawnSync("docker", ["run", "-d", "--name", id, "--network", "host",
    ...mounts.flatMap((m) => ["-v", `${m.from}:${m.to}`]), ...Object.entries(settings).flatMap(([k, v]) => ["-e", `${k}=${v}`]), image(), ...(role ? [role] : [])], { encoding: "utf8" });
  expect(r.status, `the image starts as ${role}: ${r.stderr}`).toBe(0);
  return new Container(id);
}
/** Waits until it answers at that address, and fails at once, with its log, if it ends instead. */
export async function answers(c: Container, url: string): Promise<void> {
  let last = "";
  for (const until = Date.now() + 120_000; Date.now() < until; await new Promise((r) => setTimeout(r, 500))) {
    expect(c.running, `${c.id} stays up until it answers at ${url}. It ended with ${c.exitCode}:\n${c.logs()}`).toBe(true);
    last = await fetch(url).then((r) => (r.ok ? "" : `status ${r.status}`), (e: unknown) => String(e));
    if (!last) return;
  }
  expect(last, `${c.id} answers at ${url}:\n${c.logs()}`).toBe("");
}

// ── The site, as the load balancer joins it ──────────────────────────

/** `/api` to one server and the rest to the other, on one address, as the front door does. */
async function frontDoor(web: number, api: number): Promise<string> {
  const server = http.createServer((req, res) => {
    const port = /^\/api(\/|\?|$)/.test(req.url ?? "/") ? api : web;
    const on = http.request({ host: "127.0.0.1", port, method: req.method, path: req.url, headers: req.headers }, (from) => { res.writeHead(from.statusCode ?? 502, from.headers); from.pipe(res); });
    on.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(on);
  });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  undo.push(() => { server.closeAllConnections(); server.close(); });
  return `http://localhost:${(server.address() as net.AddressInfo).port}`;
}

/** Where pictures are kept. */
export interface Storage { settings: Settings; mounts: Mount[] }
const PATHS = { PRIVATE_OBJECT_DIR: "/hosting-live/private", PUBLIC_OBJECT_SEARCH_PATHS: "/hosting-live/public" };
/** The local double, in a folder both this checkout and the containers see at the same path. */
export function folderStorage(): Storage {
  const dir = scratch("storage");
  return { settings: { STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: dir, ...PATHS }, mounts: [{ from: dir, to: dir }] };
}

const AI_RECORDINGS = path.join(API, "src/lib/aiDouble/recordings");
export class Site {
  worker: Container | null = null;
  private constructor(readonly base: string, readonly db: Database, readonly storage: Storage, private readonly settings: Settings) {}
  private get mounts(): Mount[] { return [{ from: AI_RECORDINGS, to: "/hosting/recordings" }, ...this.storage.mounts]; }

  /** Migrated, then `api` and `web`, in a release's own order. The worker is started apart, by the test. */
  static async open(db: Database, storage: Storage): Promise<Site> {
    const [web, api] = [await freePort(), await freePort()];
    const base = await frontDoor(web, api);
    const settings: Settings = {
      APP_ENVIRONMENT: "preview", DATABASE_URL: db.url, SITE_BASE_URL: base, ALLOWED_ORIGINS: base,
      STRIPE_BACKEND: "fake-double", AI_BACKEND: "recorded-double", AI_RECORDINGS_DIR: "/hosting/recordings",
      CRON_SECRET: "hosting-acceptance", IP_HASH_SALT: "hosting-acceptance-salt-0123456789abcdef", ...storage.settings,
    };
    const site = new Site(base, db, storage, settings);
    const migration = start("migrate", settings, site.mounts);
    expect(await migration.ended(), `migrate ends well:\n${migration.logs()}`).toBe(0);
    await answers(start("api", { ...settings, PORT: String(api) }, site.mounts), `http://127.0.0.1:${api}/api/healthz`);
    await answers(start("web", { APP_ENVIRONMENT: "preview", SITE_BASE_URL: base, PORT: String(web) }), `http://127.0.0.1:${web}/`);
    return site;
  }
  startWorker(): Container { return (this.worker = start("worker", this.settings, this.mounts)); }
}

// ── People, and what they do ─────────────────────────────────────────

/** Someone's browser: they have given their name, so no page opens on the question. */
export async function visitor(browser: Browser, base: string): Promise<Page> {
  const seen = dismissedNoticesState(base).origins.flatMap((o) => o.localStorage as Array<{ name: string; value: string }>);
  const localStorage = [...seen, { name: "fact_db_name", value: "Casey Tester" }, { name: "fact_db_pronouns", value: "they/them" }, { name: "fact_db_name_explicit", value: "1" }];
  const context = await browser.newContext({ baseURL: base, storageState: { cookies: [], origins: [{ origin: new URL(base).origin, localStorage }] } });
  const page = await context.newPage();
  page.setDefaultTimeout(SOON.timeout);
  await passingTurnstile(page);
  return page;
}
export async function member(browser: Browser, site: { base: string }, who: Account): Promise<Page> {
  const page = await visitor(browser, site.base);
  await signInThroughForm(page, who.email, TEST_ACCOUNT_PASSWORD);
  return page;
}
export interface Prepared { db: Database; fact: string; who: Account }
/** A fact and a member of the test's own. A Legendary one may make things private. */
export function prepared(standing: "free" | "legendary" = "legendary"): Prepared {
  const db = seededDatabase();
  return { db, fact: makeFact(db.sql), who: makeAccount(db.sql, standing) };
}

/** Makes an Overhype with their own photo, on the fact's own page for it, and answers with its slug. */
export async function makeOverhype(page: Page, fact: string): Promise<string> {
  await page.goto(`/facts/${fact}/overhype`);
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles(PHOTO);
  await confirmPhoto(page);
  const make = page.getByRole("button", { name: "Make my Overhype" });
  await expect(make).toBeEnabled(SOON);
  await make.click();
  await page.waitForURL(/\/o\/[^/]+$/, { timeout: 60_000 });
  return new URL(page.url()).pathname.split("/").pop()!;
}
/** What David's own check is: open a fact, sign in, make an Overhype, and see it. */
export async function visitorJourney(browser: Browser, site: { base: string }, fact: string, who: Account): Promise<{ page: Page; slug: string }> {
  const page = await visitor(browser, site.base);
  await page.goto(`/facts/${fact}`);
  await expect(page.getByText(/parallel parked the moon/i).filter({ visible: true }).first(), "the fact is on its page").toBeVisible(SOON);
  await signInThroughForm(page, who.email, TEST_ACCOUNT_PASSWORD);
  const slug = await makeOverhype(page, fact);
  const shown = page.locator(`img[src*="/api/overhypes/${slug}/"]`).filter({ visible: true }).first();
  await expect.poll(() => shown.evaluate((el) => (el as HTMLImageElement).naturalWidth), { ...SOON, message: "the Overhype's picture is drawn on its page" }).toBeGreaterThan(0);
  return { page, slug };
}

// ── An S3 server that is not AWS ─────────────────────────────────────

/**
 * SeaweedFS, pinned. It refuses a create-only write over an existing object and a conditional write whose tag has moved,
 * and keeps an object's own metadata through a copy between buckets: measured 2026-12-25, when Versity's gateway did not.
 */
const S3_IMAGE = "chrislusf/seaweedfs@sha256:99e4fa17c0e5e449e75faa67957a6216b4c342f9c5ab868474c25d5f028c3aef";
const KEY = "hosting-acceptance";
const SECRET = "hosting-acceptance-secret";
export const BACKUP_BUCKET = "hosting-backup";
export class S3 implements Storage {
  readonly mounts: Mount[] = [];
  private constructor(readonly endpoint: string) {}
  get settings(): Settings {
    return { STORAGE_BACKEND: "s3", AWS_ENDPOINT_URL_S3: this.endpoint, AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: KEY, AWS_SECRET_ACCESS_KEY: SECRET, MEDIA_BACKUP_BUCKET: BACKUP_BUCKET, ...PATHS };
  }
  static async open(): Promise<S3> {
    const dir = scratch("s3");
    const config = path.join(dir, "s3.json");
    fs.writeFileSync(config, JSON.stringify({ identities: [{ name: "app", credentials: [{ accessKey: KEY, secretKey: SECRET }], actions: ["Admin", "Read", "Write", "List", "Tagging"] }] }));
    // Each of its parts listens on a port of its own, and on that port plus ten thousand.
    const ports = await Promise.all([1, 2, 3, 4].map(async () => { for (;;) { const p = await freePort(); if (p < 55_000) return p; } }));
    const id = name("s3");
    undo.push(() => { spawnSync("docker", ["rm", "-f", id]); });
    execFileSync("docker", ["run", "-d", "--name", id, "--network", "host", "-v", `${config}:/s3.json:ro`, S3_IMAGE, "server", "-dir=/data", "-ip=127.0.0.1", "-s3", `-s3.port=${ports[0]}`, "-s3.config=/s3.json",
      `-master.port=${ports[1]}`, `-volume.port=${ports[2]}`, `-filer.port=${ports[3]}`, "-volume.max=20", "-master.volumeSizeLimitMB=64"], { stdio: "pipe" });
    const s3 = new S3(`http://127.0.0.1:${ports[0]}`);
    for (const bucket of ["hosting-live", BACKUP_BUCKET]) await expect.poll(() => s3.request("PUT", `/${bucket}`).status, { timeout: 90_000, message: `the S3 server makes ${bucket}` }).toBe(200);
    return s3;
  }
  /** One signed request, made by curl and not by the app's own S3 code. */
  request(method: "GET" | "PUT", at: string): { status: number; body: Buffer } {
    const out = path.join(os.tmpdir(), name("body"));
    try {
      const r = spawnSync("curl", ["-s", "-X", method, "--aws-sigv4", "aws:amz:us-east-1:s3", "--user", `${KEY}:${SECRET}`, "-o", out, "-w", "%{http_code}", `${this.endpoint}${at}`], { encoding: "utf8" });
      return { status: Number(r.stdout), body: fs.existsSync(out) ? fs.readFileSync(out) : Buffer.alloc(0) };
    } finally { fs.rmSync(out, { force: true }); }
  }
  /** Every object in a bucket whose name starts so. */
  keys(bucket: string, prefix = ""): string[] {
    const { status, body } = this.request("GET", `/${bucket}?list-type=2&max-keys=1000&prefix=${encodeURIComponent(prefix)}`);
    expect(status, `${bucket} is listed`).toBe(200);
    return [...body.toString("utf8").matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => m[1]!.replaceAll("&amp;", "&"));
  }
}

/** The media backup's own command (docs/engineering/media-backup-and-restore.md), and what it printed. */
export function mediaBackup(site: { db: Database; storage: Storage }, command: string, args: string[] = []): Record<string, unknown> {
  const out = script(API, "scripts/media-backup.ts", [command, "--environment", "preview", ...args], { APP_ENVIRONMENT: "preview", DATABASE_URL: site.db.url, ...site.storage.settings });
  return JSON.parse(out.slice(out.search(/^\{/m))) as Record<string, unknown>;
}
/** The app's own hourly purge of what members deleted, run now: a worker first runs it five minutes after it starts. */
export function purgeDeleted(site: { db: Database; storage: Storage }): void {
  const file = path.join(scratch("purge"), "run.mjs");
  fs.writeFileSync(file, `const { runContentPurger } = await import(${JSON.stringify(path.join(API, "src/jobs/contentPurger.ts"))});\nconsole.log("PURGED " + JSON.stringify(await runContentPurger()));\nprocess.exit(0);\n`);
  const out = script(API, file, [],
    { APP_ENVIRONMENT: "preview", DATABASE_URL: site.db.url, ...site.storage.settings });
  const { photos } = JSON.parse(out.match(/PURGED (.*)/)![1]!) as { photos: { purged: number; failed: number } };
  expect(photos, "the purge takes the photo and fails at none").toMatchObject({ purged: 1, failed: 0 });
}
/** Every stored object, copied from one backend to the other by the app's own mover. */
export function moveMedia(db: Database, from: Storage, to: Storage): void {
  const of = (s: Storage) => s.settings["STORAGE_BACKEND"]!;
  script(API, "scripts/move-media.ts", ["--from", of(from), "--to", of(to)], { APP_ENVIRONMENT: "preview", DATABASE_URL: db.url, ...from.settings, ...to.settings });
}

// ── The deployment controller ────────────────────────────────────────

/** The label that asks for a test site, and the repository the events come from. */
export const LABEL = "test-site";
export const REPOSITORY = "overhype/acceptance";
/** What the controller keeps about each site it runs: `<state>/sites/<name>.json`. */
export interface SiteRecord { host: string; url: string; commit: string; database: string; bucket: string; prefix: string }

/**
 * `node infra/controller.mjs event <GitHub's event name> <file of its payload>` and
 * `node infra/controller.mjs release --run <workflow run id> --commit <sha>`, both told everything else by settings:
 *  - HOSTING_PROVIDER: `containers` runs each site on this machine, from the image tagged with its commit in
 *    HOSTING_IMAGE_REPOSITORY, its database made on HOSTING_DATABASE_SERVER and its pictures kept as HOSTING_SITE_SETTINGS
 *    (a JSON object of the app's own settings) says; `record` starts nothing and only keeps the record.
 *  - HOSTING_STATE_DIR: where the records are kept.
 *  - GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_TOKEN: GitHub's own names, for whoever asks.
 */
export class Controller {
  readonly state = scratch("state");
  constructor(private readonly settings: Settings) {}
  private run(args: string[], env: Settings = {}): Promise<{ status: number; said: string }> {
    const cli = path.join(REPO, "infra/controller.mjs");
    expect(fs.existsSync(cli), "the deployment controller exists: infra/controller.mjs").toBe(true);
    return new Promise((resolve) => {
      // Not the synchronous call: the stand-in for GitHub answers from this same process.
      execFile("node", [cli, ...args], { cwd: REPO, timeout: 240_000, env: { PATH: process.env["PATH"], HOME: process.env["HOME"], HOSTING_STATE_DIR: this.state, GITHUB_REPOSITORY: REPOSITORY, ...this.settings, ...env } as NodeJS.ProcessEnv },
        (err, stdout, stderr) => resolve({ status: err ? Number(err.code) || 1 : 0, said: (stdout + stderr).slice(-3000) }));
    });
  }
  async event(kind: "pull_request" | "push", payload: unknown): Promise<void> {
    const file = path.join(this.state, `event-${randomBytes(3).toString("hex")}.json`);
    fs.writeFileSync(file, JSON.stringify(payload));
    const r = await this.run(["event", kind, file]);
    expect(r.status, `the controller handles ${kind}:\n${r.said}`).toBe(0);
  }
  release(run: number, commit: string, env: Settings): Promise<{ status: number; said: string }> { return this.run(["release", "--run", String(run), "--commit", commit], env); }
  /** A site's record, or null when the controller runs no such site. */
  site(which: string): SiteRecord | null {
    const file = path.join(this.state, "sites", `${which}.json`);
    return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as SiteRecord) : null;
  }
}
/** GitHub's payload for a pull request's label or closing. `from` is the repository its branch is in. */
export const pullRequest = (action: "labeled" | "unlabeled" | "closed", number: number, sha: string, from = REPOSITORY) => {
  const labels = action === "unlabeled" ? [] : [{ name: LABEL }];
  return { action, number, label: { name: LABEL }, repository: { full_name: REPOSITORY },
    pull_request: { number, state: action === "closed" ? "closed" : "open", labels, head: { sha, ref: "a-branch", repo: { full_name: from, fork: from !== REPOSITORY } }, base: { ref: "main", repo: { full_name: REPOSITORY } } } };
};
/** GitHub's payload for a merge to main. */
export const merge = (sha: string) => ({ ref: "refs/heads/main", after: sha, deleted: false, head_commit: { id: sha }, repository: { full_name: REPOSITORY, default_branch: "main" } });

export const commitId = (): string => randomBytes(20).toString("hex");
/** The app's image as the build of each of these commits would tag it: the same app, told apart by its commit. */
export function imagesFor(commits: string[]): { repository: string; running: (commit: string) => number } {
  const repository = name("image");
  for (const commit of commits) {
    const r = spawnSync("docker", ["build", "-q", "-t", `${repository}:${commit}`, "-f", "-", AI_RECORDINGS], { encoding: "utf8", input: `FROM ${image()}\nCOPY . /hosting/recordings\nLABEL commit=${commit}\n` });
    expect(r.status, `an image for ${commit}: ${r.stderr}`).toBe(0);
  }
  const containers = (commit: string) => execFileSync("docker", ["ps", "-aq", "--filter", `label=commit=${commit}`], { encoding: "utf8" }).split("\n").filter(Boolean);
  undo.push(() => { for (const commit of commits) { for (const c of containers(commit)) spawnSync("docker", ["rm", "-f", c]); spawnSync("docker", ["rmi", "-f", `${repository}:${commit}`]); } });
  return { repository, running: (commit) => containers(commit).length };
}
/** On the database server itself: does this database exist. */
export const databaseExists = (db: string): boolean => sqlOn(serverUrl)("SELECT count(*) FROM pg_database WHERE datname = :'db'", { db }) === "1";
/** Whatever became of the test, a database the controller made is dropped. */
export const dropAfterwards = (db: string): void => { undo.push(() => execFileSync("psql", [serverUrl(), "-qc", `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`])); };
export const siteSettings = (s3: S3): Settings => ({
  HOSTING_PROVIDER: "containers", HOSTING_DATABASE_SERVER: serverUrl(),
  HOSTING_SITE_SETTINGS: JSON.stringify({ STRIPE_BACKEND: "fake-double", AI_BACKEND: "recorded-double", AI_RECORDINGS_DIR: "/hosting/recordings", CRON_SECRET: "hosting-acceptance", IP_HASH_SALT: "hosting-acceptance-salt-0123456789abcdef", ...s3.settings }),
});

// ── A stand-in for GitHub, who alone says what has been approved ─────

export interface Approval { state: "approved" | "rejected"; by: string; environment: string }
/** The person the `production` environment requires. */
export const REVIEWER = "the-owner";
/**
 * GitHub's API for one workflow run of a release: the run and its commit, who has reviewed it, and whom the environment
 * requires. Only the test writes to it; whoever asks for a release can only read.
 */
export async function gitHub(run: { id: number; commit: string; branch?: string; approvals: Approval[] }): Promise<string> {
  const at = `/repos/${REPOSITORY}`;
  const user = (login: string) => ({ login, type: "User" });
  const answers: Record<string, unknown> = {
    [`${at}/actions/runs/${run.id}`]: { id: run.id, head_sha: run.commit, head_branch: run.branch ?? "main", status: "in_progress", event: "workflow_dispatch", actor: user("the-requester"), triggering_actor: user("the-requester"), repository: { full_name: REPOSITORY } },
    [`${at}/actions/runs/${run.id}/approvals`]: run.approvals.map((a) => ({ state: a.state, comment: "", user: user(a.by), environments: [{ name: a.environment }] })),
    [`${at}/environments/production`]: { name: "production", protection_rules: [{ type: "required_reviewers", prevent_self_review: false, reviewers: [{ type: "User", reviewer: user(REVIEWER) }] }] },
  };
  const server = http.createServer((req, res) => {
    const answer = req.method === "GET" ? answers[new URL(req.url ?? "/", "http://x").pathname] : undefined;
    res.writeHead(answer === undefined ? 404 : 200, { "content-type": "application/json" }).end(JSON.stringify(answer ?? { message: "Not Found" }));
  });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  undo.push(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
}
