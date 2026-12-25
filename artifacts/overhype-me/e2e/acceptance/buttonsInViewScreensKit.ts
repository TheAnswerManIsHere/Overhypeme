/**
 * What the locked tests of increment 2 of "The main buttons are on screen when
 * a page opens" stand on besides `buttonsInViewKit.ts`
 * (docs/plans/PLAN_BUTTONS_IN_VIEW.md, Issue #2286). LOCKED with them:
 * .agents/acceptance/buttons-in-view.json lists it.
 *
 * The screens with one button to move on, each raised as a member meets it. What the
 * production-mode stack cannot do in a test, drawing a picture, keeping a
 * photo and Cloudflare's check, is answered in the browser in the server's own
 * shapes; everything the screens draw is theirs.
 */
import type { Browser, Locator, Page } from "@playwright/test";
import { json } from "../helpers/apiStubs";
import { clickFinishSetUp } from "../helpers/finishSetUp";
import { passingTurnstile } from "../helpers/turnstile";
import { at, expect, footOf, hiddenBy, moreBelow, signs, LONG_FACT, SHAPES, type Screen, type Shape } from "./buttonsInViewKit";
import { sql } from "./sharingKit";
import { makeAccount } from "./walkRemovalsKit";

/** What can be on screen as this button is asked for: every screen has its own top. */
export async function inView(page: Page, button: Locator, what: string, timeout = 10_000): Promise<void> {
  await expect.poll(() => hiddenBy(page, button), { message: `${what} is fully on screen`, timeout }).toBe("");
}

/** A person can bring this into view, whole and uncovered, by scrolling: not only a script that moves what cannot be scrolled. */
export async function canBeReached(page: Page, thing: Locator, what: string): Promise<void> {
  await expect(thing, `${what} is there`).toBeVisible();
  await expect.poll(async () => {
    await thing.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }));
    return thing.evaluate((el, foot) => {
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) if (n.scrollTop > 0 && !["auto", "scroll"].includes(getComputedStyle(n).overflowY)) return "only a script can scroll to it";
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > foot + 1) return `it stays at ${Math.round(r.top)}-${Math.round(r.bottom)}, with ${Math.round(foot)} in view`;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit && (el.contains(hit) || hit.contains(el)) ? "" : `covered by ${hit?.outerHTML.slice(0, 120)}`;
    }, await footOf(page));
  }, { message: `${what} can be scrolled to` }).toBe("");
}

// ── The finished drawing ─────────────────────────────────────────────

/** Opens an Overhype being drawn, lets it finish, and waits for Continue. */
export async function finishedDrawing(page: Page, factId: string, shape: Shape): Promise<Locator> {
  let done = false;
  const picture = () => ({
    attemptId: 5, factId: Number(factId), status: done ? "done" : "drawing", reason: null, creditReturned: false, aiImageId: done ? 77 : null, imageUrl: done ? "/api/acceptance-picture" : null,
    aspectRatio: shape, slug: done ? "acceptance1" : null, createdAt: new Date(Date.now() - 20_000).toISOString(), serverNow: new Date().toISOString(), pacing: { medianMs: 60_000, p90Ms: 90_000 },
    showOrdinal: 0, showSeed: 7, figure: "human", subject: { kind: "me", name: "Casey", pronouns: "they/them" },
  });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: [picture()], credits: 2 }));
  await page.route(/\/api\/member-pictures\/5$/, (r) => json(r, { picture: picture(), credits: 2 }));
  await page.goto(`/facts/${factId}/ai-image?attempt=5`);
  await expect(page.getByTestId("ai-picture-drawing-progress")).toBeVisible();
  done = true;
  const go = page.getByTestId("ai-picture-continue");
  await expect(go).toBeVisible({ timeout: 30_000 });
  return go;
}

// ── The welcome screen and the name window ───────────────────────────

/** The facts the welcome screen and the name window draw, the first of them long. */
export async function longLeadFact(page: Page): Promise<void> {
  await page.route(/\/api\/facts\?(?=.*sort=top)(?=.*limit=3)/, async (r) => {
    const answer = await r.fetch();
    const body = (await answer.json()) as { facts: Array<{ text: string }> };
    if (body.facts[0]) body.facts[0].text = LONG_FACT;
    await r.fulfill({ response: answer, json: body });
  });
}
/** A visitor who has given no name, on the front door or with the window over a page; a phone held sideways is shown it anyway. */
export async function askedForAName(page: Page, where: "welcome screen" | "name window"): Promise<Locator> {
  await page.goto(where === "welcome screen" ? "/" : "/search");
  const go = page.getByRole("button", { name: "Hype me", exact: true });
  const anyway = page.getByTestId("rotate-show-anyway");
  await expect(go.or(anyway).first()).toBeVisible();
  if (await anyway.isVisible()) await anyway.click();
  const picture = page.getByRole("region", { name: "The number one fact" }).locator("img");
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  return go;
}
export const nameWindow = (page: Page): Locator => page.getByRole("dialog", { name: "Your name and pronouns" });

// ── Cropping a photo ─────────────────────────────────────────────────

/** A photo of this shape, patched all over in colours of their own, so any part of it is told from any other. */
export async function pickPhoto(page: Page, input: string, shape: Shape): Promise<void> {
  await expect(page.locator(input)).toBeAttached();
  await page.evaluate(async ({ input, w, h }) => {
    const c = document.createElement("canvas");
    [c.width, c.height] = [w, h];
    const ctx = c.getContext("2d")!;
    for (let x = 0; x < w / 180; x += 1) for (let y = 0; y < h / 180; y += 1) { ctx.fillStyle = `hsl(${(x * 97 + y * 151) % 360} 80% ${30 + ((x * 3 + y * 5) % 5) * 10}%)`; ctx.fillRect(x * 180, y * 180, 180, 180); }
    const blob = await new Promise<Blob>((ok) => c.toBlob((b) => ok(b!), "image/jpeg", 0.95));
    const files = new DataTransfer();
    files.items.add(new File([blob], "me.jpg", { type: "image/jpeg" }));
    const el = document.querySelector<HTMLInputElement>(input)!;
    el.files = files.files;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, { input, w: SHAPES[shape][0], h: SHAPES[shape][1] });
  await expect(page.getByTestId("photo-crop-confirm")).toBeEnabled();
}
export const cropWindow = (page: Page): Locator => page.getByTestId("profile-photo-crop-dialog");

/** Profile's own framing window, a photo just picked. */
export async function croppingOnProfile(page: Page, shape: Shape = "portrait"): Promise<Locator> {
  await page.goto("/profile");
  await pickPhoto(page, '[data-testid="profile-photo-input"]', shape);
  await expect(cropWindow(page)).toBeVisible();
  return page.getByTestId("photo-crop-confirm");
}

/** Someone signing up, at the photo step, a photo just picked, the first-visit notice still at the foot. */
export async function croppingAtSignUp(browser: Browser, screen: Screen, shape: Shape = "portrait"): Promise<{ page: Page; confirm: Locator }> {
  const page = await at(browser, screen, { as: makeAccount(sql, "unfinished"), firstVisit: true });
  await passingTurnstile(page);
  await page.route(/\/api\/users\/me\/onboarding$/, (r) => (r.request().method() === "POST" ? json(r, {}) : r.fallback()));
  await page.goto("/onboard");
  await expect(page.getByRole("button", { name: "Finish set-up" })).toBeVisible();
  for (const s of await page.locator("select:visible").all()) {
    const values = await s.evaluate((e) => [...(e as HTMLSelectElement).options].map((o) => o.value));
    await s.selectOption(values.includes("1990") ? "1990" : values[1]!);
  }
  for (const i of await page.locator("input[inputmode=numeric]:visible").all()) await i.fill(/y/i.test((await i.getAttribute("aria-label")) ?? (await i.getAttribute("placeholder")) ?? "") ? "1990" : "1");
  await page.getByRole("button", { name: "they/them", exact: true }).first().click();
  for (const box of await page.getByRole("checkbox").all()) if (/terms/i.test(await box.evaluate((e) => (e.closest("label") ?? e.parentElement)!.textContent ?? ""))) await box.check();
  await clickFinishSetUp(page);
  await expect(page.getByRole("heading", { name: /real photo/i })).toBeVisible();
  await pickPhoto(page, 'input[type="file"]:not([capture])', shape);
  return { page, confirm: page.getByTestId("photo-crop-confirm") };
}

// ── The sign, on whatever scrolls ────────────────────────────────────

/** Whether the page (or a window's own scrolling area) has more below what is in view. */
const left = (page: Page, inside?: Locator): Promise<number> => (inside
  ? inside.evaluate((w) => Math.max(0, ...[w, ...w.querySelectorAll("*")].filter((e) => ["auto", "scroll"].includes(getComputedStyle(e).overflowY)).map((e) => e.scrollHeight - e.clientHeight - e.scrollTop)))
  : page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY));
const move = (page: Page, share: number, inside?: Locator): Promise<void> => (inside
  ? inside.evaluate((w, s) => { for (const e of [w, ...w.querySelectorAll("*")]) if (["auto", "scroll"].includes(getComputedStyle(e).overflowY)) e.scrollTop = (e.scrollHeight - e.clientHeight) * s; }, share)
  : page.evaluate((s) => window.scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * s, behavior: "instant" as ScrollBehavior }), share));

/** At each place on the way down there is one sign when there is more, and none when there is not. */
export async function signTellsTheTruth(page: Page, what: string, inside?: Locator): Promise<void> {
  for (const share of [0, 0.5, 1]) {
    if (share) await move(page, share, inside);
    await signIsTrueHere(page, `${what}, ${share * 100}% of the way down`, inside);
  }
}
/** The same, wherever the page now stands. */
export async function signIsTrueHere(page: Page, what: string, inside?: Locator): Promise<void> {
  await expect.poll(async () => {
    const [more, sign, count] = [await left(page, inside), await moreBelow(page, inside), inside ? 1 : await signs(page)];
    // A few pixels either way is the end, as a browser rounds.
    if (more > 2 && more < 6) return "";
    if (more >= 6) return sign.arrow && sign.fade && count === 1 ? "" : `${Math.round(more)}px more below, and ${JSON.stringify({ ...sign, count })}`;
    return sign.arrow || sign.fade || (!inside && count) ? `nothing more below, and ${JSON.stringify({ ...sign, count })}` : "";
  }, { message: what }).toBe("");
}

// ── What is drawn ────────────────────────────────────────────────────

/** The middle of an example's label, in shares of the picture as drawn (contained whole in its box). */
export async function labelAt(page: Page, frame: Locator): Promise<{ x: number; y: number }> {
  await expect(frame).toHaveAttribute("data-mask-state", "drawn");
  return frame.evaluate((el) => {
    const c = el.querySelector("canvas")!, i = el.querySelector("img")!;
    const k = Math.min(c.width / i.naturalWidth, c.height / i.naturalHeight);
    const [w, h] = [i.naturalWidth * k, i.naturalHeight * k];
    const px = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let [n, x, y] = [0, 0, 0];
    for (let q = 0; q < px.length; q += 4) if (px[q]! > 200 && px[q + 1]! < 60 && px[q + 2]! > 200 && px[q + 3]! > 200) { n += 1; x += (q / 4) % c.width; y += Math.floor(q / 4 / c.width); }
    return { x: (x / n - (c.width - w) / 2) / w, y: (y / n - (c.height - h) / 2) / h };
  });
}

/** A square picture as a 24 by 24 grid of colour, so two sizes of one compare alike. */
const GRID = 24;
export const framedNow = (page: Page): Promise<number[]> => page.getByTestId("photo-crop-preview").evaluate((el, g) => {
  const c = document.createElement("canvas");
  c.width = c.height = g;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(el as HTMLCanvasElement, 0, 0, g, g);
  return [...ctx.getImageData(0, 0, g, g).data];
}, GRID);
/** From here on, every photo this page sends is kept here as such a grid. */
export async function keepSentPhotos(page: Page): Promise<() => Promise<number[] | null>> {
  await page.evaluate((g) => {
    const w = window as unknown as { __sent: number[] | null };
    w.__sent = null;
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      if (!(init?.body instanceof Blob) || !init.body.type.startsWith("image/")) return real(input, init);
      const map = await createImageBitmap(init.body);
      const c = document.createElement("canvas");
      c.width = c.height = g;
      const ctx = c.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(map, 0, 0, g, g);
      w.__sent = [map.width - map.height, ...ctx.getImageData(0, 0, g, g).data];
      return new Response(JSON.stringify({ error: "Kept by the test." }), { status: 503, headers: { "content-type": "application/json" } });
    };
  }, GRID);
  return () => page.evaluate(() => (window as unknown as { __sent: number[] | null }).__sent);
}
/** How far apart two such grids are, on a scale of 255. */
export const apart = (a: number[], b: number[]): number => (a.length === b.length ? a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length : 255);
