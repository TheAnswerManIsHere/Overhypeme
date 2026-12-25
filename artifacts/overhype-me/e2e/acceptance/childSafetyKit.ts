/**
 * What the child-safety acceptance tests share
 * (docs/plans/PLAN_CHILD_SAFETY_BOTH_VERSIONS.md, Issue #2029). LOCKED with
 * them: .agents/acceptance/child-safety-both-versions.json lists it.
 *
 * The stack is the acceptance launcher's serve mode with `--spend-controls`
 * (the `acceptance-spend` job): its own marked database and a storage double.
 * Every picture is a plain coloured square, and nothing leaves this machine:
 * the recipient evidence is handed to is a server this file starts.
 *
 * People act through the site: the report form, the Reports screen, the Safety
 * screen. What has no screen by design runs as it does in production: the
 * daily jobs through the functions the daily run calls, the handover through
 * the operator's own script. What a case holds is read as the recipient
 * receives it or as the storage area holds it, never from a column.
 */
import { createHash, randomInt, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { expect as baseExpect } from "./fixture";
import { signInThroughForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { makeAccount, makeFact, sqlOn, type Account } from "./walkRemovalsKit";

/** Shorter than a test's own limit, so unbuilt behaviour fails inside its obligation step. */
export const expect = baseExpect.configure({ timeout: 10_000 });

const API_SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../api-server");

function control(name: "database-url" | "storage-dir"): string {
  const dir = process.env["E2E_SPEND_CONTROL_DIR"];
  if (!dir) throw new Error("E2E_SPEND_CONTROL_DIR is not set: these specs need the acceptance server started with --spend-controls (the acceptance shard in build.yml).");
  return fs.readFileSync(path.join(dir, name), "utf8").trim();
}
export const sql = sqlOn(() => control("database-url"));

const productEnv = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  PATH: process.env["PATH"], HOME: process.env["HOME"], NODE_ENV: "development",
  DATABASE_URL: control("database-url"), STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: control("storage-dir"),
  PRIVATE_OBJECT_DIR: "/acceptance-bucket/private", PUBLIC_OBJECT_SEARCH_PATHS: "/acceptance-bucket/public", ...extra,
});

/** Runs the product's own code on the stack's database and storage double, with nothing else in its environment. Returns what `code` returns. */
export function product<T = void>(code: string, input: unknown = {}): T {
  const out = path.join(os.tmpdir(), `child-safety-${randomUUID()}.json`);
  try {
    execFileSync(process.execPath, ["--import", "tsx/esm", "-e", `(async () => { const input = JSON.parse(process.env.INPUT);\n${code}\n})().then((r) => { require("node:fs").writeFileSync(process.env.OUT, JSON.stringify(r ?? null)); process.exit(0); }, (err) => { console.error(err); process.exit(1); });`], {
      cwd: API_SERVER, encoding: "utf8", env: productEnv({ INPUT: JSON.stringify(input), OUT: out }),
    });
    return JSON.parse(fs.readFileSync(out, "utf8")) as T;
  } finally {
    fs.rmSync(out, { force: true });
  }
}

// ── Stored files ─────────────────────────────────────────────────────

const sha = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");
const privateRoot = (kind: "data" | "meta") => path.join(control("storage-dir"), kind, "acceptance-bucket/private");
const onDisk = (objectPath: string) => path.join(privateRoot("data"), objectPath.replace(/^\/objects\//, ""));

/** The fingerprint of a stored picture. */
export const fingerprint = (objectPath: string): string => sha(fs.readFileSync(onDisk(objectPath)));

/** The restricted evidence files, by the fingerprint of their bytes. */
export function evidenceFiles(): string[] {
  const root = path.join(privateRoot("data"), "restricted/quarantine");
  if (!fs.existsSync(root)) return [];
  return (fs.readdirSync(root, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile()).map((e) => sha(fs.readFileSync(path.join(e.parentPath, e.name))));
}

/** How many evidence files hold these exact bytes. */
export const keptCopies = (print: string): number => evidenceFiles().filter((f) => f === print).length;

/** Removes a stored picture for good. */
export function lose(objectPath: string): void {
  fs.rmSync(onDisk(objectPath));
  fs.rmSync(path.join(privateRoot("meta"), `${objectPath.replace(/^\/objects\//, "")}.json`));
}

/** Makes a stored picture exist but fail to read, as a storage fault does. Returns what mends it. */
export function breakReads(objectPath: string): () => void {
  const file = onDisk(objectPath);
  fs.renameSync(file, `${file}.kept`);
  fs.mkdirSync(file);
  return () => { fs.rmdirSync(file); fs.renameSync(`${file}.kept`, file); };
}

// ── Pictures ─────────────────────────────────────────────────────────

export interface Picture {
  kind: "ai_image" | "overhype" | "photo";
  owner: Account;
  /** The item's row id, or a photo's address. */
  key: string;
  /** The link a visitor reports. */
  link: string;
  /** The page version's stored file. */
  page: string;
  /** The Overhype's own picture without the mark. */
  original?: string;
  /** The larger version's stored file, once maxed. */
  maxed?: string;
}

/** Stores plain squares, no two alike, as the product stores a picture. */
function store(files: Array<{ path: string; side: number; type: "png" | "jpeg"; owner: string }>): void {
  product(
    `const { default: sharp } = await import("sharp");
     const { ObjectStorageService } = await import("./src/lib/objectStorage.ts");
     for (const f of input) {
       const [r, g, b] = f.rgb;
       const buffer = await sharp({ create: { width: f.side, height: f.side, channels: 3, background: { r, g, b } } })[f.type]().toBuffer();
       await new ObjectStorageService().uploadObjectBuffer({ subPath: f.path.replace(/^\\/objects\\//, ""), buffer, contentType: "image/" + f.type, aclPolicy: { owner: f.owner, visibility: "private" } });
     }`,
    files.map((f) => ({ ...f, rgb: [randomInt(256), randomInt(256), randomInt(256)] })),
  );
  const prints = files.map((f) => fingerprint(f.path));
  baseExpect(new Set(prints).size, "every stored picture is its own").toBe(files.length);
}

/** Records a finished Max it run on a picture, and stores the larger version it published. */
export function max(picture: Picture): void {
  const [larger, marked] = [0, 1].map(() => `/objects/member-pictures/ff/${randomUUID()}.png`) as [string, string];
  if (picture.kind === "ai_image") {
    store([larger, marked].map((p) => ({ path: p, side: 96, type: "png" as const, owner: picture.owner.id })));
    sql(`INSERT INTO picture_enlargements (image_id, user_id, request_id, state, period_ref, factor, enlarged_path, enlarged_marked_path, finished_at)
         VALUES (:'i'::int, :'u', gen_random_uuid(), 'done', 'day:2026-01-01', 2, :'e', :'m', now());`, { i: picture.key, u: picture.owner.id, e: larger, m: marked });
    picture.maxed = marked;
    return;
  }
  // An Overhype is made larger from its photo's own Max it run.
  const file = `/objects/overhypes/ff/${randomUUID()}.jpg`;
  const photoPath = `/objects/uploads/ff/${randomUUID()}.png`;
  store([{ path: file, side: 96, type: "jpeg", owner: picture.owner.id }]);
  sql(`INSERT INTO upload_image_metadata (object_path, width, height, file_size_bytes, user_id) VALUES (:'f', 48, 48, 0, :'u');
       WITH run AS (INSERT INTO picture_enlargements (source_kind, photo_path, user_id, request_id, state, period_ref, factor, enlarged_path, finished_at)
         VALUES ('photo', :'f', :'u', gen_random_uuid(), 'done', 'day:2026-01-01', 2, :'e', now()) RETURNING id)
       INSERT INTO overhype_enlargements (overhype_id, enlargement_id, state, path, width, height, finished_at)
       SELECT :'m'::int, id, 'done', :'p', 96, 96, now() FROM run;`, { f: photoPath, u: picture.owner.id, e: larger, m: picture.key, p: file });
  picture.maxed = file;
}

/** A finished public Overhype of a member's own, with its marked page version and its unmarked original. */
export function aiImage(opts: { maxed?: boolean } = {}): Picture {
  const owner = makeAccount(sql, "legendary");
  const factId = makeFact(sql);
  const [original, page] = [0, 1].map(() => `/objects/member-pictures/ff/${randomUUID()}.png`) as [string, string];
  const slug = randomUUID().replace(/-/g, "").slice(0, 10);
  store([original, page].map((p) => ({ path: p, side: 48, type: "png" as const, owner: owner.id })));
  const key = sql(
    `INSERT INTO user_ai_images (user_id, fact_id, gender, storage_path, marked_path, image_type, permalink_slug, is_public)
     VALUES (:'u', :'f'::int, 'neutral', :'o', :'p', 'member_picture', :'s', true) RETURNING id;`,
    { u: owner.id, f: factId, o: original, p: page, s: slug },
  );
  const made: Picture = { kind: "ai_image", owner, key, link: `/i/${slug}`, page, original };
  if (opts.maxed) max(made);
  return made;
}

/** A finished public Overhype of a member's own. */
export function overhype(opts: { maxed?: boolean } = {}): Picture {
  const owner = makeAccount(sql, "legendary");
  const factId = makeFact(sql);
  const slug = randomUUID().replace(/-/g, "").slice(0, 10);
  const page = product<string>(`return (await import("./src/lib/storageKeys.ts")).overhypeObjectPaths(input)[0];`, slug);
  store([{ path: page, side: 48, type: "jpeg", owner: owner.id }]);
  const key = sql(
    `INSERT INTO overhypes (fact_id, template_id, image_url, permalink_slug, text_options, created_by_id, original_width, original_height, rendered_fact_text, is_public, baked_at, file_path)
     VALUES (:'f'::int, 'legacy', '/api/overhypes/' || :'s' || '/image', :'s', '{}', :'u', 48, 48, 'Casey parallel parked the moon.', true, now(), :'p') RETURNING id;`,
    { f: factId, s: slug, u: owner.id, p: page },
  );
  const made: Picture = { kind: "overhype", owner, key, link: `/o/${slug}`, page };
  if (opts.maxed) max(made);
  return made;
}

/** An uploaded photo of a member's own. */
export function photo(): Picture {
  const owner = makeAccount(sql, "legendary");
  const page = `/objects/uploads/ff/${randomUUID()}.png`;
  store([{ path: page, side: 48, type: "png", owner: owner.id }]);
  sql(`INSERT INTO upload_image_metadata (object_path, width, height, file_size_bytes, user_id) VALUES (:'p', 48, 48, 0, :'u');`, { p: page, u: owner.id });
  return { kind: "photo", owner, key: page, link: `/api/storage${page}`, page };
}

// ── Reporting and deciding ───────────────────────────────────────────

/** The reporter's signed-in browser, as their one real sign-in left it: a report about a minor is counted by address, never by who sends it. */
let reporter: { site: string; storageState: Awaited<ReturnType<BrowserContext["storageState"]>> } | null = null;

/** Someone reports the picture as involving a minor, on the site's own form, from an address of their own. Returns the report's id. */
export async function reportMinor(browser: Browser, picture: Picture): Promise<string> {
  const before = sql("SELECT COALESCE(max(id), 0) FROM content_reports;");
  const address = `91.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;
  const context = await browser.newContext({ ...(reporter ? { storageState: reporter.storageState } : {}), extraHTTPHeaders: { "x-forwarded-for": address } });
  const page = await context.newPage();
  if (!reporter) {
    // Finished signing up, so the form asks for no CAPTCHA.
    await signInThroughForm(page, makeAccount(sql, "free").email, TEST_ACCOUNT_PASSWORD);
    reporter = { site: page.url(), storageState: await context.storageState() };
  }
  await page.goto(`/report?category=minor&link=${encodeURIComponent(new URL(picture.link, reporter.site).href)}`);
  await page.getByRole("checkbox").check();
  await page.getByTestId("report-submit").click();
  await baseExpect(page.getByTestId("report-done"), "the report arrived").toBeVisible({ timeout: 15_000 });
  await context.close();
  const id = sql("SELECT id FROM content_reports WHERE id > :'b'::bigint AND target_kind = :'k' AND target_key = :'t' ORDER BY id DESC LIMIT 1;", { b: before, k: picture.kind, t: picture.key });
  baseExpect(id, "the report names this picture").not.toBe("");
  return id;
}

/** David, signed in to the admin console. */
export async function admin(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  baseExpect((await context.request.post("/api/auth/dev-admin-login")).ok(), "the admin signs in").toBe(true);
  return context.newPage();
}

/** One report on the Reports screen, waiting for its decision. */
export async function openReport(page: Page, reportId: string): Promise<Locator> {
  await page.goto(`/admin/reports?report=${reportId}`);
  const card = page.getByTestId("report-card");
  await baseExpect(card).toHaveCount(1, { timeout: 15_000 });
  return card;
}

/** Press "Confirm: hand to child safety", twice as it asks; the caller says what follows. */
export async function pressConfirm(card: Locator): Promise<void> {
  await card.getByTestId("child-safety-open").click();
  await card.getByTestId("child-safety-confirm").click();
}

/** Confirm a report and see it closed. Returns its case's number on the Safety screen. */
export async function confirmMinor(page: Page, reportId: string): Promise<string> {
  const card = await openReport(page, reportId);
  await pressConfirm(card);
  await baseExpect(card.getByText(/^Closed .*child_safety/), "the hand-off completed").toBeVisible({ timeout: 20_000 });
  return caseOf(reportId);
}

/** The case a closed report was handed to. */
export const caseOf = (reportId: string): string =>
  sql("SELECT n.id FROM content_reports r JOIN ncmec_reports n ON n.quarantine_id = r.quarantine_id WHERE r.id = :'r'::bigint;", { r: reportId });

/** Every case about this picture. */
export const casesAbout = (picture: Picture): string[] =>
  sql(`SELECT id FROM quarantined_overhypes WHERE request_metadata->>'targetKind' = :'k' AND request_metadata->>'targetKey' = :'t' ORDER BY id;`, { k: picture.kind, t: picture.key }).split("\n").filter(Boolean);

/** Whether a stranger still gets the picture's page picture. */
export async function shownToAnyone(browser: Browser, picture: Picture): Promise<boolean> {
  const context = await browser.newContext();
  const res = await context.request.get(picture.kind === "ai_image" ? `/api/ai-images/${picture.link.slice(3)}` : `/api/overhypes/${picture.link.slice(3)}`);
  await context.close();
  return res.ok();
}

// ── The Safety screen ────────────────────────────────────────────────

/** A case on the Safety screen, freshly read and opened. */
export async function openCase(page: Page, caseId: string): Promise<Locator> {
  await page.goto("/admin/safety");
  const card = page.getByTestId(`safety-case-${caseId}`);
  const heading = card.getByRole("button", { name: new RegExp(`^Case ${caseId}\\b`) });
  await baseExpect(heading).toBeVisible({ timeout: 15_000 });
  if ((await heading.getAttribute("aria-expanded")) === "false") await heading.click();
  await baseExpect(card.getByText("For NCMEC's form")).toBeVisible();
  return card;
}

/** The case's evidence lines, as the screen words them: "File 1: …", in order. */
export const fileLines = (card: Locator): Locator => card.getByText(/^File \d+: /);

/** The case is filed by hand today, through its own box. */
export async function fileByHand(page: Page, caseId: string): Promise<void> {
  const card = await openCase(page, caseId);
  const number = `T${randomInt(1e6, 1e7)}`;
  await card.getByLabel("NCMEC report number").fill(number);
  await card.getByLabel("The same number again").fill(number);
  await card.getByRole("button", { name: "Continue" }).click();
  await card.getByRole("button", { name: "Yes, record it" }).click();
  await baseExpect(card.getByText(/^Filed .*filed by hand/)).toBeVisible({ timeout: 15_000 });
}

/** Place a hold on the open case, or release it. */
export async function hold(card: Locator, place: boolean): Promise<void> {
  const box = card.getByText(place ? "Place a hold" : "Release the hold", { exact: true }).locator("..");
  await box.getByLabel("Reason").fill("an acceptance test asks for it");
  await box.getByRole("button", { name: place ? "Place hold" : "Release hold" }).click();
  await baseExpect(card.getByText("On hold", { exact: true })).toHaveCount(place ? 1 : 0, { timeout: 15_000 });
}

/** The filed case's kept-until date has passed. */
export const keptUntilPassed = (caseId: string): string =>
  sql("UPDATE ncmec_reports SET evidence_retention_until = now() - interval '1 day' WHERE id = :'c'::bigint RETURNING id;", { c: caseId });

// ── The daily run ────────────────────────────────────────────────────

/** The daily deletion of evidence past its date. `refuse`: storage refuses to delete a file with these bytes. */
export function dailyDeletion(refuse: string | null = null): void {
  product(
    `const { purgeChildSafetyEvidence } = await import("./src/lib/moderation/safetyCases.ts");
     const { ObjectStorageService } = await import("./src/lib/objectStorage.ts");
     const { createHash } = await import("node:crypto");
     const storage = new ObjectStorageService();
     if (!input.refuse) { await purgeChildSafetyEvidence(); return; }
     await purgeChildSafetyEvidence(async (uri) => {
       const [bytes] = await (await storage.getObjectEntityFile(uri)).download();
       if (createHash("sha256").update(bytes).digest("hex") === input.refuse) throw new Error("storage refused " + uri);
       await storage.deleteObject(uri, { force: true });
     });`, { refuse });
}

/** The daily recovery of a case with no report row. */
export const dailyRecovery = (): void =>
  product(`await (await import("./src/lib/moderation/safetyCases.ts")).recoverChildSafetyCases();`);

/** While `during` runs, a case's report row cannot be written. */
export async function withReportRowsRefused(during: () => Promise<void>): Promise<void> {
  sql(`CREATE FUNCTION acceptance_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused for a test'; END $$;
       CREATE TRIGGER acceptance_refuse BEFORE INSERT ON ncmec_reports FOR EACH ROW EXECUTE FUNCTION acceptance_refuse();`);
  try { await during(); } finally { sql("DROP TRIGGER acceptance_refuse ON ncmec_reports; DROP FUNCTION acceptance_refuse();"); }
}

/** While `during` runs, nobody can write a case; `waiting` says how many writers are held at that point or at the item's lock before it. */
export async function withCasesHeld(during: (waiting: () => number) => Promise<void>): Promise<void> {
  const held = spawn("psql", [control("database-url"), "-qAt", "-v", "ON_ERROR_STOP=1"], { stdio: ["pipe", "pipe", "inherit"] });
  const ready = new Promise<void>((resolve, reject) => {
    held.stdout.on("data", (d: Buffer) => { if (d.toString().includes("held")) resolve(); });
    held.on("exit", () => reject(new Error("the holding session ended early")));
  });
  held.stdin.write("BEGIN; LOCK TABLE quarantined_overhypes IN SHARE MODE; SELECT 'held';\n");
  try {
    await ready;
    await during(() => Number(sql("SELECT count(DISTINCT pid) FROM pg_locks WHERE NOT granted;")));
  } finally {
    held.stdin.end("ROLLBACK;\n");
  }
}

// ── Handing evidence over ────────────────────────────────────────────

/** A recipient on this machine, with its own certificate: what arrived, by address. */
export interface Recipient {
  /** A fresh upload address. */
  address(): string;
  /** The fingerprint of what arrived at an address, once for each upload. */
  received(address: string): string[];
  /** The next upload is answered with an error. */
  refuseNext(): void;
  certificate: string;
  close(): Promise<void>;
}

export async function recipient(): Promise<Recipient> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "child-safety-recipient-"));
  const [key, cert] = [path.join(dir, "key.pem"), path.join(dir, "cert.pem")];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
  const got = new Map<string, string[]>();
  let refusing = false;
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const at = `https://${req.headers.host}${req.url}`;
      if (refusing) { refusing = false; res.writeHead(500).end(); return; }
      got.set(at, [...(got.get(at) ?? []), sha(Buffer.concat(chunks))]);
      res.writeHead(200).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "localhost", r));
  const port = (server.address() as { port: number }).port;
  return {
    address: () => `https://localhost:${port}/upload/${randomUUID()}`,
    received: (address) => got.get(address) ?? [],
    refuseNext: () => { refusing = true; },
    certificate: cert,
    close: async () => { await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

/** The operator's handover script, as the procedure runs it. `file` is the number the Safety screen shows. */
export async function handOver(to: Recipient, caseId: string, address: string, file?: number): Promise<{ delivered: boolean; said: string }> {
  const adminEmail = sql("SELECT email FROM users WHERE is_admin AND email IS NOT NULL AND suspended_at IS NULL AND email LIKE '%+admin@%' LIMIT 1;");
  const args = ["--import", "tsx/esm", "scripts/transfer-child-safety-evidence.ts", "--case", caseId, "--to", address,
    "--recipient", "Test recipient", "--reason", "an acceptance test", "--admin", adminEmail, ...(file === undefined ? [] : ["--file", String(file)])];
  const run = spawn(process.execPath, args, { cwd: API_SERVER, env: productEnv({ NODE_EXTRA_CA_CERTS: to.certificate }) });
  let said = "";
  run.stdout.on("data", (d: Buffer) => { said += d.toString(); });
  run.stderr.on("data", (d: Buffer) => { said += d.toString(); });
  const code = await new Promise<number | null>((r) => run.on("close", r));
  return { delivered: code === 0, said };
}

// ── Cases from before this change ────────────────────────────────────

/**
 * A one-file case as the site made them before: its restricted file, its case
 * and its report row. `of`: the picture a member's report confirmed, whose page
 * version it holds; without it, a known-material match on an upload.
 */
export function earlierCase(of: Picture | null, opts: { fromReport?: string } = {}): { caseId: string; print: string } {
  const file = `/objects/restricted/quarantine/2026/01/${randomUUID()}.png`;
  if (of) {
    product(
      `const { ObjectStorageService } = await import("./src/lib/objectStorage.ts");
       const storage = new ObjectStorageService();
       const [buffer] = await (await storage.getObjectEntityFile(input.from)).download();
       await storage.uploadRestrictedObjectBuffer({ subPath: input.to.replace(/^\\/objects\\//, ""), buffer, contentType: "image/png" });`,
      { from: of.page, to: file });
  } else {
    store([{ path: file, side: 48, type: "png", owner: "system:quarantine" }]);
  }
  const caseId = sql(
    `WITH q AS (INSERT INTO quarantined_overhypes (evidence_object_path, source, match_type, classification, report_intent, content_origin, request_metadata, reporter_snapshot)
       VALUES (:'f', :'s', CASE WHEN :'s' = 'arachnid' THEN 'exact' END, CASE WHEN :'s' = 'human_report' THEN 'human_confirmed' END, true, CASE WHEN :'s' = 'arachnid' THEN 'user_upload' END,
               jsonb_strip_nulls(jsonb_build_object('source', :'s', 'targetKind', NULLIF(:'k', ''), 'targetKey', NULLIF(:'t', ''), 'contentReportId', NULLIF(:'r', '')::int)), '{"email":"casey@example.test","espIdentifier":"earlier"}')
       RETURNING id, request_metadata, reporter_snapshot, content_origin)
     INSERT INTO ncmec_reports (match_source, evidence_uri, quarantine_id, submission_status, request_metadata, reporter_snapshot, content_origin, manual_handling_since, last_alerted_at)
     SELECT :'s', :'f', id, 'pending', request_metadata, reporter_snapshot, content_origin, CASE WHEN :'s' = 'human_report' THEN now() END, now() FROM q RETURNING id;`,
    { f: file, s: of ? "human_report" : "arachnid", k: of?.kind ?? "", t: of?.key ?? "", r: opts.fromReport ?? "" },
  );
  return { caseId, print: fingerprint(file) };
}

/**
 * Automatic filing of one case, switched on, against a stand-in for NCMEC in
 * the same process (no network). Returns what NCMEC received and what the case
 * became.
 */
export function fileAutomatically(caseId: string): { files: string[]; status: string } {
  return product(
    `const { createHash } = await import("node:crypto");
     const jobs = await import("./src/lib/moderation/ncmecJobs.ts");
     const { submitCase, _setSubmissionDepsForTests } = await import("./src/lib/moderation/ncmecSubmission.ts");
     const { NcmecClient } = await import("./src/lib/moderation/ncmecClient.ts");
     const { db } = await import("@workspace/db");
     const { ncmecReportsTable } = await import("@workspace/db/schema");
     const { eq } = await import("drizzle-orm");
     const files = [];
     const xml = (body) => new Response('<?xml version="1.0"?>' + body, { status: 200 });
     const ok = (extra) => xml("<reportResponse><responseCode>0</responseCode>" + extra + "</reportResponse>");
     const fetchImpl = async (url, init) => {
       const route = new URL(String(url)).pathname.split("/").pop();
       if (route === "upload") {
         const sent = [...init.body.values()].find((v) => typeof v !== "string");
         const bytes = Buffer.from(await sent.arrayBuffer());
         files.push(createHash("sha256").update(bytes).digest("hex"));
         return ok("<fileId>f-1</fileId><hash>" + createHash("md5").update(bytes).digest("hex") + "</hash>");
       }
       if (route === "finish") return xml("<reportDoneResponse><responseCode>0</responseCode><reportId>9001</reportId><files><fileId>f-1</fileId></files></reportDoneResponse>");
       return ok("<reportId>9001</reportId>");
     };
     await jobs.runInSubmissionTestContext(async () => {
       jobs._setSubmissionConfigForTests({ submissionEnabled: true, environment: "production" });
       _setSubmissionDepsForTests({
         client: () => new NcmecClient({ fetchImpl, credentials: { username: "u", password: "p" }, baseUrl: "https://ncmec.example.test/ispws" }),
         env: { REPLIT_DEPLOYMENT: "1", NCMEC_REPORTING_CONTACT_EMAIL: "reporting@example.test" },
       });
       await submitCase({ caseId: Number(input), mode: "production" });
     });
     const [row] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.id, Number(input)));
     return { files, status: row.submissionStatus };`, caseId);
}
