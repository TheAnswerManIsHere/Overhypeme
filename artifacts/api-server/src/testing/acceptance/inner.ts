/**
 * The part of a run that executes inside the boundary (Launch Phase 2,
 * increment 6, #631; plan D1, D4, D5, D6). The host-side runner
 * (`scripts/acceptance-run.ts`) writes a config file and starts this — under
 * the namespace wrapper in acceptance mode, directly otherwise — with a
 * constructed environment: PATH and HOME, plus the vendor keys only in the
 * record and live modes.
 *
 *   node --import tsx/esm src/testing/acceptance/inner.ts <config.json>
 *
 * Order: the detector's self-test (when asked) → for the fixture variant, the
 * committed fixture and the prompt pins → the account seed → the server, from
 * a constructed environment through its launcher → journeys 2, 3, 4 and 7 → the
 * server stopped, so its teardown is observed too. (Live mode over the fixture
 * also read one Pexels-only legacy Overhype until launch Phase 4, removal 6 deleted
 * stock photos.)
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";

import { checkImage } from "./imageCheck";
import { ACCEPTANCE_ENV_ALLOWLIST, constructEnvironment, LIVE_ENV_ALLOWLIST, RECORDER_ENV_ALLOWLIST } from "../launchEnvironment";
import { runSelfTest } from "./selfTest";
import type { CaptureDoc } from "./captureShots";

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export type InnerMode = "acceptance" | "replay" | "record" | "live" | "capture";

export interface InnerConfig {
  job: "probe" | "journeys";
  work: string;
  /** Through the relay's socket under the namespace; the database's own URL otherwise. */
  databaseUrl: string;
  selfTest: boolean;
  /** `forbidden-request`: after the self-test, one vendor request whose error is caught, as application code would. */
  control?: "forbidden-request" | "render-failure" | "upload-failure" | "corrupt-source";
  mode?: InnerMode;
  variant?: "fresh" | "fixture";
  /**
   * A fresh run over a restored snapshot (acceptance-run.ts --source-dump).
   * The snapshot carries state the recordings never knew, so before the server
   * boots, on this disposable database only: the three AI prompt rows are
   * pinned to the code defaults, as the fixture variant does (David,
   * 2026-10-14, option 2); every catalogued engine's admin-editable fields and
   * the four engine-choice settings are reset to the code's; and the restored
   * pending and processing jobs are made terminal, so the worker runs only
   * journey work. The upgrade rehearsal proves the original values survive the
   * upgrade, on its own restore.
   */
  restoredSnapshot?: boolean;
  /** Where AI recordings are read (replay, acceptance) or written (record, live). */
  recordingsDir?: string;
  /** The double's call log (acceptance, replay) or the recorder's ledger (record, live). */
  callRecord?: string;
  missLog?: string;
  allowanceUsd?: string;
  aiDoubleFail?: string;
  /** Keep the server running after the journeys until SIGTERM (serve mode). */
  serve?: { port: number; origin: string; spendControlDir?: string; purchaseControlDir?: string };
  /** Capture mode (increment 8, D7): run the capture journeys instead of the baseline, writing images to `out`. */
  capture?: { doc: CaptureDoc; out: string; commit: string };
}

const node = process.execPath;

/** The detector's setting for the Go program under every tsx start (netns-run.sh); absent outside the detector. */
const goDebug: NodeJS.ProcessEnv = process.env.GODEBUG ? { GODEBUG: process.env.GODEBUG } : {};

function run(script: string, env: NodeJS.ProcessEnv, label: string): void {
  const r = spawnSync(node, ["--import", "tsx/esm", script], { cwd: API_ROOT, env: { ...env, ...goDebug }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${label} failed (exit ${r.status}):\n${(r.stderr || r.stdout || "").slice(-2000)}`);
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

async function waitForPort(port: number, server: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const open = await new Promise<boolean>((resolve) => {
      const s = net.connect(port, "127.0.0.1", () => { s.destroy(); resolve(true); });
      s.on("error", () => resolve(false));
    });
    if (open) return;
    if (server.exitCode !== null) throw new Error(`the server exited with ${server.exitCode} before listening`);
    if (Date.now() > deadline) throw new Error(`the server did not listen on ${port} within ${timeoutMs / 1000}s`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

async function probe(cfg: InnerConfig): Promise<Record<string, unknown>> {
  const client = new pg.Client({ connectionString: cfg.databaseUrl });
  await client.connect();
  const { rows } = await client.query<{ db: string }>("SELECT current_database() AS db");
  await client.end();
  const server = http.createServer((_req, res) => res.end("ok"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  const body = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  server.close();
  return { database: rows[0]?.db ?? null, localHttp: body };
}

/**
 * The rest of a restored snapshot's state that runs on its own
 * (restoredSnapshot, above): restored non-terminal jobs made terminal.
 * Engines and their settings live in code and need no reset (decisions.md
 * 2026-11-14). Reported, so a run shows what it changed.
 */
async function pinRestoredSnapshot(databaseUrl: string): Promise<Record<string, unknown>> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const { rowCount: jobsMadeTerminal } = await client.query(
      `UPDATE async_jobs SET status = 'failed', last_error = 'restored with a snapshot; made terminal before the acceptance journeys', updated_at = now()
       WHERE status IN ('pending', 'recovering', 'processing')`,
    );
    return { jobsMadeTerminal };
  } finally {
    await client.end();
  }
}

/**
 * A negative control's settings, passed to the acceptance launcher (since
 * launch Phase 13, increment 6 they live in code, not admin_config):
 *  - render-failure: a single picture attempt. A retryable render failure
 *    reads "rendering" while the queue retries it and "failed" only when the
 *    queue gives up, and the default schedule gives up after about ten and a
 *    half hours; one attempt reaches the failed state within the journey's wait.
 *  - upload-failure, and every run on the legacy fixture (whose admin_config
 *    held fail-open on): the classifier fails open, so journey 7 completes on
 *    that path while the evaluator marks the photo's upload and classification
 *    missing.
 * Reported, so a run shows it.
 */
function controlSettings(cfg: InnerConfig): Record<string, unknown> | undefined {
  // The legacy fixture's admin_config held fail-open on (dev's hand-set row);
  // a fixture run keeps that behaviour now the setting lives in code.
  const failOpen = cfg.control === "upload-failure" || cfg.variant === "fixture" ? { nsfwFailOpen: true } : {};
  // The spending specs hold the safety check to production's rule: one that cannot run lets nothing through.
  const failOpenPin = cfg.serve?.spendControlDir ? { nsfwFailOpen: false } : failOpen;
  const pins = { ...failOpenPin, ...(cfg.control === "render-failure" ? { maxAttempts: { image_generation: 1 } } : {}),
    // The minute check every two seconds, so a spec sees a crossing without waiting out a minute.
    ...(cfg.serve?.spendControlDir ? { spendControls: { dir: cfg.serve.spendControlDir, minuteCheckMs: 2_000 } } : {}),
    ...(cfg.serve?.purchaseControlDir ? { purchaseControls: { dir: cfg.serve.purchaseControlDir } } : {}) };
  return Object.keys(pins).length > 0 ? pins : undefined;
}

function storageEnv(work: string) {
  return {
    STORAGE_BACKEND: "local-double",
    STORAGE_DOUBLE_DIR: path.join(work, "storage"),
    PRIVATE_OBJECT_DIR: "/acceptance-bucket/private",
    PUBLIC_OBJECT_SEARCH_PATHS: "/acceptance-bucket/public",
  };
}

/** Overwrite one stored object with bytes that are not an image (the corrupt-source control). */
function corruptStoredObject(work: string, objectPath: string): string {
  const entity = objectPath.replace(/^\/objects\//, "");
  const root = path.join(work, "storage", "data");
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (full.endsWith(`/${entity}`)) {
        fs.writeFileSync(full, "this is not an image");
        return full;
      }
    }
  }
  throw new Error(`no stored object for ${objectPath}`);
}

async function journeys(cfg: InnerConfig): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const base = { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: cfg.databaseUrl };
  const storage = storageEnv(cfg.work);

  if (cfg.variant === "fixture") {
    run("scripts/load-legacy-fixture.ts", { ...base, ...storage }, "loading the legacy fixture");
  }
  if (cfg.restoredSnapshot) out.snapshotPins = await pinRestoredSnapshot(cfg.databaseUrl);
  const pins = controlSettings(cfg);
  if (pins) out.controlPins = pins;
  run("scripts/seed-e2e-test-accounts.ts", { ...base, BCRYPT_SALT_ROUNDS: "4" }, "seeding the test accounts");

  const port = cfg.serve?.port ?? (await freePort());
  const mode = cfg.mode ?? "acceptance";
  const recording = mode === "record" || mode === "live" || mode === "capture";
  const values: Record<string, string | undefined> = {
    ...base,
    ...storage,
    NODE_ENV: "development",
    PORT: String(port),
    ENABLE_DEV_ADMIN_LOGIN: "true",
    CRON_SECRET: "acceptance",
    AI_RECORDINGS_DIR: cfg.recordingsDir,
  };
  let env: NodeJS.ProcessEnv;
  let entry: string;
  if (recording) {
    Object.assign(values, {
      AI_BACKEND: "recorder",
      FAL_AI_API_KEY: process.env.FAL_AI_API_KEY || process.env.FAL_KEY,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      AI_RECORDER_ALLOWANCE_USD: cfg.allowanceUsd,
      AI_RECORDER_LEDGER: cfg.callRecord,
    });
    // Capture is the recorder with reuse off, like the live check, but only the
    // AI vendors: every vendor call it makes stays inside the recorder's allowance.
    if (mode === "capture") Object.assign(values, { AI_RECORDER_LIVE: "1" });
    if (mode === "live") {
      Object.assign(values, {
        AI_RECORDER_LIVE: "1",
        ARACHNID_SHIELD_USERNAME: process.env.ARACHNID_SHIELD_USERNAME || undefined,
        ARACHNID_SHIELD_PASSWORD: process.env.ARACHNID_SHIELD_PASSWORD || undefined,
      });
    }
    env = constructEnvironment(mode === "live" || mode === "capture" ? LIVE_ENV_ALLOWLIST : RECORDER_ENV_ALLOWLIST, values);
    entry = "src/testing/aiRecorderLauncher.ts";
  } else {
    Object.assign(values, {
      ...goDebug,
      AI_BACKEND: "recorded-double",
      AI_DOUBLE_MISS_LOG: cfg.missLog,
      AI_DOUBLE_CALL_LOG: cfg.callRecord,
      AI_DOUBLE_FAIL: cfg.aiDoubleFail,
      ...(cfg.serve ? { ALLOWED_ORIGINS: cfg.serve.origin } : {}),
      ...(cfg.serve?.purchaseControlDir ? { STRIPE_BACKEND: "fake-double", SITE_BASE_URL: cfg.serve.origin } : {}),
      ...(pins ? { ACCEPTANCE_TEST_SETTINGS: JSON.stringify(pins) } : {}),
    });
    env = constructEnvironment(ACCEPTANCE_ENV_ALLOWLIST, values);
    entry = "src/testing/acceptanceLauncher.ts";
  }

  const log = fs.createWriteStream(path.join(cfg.work, "server.log"));
  const server = spawn(node, ["--import", "tsx/esm", entry], { cwd: API_ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout!.pipe(log);
  server.stderr!.pipe(log);
  try {
    await waitForPort(port, server, 120_000);
    const baseUrl = `http://127.0.0.1:${port}`;
    if (cfg.serve) {
      process.stdout.write(`[acceptance] serving on ${baseUrl}; stop with Ctrl-C\n`);
      await new Promise<void>((r) => process.once("SIGINT", () => r()).once("SIGTERM", () => r()));
      return out;
    }
    if (cfg.capture) {
      const { driveCaptures } = await import("./captureJourneys");
      out.capture = await driveCaptures(baseUrl, {
        doc: cfg.capture.doc,
        out: cfg.capture.out,
        commit: cfg.capture.commit,
        log: (l) => process.stdout.write(`[capture] ${l}\n`),
      });
      return out;
    }
    const { driveBaseline } = await import("./driver");
    out.drive = await driveBaseline(baseUrl, (l) => process.stdout.write(`[journeys] ${l}\n`), {
      expectRenderFailure: cfg.control === "render-failure",
      ...(cfg.control === "corrupt-source" ? { beforeJourney4: (objectPath: string) => { out.corrupted = corruptStoredObject(cfg.work, objectPath); } } : {}),
    });
  } finally {
    server.kill("SIGTERM");
    await new Promise<void>((r) => (server.exitCode !== null ? r() : server.once("exit", () => r())));
  }
  return out;
}

const cfg = JSON.parse(fs.readFileSync(process.argv[2]!, "utf8")) as InnerConfig;
const result: Record<string, unknown> = {};
try {
  if (cfg.selfTest) await runSelfTest(path.join(cfg.work, "selftest.json"));
  if (cfg.control === "forbidden-request") {
    result.control = await fetch("https://api.openai.com/v1/models", { signal: AbortSignal.timeout(4000) }).then(
      (r) => `status ${r.status}`,
      (e) => `caught ${(e as { cause?: { code?: string } }).cause?.code ?? (e as Error).message}`,
    );
  }
  if (cfg.job === "probe") Object.assign(result, await probe(cfg));
  else Object.assign(result, await journeys(cfg));
  result.ok = true;
} catch (err) {
  result.ok = false;
  result.error = (err as Error).stack ?? String(err);
}
fs.writeFileSync(path.join(cfg.work, "inner-result.json"), JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
