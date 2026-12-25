/**
 * What the virtual-outfits acceptance tests share (docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md,
 * Issue #2281). LOCKED with them: .agents/acceptance/virtual-outfits-live.json lists it.
 *
 * The stack and its people are purchaseKit.ts's: the real server, whose AI
 * answers are scripted, so a picture is really asked for, charged for and
 * kept. The exact request the engine was sent is read back from the server's
 * own record of it, stored before it is submitted.
 *
 * Several tests hold a protection that must be true before the build and after
 * it, so what they share accepts a step that is always open (the prototype)
 * and one that folds. Folding itself, and every lock, is asserted only in the
 * tests that own it. What those need beyond words and roles: the step is
 * `ai-picture-outfits`, and the button that unfolds it carries `aria-expanded`.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Locator, Page } from "@playwright/test";
import { castSourceKey } from "@workspace/api-zod";
import { csrfToken } from "../helpers/testAccounts";
import { expect } from "./fixture";
import { DRAWN, PHONE, SOON, draw, drawPage, id, upload } from "./oneBuilderKit";
import { FACT, giveHypium, member, sql, type MemberOptions, type Person } from "./purchaseKit";

export const DEFAULT = "Whatever the scene calls for";

const API = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../api-server");
/** Run a few lines of the server's own code beside it, and answer the `answer` they leave. */
function inTheServer<T>(lines: string, env: Record<string, string> = {}): T {
  const script = `(async () => {${lines}
      console.log("ANSWER " + JSON.stringify(answer));
      process.exit(0);
    })();`;
  const said = execFileSync("pnpm", ["exec", "tsx", "-e", script], { cwd: API, encoding: "utf8", env: { ...process.env, ...env } });
  return JSON.parse(said.match(/^ANSWER (.*)$/m)![1]!) as T;
}

// ── The step ─────────────────────────────────────────────────────────

export const step = (page: Page): Locator => id(page, "ai-picture-outfits");
/** The row that folds and unfolds the step. */
export const row = (page: Page): Locator => step(page).locator("button[aria-expanded]");
/** One choice in the unfolded step, by the start of its name: open to the member (a radio) or locked (something to press). */
export const choice = (page: Page, label: string): Locator => {
  const name = new RegExp(`^${label.replace(/[^\w ]/g, ".")}`, "i");
  return step(page).getByRole("radio", { name }).or(step(page).locator("button:not([aria-expanded])").and(page.getByRole("button", { name })));
};
/** Every outfit on show, the default apart: each is drawn with its own picture. */
export const outfitsShown = (page: Page): Locator =>
  step(page).locator('button:not([aria-expanded]):has(img[src*="/outfits/"]), [role="radio"]:has(img[src*="/outfits/"])').filter({ visible: true });

/** Open the step if it is folded. */
export async function unfold(page: Page): Promise<void> {
  await expect(step(page)).toBeVisible(SOON);
  // Neither is there until the photo has been read.
  await expect(row(page).or(choice(page, DEFAULT)).first()).toBeVisible(DRAWN);
  if (await row(page).count() && await row(page).getAttribute("aria-expanded") === "false") await row(page).click();
  await expect(choice(page, DEFAULT)).toBeVisible(SOON);
}
/** Open the step and choose an outfit the member may wear: the step folds away on it. */
export async function wear(page: Page, label: string): Promise<void> {
  await unfold(page);
  await choice(page, label).click();
  await expect(row(page)).toHaveAttribute("aria-expanded", "false", SOON);
  await expect(row(page)).toContainText(label);
}

// ── People ───────────────────────────────────────────────────────────

/** A signed-in member on a phone. */
export async function onAPhone(browser: Browser, label: string, opts: MemberOptions = {}): Promise<Person> {
  const person = await member(browser, `outfit-${label}`, opts);
  await person.page.setViewportSize(PHONE);
  return person;
}
/** Gives a member a free Hy they have not used, as every new account has. */
export function giveFreeHy(email: string): void {
  sql("INSERT INTO credit_ledger (user_id, kind, credits, ref) SELECT id, 'free_grant', 1, 'acceptance:' || gen_random_uuid() FROM users WHERE email = :'email';", { email });
}
/** The membership an administrator gave them is over. */
export function endLegendary(email: string): void {
  sql(`UPDATE membership_entitlements SET lifecycle_status = 'revoked', revoked_by_admin_label = 'acceptance', revoked_reason = 'acceptance', revoked_at = now()
        WHERE user_id = (SELECT id FROM users WHERE email = :'email');
       UPDATE users SET membership_tier = 'registered', legendary_since = NULL WHERE email = :'email';`, { email });
}

// ── Making ───────────────────────────────────────────────────────────

/** The drawing step with a photo of the member that has been read. */
export async function withAPhoto(page: Page, fact?: number | string): Promise<void> {
  await page.goto(drawPage(fact));
  await id(page, "ai-picture-who-me").click();
  await upload(page);
  await expect(draw(page), "the photo is read, and a picture can be made").toBeEnabled(DRAWN);
}
/** Leave an unfinished picture for Pricing and come back to it, which reads the choices and their locks again. */
export async function comeBack(page: Page): Promise<void> {
  await page.goto("/pricing");
  await expect(id(page, "pricing-page")).toBeVisible();
  await page.goBack();
  await expect(step(page)).toBeVisible(SOON);
}
/** The same with a photo of the member's pet. The scripted photo check sees a person in every photo, so the server's stored answer is what a pet's photo leaves. */
export async function withAPetsPhoto(page: Page, email: string): Promise<void> {
  await withAPhoto(page);
  sql(`UPDATE upload_image_metadata SET source_image_analysis = source_image_analysis || '{"subjectKind": "animal_subject", "hasUsableHumanFace": false, "subjectDescription": "a dog", "suggestedRenderMode": "nonhuman_subject_i2i"}'
        WHERE user_id = (SELECT id FROM users WHERE email = :'email');`, { email });
  await comeBack(page);
  await id(page, "ai-picture-pet-name").fill("Rex", SOON);
}

export interface Sent { prompt: string; pictures: string[]; other: Record<string, unknown> }
/** Every request the engines were sent for this member, oldest first, as submitted. */
export function sentFor(email: string): Sent[] {
  const rows = JSON.parse(sql(
    `SELECT coalesce(json_agg(r.request ORDER BY r.id), '[]') FROM image_generation_requests r JOIN users u ON u.id = r.actor_user_id
      WHERE u.email = :'email' AND r.producer = 'product_render';`, { email })) as Array<Record<string, unknown>>;
  return rows.map(({ prompt, image_urls, ...other }) => ({ prompt: String(prompt), pictures: image_urls as string[], other }));
}
export const deliveredOf = (email: string): number =>
  Number(sql("SELECT count(*) FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email' AND member_delivered_at IS NOT NULL;", { email }));
/** Press Make it, wait until the member has the picture, and answer what the engine was sent. */
export async function make(page: Page, email: string): Promise<Sent> {
  const [had, sent] = [deliveredOf(email), sentFor(email).length];
  await expect(draw(page)).toBeEnabled(DRAWN);
  await draw(page).click();
  // A picture that ends without arriving, or was never started, has said why, and is not waited for.
  const ended = () => sql("SELECT coalesce(max(error_code), '') FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email' AND member_request_id IS NOT NULL;", { email });
  const refused = page.getByRole("alert").filter({ hasText: /\S/ });
  await expect.poll(async () => ended() || (await refused.allTextContents()).join() || deliveredOf(email), { message: "the picture arrives", ...DRAWN }).not.toBe(had);
  expect(ended(), "it did not fail").toBe("");
  expect(await refused.allTextContents(), "the page reports no problem").toEqual([]);
  expect(deliveredOf(email)).toBe(had + 1);
  expect(sentFor(email), "one request to the engine").toHaveLength(sent + 1);
  return sentFor(email).at(-1)!;
}
/** The design each outfit these tests wear is drawn from, named here and not asked of the server, whose answer is what is checked. */
const DESIGNS: Record<string, string> = { "Giant Taco": "giant-taco", "Balloon Animal": "balloon-animal", "Hot Dog": "pet-hot-dog" };
const designs = new Map<string, string>();
/** Where the engine finds an outfit's design: the stack addresses an upload by its bytes, so this is that design file and no other. */
export function designOf(outfit: string): string {
  if (!designs.has(outfit)) {
    const file = `./src/assets/outfits/${DESIGNS[outfit]!}.jpg`;
    const answer = inTheServer<{ url: string }>(`
      const { resizeReferenceBytes } = await import("./src/lib/defaultReferenceResolver.ts");
      const { falUploadRequest, falUploadUrl } = await import("./src/lib/aiDouble/doubles.ts");
      const { readFileSync } = await import("node:fs");
      const sent = await resizeReferenceBytes(readFileSync(${JSON.stringify(file)}), 1024);
      const answer = { url: falUploadUrl((await falUploadRequest(new Blob([sent]))).sha256) };`);
    designs.set(outfit, answer.url);
  }
  return designs.get(outfit)!;
}
/** The star is dressed in this outfit: the photo first, that outfit's own design second, and the words that put it on. */
export function dressed(sent: Sent, outfit: string, what: string): void {
  expect(sent.pictures, `${what}: the photo, then the outfit`).toHaveLength(2);
  expect(sent.pictures[1], `${what}: the design is ${outfit}'s`).toBe(designOf(outfit));
  expect(sent.prompt, `${what}: the prompt puts it on`).toMatch(/wears exactly that complete costume/);
}

/** What a page sends to make a picture, sent straight to the server instead. */
export function ask(page: Page, body: Record<string, unknown>) {
  return csrfToken(page).then((csrf) => page.request.post(`/api${drawPage().replace("/ai-image", "/member-pictures")}`, {
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, data: { requestId: crypto.randomUUID(), ...body },
  }));
}
/** The body of a plain picture of the member from their newest photo. */
export function plainRequest(email: string): Record<string, unknown> {
  const uploadKey = sql("SELECT object_path FROM upload_image_metadata m JOIN users u ON u.id = m.user_id WHERE u.email = :'email' ORDER BY m.created_at DESC LIMIT 1;", { email });
  return { gagId: null, uploadKey, lookStyleId: null, subject: { kind: "me" }, aspectRatio: "square" };
}

/** A live fact of this test's own whose scene is exactly these words. */
export function factWithScene(scene: string): string {
  const content = { version: 1, coreSceneOverride: scene, cast: [], castExtraction: { sourceKey: castSourceKey(scene, []), promptVersion: "acceptance", extractedAt: new Date().toISOString() } };
  return sql(`
    BEGIN;
    INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source, enrichment)
    SELECT '{NAME} parallel parked the moon.', 'outfits ' || gen_random_uuid(), true, now(), 'legacy', enrichment FROM facts WHERE id = :fact RETURNING id \\gset
    INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets) VALUES (:id, 1, :'content'::jsonb, now(), true);
    COMMIT;
    SELECT :id;`, { content: JSON.stringify(content), fact: FACT });
}

// ── The published site ───────────────────────────────────────────────

/**
 * What the server's own catalogue and permission answer on the published site.
 * Neither the acceptance launcher nor its scripted AI will run as a published
 * deployment, so the two are asked in a process of their own that says it is one.
 */
export function onThePublishedSite(): { offered: number; admitted: boolean; legendary: boolean; standard: boolean } {
  return inTheServer(`
      const { offeredOutfits, offeredOutfit } = await import("./src/lib/memberPictures/outfits.ts");
      const { can } = await import("./src/lib/featureAccess.ts");
      const { isPublishedDeployment } = await import("./src/lib/env.ts");
      if (!isPublishedDeployment()) throw new Error("not a published deployment");
      const may = (tier) => can({ tier, isAdmin: false }, "virtual_outfits");
      const answer = { offered: offeredOutfits().length, admitted: offeredOutfit("giant-taco") !== null, legendary: await may("legendary"), standard: await may("registered") };`,
    { REPLIT_DEPLOYMENT: "1" });
}

export { giveHypium };
