/**
 * The UAT capture kit (Launch Phase 2, increment 8, #631;
 * `docs/plans/PLAN_PHASE2_INC8_CAPTURE.md` D2, D5, D6).
 *
 * A capture spec drives the app to a named state and writes the image a UAT
 * `capture` step is read from. Producing the image proves only that it
 * exists: the step's result is Claude's reading of it at run time (the `uat`
 * skill, section 3), never this spec's exit status. CI runs the capture set so
 * a shot that can no longer be produced fails the PR that broke it.
 *
 * Every shot lands in UAT_CAPTURE_DIR with a manifest line naming the UAT doc
 * and step it answers, the commit it was taken at and its sha256, so a run
 * record can link the exact bytes it read.
 *
 * The stack is the acceptance launcher's serve mode (`acceptance-run.ts
 * --mode serve --variant fixture --origin <this Vite>`), never the plain dev
 * entrypoint: the launcher refuses an unmarked database and starts the server
 * with no vendor key, so a capture can reach neither a paid vendor nor a
 * deployed environment.
 */
import { dismissedNoticesState } from "../helpers/dismissedNotices";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Browser, type BrowserContext } from "@playwright/test";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, workerCopyIndex } from "../helpers/testAccounts";

export const CAPTURE_DIR = path.resolve(process.env["UAT_CAPTURE_DIR"] ?? "test-results/uat-captures");
/**
 * The commit the shots were taken at, read from the checkout that ran them
 * and never taken as input: a caller-supplied value could name a tree that is
 * not what was captured (#706 round 1, 4290933096; agents-core.md, derive
 * what is derivable).
 */
export const CAPTURE_COMMIT = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
export const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

export interface ShotMeta {
  /** The UAT doc's filename stem, e.g. PR398_MEME_SPLIT_CAPTION_PERSONALIZATION_UAT. */
  doc: string;
  /** The step id within the doc, e.g. "3" or "R1". */
  step: string;
  /** What the image shows, in the words a reader checks it against. */
  shows: string;
}

/** Write one shot and its manifest line. Refuses an empty image. */
export function saveShot(name: string, bytes: Buffer, meta: ShotMeta, ext = "png"): string {
  expect(bytes.length, `shot ${name} is empty`).toBeGreaterThan(1000);
  fs.mkdirSync(CAPTURE_DIR, { recursive: true });
  const file = `${name}.${ext}`;
  fs.writeFileSync(path.join(CAPTURE_DIR, file), bytes);
  const line = {
    shot: name,
    file,
    ...meta,
    commit: CAPTURE_COMMIT,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
  };
  // One record per file, always true to the bytes on disk: a rerun into the
  // same directory replaces the shot AND its record (#706 round 1,
  // 4290933106). Read-modify-write, not a run-start reset, so it stays right
  // when Playwright restarts a worker mid-run. Each worker writes its own
  // file (CI Phase 2a, Issue #1971), so two workers never interleave a
  // read-modify-write; the run's global teardown merges them into
  // manifest.jsonl (mergeCaptureManifests, below).
  upsertManifestLine(workerManifest(), file, JSON.stringify(line));
  return file;
}

/** The manifest the run's readers use. */
export const MANIFEST = "manifest.jsonl";

/** This worker's own manifest file, merged into MANIFEST when the run ends. */
export function workerManifest(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(CAPTURE_DIR, `manifest.w${workerCopyIndex(env)}.jsonl`);
}

/** The records of a manifest file, in order (none when it does not exist). */
function readManifest(file: string): string[] {
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()) : [];
}

const fileOf = (l: string): string | undefined => (JSON.parse(l) as { file?: string }).file;

/** Replace `file`'s record in `manifest` with `line`, keeping every other record. */
function upsertManifestLine(manifest: string, file: string, line: string): void {
  const kept = readManifest(manifest).filter((l) => fileOf(l) !== file);
  fs.writeFileSync(manifest, [...kept, line].join("\n") + "\n");
}

/**
 * Merge every worker's manifest into MANIFEST, one record per file, the
 * newest winning, and remove the worker files. Run once, after every worker
 * has stopped (playwright.config.ts globalTeardown), so nothing writes while
 * it reads. A directory with no worker files is left as it is.
 */
export function mergeCaptureManifests(dir: string = CAPTURE_DIR): void {
  if (!fs.existsSync(dir)) return;
  const parts = fs.readdirSync(dir).filter((f) => /^manifest\.w\d+\.jsonl$/.test(f)).sort();
  if (parts.length === 0) return;
  const target = path.join(dir, MANIFEST);
  for (const part of parts) {
    for (const line of readManifest(path.join(dir, part))) upsertManifestLine(target, fileOf(line)!, line);
    fs.rmSync(path.join(dir, part));
  }
}

/**
 * Where the free test account's signed-in session is kept for the run:
 * outside the evidence directory, so a session cookie never reaches the
 * evidence store. One file per worker, holding that worker's own copy of the
 * account (CI Phase 2a, Issue #1971): a spec's `test.use({ storageState })`
 * reads it at module load, when the worker's index is already set.
 */
export const FREE_SESSION = path.resolve(`test-results/.uat-capture-free-session.w${workerCopyIndex()}.json`);
let freeSessionMade = false;

/**
 * Sign in once per run and keep the session: the server rate-limits
 * sign-ins, and a capture set signs in for every test otherwise.
 */
export async function ensureFreeSession(browser: Browser, baseURL: string): Promise<void> {
  if (freeSessionMade) return; // a file left by an earlier run may name a server that is gone
  fs.mkdirSync(path.dirname(FREE_SESSION), { recursive: true });
  // The spec's storageState option applies to this context too, so start it
  // from a fresh session rather than whatever an earlier run left: no
  // cookies, and the analytics notice already dismissed, as every test starts.
  fs.writeFileSync(FREE_SESSION, JSON.stringify(dismissedNoticesState(baseURL)));
  const context = await browser.newContext({ baseURL });
  await signInFree(context);
  await context.storageState({ path: FREE_SESSION });
  await context.close();
  freeSessionMade = true;
}

/** Sign the context in as one of the seeded test accounts. */
export async function signInAs(context: BrowserContext, account: { email: string }): Promise<void> {
  await context.request.get("/api/config");
  const csrf = (await context.cookies()).find((c) => c.name === "csrf_token")?.value ?? "";
  const res = await context.request.post("/api/auth/local-login", {
    data: { email: account.email, password: TEST_ACCOUNT_PASSWORD },
    headers: { "X-CSRF-Token": csrf },
  });
  expect(res.ok(), `local-login as ${account.email}: ${res.status()}`).toBe(true);
}

/** Sign the context in as the seeded free (plain registered) test account. */
export const signInFree = (context: BrowserContext): Promise<void> => signInAs(context, FREE_ACCOUNT);
