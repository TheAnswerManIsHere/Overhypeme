/**
 * What the locked tests of "Sharing that is plain on every device" stand on
 * (docs/plans/PLAN_SHARING.md, W21, Issue #1566). LOCKED with them:
 * .agents/acceptance/sharing.json lists it.
 *
 * Accounts, facts, Overhypes and AI Images are rows of the test's own in the
 * production-mode stack's database, so who may see an item is the server's own
 * answer. That stack stores no files, so the pictures' bytes are served here,
 * told apart by address. The browser's share sheet cannot be driven by a test,
 * so it is replaced at the browser's own boundary by a recorder: what a page
 * hands it is the evidence. The recorder refuses, as a browser does, a sheet
 * not opened by the tap itself.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { expect as baseExpect } from "./fixture";
import { dismissedNoticesState } from "../helpers/dismissedNotices";
import { seedIdentity } from "../helpers/identity";
import { signInThroughForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { type Account, makeAccount, sqlOn } from "./walkRemovalsKit";

/** Shorter than the test's own limit, so unbuilt behaviour fails inside its obligation step. */
export const expect = baseExpect.configure({ timeout: 10_000 });

export const sql = sqlOn(() => {
  const url = process.env["E2E_DATABASE_URL"];
  if (!url) throw new Error("E2E_DATABASE_URL is not set: it names the database of the stack under test (see the acceptance shard in build.yml).");
  return url;
});

// ── Devices ──────────────────────────────────────────────────────────

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const ANDROID_UA = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";

interface Device { userAgent: string; platform: string; touchPoints: number; viewport: { width: number; height: number } }
export const DEVICES = {
  iPhone: { userAgent: IPHONE_UA, platform: "iPhone", touchPoints: 5, viewport: { width: 390, height: 844 } },
  /** An iPad says it is a Mac; only its touch screen tells. */
  iPad: { userAgent: MAC_UA, platform: "MacIntel", touchPoints: 5, viewport: { width: 820, height: 1180 } },
  Android: { userAgent: ANDROID_UA, platform: "Linux armv81", touchPoints: 5, viewport: { width: 412, height: 915 } },
  computer: { userAgent: MAC_UA, platform: "MacIntel", touchPoints: 0, viewport: { width: 1440, height: 900 } },
} satisfies Record<string, Device>;
export type DeviceName = keyof typeof DEVICES;

// ── The share sheet ──────────────────────────────────────────────────

/** `files`: takes links and pictures. `links`: refuses picture files. `none`: the browser has no sheet. */
export type Sheet = "files" | "links" | "none";
/** What becomes of the next hand-off: sent, dismissed, refused by the phone, or never answered. */
export type Answer = "sent" | "dismissed" | "refused" | "silent";

export interface HandedOver { url: string | null; text: string | null; title: string | null; files: Array<{ name: string; type: string; bytes: string }> }

/** Everything handed to the sheet so far, in order. */
export const handedOver = (page: Page): Promise<HandedOver[]> => page.evaluate(() => (window as unknown as { __handedOver?: HandedOver[] }).__handedOver ?? []);
export const nextAnswer = (page: Page, answer: Answer): Promise<void> => page.evaluate((a) => { (window as unknown as { __sheetAnswer: string }).__sheetAnswer = a; }, answer);

function installSheet({ sheet, platform, touchPoints }: { sheet: Sheet; platform: string; touchPoints: number }): void {
  Object.defineProperty(Navigator.prototype, "platform", { configurable: true, get: () => platform });
  Object.defineProperty(Navigator.prototype, "maxTouchPoints", { configurable: true, get: () => touchPoints });
  const nav = Navigator.prototype as unknown as Record<string, unknown>;
  delete nav["share"];
  delete nav["canShare"];
  if (sheet === "none") return;
  const w = window as unknown as { __handedOver: unknown[]; __sheetAnswer: string };
  w.__handedOver = [];
  w.__sheetAnswer = "sent";
  const refusesFiles = (d?: ShareData) => sheet === "links" && !!d?.files?.length;
  nav["canShare"] = (d?: ShareData) => !!d && !refusesFiles(d) && !!(d.url || d.text || d.title || d.files?.length);
  nav["share"] = async (d: ShareData) => {
    // Inside the tap: `window.event` is the click only until its own handlers return, so nothing awaited first gets here.
    const tap = window.event;
    if (!tap?.isTrusted || tap.type !== "click") throw new DOMException("Must be handling a user gesture to perform a share request.", "NotAllowedError");
    if (refusesFiles(d)) throw new TypeError("This browser shares no files.");
    const answer = w.__sheetAnswer;
    const hex = async (f: File) => Array.from(new Uint8Array(await f.arrayBuffer()), (b) => b.toString(16).padStart(2, "0")).join("");
    const files = await Promise.all((d.files ?? []).map(async (f) => ({ name: f.name, type: f.type, bytes: await hex(f) })));
    w.__handedOver.push({ url: d.url ?? null, text: d.text ?? null, title: d.title ?? null, files });
    if (answer === "dismissed") throw new DOMException("Share canceled", "AbortError");
    if (answer === "refused") throw new DOMException("The share could not be started.", "DataError");
    if (answer === "silent") await new Promise(() => undefined);
  };
}

// ── The pictures' bytes ──────────────────────────────────────────────

const JPEG = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../capture/fixtures/framing-chart.jpg"));
/** A picture that opens anywhere, its bytes ending in whose it is and which version. */
const version = (slug: string, name: string): Buffer => Buffer.concat([JPEG, Buffer.from(`${slug}:${name}`)]);
export const bytesOf = (i: { slug: string }, name: PictureVersion): string => version(i.slug, name).toString("hex");
export type PictureVersion = "own" | "full" | "small" | "original";

export interface Pictures {
  /** What a page's own fetch of a picture meets; a picture drawn on the page is always served. */
  fetches: "served" | "held" | "failed";
  /** Lets go of the held fetches. */
  release: () => void;
}

async function servePictures(context: BrowserContext): Promise<Pictures> {
  let waiting: Array<() => void> = [];
  const state: Pictures = { fetches: "served", release: () => { waiting.forEach((go) => go()); waiting = []; } };
  await context.route(/\/api\/(overhypes|ai-images)\/[^/?]+\/(image|full|original)(\?|$)|\/api\/overhypes\/ai-picture\/|\/api\/storage\//, async (r) => {
    const url = new URL(r.request().url());
    const fetched = r.request().resourceType() !== "image";
    if (fetched && state.fetches === "held") await new Promise<void>((go) => { waiting.push(go); });
    if (fetched && state.fetches === "failed") return r.fulfill({ status: 503, body: "" }).catch(() => undefined);
    const size = url.searchParams.get("size");
    const name: PictureVersion = /\/(ai-user|ai-picture|storage)\/|\/original$/.test(url.pathname) && !size ? "original"
      : url.pathname.endsWith("/full") ? "full" : size && size !== "screen" ? "small" : "own";
    const slug = url.pathname.match(/^\/api\/(?:overhypes|ai-images)\/([^/]+)\/(?:image|full|original)$/)?.[1] ?? url.pathname;
    // Closed since: nobody is waiting for it.
    return r.fulfill({ status: 200, contentType: "image/jpeg", headers: { "cache-control": "no-store" }, body: version(slug, name) }).catch(() => undefined);
  });
  return state;
}

// ── Items ────────────────────────────────────────────────────────────

export type Kind = "overhype" | "ai_image";
export const KINDS = ["overhype", "ai_image"] as const;
export interface Item { kind: Kind; slug: string; link: string; id: string; factId: string; owner: Account }

/** A fact whose words name its reader and change with their pronouns. */
export function fact(): string {
  return sql(
    `BEGIN;
     INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source)
     VALUES ('{NAME} parallel parked the moon. {Subj} {waits|wait} for no tow truck.', 'parallel parked the moon ' || :'n', true, now(), 'legacy') RETURNING id \\gset
     INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets)
     VALUES (:id, 1, '{"coreSceneOverride": "One person guides the moon into a parking space."}', now(), true);
     COMMIT;
     SELECT :id;`,
    { n: randomUUID() },
  );
}

export function item(kind: Kind, opts: { owner?: Account; factId?: string; isPublic?: boolean } = {}): Item {
  const owner = opts.owner ?? makeAccount(sql, "legendary");
  const factId = opts.factId ?? fact();
  const slug = randomUUID().replace(/-/g, "").slice(0, 10);
  const values = { u: owner.id, f: factId, s: slug, p: String(opts.isPublic ?? true) };
  const id = kind === "overhype"
    ? sql(`INSERT INTO overhypes (fact_id, template_id, image_url, permalink_slug, text_options, created_by_id, original_width, original_height, rendered_fact_text, is_public, baked_at, file_path)
           VALUES (:'f'::int, 'legacy', '/api/overhypes/' || :'s' || '/image', :'s', '{}', :'u', 1600, 1200, 'Casey parallel parked the moon.', :'p'::boolean, now(), '/objects/overhypes/' || :'s' || '.jpg') RETURNING id;`, values)
    : sql(`INSERT INTO user_ai_images (user_id, fact_id, gender, storage_path, marked_path, image_type, permalink_slug, is_public)
           VALUES (:'u', :'f'::int, 'neutral', '/objects/member-pictures/' || :'s' || '-o.jpg', '/objects/member-pictures/' || :'s' || '.jpg', 'member_picture', :'s', :'p'::boolean) RETURNING id;`, values);
  return { kind, slug, link: `/${kind === "overhype" ? "o" : "i"}/${slug}`, id, factId, owner };
}

/** Its owner makes it private somewhere else: this browser is told nothing. */
export function makePrivateElsewhere(i: Item): void {
  sql(`UPDATE ${i.kind === "overhype" ? "overhypes" : "user_ai_images"} SET is_public = false WHERE id = :'i'::int;`, { i: i.id });
}

/** How many shares of the item are on record, by platform. */
export const recorded = (i: Item): string =>
  sql(`SELECT coalesce(string_agg(platform, ',' ORDER BY id), '') FROM share_intents WHERE ${i.kind === "overhype" ? "overhype_id" : "ai_image_id"} = :'i'::int;`, { i: i.id });

// ── A visitor or a member, on a device ───────────────────────────────

export interface Visit { page: Page; context: BrowserContext; pictures: Pictures }

/** A browser of its own. `as` signs a member in; without it, someone signed out who has given a name. */
export async function visit(browser: Browser, device: DeviceName, sheet: Sheet, as?: Account): Promise<Visit> {
  const baseURL = process.env["E2E_BASE_URL"];
  const { userAgent, viewport, platform, touchPoints } = DEVICES[device];
  const context = await browser.newContext({ baseURL, userAgent, viewport, hasTouch: touchPoints > 0, storageState: dismissedNoticesState(baseURL ?? ""), acceptDownloads: true });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.addInitScript(installSheet, { sheet, platform, touchPoints });
  const pictures = await servePictures(context);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  if (as) await signInThroughForm(page, as.email, TEST_ACCOUNT_PASSWORD);
  else await seedIdentity(page, "Alex Visitor", "they/them");
  return { page, context, pictures };
}

// ── The Share window ─────────────────────────────────────────────────

export const shareWindow = (page: Page): Locator => page.getByRole("dialog");
export const NETWORKS = ["X / Twitter", "Facebook", "WhatsApp", "LinkedIn", "Telegram"] as const;
const button = (page: Page, name: string | RegExp): Locator => shareWindow(page).getByRole("button", { name, exact: true });
/** Each choice as a person finds it. The picture's may say it is still being fetched. */
export const choice = {
  link: (page: Page) => button(page, "Send the link"),
  picture: (page: Page) => shareWindow(page).getByRole("button", { name: /picture/i }),
  copy: (page: Page) => button(page, "Copy link"),
  download: (page: Page) => button(page, "Download"),
  more: (page: Page) => button(page, "More options"),
  network: (page: Page, name: (typeof NETWORKS)[number]) => button(page, name),
  email: (page: Page) => shareWindow(page).getByLabel("Their email address"),
};

/** Opens Share on an item's own page. */
export async function openShare(page: Page, i: Item): Promise<void> {
  await page.goto(i.link);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(shareWindow(page)).toBeVisible();
}

/** Opens Share on a fact and says it is for Sam, she/her. */
export async function openFactShare(page: Page, factId: string): Promise<void> {
  await page.goto(`/facts/${factId}`);
  // By its title: once a fact has been shared, the button also shows how many times.
  await page.getByTestId("hero-fact-card").first().getByTitle("Share").click();
  await forSam(page);
}
export async function forSam(page: Page): Promise<void> {
  await page.getByPlaceholder("e.g. David, Raena, Sam…").fill("Sam");
  await page.getByRole("button", { name: "she/her" }).click();
  await page.getByRole("button", { name: /^next/i }).click();
}

export async function copiedLink(page: Page): Promise<string> {
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await choice.copy(page).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^http/);
  return page.evaluate(() => navigator.clipboard.readText());
}

/** The address each network's button opens, with nothing sent to the network. */
export async function networkOpens(page: Page, name: (typeof NETWORKS)[number]): Promise<string> {
  await page.evaluate(() => { const w = window as unknown as { __opened: string }; w.__opened = ""; window.open = (url) => { w.__opened = String(url); return null; }; });
  await choice.network(page, name).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string }).__opened), `${name} opens its own window`).not.toBe("");
  return page.evaluate(() => (window as unknown as { __opened: string }).__opened);
}

/** The choices are in this order, for the eye and for the keyboard. */
export async function inOrder(choices: Locator[]): Promise<void> {
  const places: number[] = [];
  for (const c of choices) places.push(await c.evaluate((el) => [...document.querySelectorAll("button, input")].indexOf(el as HTMLElement)));
  expect(places, "in this order").toEqual([...places].sort((a, b) => a - b));
}
