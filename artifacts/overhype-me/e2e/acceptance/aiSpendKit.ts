/**
 * What the AI spending acceptance tests share (docs/plans/PLAN_AI_SPEND_ALERT.md,
 * Issue #2071). LOCKED with them: .agents/acceptance/ai-spend-alert.json lists it.
 *
 * The stack is the acceptance launcher's serve mode with `--spend-controls`
 * (the `acceptance-spend` job). Members spend by using the product: they upload
 * a photo, draw an Overhype, press Max it. `controls.json` says only what the
 * AI answered and what each call cost; the product does its own accounting.
 * What David's phone would have received is read back from `alerts.jsonl`.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type APIResponse, type Browser, type BrowserContext, type Page, type Response } from "@playwright/test";
import { expect } from "./fixture";
import { accountCopy } from "../../../api-server/scripts/e2e-test-accounts.mjs";
import { PHOTO_CONFIRMATION_HEADER, confirmPhoto, photoConfirmationVersion } from "../helpers/photoConfirmation";
import { TEST_ACCOUNT_PASSWORD, csrfToken, signInThroughForm } from "../helpers/testAccounts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(HERE, "../../../api-server/scripts");
const PHOTO = path.join(SCRIPTS, "fixtures/ai-baseline/photo.jpg");
const accounts = JSON.parse(fs.readFileSync(path.join(SCRIPTS, "e2e-test-accounts.json"), "utf8")) as { free: { email: string }; paid: { email: string } };

/** The seeded members: four free, four Legendary. Specs run alone on their stack, one at a time. */
export const free = (k: number): string => accountCopy(accounts.free, k).email;
export const legendary = (k: number): string => accountCopy(accounts.paid, k).email;

/** A live fact with a gag to draw, from the committed fixture. */
export const FACT_ID = 44;

/** Shorter than a test's own limit, so something unbuilt fails inside its obligation step. */
export const SOON = { timeout: 15_000 };
/** Several of the server's own checks (every two seconds here, every minute in production). */
const CHECKS_MS = 7_000;

function controlDir(): string {
  const dir = process.env["E2E_SPEND_CONTROL_DIR"];
  if (!dir) throw new Error("E2E_SPEND_CONTROL_DIR is not set: these specs need the acceptance server started with --spend-controls (the acceptance shard in build.yml).");
  return dir;
}

export interface Controls {
  usd?: { photoCheck?: number; draw?: number; safetyCheck?: number; enlarge?: number };
  refusePictures?: boolean;
  safetyCheckFails?: boolean;
  drawMs?: number;
}

/** What the AI's next calls answer and cost. Replaces whatever was set before. */
export function setAi(controls: Controls): void {
  const file = path.join(controlDir(), "controls.json");
  fs.writeFileSync(`${file}.next`, JSON.stringify(controls));
  fs.renameSync(`${file}.next`, file);
}

/** One statement on the stack's own database, refused unless it is marked as a test one. */
export function sql(statement: string, vars: Record<string, string> = {}): string {
  const url = fs.readFileSync(path.join(controlDir(), "database-url"), "utf8").trim();
  return execFileSync("psql", [url, "-qAt", "-v", "ON_ERROR_STOP=1", ...Object.entries(vars).flatMap(([k, v]) => ["-v", `${k}=${v}`])], {
    encoding: "utf8",
    input: `SELECT 1 / (current_setting('overhype.test_database', true) = 'yes')::int \\g /dev/null\n${statement}`,
  }).trim();
}

export const userId = (email: string): string => sql("SELECT id FROM users WHERE email = :'email';", { email });

// ── Alerts ───────────────────────────────────────────────────────────

export interface Alert {
  title: string;
  fingerprint: string[];
  tags: { alert_source?: string };
  extra: Record<string, unknown>;
}

/** The agreed sources: each is what the production phone rule fires on. */
export type SpendAlert = "ai_spend_site_warning" | "ai_spend_account_warning" | "ai_spend_account_stop" | "ai_tripwire";

let seenAlerts = 0;
const allAlerts = (): Alert[] =>
  fs.readFileSync(path.join(controlDir(), "alerts.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Alert);

/** This test's alerts from one source, for one account when named. */
export function alerts(source: SpendAlert, accountId?: string): Alert[] {
  return allAlerts().slice(seenAlerts).filter((a) => a.tags.alert_source === source && (!accountId || a.extra["accountId"] === accountId));
}

/** The phone rings exactly once: it arrives, and later checks of the same day add no second. */
export async function ringsOnce(page: Page, source: SpendAlert, accountId?: string): Promise<Alert> {
  await expect.poll(() => alerts(source, accountId).length, { message: `an alert from ${source}`, ...SOON }).toBeGreaterThan(0);
  await page.waitForTimeout(CHECKS_MS);
  expect(alerts(source, accountId), `${source} rings once`).toHaveLength(1);
  return alerts(source, accountId)[0]!;
}

/** No alert from any of these sources, after the server has checked several times. */
export async function staysQuiet(page: Page, ...sources: SpendAlert[]): Promise<void> {
  await page.waitForTimeout(CHECKS_MS);
  for (const s of sources) expect(alerts(s), `${s} stays quiet`).toHaveLength(0);
}

// ── Days ─────────────────────────────────────────────────────────────

/**
 * The next UTC day, without waiting for it: every dated row the server keeps
 * moves one day into the past, whatever its table is called, so today starts
 * empty and yesterday is what today was. In two steps, so no two days ever
 * share a key on the way.
 */
export function nextDay(): void {
  sql(`
    DO $$ DECLARE t record; BEGIN
      FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name)
               WHERE c.table_schema = 'public' AND b.table_type = 'BASE TABLE' AND c.column_name = 'day' AND c.data_type = 'date' LOOP
        EXECUTE format('UPDATE %I SET day = day - 4000', t.table_name);
        EXECUTE format('UPDATE %I SET day = day + 3999', t.table_name);
      END LOOP;
    END $$;
    UPDATE admin_config SET value = replace(value, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'), to_char(now() AT TIME ZONE 'UTC' - interval '1 day', 'YYYY-MM-DD'))
     WHERE key = 'ai_pause';`);
}

// ── People ───────────────────────────────────────────────────────────

/** Each member's own signed-in browser, as their last real sign-in left it. */
const signedIn = new Map<string, Awaited<ReturnType<BrowserContext["storageState"]>>>();

/** A signed-in member in their own browser. `now` signs in through the form whatever came before, for a moment when signing in is itself part of the promise. */
export async function member(browser: Browser, email: string, now?: "signs in now"): Promise<Page> {
  const kept = now ? undefined : signedIn.get(email);
  const page = await (await browser.newContext(kept ? { storageState: kept } : {})).newPage();
  page.setDefaultTimeout(SOON.timeout);
  if (!kept) {
    await signInThroughForm(page, email, TEST_ACCOUNT_PASSWORD);
    signedIn.set(email, await page.context().storageState());
  }
  return page;
}

/** David, signed in to the admin console. */
export async function admin(browser: Browser): Promise<Page> {
  const context: BrowserContext = await browser.newContext();
  expect((await context.request.post("/api/auth/dev-admin-login")).ok(), "the admin signs in").toBe(true);
  const page = await context.newPage();
  page.setDefaultTimeout(SOON.timeout);
  page.on("dialog", (d) => void d.accept());
  return page;
}

/** The Costs page's panel on paid AI work, freshly read. */
export async function costsPanel(page: Page) {
  await page.goto("/admin/costs");
  const panel = page.getByTestId("costs-pause");
  await expect(panel).toContainText(/Paid AI work/i);
  return panel;
}

export async function stopAi(page: Page): Promise<void> {
  const panel = await costsPanel(page);
  await panel.getByRole("button", { name: "Stop paid AI work…" }).click();
  await panel.getByRole("button", { name: "Stop paid AI work", exact: true }).click();
  await expect(panel).toContainText("Paid AI work: stopped");
}

export async function resumeAi(page: Page): Promise<void> {
  const panel = await costsPanel(page);
  await panel.getByRole("button", { name: "Resume paid AI work" }).click();
  await expect(panel).toContainText("Paid AI work: running");
}

export async function setReadOnlySwitch(page: Page, on: boolean): Promise<void> {
  await page.goto("/admin/operations");
  const state = page.getByTestId("read-only-state");
  await expect(state).toHaveText(/^(On|Off)/);
  if (new RegExp(on ? "^Off" : "^On").test((await state.textContent())!)) await page.getByTestId("read-only-toggle").click();
  // Saved, not just pressed: another page reads the switch as it loads, and then only once a minute.
  await expect(state).toHaveText(on ? /^On/ : /^Off/, SOON);
}

/**
 * Every test starts on a new day with AI running, the site open, no override
 * and cheap calls. Undone through the product where the server keeps a copy.
 */
export async function freshStart(browser: Browser): Promise<void> {
  setAi({});
  const page = await admin(browser);
  const csrf = async () => ({ "X-CSRF-Token": await csrfToken(page) });
  await page.goto("/admin/costs");
  const state = (await (await page.request.get("/api/admin/costs/pause")).json()) as { state: { paused: boolean } };
  if (state.state.paused) expect((await page.request.post("/api/admin/costs/pause/resume", { headers: await csrf() })).ok(), "AI resumes").toBe(true);
  expect((await page.request.put("/api/admin/operations/read-only", { data: { on: false }, headers: await csrf() })).ok(), "the switch is off").toBe(true);
  expect((await page.request.put("/api/admin/costs/pause/level", { data: { levelUsd: Number(await defaultPauseLevel(page)) }, headers: await csrf() })).ok(), "the pause figure is the default").toBe(true);
  sql("UPDATE users SET monthly_generation_limit_override_usd = NULL, suspended_at = NULL WHERE email LIKE 'e2e-%';");
  nextDay();
  // A photo check an earlier test left waiting (for a resume, or its account's next day) runs now, never inside this test.
  sql("UPDATE async_jobs SET next_attempt_at = now() WHERE queue = 'photo_subject_check' AND status = 'pending';");
  await expect.poll(() => sql("SELECT count(*) FROM async_jobs WHERE queue = 'photo_subject_check' AND status IN ('pending', 'processing');"), { message: "no earlier photo check is still waiting", ...SOON }).toBe("0");
  nextDay(); // two days, so no test's spending is another's yesterday
  await page.context().close();
  seenAlerts = allAlerts().length;
}

let firstLevel: number | null = null;
/** The figure the server started with, before any test changed it. */
async function defaultPauseLevel(page: Page): Promise<number> {
  firstLevel ??= ((await (await page.request.get("/api/admin/costs/pause")).json()) as { levelUsd: number }).levelUsd;
  return firstLevel;
}

// ── What members do ──────────────────────────────────────────────────

/** Bytes no other upload has, so every photo is a new photo with its own check. */
let photos = 0;
const newPhoto = (): Buffer => Buffer.concat([fs.readFileSync(PHOTO), Buffer.from(`acceptance-${Date.now()}-${photos++}`)]);

export interface Answer { status: number; body: Record<string, unknown> }

/**
 * A refusal the server gives before reading the photo can break Vite's proxy while it is still sending it, and Vite then
 * answers for itself: a 500 with nothing in it and none of the headers our server puts on every answer (Issue #2289). Only
 * that answer is asked again; a 500 of the server's own, empty or not, is the answer.
 */
const fromProxy = async (res: APIResponse | Response): Promise<boolean> =>
  res.status() === 500 && !res.headers()["content-security-policy"] && (await res.text()) === "";

/** Upload a photo from the member's own page, as the app's uploader sends it. */
export async function uploadPhoto(page: Page): Promise<Answer> {
  const sent = {
    headers: { "Content-Type": "image/jpeg", "X-CSRF-Token": await csrfToken(page), [PHOTO_CONFIRMATION_HEADER]: await photoConfirmationVersion(page) },
    data: newPhoto(),
  };
  let res = await page.request.post("/api/storage/upload-meme", sent);
  for (let again = 0; again < 10 && (await fromProxy(res)); again++) res = await page.request.post("/api/storage/upload-meme", sent);
  return { status: res.status(), body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

/** Upload a photo and wait for its check, whose price is `usd`: the simplest way a member spends. */
export async function spendOnAPhotoCheck(page: Page, usd: number, others: NonNullable<Controls["usd"]> = {}): Promise<void> {
  setAi({ usd: { photoCheck: usd, ...others } });
  const up = await uploadPhoto(page);
  expect(up.status, `the upload is taken: ${JSON.stringify(up.body)}`).toBe(200);
  const objectPath = String(up.body["objectPath"]);
  await expect.poll(() => sql("SELECT subject_check_state FROM upload_image_metadata WHERE object_path = :'path';", { path: objectPath }), {
    message: "the photo's check finishes", ...SOON,
  }).toBe("checked");
  setAi({});
}

/** Open the Overhype page and choose a new photo; the caller says what should follow. */
export async function chooseNewPhoto(page: Page): Promise<void> {
  await page.goto(`/facts/${FACT_ID}/overhype`);
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles({ name: "me.jpg", mimeType: "image/jpeg", buffer: newPhoto() });
  await confirmPhoto(page);
}

/** Choose a new photo the server refuses before reading it: chosen again only when the proxy, not the server, answered. */
export async function chooseRefusedPhoto(page: Page): Promise<void> {
  for (let again = 0; again < 10; again++) {
    const answer = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/storage/upload-meme"));
    await chooseNewPhoto(page);
    if (!(await fromProxy(await answer))) return;
  }
}

/** Press the button that spends the Hypium, once the photo has passed its check. */
export async function startDrawing(page: Page): Promise<void> {
  await expect(page.getByTestId("ai-picture-confirm")).toBeEnabled(SOON);
  await page.getByTestId("ai-picture-confirm").click();
}

/** Draw an Overhype of a new photo and open its own page. */
export async function makeOverhype(page: Page): Promise<void> {
  await chooseNewPhoto(page);
  await startDrawing(page);
  await page.getByTestId("ai-picture-continue").click({ timeout: 25_000 });
  await expect(page).toHaveURL(/\/o\/[^/]+$/, SOON);
  await expect(page.getByTestId("overhype-image")).toBeVisible();
}

/** Press Max it on the Overhype page that is open. */
export async function maxIt(page: Page): Promise<void> {
  await page.getByTestId("overhype-max-it-open").click(SOON);
  await page.getByRole("dialog").getByRole("button", { name: /max it/i }).click(SOON);
}

/** Try Max it on the open Overhype page: press it where it is offered, since a refusal may already stand in its place. */
export async function tryMaxIt(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByTestId("overhype-max-it")).toBeVisible(SOON);
  const open = page.getByTestId("overhype-max-it-open");
  if ((await open.count()) && (await open.isEnabled())) await maxIt(page);
}

/** The member's Hypium, as the app reads it. */
export async function hypium(page: Page): Promise<number> {
  const res = await page.request.get("/api/member-pictures");
  expect(res.ok(), "the balance is read").toBe(true);
  return ((await res.json()) as { credits: number }).credits;
}

/**
 * Hypium for a member: `bought` as a paid pack's grant, `given` as an admin's
 * gift. The ledger row each writes today; the product reads it from there.
 */
export function giveHypium(email: string, how: "bought" | "given", credits: number): void {
  sql(
    how === "given"
      ? `INSERT INTO credit_ledger (user_id, kind, credits, ref, note, actor_label) SELECT id, 'admin_grant', :credits, 'acceptance:' || gen_random_uuid(), 'acceptance', 'acceptance' FROM users WHERE email = :'email';`
      : `INSERT INTO credit_ledger (user_id, kind, credits, ref) SELECT id, 'pack_grant', :credits, 'acceptance:' || gen_random_uuid() FROM users WHERE email = :'email';`,
    { email, credits: String(credits) },
  );
}

/** Use up any free or given Hypium first, so the next picture is drawn on what comes after. */
export function spendEarlierHypium(email: string): void {
  sql(`
    INSERT INTO credit_ledger (user_id, kind, credits, ref, lot_id, note, actor_label)
    SELECT l.user_id, 'admin_debit', -(l.credits + COALESCE((SELECT SUM(m.credits) FROM credit_ledger m WHERE m.lot_id = l.id), 0)), 'acceptance:' || gen_random_uuid(), l.id, 'acceptance', 'acceptance'
      FROM credit_ledger l JOIN users u ON u.id = l.user_id
     WHERE u.email = :'email' AND l.lot_id IS NULL
       AND l.credits + COALESCE((SELECT SUM(m.credits) FROM credit_ledger m WHERE m.lot_id = l.id), 0) > 0;`, { email });
}
