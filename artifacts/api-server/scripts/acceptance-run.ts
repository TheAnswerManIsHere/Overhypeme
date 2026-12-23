/**
 * The baseline runner (Launch Phase 2, increments 4 and 6, #631; plans
 * `PLAN_PHASE2_INC4_AI_DOUBLES.md` D6/D7 and `PLAN_PHASE2_INC6_ACCEPTANCE.md`).
 * One scaffold, every mode: a fresh marked database per variant (built by the
 * migration runner from the schema baseline), then the inner program (`src/testing/acceptance/inner.ts`) —
 * the committed legacy fixture and the prompt pins for the fixture variant,
 * the account seed, the server booted from a constructed environment through
 * its launcher, journeys 2, 3, 4 and 7 — then the evidence report, and the database and
 * scratch directory dropped.
 *
 *   --mode acceptance  The acceptance run. The AI double answers from the
 *                      committed recordings; no credential anywhere; the whole
 *                      inner program runs inside the outbound-request detector
 *                      (`src/testing/acceptance/detector.ts`). Green only when
 *                      every journey passed, both observers recorded the
 *                      self-test and nothing after it, no AI call went
 *                      uncovered, and every expected operation has evidence.
 *   --mode replay      The same without the detector: the proof that the
 *                      recordings carry the consumers through.
 *   --mode record      On the Repl only, never in CI: the real AI clients under
 *                      the recorder and its allowance, writing to --out.
 *                      `--resume` tops up an existing directory.
 *   --mode live        On the Repl only, never in CI: the live check. The real
 *                      AI vendors, reuse off, recordings discarded,
 *                      under a per-invocation --allowance (default $5).
 *                      Green only when every operation shows a usable current
 *                      answer.
 *   --mode capture     On the Repl only, never in CI: the real-render UAT
 *                      captures (#631 increment 8, plan D7). The fixture
 *                      variant, the real AI clients under the recorder, reuse
 *                      off, a required --allowance, and the
 *                      capture journeys for the one UAT doc --doc names
 *                      (`src/testing/acceptance/captureJourneys.ts`, its
 *                      CAPTURE_DOCS) instead of the baseline: full-size images, `manifest.jsonl` and
 *                      the recorder's spend ledger written to an empty --out.
 *                      Red when a shot was not produced.
 *   --mode serve       The acceptance server, left running on --port for a
 *                      browser spec (`e2e:storage`); no journeys. With
 *                      `--spend-controls <dir>`, members' AI calls are scripted
 *                      and priced from that directory and alerts are written to
 *                      it (`src/testing/acceptance/spendControls.ts`).
 *                      With `--purchase-controls <dir>`, the server the purchase
 *                      acceptance tests run on: Stripe on the fake driver with an
 *                      account that takes payments, on a database created for it,
 *                      and email captured to that directory
 *                      (`src/testing/acceptance/purchaseControls.ts`).
 *   --mode probe       The detector's feasibility check alone.
 *
 *   --variant fresh|fixture|both   (default: both for acceptance and live, fresh otherwise)
 *   --control forbidden-request|render-failure|upload-failure|corrupt-source
 *                      A negative control: the exit code says whether the run
 *                      failed in exactly the way the control expects.
 *   --report-dir <dir> Where the report is written (default: a fresh temporary directory).
 *   --source-dump <file>
 *                      The upgrade rehearsal's journeys (Launch Phase 3, #770, plan
 *                      §2): the fresh variant's database is first restored from
 *                      this pg_dump -Fc file — a real database's frozen snapshot —
 *                      and then upgraded by the migration runner, so the journeys
 *                      run over a database that grew rather than one built empty.
 *                      Fresh variant only; the database is still a new, marked one.
 *
 * DATABASE_URL must be a marked test database; it is used only to reach its
 * server. Exit codes: 0 green (or a control that behaved); 1 red; 2 usage or
 * refusal; 90 environment failure (the detector's boundary cannot be built here).
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { markTestDatabaseSql, testDatabaseRefusal } from "@workspace/db/test-database";

import { falSubscribeRequest } from "../src/lib/aiDouble/doubles";
import { GPT_IMAGE_2_6_EDIT } from "../src/lib/engines/gpt-image-2-6";
import { evaluateCoverage, failedLiveCalls, liveRecordingsDir, readCallRecords, recordingsIdentity, recordingsUnionCount, unattributedCalls, type CallRecord, type Mode, type RecordingsIdentity, type Row, type Variant } from "../src/testing/acceptance/coverage";
import type { CaptureResult } from "../src/testing/acceptance/captureJourneys";
import { captureRefusals, type CaptureDoc } from "../src/testing/acceptance/captureShots";
import { controlVerdict } from "../src/testing/acceptance/controls";
import { evaluateDetector, launchInNamespace, namespaceRoute, type DetectorVerdict, type NamespaceRoute } from "../src/testing/acceptance/detector";
import type { DriveResult } from "../src/testing/acceptance/driver";
import type { InnerConfig } from "../src/testing/acceptance/inner";
import { startPgRelay } from "../src/testing/acceptance/pgRelay";
import { captureRedReasons, redReasons } from "../src/testing/acceptance/verdict";

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(API_ROOT, "../..");
const COMMITTED_RECORDINGS = path.join(API_ROOT, "src/lib/aiDouble/recordings");
const FIXTURE_DIR = path.join(API_ROOT, "fixtures/legacy");
const PHOTO = path.join(API_ROOT, "scripts/fixtures/ai-baseline/photo.jpg");

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const MODES = ["probe", "acceptance", "replay", "record", "live", "capture", "serve"] as const;
type RunMode = (typeof MODES)[number];
const CONTROLS = ["forbidden-request", "render-failure", "upload-failure", "corrupt-source"] as const;
type Control = (typeof CONTROLS)[number];

const mode = arg("mode") as RunMode | undefined;
if (!mode || !MODES.includes(mode)) {
  console.error(`usage: acceptance-run.ts --mode ${MODES.join("|")} [--variant fresh|fixture|both] [--control ${CONTROLS.join("|")}] [--report-dir <dir>]
       record: --allowance <usd> --out <dir> [--resume];  live: [--allowance <usd>];  serve: [--port <n>] [--origin http://localhost:<port>] [--spend-controls <dir>] [--purchase-controls <dir>]
       capture: --doc <UAT doc stem> --allowance <usd> --out <empty dir>`);
  process.exit(2);
}
const control = arg("control") as Control | undefined;
const variantArg = arg("variant") ?? (mode === "acceptance" || mode === "live" ? "both" : mode === "capture" ? "fixture" : "fresh");
const variants: Variant[] = variantArg === "both" ? ["fresh", "fixture"] : [variantArg as Variant];

// --- refusals, before anything is created ----------------------------------
const refusals: string[] = [];
if (process.env.REPLIT_DEPLOYMENT === "1" || process.env.NODE_ENV === "production") refusals.push("never in a production environment");
if (!["fresh", "fixture", "both"].includes(variantArg)) refusals.push(`unknown variant ${variantArg}`);
if (control !== undefined && !CONTROLS.includes(control)) refusals.push(`unknown control ${control}`);
if (control === "forbidden-request" && mode !== "acceptance" && mode !== "probe") refusals.push("the forbidden-request control needs the detector: --mode acceptance");
if ((control === "render-failure" || control === "upload-failure" || control === "corrupt-source") && mode !== "acceptance" && mode !== "replay") {
  refusals.push(`the ${control} control runs over the recordings: --mode acceptance or replay`);
}
if (control && variants.length > 1) refusals.push("a control runs one variant: pass --variant");
const sourceDump = arg("source-dump");
if (sourceDump && (variantArg !== "fresh" || control)) refusals.push("--source-dump runs the fresh variant alone, with no control: pass --variant fresh");
if (sourceDump && !fs.existsSync(sourceDump)) refusals.push(`--source-dump ${sourceDump} does not exist`);
// The browser origin the serve-mode server trusts for mutations. Loopback only:
// the capture set (#631 increment 8) runs its own Vite beside the E2E Smoke
// stack, which already holds :5173.
const serveOrigin = arg("origin") ?? "http://localhost:5173";
if (mode === "serve" && !/^http:\/\/localhost:\d{2,5}$/.test(serveOrigin)) refusals.push(`--origin must be http://localhost:<port>, got ${serveOrigin}`);
if (mode !== "serve" && arg("spend-controls") !== undefined) refusals.push("--spend-controls applies to --mode serve only");
if (mode !== "serve" && arg("purchase-controls") !== undefined) refusals.push("--purchase-controls applies to --mode serve only");
if (mode !== "serve" && arg("origin") !== undefined) refusals.push("--origin applies to --mode serve only");
const CREDENTIAL = /^(FAL_|OPENAI_|STRIPE_|RESEND_|ARACHNID_|NCMEC_|TURNSTILE_|SENTRY_DSN)/;
if (mode === "acceptance" || mode === "replay" || mode === "serve" || mode === "probe") {
  const held = Object.keys(process.env).filter((k) => CREDENTIAL.test(k) && (process.env[k] ?? "").trim() !== "");
  if (held.length) refusals.push(`a ${mode} run holds no credential; unset ${held.join(", ")}`);
}
const falKey = process.env.FAL_AI_API_KEY || process.env.FAL_KEY || "";
const openaiKey = process.env.OPENAI_API_KEY || "";
const out = path.resolve(arg("out") ?? COMMITTED_RECORDINGS);
const resume = flag("resume");
const recordLedger = path.join(out, "..", "ai-recorder-ledger.json");
/** The capture run's spend ledger, written beside its images. */
const captureLedger = path.join(out, "ai-recorder-ledger.json");
function headCommit(): string {
  try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim(); } catch { return "unknown"; }
}
let allowance = arg("allowance") ?? "";
if (mode === "record" || mode === "live") {
  if (process.env.CI) refusals.push(`the ${mode} run never runs in CI`);
  if (!falKey || !openaiKey) refusals.push(`${mode} mode needs FAL_AI_API_KEY (or FAL_KEY) and OPENAI_API_KEY`);
}
if (mode === "record") {
  if (!(Number(allowance) > 0)) refusals.push("record mode needs --allowance <usd>, the approved spending ceiling");
  if (!arg("out")) refusals.push("record mode needs --out <dir>: recordings are reviewed and scrubbed before they are committed");
  const held = fs.existsSync(out) ? fs.readdirSync(out).filter((f) => f.endsWith(".json")).length : 0;
  if (!resume && held > 0) refusals.push(`--out already holds ${held} recordings; a new recording starts empty, or pass --resume to top that directory up`);
  if (!resume && fs.existsSync(recordLedger)) refusals.push(`a ledger from an earlier run is at ${recordLedger}; remove it for a new recording, or pass --resume to continue that run`);
}
if (mode === "live") {
  allowance ||= "5";
  if (!(Number(allowance) > 0)) refusals.push("--allowance must be a positive dollar amount");
}
if (mode === "capture") {
  refusals.push(...captureRefusals({ env: process.env, allowance: arg("allowance"),out: arg("out") && out, doc: arg("doc"), variant: variantArg, control }));
}
const dbRefusal = await testDatabaseRefusal(process.env);
if (dbRefusal) refusals.push(dbRefusal);
if (refusals.length > 0) {
  console.error(`[acceptance] refusing:\n${refusals.map((r) => `  - ${r}`).join("\n")}`);
  process.exit(2);
}

// --- the boundary, when this mode needs it ----------------------------------
const detecting = mode === "acceptance" || mode === "probe";
let route: NamespaceRoute | null = null;
if (detecting) {
  const r = namespaceRoute();
  if (r.kind === "unavailable") {
    console.error(`[acceptance] environment failure: no network namespace can be created here (${r.reason})`);
    process.exit(90);
  }
  route = r;
}

const source = new URL(process.env.DATABASE_URL!);
const controlDb = new URL(source.href);
controlDb.pathname = "/postgres";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "acceptance-"));
fs.chmodSync(scratch, 0o755);
const created: string[] = [];
let inner: ChildProcess | null = null;

function psql(url: URL, sql: string): void {
  execFileSync("psql", [url.href, "-v", "ON_ERROR_STOP=1", "-q", "-c", sql], { stdio: ["ignore", "inherit", "inherit"] });
}
function pnpm(args: string[], env: NodeJS.ProcessEnv): void {
  execFileSync("pnpm", args, { cwd: REPO_ROOT, env, stdio: ["ignore", "ignore", "inherit"] });
}
function cleanUp(): void {
  if (inner && inner.exitCode === null) inner.kill("SIGTERM");
  if (!flag("keep-db")) {
    for (const db of created) {
      try {
        psql(controlDb, `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
      } catch {
        console.error(`[acceptance] could not drop ${db}; drop it by hand`);
      }
    }
  }
  fs.rmSync(scratch, { recursive: true, force: true });
}
// Every termination signal a handler can catch takes the same cleanup; without
// a handler Node exits on SIGTERM or SIGHUP without running any `finally`.
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const) {
  process.once(signal, () => { cleanUp(); process.exit(code); });
}

function freshDatabase(variant: string): URL {
  const name = `overhype_acceptance_${variant}_${Date.now()}`;
  if (arg("purchase-controls") !== undefined) {
    // The fake Stripe runs only on a database its own provisioner created, empty.
    created.push(name);
    pnpm(["--filter", "@workspace/db", "run", "create-stripe-fake-db", name], { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: source.href, NODE_ENV: "development" });
  } else {
    psql(controlDb, `CREATE DATABASE "${name}"`);
    created.push(name);
    psql(controlDb, markTestDatabaseSql(`"${name}"`));
  }
  const url = new URL(source.href);
  url.pathname = `/${name}`;
  // Built from the schema baseline by the migration runner — the path a fresh
  // production database takes (Launch Phase 3, #770); no schema push.
  const toolEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: url.href, NODE_ENV: "development" };
  // The upgrade rehearsal: a real database's snapshot first, so migrate takes
  // its upgrade path (the ledger came with the dump) instead of the baseline.
  if (sourceDump) execFileSync("pg_restore", ["--no-owner", "--no-acl", "--exit-on-error", "-d", url.href, sourceDump], { stdio: ["ignore", "ignore", "inherit"] });
  pnpm(["--filter", "@workspace/db", "run", "migrate"], toolEnv);
  return url;
}

function sha256(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
/** A failed psql, pnpm or inner call can name a connection string; the report is an artefact, so a URL's credentials never reach it. */
function redact(text: string): string {
  return text.replace(/\/\/[^\s/@]+@/g, "//***@");
}
// --- recording mode's own checks (unchanged from increment 4) ---------------
const FAL_INVALID = { input: { prompt: "" } };
/** The photo-edit endpoint a render with no look is routed to (compiler review, Phases 1 and 2): the render-failure control's target. */
const RENDER_FAILURE_ENDPOINT = GPT_IMAGE_2_6_EDIT.endpointId!;
const OPENAI_INVALID = { model: "gpt-5.4-mini", messages: [], max_completion_tokens: 16 };
const FAILURE_CONTROLS = [
  { vendor: "fal", kind: "fal.subscribe" as const, target: RENDER_FAILURE_ENDPOINT, status: 422, request: falSubscribeRequest(RENDER_FAILURE_ENDPOINT, FAL_INVALID) },
  { vendor: "OpenAI", kind: "openai.chat" as const, target: "gpt-5.4-mini", status: 400, request: OPENAI_INVALID },
];

/** One real error from each vendor for the double's failure control (inc 4, D5), drawn from the same allowance. */
async function recordVendorErrors(): Promise<string[]> {
  process.env.AI_RECORDINGS_DIR = out;
  const { fal: vendorFal } = await import("@fal-ai/client");
  const OpenAI = (await import("openai")).default;
  const { Allowance, recordingFal, recordingOpenAI, vendorRejectionCaptured, controlAlreadyCaptured } = await import("../src/lib/aiDouble/recorder");
  const { falUnitPrice } = await import("../src/lib/falClient");
  const shared = new Allowance(Number(allowance), recordLedger);
  const ctx = { clients: { "@fal-ai/client": "see recordings", openai: "see recordings" } };
  const firstRecording = fs.readdirSync(out).find((f) => f.endsWith(".json"));
  if (firstRecording) ctx.clients = JSON.parse(fs.readFileSync(path.join(out, firstRecording), "utf8")).clients;
  vendorFal.config({ credentials: falKey });
  const falRec = recordingFal(vendorFal as never, shared, ctx, falUnitPrice);
  const oaRec = recordingOpenAI(new OpenAI({ apiKey: openaiKey, maxRetries: 0 }), shared, ctx);
  const send: Record<string, () => Promise<unknown>> = {
    fal: () => falRec.subscribe(RENDER_FAILURE_ENDPOINT, FAL_INVALID),
    OpenAI: () => oaRec.chat.completions.create(OPENAI_INVALID as never),
  };
  const missing: string[] = [];
  for (const probe of FAILURE_CONTROLS) {
    if (resume && controlAlreadyCaptured(probe.kind, probe.target, probe.request, probe.status)) {
      shared.noteReused();
      console.log(`[acceptance] ${probe.vendor} error already recorded (${probe.status}); reused, not sent again`);
      continue;
    }
    try {
      await send[probe.vendor]!();
      missing.push(`${probe.vendor} accepted the invalid request`);
    } catch (err) {
      if (vendorRejectionCaptured(probe.kind, probe.target, err, probe.status)) {
        console.log(`[acceptance] recorded ${probe.vendor} error: ${(err as Error).name} ${(err as { status?: number }).status}`);
      } else {
        missing.push(`${probe.vendor}: its ${probe.status} rejection was not recorded (${(err as Error).name}: ${(err as Error).message.slice(0, 160)})`);
      }
    }
  }
  return missing;
}

/**
 * The AI calls that got no real answer. Replay and acceptance read the
 * double's miss log; record reads the ledger and the corpus. Best-effort
 * callers fall back, so a journey can pass over such a call; this makes it
 * visible. fal's pricing warm-up is excluded by design (inc 4, D2), and the
 * recording's failure controls are the one exception.
 */
async function uncoveredCalls(missLog: string, priorLedgerLines: number, callRecord: string): Promise<string[]> {
  if (mode === "live") {
    if (!fs.existsSync(callRecord)) return [];
    const ledger = JSON.parse(fs.readFileSync(callRecord, "utf8")) as { lines: Array<{ kind: string; target: string; outcome: string; fingerprint?: string }> };
    return failedLiveCalls(ledger.lines.slice(priorLedgerLines));
  }
  const rows: Array<{ kind: string; target: string; fingerprint?: string; recordedErrorStatus?: number }> = [];
  if ((mode === "replay" || mode === "acceptance") && fs.existsSync(missLog)) {
    rows.push(...fs.readFileSync(missLog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  }
  if (mode === "record" && fs.existsSync(recordLedger)) {
    const ledger = JSON.parse(fs.readFileSync(recordLedger, "utf8")) as { lines: Array<{ kind: string; target: string; outcome: string; fingerprint?: string }> };
    const answered = (l: { kind: string; fingerprint?: string }): boolean => {
      const file = path.join(out, `${l.kind}--${l.fingerprint}.json`);
      return !!l.fingerprint && fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).response !== undefined;
    };
    rows.push(...ledger.lines.slice(priorLedgerLines).filter((l) => l.outcome === "refused" || (l.outcome === "error" && !answered(l))));
    process.env.AI_RECORDINGS_DIR = out;
    const { strayErrorRecordings } = await import("../src/lib/aiDouble/recorder");
    rows.push(...strayErrorRecordings(FAILURE_CONTROLS).map((r) => ({ kind: r.kind, target: r.target, fingerprint: r.fingerprint, recordedErrorStatus: r.error!.status })));
  }
  const seen = new Set<string>();
  return rows
    .sort((a, b) => Number(!!b.recordedErrorStatus) - Number(!!a.recordedErrorStatus))
    .filter((r) => {
      const key = `${r.kind}\0${r.fingerprint ?? r.target}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return r.kind !== "fal.pricing";
    })
    .map((r) => `${r.kind} ${r.target}${r.fingerprint ? ` (fingerprint ${r.fingerprint.slice(0, 12)})` : ""}` + (r.recordedErrorStatus ? `: answered only by a recorded ${r.recordedErrorStatus} vendor error` : ""));
}

// --- one variant ---------------------------------------------------------------
interface VariantReport {
  variant: Variant;
  database: string;
  journeys: DriveResult["outcomes"];
  setupError?: string;
  innerError?: string;
  control?: DriveResult["control"];
  detector?: Pick<DetectorVerdict, "ok" | "problems" | "netns" | "selfTest" | "info"> & {
    violations: { sink: unknown[]; syscall: string[] };
    records: Omit<DetectorVerdict["records"], "syscall"> & { syscall: string[] };
  };
  uncovered: string[];
  coverage: Row[];
  /** AI calls with no recording, so no operation can claim them (see coverage.ts). */
  unattributed: CallRecord[];
  snapshotPins?: unknown;
  corrupted?: string;
  red: string[];
  /** A live run's own answers for this variant (plan D4); other modes name one corpus at the top. */
  recordings?: RecordingsIdentity;
  serverLogTail?: string[];
  capture?: CaptureResult;
}

/**
 * One variant, reported whatever happens to it. A host-side setup failure (the
 * database, the schema, the relay, the inner spawn) becomes this variant's red
 * report rather than an exception, so the run still writes its report and a
 * later variant still runs. The environment-failure exit (90) is the one path
 * that leaves without a report, by contract.
 */
async function runVariant(variant: Variant, liveRecordings: string, liveLedger: string): Promise<VariantReport> {
  try {
    return await runVariantUnguarded(variant, liveRecordings, liveLedger);
  } catch (err) {
    if (mode === "serve") throw err;
    if (inner && inner.exitCode === null) inner.kill("SIGTERM");
    const setupError = `host-side: ${redact(String((err as Error).message ?? err).split("\n")[0]!)}`;
    console.error(`[acceptance] ${variant}: ${redact(String((err as Error).stack ?? err))}`);
    return {
      variant,
      database: "",
      journeys: [],
      setupError,
      uncovered: [],
      coverage: [],
      unattributed: [],
      red: redReasons({ journeys: [], coverage: [], uncovered: [], setupError }),
    };
  }
}

async function runVariantUnguarded(variant: Variant, liveRecordings: string, liveLedger: string): Promise<VariantReport> {
  const url = freshDatabase(variant);
  const work = path.join(scratch, variant);
  fs.mkdirSync(work, { recursive: true });
  fs.chmodSync(work, 0o777);
  const missLog = path.join(work, "ai-double-misses.jsonl");
  const recordingsDir =
    mode === "record" ? out
    : mode === "live" ? liveRecordingsDir(liveRecordings, variant)
    : mode === "capture" ? liveRecordings
    : COMMITTED_RECORDINGS;
  const callRecord = mode === "record" ? recordLedger : mode === "live" ? liveLedger : mode === "capture" ? captureLedger : path.join(work, "ai-calls.jsonl");
  const ledgerLines = (f: string) => (fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as { lines: unknown[] }).lines.length : 0);
  const priorLedgerLines = mode === "record" || mode === "live" ? ledgerLines(callRecord) : 0;
  if (mode === "record" || mode === "live" || mode === "capture") fs.mkdirSync(recordingsDir, { recursive: true });
  if (mode === "capture") fs.mkdirSync(out, { recursive: true });

  const relay = detecting ? await startPgRelay(path.join(work, "pg"), { host: !url.hostname || url.hostname === "localhost" ? "127.0.0.1" : url.hostname, port: Number(url.port || 5432) }) : null;
  const photoSha = sha256(PHOTO);
  const cfg: InnerConfig = {
    job: mode === "probe" ? "probe" : "journeys",
    work,
    databaseUrl: relay ? relay.url(url.href) : url.href,
    selfTest: detecting,
    mode: mode === "serve" || mode === "probe" ? "acceptance" : mode,
    variant,
    ...(sourceDump ? { restoredSnapshot: true } : {}),
    recordingsDir,
    callRecord,
    missLog,
    allowanceUsd: allowance || undefined,
    ...(control ? { control } : {}),
    aiDoubleFail:
      control === "render-failure" ? `fal.subscribe:${RENDER_FAILURE_ENDPOINT}`
      : control === "upload-failure" ? `fal.storage.upload:storage@${photoSha}`
      : undefined,
    ...(mode === "serve" ? { serve: { port: Number(arg("port") ?? 8080), origin: serveOrigin, ...(arg("spend-controls") ? { spendControlDir: path.resolve(arg("spend-controls")!) } : {}), ...(arg("purchase-controls") ? { purchaseControlDir: path.resolve(arg("purchase-controls")!) } : {}) } } : {}),
    ...(mode === "capture" ? { capture: { doc: arg("doc") as CaptureDoc, out, commit: headCommit() } } : {}),
  };
  const cfgPath = path.join(work, "inner-config.json");
  fs.writeFileSync(cfgPath, JSON.stringify(cfg));
  const innerArgs = ["--import", "tsx/esm", "src/testing/acceptance/inner.ts", cfgPath];
  const innerEnv: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME };
  if (mode === "record" || mode === "live" || mode === "capture") Object.assign(innerEnv, { FAL_AI_API_KEY: falKey, OPENAI_API_KEY: openaiKey });
  if (mode === "live") {
    if (process.env.ARACHNID_SHIELD_USERNAME && process.env.ARACHNID_SHIELD_PASSWORD) {
      Object.assign(innerEnv, { ARACHNID_SHIELD_USERNAME: process.env.ARACHNID_SHIELD_USERNAME, ARACHNID_SHIELD_PASSWORD: process.env.ARACHNID_SHIELD_PASSWORD });
    }
  }
  inner = route
    ? launchInNamespace(route, work, API_ROOT, innerArgs)
    : spawn(process.execPath, innerArgs, { cwd: API_ROOT, env: innerEnv, stdio: ["ignore", "pipe", "pipe"] });
  inner.stdout!.pipe(process.stdout);
  inner.stderr!.pipe(process.stderr);
  if (mode === "serve") process.once("SIGINT", () => inner?.kill("SIGINT"));
  const code: number = await new Promise((r) => inner!.once("exit", (c) => r(c ?? 1)));
  await relay?.close();
  if (code === 90) {
    const v = evaluateDetector(work);
    console.error(`[acceptance] environment failure: ${v.problems.join("; ")}`);
    cleanUp();
    process.exit(90);
  }

  let result: Record<string, any> = {};
  try { result = JSON.parse(fs.readFileSync(path.join(work, "inner-result.json"), "utf8")); } catch {}
  const drive = result.drive as DriveResult | undefined;
  const report: VariantReport = {
    variant,
    database: url.pathname.slice(1),
    journeys: drive?.outcomes ?? [],
    uncovered: mode === "probe" ? [] : await uncoveredCalls(missLog, priorLedgerLines, callRecord),
    coverage: [],
    unattributed: [],
    red: [],
    ...(drive?.setupError ? { setupError: drive.setupError } : {}),
    ...(drive?.control ? { control: drive.control } : {}),
    ...(result.ok === false ? { innerError: redact(String(result.error)).slice(0, 2000) } : {}),
    ...(result.snapshotPins ? { snapshotPins: result.snapshotPins } : {}),
    ...(result.corrupted ? { corrupted: result.corrupted } : {}),
  };
  if (detecting) {
    const v = evaluateDetector(work);
    report.detector = {
      ok: v.ok,
      problems: v.problems,
      netns: v.netns,
      selfTest: v.selfTest,
      info: v.info,
      violations: { sink: v.violations.sink, syscall: v.violations.syscall.map((l) => l.raw) },
      records: { ...v.records, syscall: v.records.syscall.map((l) => l.raw) },
    };
  }
  if (mode === "probe") {
    report.red.push(...(report.detector ? redReasons({ journeys: [], coverage: [], uncovered: [], detector: report.detector }).filter((r) => r.startsWith("detector")) : []));
    if (result.ok !== true) report.red.push("the probe's database or local HTTP check failed");
  } else if (mode === "capture") {
    const capture = result.capture as CaptureResult | undefined;
    if (capture) report.capture = capture;
    report.red.push(
      ...captureRedReasons({ setupError: report.setupError, innerError: report.innerError, capture }),
    );
  } else if (mode !== "serve") {
    const calls = readCallRecords(callRecord).slice(priorLedgerLines);
    report.coverage = evaluateCoverage({ mode: mode as Mode, variant, calls, recordingsDir, photoSha256: photoSha });
    report.unattributed = unattributedCalls({ calls, recordingsDir });
    if (mode === "live") report.recordings = recordingsIdentity(recordingsDir, `captured by this live run for the ${variant} variant, discarded after it`);
    report.red.push(
      ...redReasons({
        journeys: report.journeys,
        coverage: report.coverage,
        uncovered: report.uncovered,
        detector: report.detector,
        setupError: report.setupError,
        innerError: report.innerError,
      }),
    );
  }
  if (report.red.length > 0 && fs.existsSync(path.join(work, "server.log"))) {
    report.serverLogTail = fs.readFileSync(path.join(work, "server.log"), "utf8").split("\n").slice(-200);
  }
  return report;
}

/** A Markdown table cell: backslashes first, then pipes, and no line breaks. */
function cell(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function renderMarkdown(report: Record<string, any>): string {
  const lines = [`# Acceptance report — ${report.mode}${report.control ? `, control ${report.control}` : ""}`, "", `**Result: ${report.verdict}**`, "", `Commit \`${report.commit}\` · recordings (${report.recordings.source}) ${report.recordings.files} files${report.recordings.listingSha256 ? `, listing sha256 \`${report.recordings.listingSha256.slice(0, 16)}…\`` : ""}${report.fixtureManifestSha256 ? ` · fixture manifest \`${report.fixtureManifestSha256.slice(0, 16)}…\`` : ""}`, ""];
  if (report.controlVerdict) lines.push(`Control: ${report.controlVerdict.behaved ? "behaved" : "did NOT behave"} — ${report.controlVerdict.why}`, "");
  for (const v of report.variants as VariantReport[]) {
    lines.push(`## Variant: ${v.variant}`, "");
    if (v.recordings) lines.push(`Recordings (${v.recordings.source}) ${v.recordings.files} files, listing sha256 \`${v.recordings.listingSha256.slice(0, 16)}…\``, "");
    lines.push("| Journey | Outcome | Note |", "|---|---|---|");
    for (const j of v.journeys) lines.push(`| ${j.journey} | ${j.status} | ${cell((j.error ?? (j.deferred ?? []).join("; ")).slice(0, 200))} |`);
    if (v.coverage.length) {
      lines.push("", "| Operation | Journey | Evidence | Detail |", "|---|---|---|---|");
      for (const c of v.coverage) lines.push(`| ${cell(c.description)} | ${c.journey} | ${c.status} | ${cell(c.detail)} |`);
    }
    if (v.detector) {
      lines.push("", `Detector: ${v.detector.ok ? "clean" : "RED"} (${v.detector.netns?.privilege ?? "?"}, IPv6 ${v.detector.netns?.ipv6 ? "observed" : "absent on this kernel"}). Self-test: ${v.detector.selfTest.map((s) => `${s.key} ${s.observable ? (s.syscall && s.sink ? "seen by both" : "MISSED") : "not observable here"}`).join(", ")}. Outbound attempts after it: ${v.detector.violations.sink.length + v.detector.violations.syscall.length}.`);
    }
    if (v.unattributed.length) lines.push("", `AI calls with no recording (no operation can claim them): ${v.unattributed.map((c) => `${c.kind} ${c.target} (${c.outcome})`).join(", ")}`);
    if (v.capture) {
      lines.push("", "| Shot | Doc | Step | File | Bytes |", "|---|---|---|---|---|");
      for (const c of v.capture.shots) lines.push(`| ${c.shot} | ${c.doc} | ${c.step} | ${c.file} | ${c.bytes} |`);
    }
    if (v.red.length) lines.push("", "Red because:", ...v.red.map((x) => `- ${x}`));
    lines.push("");
  }
  if ((report.deferrals as string[]).length) lines.push("Deferred, never passed:", ...(report.deferrals as string[]).map((d) => `- ${d}`));
  if (report.mode === "capture" && report.spend) lines.push("", `Spend: $${report.spend.committedUsd} of a $${report.spend.capUsd} allowance across ${report.spend.vendorCalls} vendor calls${report.spend.ledger ? ` (ledger ${report.spend.ledger})` : ""}`);
  return lines.join("\n") + "\n";
}

// --- the run ---------------------------------------------------------------------
let exitCode = 0;
const reportDir = path.resolve(arg("report-dir") ?? fs.mkdtempSync(path.join(os.tmpdir(), "acceptance-report-")));
try {
  const liveRecordings = path.join(scratch, "live-recordings");
  const liveLedger = path.join(scratch, "live-ledger.json");
  const reports: VariantReport[] = [];
  for (const variant of variants) reports.push(await runVariant(variant, liveRecordings, liveLedger));
  if (mode === "serve") {
    cleanUp();
    process.exit(0);
  }
  if (mode === "record" && reports.every((r) => r.red.length === 0)) {
    const missing = await recordVendorErrors();
    if (missing.length) reports[reports.length - 1]!.red.push(...missing.map((m) => `the recording's failure control: ${m}`));
  }
  const spend = (f: string) => (fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as { limitUsd: number; committedUsd: number; reused?: number; lines: unknown[] }) : null);
  const ledger = mode === "record" ? spend(recordLedger) : mode === "live" ? spend(liveLedger) : mode === "capture" ? spend(captureLedger) : null;
  const commit = headCommit();
  const green = reports.every((r) => r.red.length === 0);
  const controlResult = control ? controlVerdict(control, reports[0]!) : undefined;
  const report = {
    mode,
    control: control ?? null,
    commit,
    verdict: control ? (controlResult!.behaved ? "control behaved" : "control did NOT behave") : green ? "green" : "red",
    // The corpus the coverage was evaluated against: a live run's own captures
    // (discarded with the scratch directory), --out for a recording, else the committed set.
    // Live mode records per variant (plan D4): each variant's report names its
    // own set, and this names the union only as a count.
    recordings:
      mode === "live" ? { source: "captured by this live run, one set per variant (see each variant), discarded after it", files: recordingsUnionCount(variants.map((v) => liveRecordingsDir(liveRecordings, v))) }
      : mode === "capture" ? recordingsIdentity(liveRecordings, `captured by this ${mode} run, discarded after it`)
      : mode === "record" ? recordingsIdentity(out, `--out ${out}`)
      : recordingsIdentity(COMMITTED_RECORDINGS, "committed"),
    fixtureManifestSha256: variants.includes("fixture") ? sha256(path.join(FIXTURE_DIR, "manifest.json")) : null,
    ...(ledger ? { spend: { capUsd: ledger.limitUsd, committedUsd: Number(ledger.committedUsd.toFixed(4)), vendorCalls: ledger.lines.length, reused: ledger.reused ?? 0, ...(mode === "capture" ? { ledger: captureLedger } : {}) } } : {}),
    deferrals: [],
    ...(controlResult ? { controlVerdict: controlResult } : {}),
    variants: reports,
  };
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(path.join(reportDir, "acceptance-report.json"), JSON.stringify(report, null, 2) + "\n");
  fs.writeFileSync(path.join(reportDir, "acceptance-report.md"), renderMarkdown(report));
  console.log(renderMarkdown(report));
  console.log(`[acceptance] report: ${path.join(reportDir, "acceptance-report.json")}`);
  if (mode === "capture") {
    const shots = reports.flatMap((r) => r.capture?.shots ?? []);
    console.log(`[capture] ${shots.length} shot(s) and manifest.jsonl in ${out}`);
    console.log(
      ledger
        ? `[capture] total spend: $${ledger.committedUsd.toFixed(4)} of the $${ledger.limitUsd} allowance across ${ledger.lines.length} vendor calls (${ledger.lines.filter((l) => (l as { outcome?: string }).outcome === "refused").length} refused); ledger ${captureLedger}`
        : `[capture] total spend: no ledger was written (no vendor call was made)`,
    );
  }
  exitCode = control ? (controlResult!.behaved ? 0 : 1) : green ? 0 : 1;
} catch (err) {
  exitCode = 1;
  console.error(`[acceptance] ${(err as Error).stack ?? err}`);
} finally {
  cleanUp();
}
process.exit(exitCode);
