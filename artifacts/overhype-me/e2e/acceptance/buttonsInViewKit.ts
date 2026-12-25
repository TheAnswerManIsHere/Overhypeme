/**
 * What the locked tests of "The main buttons are on screen when a page opens"
 * stand on (docs/plans/PLAN_BUTTONS_IN_VIEW.md, Issue #2286). LOCKED with
 * them: .agents/acceptance/buttons-in-view.json lists it.
 *
 * Accounts, facts and items are rows of the test's own in the production-mode
 * stack's database. That stack stores no files, so pictures are served here:
 * each has a different colour in every corner, so one that is cropped or
 * squeezed is seen in what is drawn. Where a button is, whether anything covers
 * it and whether its words fit are measured on the page as drawn. A page's main
 * buttons are found by what they do, because which ones a page has is another
 * plan's to decide (PLAN_ONE_BUILDER.md).
 */
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { expect as baseExpect } from "./fixture";
import { dismissedNoticesState } from "../helpers/dismissedNotices";
import { boxOf } from "../helpers/box";
import { json } from "../helpers/apiStubs";
import { signInThroughForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { sql, type Item } from "./sharingKit";
import type { Account } from "./walkRemovalsKit";

/** Shorter than the test's own limit, so unbuilt behaviour fails inside its obligation step. */
export const expect = baseExpect.configure({ timeout: 10_000 });

// ── Screens ──────────────────────────────────────────────────────────

/** An iPhone with Safari's bars showing, the smallest phone, a phone held sideways, a tablet each way round, two computers. */
export const SCREENS = {
  phone: { width: 390, height: 664 }, small: { width: 320, height: 568 }, sideways: { width: 844, height: 390 },
  tablet: { width: 820, height: 1180 }, "tablet sideways": { width: 1180, height: 820 },
  laptop: { width: 1280, height: 720 }, computer: { width: 1440, height: 900 },
} as const;
export type Screen = keyof typeof SCREENS;
export const PHONES: Screen[] = ["phone", "small", "sideways"];
export const LARGER: Screen[] = ["tablet", "tablet sideways", "laptop", "computer"];
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

// ── Pictures ─────────────────────────────────────────────────────────

export const SHAPES = { portrait: [1080, 1920], square: [1080, 1080], landscape: [1920, 1080] } as const;
export type Shape = keyof typeof SHAPES;
export const EVERY_SHAPE = Object.keys(SHAPES) as Shape[];

/** Top left, top right, bottom left, bottom right. */
export const CORNERS = [[230, 40, 40], [40, 190, 60], [40, 80, 230], [240, 210, 40]] as const;
export function cornersSvg(shape: Shape): string {
  const [w, h] = SHAPES[shape];
  const c = 240;
  const at = [[0, 0], [w - c, 0], [0, h - c], [w - c, h - c]] as const;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#777"/>${at.map(([x, y], i) => `<rect x="${x}" y="${y}" width="${c}" height="${c}" fill="rgb(${CORNERS[i]!.join(",")})"/>`).join("")}</svg>`;
}

/** Where an example's cut-out is placed, its label in a colour of its own. */
export const MASK = { oval: { x: 0.4, y: 0.3, w: 0.2, h: 0.15 }, label: { x: 0.3, y: 0.55, w: 0.4, h: 0.08 }, bend: null, rotation: null, tip: null, labelColor: "#ff00ff" };

/** Every picture of an item is this shape, and so is every fact's own picture. */
async function servePictures(context: BrowserContext, shape: Shape, masked: boolean): Promise<void> {
  await context.route(/\/api\/(overhypes|ai-images)\/[^/?]+\/(image|full|original)(\?|$)|\/api\/overhypes\/ai-|\/api\/storage\/|\/api\/acceptance-picture/, (r) =>
    r.fulfill({ status: 200, contentType: "image/svg+xml", headers: { "cache-control": "no-store" }, body: cornersSvg(shape) }).catch(() => undefined));
  await context.route(/\/api\/facts\/hero-pictures(\?.*)?$/, (r) => {
    const ids = (new URL(r.request().url()).searchParams.get("ids") ?? "").split(",").filter(Boolean).map(Number);
    return json(r, { pictures: ids.map((factId) => ({ factId, source: "example", shape, imageUrl: "/api/acceptance-picture", fullImageUrl: null, maxed: false, faceMask: masked ? MASK : null })) });
  });
}

// ── A visitor or a member, at a screen ───────────────────────────────

export interface Opts {
  as?: Account;
  shape?: Shape;
  /** The name a signed-out visitor has given; null for one who has given none. */
  name?: string | null;
  /** On a first visit the analytics notice is still up. */
  firstVisit?: boolean;
  /** Every fact's picture is an example with a cut-out over its face. */
  masked?: boolean;
}

export async function at(browser: Browser, screen: Screen, { as, shape = "portrait", name = "Alex Visitor", firstVisit = false, masked = false }: Opts = {}): Promise<Page> {
  const baseURL = process.env["E2E_BASE_URL"] ?? "";
  const touch = PHONES.includes(screen) || screen.startsWith("tablet");
  const context = await browser.newContext({
    baseURL, viewport: SCREENS[screen], hasTouch: touch, isMobile: touch, ...(PHONES.includes(screen) ? { userAgent: IPHONE_UA } : {}),
    storageState: firstVisit ? { cookies: [], origins: [] } : dismissedNoticesState(baseURL),
  });
  await servePictures(context, shape, masked);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  if (as) await signInThroughForm(page, as.email, TEST_ACCOUNT_PASSWORD);
  else if (name) {
    await page.addInitScript((n) => {
      localStorage.setItem("fact_db_name", n);
      localStorage.setItem("fact_db_pronouns", "they/them");
      localStorage.setItem("fact_db_name_explicit", "1");
    }, name);
  }
  return page;
}

/** Opens a page and waits until its picture is drawn, touching nothing. */
export async function opens(page: Page, link: string): Promise<void> {
  await page.goto(link);
  await expect(picture(page), `${link} shows its picture`).toBeVisible();
  await expect.poll(() => picture(page).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
}
export const picture = (page: Page): Locator => page.locator("main img").filter({ visible: true }).and(page.locator('[data-testid$="-image"], [data-testid="hero-picture"] img')).first();

/** An Overhype built on an AI Image: its maker is offered one thing, Share. */
export function builtOnAnAiImage(i: Item): Item {
  sql(`UPDATE overhypes SET image_source = '{"type": "ai_picture", "aiImageId": 1}'::jsonb WHERE id = :'i'::int;`, { i: i.id });
  return i;
}
/** The item's fact goes off the site. An Overhype is then its maker's alone, with nothing to share or make; an Overhype's maker keeps Share, and nothing that needs the fact. */
export function withdrawFact(i: Item): void {
  sql("UPDATE facts SET is_active = false WHERE id = :'f'::int;", { f: i.factId });
}

// ── A page's main buttons ────────────────────────────────────────────

/** What a page must offer, by what it does; a page may offer more. PLAN_ONE_BUILDER.md may put them in another order. */
export const OFFERS = {
  visitor: [/^make your own/i, /^share$/i],
  maker: { ai_image: { public: [/^share$/i, /^turn this into /i], private: [/^make it public to share$/i, /^turn this into /i] }, overhype: { public: [/^share$/i], private: [/^make it public to share$/i] } },
  fact: [/^overhype me$/i],
};
const DOES = /^(make your own\b.*|share|make it public to share|turn this into .*|overhype it)$/i;
/** On an item's page: what it offers to do next, each once. On a fact's: its make buttons. */
export function mainButtons(page: Page): Locator {
  const main = page.locator("main");
  // A fact's card has a small Share of its own, in its row of actions.
  return main.getByRole("button", { name: DOES }).or(main.getByRole("link", { name: DOES })).and(page.locator(':not([data-testid="hero-fact-card"] *)'))
    .or(main.getByTestId("fact-overhype-me")).or(main.getByTestId("fact-make-overhype")).filter({ visible: true });
}

/** Each thing the page must offer is there and can be seen, once; and nothing is there twice. */
export async function offers(page: Page, expected: RegExp[], what: string): Promise<Locator> {
  const buttons = mainButtons(page);
  await expect.poll(async () => {
    const words = (await buttons.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
    const missing = expected.filter((e) => words.filter((w) => e.test(w)).length !== 1);
    return missing.length || new Set(words.map((w) => w.toLowerCase())).size !== words.length ? `${missing.join(", ")} is not there once: ${words.join(" / ") || "nothing"}` : "";
  }, { message: `${what} offers what it should` }).toBe("");
  return buttons;
}

/** Where the site's bottom tab bar begins, or the foot of the window where there is none or a window covers it. */
export const footOf = (page: Page): Promise<number> => page.evaluate(() => {
  const nav = document.querySelector("[data-bottom-nav]");
  const r = nav?.getBoundingClientRect();
  if (!nav || !r || r.height === 0 || r.top >= innerHeight) return innerHeight;
  const shown = [0.1, 0.5, 0.9].some((k) => nav.contains(document.elementFromPoint(r.left + r.width * k, Math.min(innerHeight - 1, r.top + r.height / 2))));
  return shown ? r.top : innerHeight;
});
/** Where what stays put at the top of the screen ends: the header, and any bar stuck under it. */
export const headOf = (page: Page): Promise<number> => page.evaluate(() => {
  const bars = [...document.querySelectorAll("body *")].filter((e) => ["fixed", "sticky"].includes(getComputedStyle(e).position)).map((e) => e.getBoundingClientRect())
    .filter((r) => r.width > innerWidth * 0.8 && r.height > 20 && r.height < 200 && r.bottom > 0).sort((a, b) => a.top - b.top);
  return bars.reduce((foot, r) => (r.top <= foot + 2 && r.bottom < innerHeight * 0.7 ? Math.max(foot, r.bottom) : foot), 0);
});
export const hasTabBar = async (page: Page): Promise<boolean> => (await footOf(page)) < (await page.evaluate(() => innerHeight));

/** What stops this button from being fully on screen as the page stands; "" when nothing does. */
export async function hiddenBy(page: Page, button: Locator): Promise<string> {
  const foot = await footOf(page);
  if (!(await button.count())) return "it is not there";
  return button.first().evaluate((el, foot) => {
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) return `it is ${Math.round(r.width)} by ${Math.round(r.height)}`;
    const where = `at ${Math.round(r.left)}-${Math.round(r.right)}, ${Math.round(r.top)}-${Math.round(r.bottom)}, with ${Math.round(foot)} in view`;
    if (r.top < 0 || r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > foot + 0.5) return `it is outside the view, ${where}`;
    // Its middle and near each corner, inside any rounding.
    const dx = Math.min(r.width / 2 - 1, r.height / 2);
    for (const [x, y] of [[r.left + r.width / 2, r.top + r.height / 2], [r.left + dx, r.top + 4], [r.right - dx, r.top + 4], [r.left + dx, r.bottom - 4], [r.right - dx, r.bottom - 4]] as const) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(el === hit || el.contains(hit))) return `something covers it, ${where}: ${hit?.outerHTML.slice(0, 120)}`;
    }
    // A fade lets a tap through, so a hit test does not see it.
    for (const cue of document.querySelectorAll("[data-scroll-cue]")) {
      const c = cue.getBoundingClientRect();
      if (!cue.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (c.left < r.right - 1 && c.right > r.left + 1 && c.top < r.bottom - 1 && c.bottom > r.top + 1) return `the fade is drawn over it, ${where}`;
    }
    const words = document.createRange();
    words.selectNodeContents(el);
    for (const w of words.getClientRects()) if (w.width > 0 && (w.left < r.left - 1 || w.right > r.right + 1 || w.top < r.top - 1 || w.bottom > r.bottom + 1)) return `its words do not fit in it, ${where}`;
    return "";
  }, foot);
}

/** Fully on screen as the page opened: nobody has scrolled. */
export async function inViewOnOpening(page: Page, button: Locator, what: string): Promise<void> {
  await expect.poll(() => hiddenBy(page, button), { message: `${what} is fully on screen when the page opens` }).toBe("");
  expect(await page.evaluate(() => Math.round(scrollY)), "and nothing was scrolled").toBe(0);
}

/** Side by side directly above the tab bar; one alone takes the width. */
export async function sitOnTheTabBar(page: Page, buttons: Locator, what: string): Promise<void> {
  const boxes = await Promise.all((await buttons.all()).map((b) => boxOf(b)));
  const foot = await footOf(page);
  const { width } = page.viewportSize()!;
  for (const b of boxes) expect(foot - (b.y + b.height), `${what}: directly above the tab bar`).toBeLessThan(28);
  if (boxes.length === 1) return expect(boxes[0]!.width, `${what}: the one button takes the width`).toBeGreaterThan(Math.min(width, 640) * 0.8);
  expect(Math.abs(boxes[0]!.y - boxes[1]!.y), `${what}: side by side`).toBeLessThan(5);
  expect(boxes[0]!.x + boxes[0]!.width, `${what}: in order, neither over the other`).toBeLessThanOrEqual(boxes[1]!.x);
}

/** Moves the page to a share of its length, at once. */
export async function scrollTo(page: Page, share: number): Promise<void> {
  // Twice, a moment apart: what is far down a page is made as it is neared, and lengthens it.
  for (let i = 0; i < 4; i += 1) {
    await page.evaluate((s) => window.scrollTo({ top: (document.documentElement.scrollHeight - innerHeight) * s, behavior: "instant" as ScrollBehavior }), share);
    await page.waitForTimeout(200);
  }
}
/** The facts the server would call related, chosen here so a test knows which they are. */
export async function relatedFacts(page: Page, ids: string[]): Promise<void> {
  await page.route(/\/api\/facts\/\d+\/related/, async (r) => {
    const facts = [];
    for (const id of ids) { const b = (await (await page.request.get(`/api/facts/${id}`)).json()) as { fact?: unknown }; facts.push(b.fact ?? b); }
    await json(r, { facts });
  });
}
/** A page's related facts, brought in by reading on. */
export async function reachRelated(page: Page): Promise<void> {
  await expect(async () => { await scrollTo(page, 1); await expect(page.getByTestId("fact-card-list")).toBeVisible({ timeout: 500 }); }).toPass({ timeout: 10_000 });
}
export const longerThanTheScreen = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);

// ── The sign that there is more below ────────────────────────────────

/**
 * The page's own sign, or a window's (`inside`): an arrow that can be seen,
 * low in what is being read and staying there, and a fade that really changes
 * what is under it, a little more with each step down. At the end of what
 * scrolls both are gone, whatever an area does at its top.
 */
export async function moreBelow(page: Page, inside?: Locator): Promise<{ arrow: boolean; fade: boolean }> {
  const cues = (inside ?? page).locator('[data-scroll-cue="bottom"]');
  const foot = inside ? await boxOf(inside).then((b) => b.y + b.height) : await footOf(page);
  let own: Locator | null = null, arrow = false;
  for (const c of await cues.all()) {
    const seen = await c.evaluate((el, [foot, isWindow]) => {
      const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      let fixed = isWindow as boolean;
      for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) fixed ||= ["fixed", "sticky"].includes(getComputedStyle(n).position);
      if (!fixed || !shown(el)) return null;
      const svg = el.querySelector("svg");
      const r = svg?.getBoundingClientRect();
      return { arrow: !!svg && !!r && shown(svg) && r.width >= 6 && r.bottom <= (foot as number) + 1 && (foot as number) - r.bottom <= 200 };
    }, [foot, !!inside] as const, { timeout: 500 }).catch(() => null);
    if (seen) { own = c; arrow = seen.arrow; break; }
  }
  // The two are read apart, so one left behind without the other is seen.
  if (inside) return { arrow, fade: await inside.evaluate((w) => [w, ...w.querySelectorAll("*")].some((n) => /^linear-gradient\(rgba?\(.*rgba\(0, 0, 0, 0\)\)$/.test(getComputedStyle(n).maskImage))) };
  return { arrow, fade: !!own && (await fades(page, own)) };
}

/** How many of the page's own signs can be seen. */
export const signs = (page: Page): Promise<number> => page.evaluate(() => [...document.querySelectorAll('[data-scroll-cue="bottom"]')].filter((el) => {
  if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(n).position)) return true;
  return false;
}).length);

const FLAT: [number, number, number] = [255, 0, 255];
/** The page is painted one flat colour with everything on it out of sight, so only the fade can change it. */
async function fades(page: Page, cue: Locator): Promise<boolean> {
  // Gone since it was seen, because the page moved on: not a fade, and the caller looks again.
  const b = await cue.evaluate((el) => {
    for (let n: Element | null = el; n; n = n.parentElement) n.setAttribute("data-keep", "");
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, undefined, { timeout: 500 }).catch(() => null);
  if (!b?.height) return false;
  const style = await page.addStyleTag({ content: `html, body, #root { background: rgb(${FLAT}) !important; } body :not([data-keep]) { visibility: hidden !important; } [data-keep]:not([data-scroll-cue]) { background: transparent !important; box-shadow: none !important; border-color: transparent !important; } [data-scroll-cue] svg { visibility: hidden !important; }` });
  try {
    const shot = await page.screenshot({ clip: { x: b.x + b.width * 0.25, y: Math.max(0, b.y), width: 3, height: b.height }, scale: "css", animations: "disabled" });
    return await page.evaluate(async ([data, [r, g, bl]]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = document.createElement("canvas");
      [c.width, c.height] = [img.width, img.height];
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const far = Array.from({ length: c.height }, (_, y) => { const p = ctx.getImageData(1, y, 1, 1).data; return Math.abs(p[0]! - r!) + Math.abs(p[1]! - g!) + Math.abs(p[2]! - bl!); });
      const most = far.at(-1)!;
      return most > 150 && far[0]! < most * 0.35 && new Set(far.filter((d) => d > most * 0.1 && d < most * 0.9).map((d) => Math.round(d / (most / 20)))).size >= 4;
    }, [shot.toString("base64"), FLAT] as const);
  } finally {
    await style.evaluate((el) => (el as unknown as Element).remove());
    await page.evaluate(() => document.querySelectorAll("[data-keep]").forEach((el) => el.removeAttribute("data-keep")));
  }
}

/** There while there is more, gone at the end, back when the page grows, and never where everything fits. */
export async function saysThereIsMore(page: Page, what: string): Promise<void> {
  const yes = { arrow: true, fade: true }, no = { arrow: false, fade: false };
  const reads = (want: typeof yes, when: string) => expect.poll(() => moreBelow(page), { message: `${what}, ${when}: ${want.arrow ? "a fade and an arrow" : "neither"}` }).toEqual(want);
  expect(await longerThanTheScreen(page), `${what} is longer than the screen`).toBeGreaterThan(40);
  await reads(yes, "as it opens");
  await scrollTo(page, 0.4);
  await expect.poll(async () => (await moreBelow(page)).arrow, { message: `${what}, part way: the arrow stays` }).toBe(true);
  await scrollTo(page, 1);
  await reads(no, "at its end");
  expect(await signs(page), `${what}, at its end: nothing of the sign is left`).toBe(0);
  await page.evaluate(() => { const d = document.createElement("div"); d.id = "more"; d.style.height = "900px"; document.querySelector("main")!.append(d); });
  await expect.poll(async () => (await moreBelow(page)).arrow, { message: `${what}, grown while at its end` }).toBe(true);
  await page.evaluate(() => document.getElementById("more")!.remove());
}

// ── A picture ────────────────────────────────────────────────────────

/** Its colour at each corner of what is drawn, in the order of CORNERS. A canvas that draws it fills its box with it; `shape` says which it is. */
async function drawnCorners(page: Page, img: Locator, shape?: Shape): Promise<number[][]> {
  await img.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }));
  // Where the picture itself is inside its box, which may be wider or taller than it.
  const seen = await img.evaluate((el: HTMLImageElement) => {
    const r = el.getBoundingClientRect();
    if (!(el instanceof HTMLImageElement) || getComputedStyle(el).objectFit !== "contain") return { x: 0, y: 0, width: r.width, height: r.height };
    const k = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight);
    const [width, height] = [el.naturalWidth * k, el.naturalHeight * k];
    return { x: (r.width - width) / 2, y: (r.height - height) / 2, width, height };
  });
  const src = shape ? SHAPES[shape] : await img.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]);
  expect(Math.abs(seen.width / seen.height - src[0]! / src[1]!), "drawn at its own proportions").toBeLessThan(0.03);
  // What stays put on the screen, or a control of its own, may lie over it here; whether it does on opening is asked elsewhere.
  await img.evaluate((el) => { for (const n of document.querySelectorAll<HTMLElement>("body *")) if ((["fixed", "sticky"].includes(getComputedStyle(n).position) || n.matches("main button")) && !n.contains(el)) n.setAttribute("data-aside", ""); });
  const aside = await page.addStyleTag({ content: "[data-aside], [data-aside] *, #sentry-feedback { visibility: hidden !important; }" });
  const shot = await img.screenshot({ animations: "disabled", scale: "css" });
  await aside.evaluate((el) => (el as unknown as Element).remove());
  await page.evaluate(() => document.querySelectorAll("[data-aside]").forEach((n) => n.removeAttribute("data-aside")));
  return page.evaluate(async ([data, s]) => {
    const im = new Image();
    im.src = `data:image/png;base64,${data}`;
    await im.decode();
    const c = document.createElement("canvas");
    [c.width, c.height] = [im.width, im.height];
    const ctx = c.getContext("2d")!;
    ctx.drawImage(im, 0, 0);
    // Inside each corner's colour, clear of a rounded corner.
    const d = Math.min(s.width, s.height) * 0.08;
    return [[s.x + d, s.y + d], [s.x + s.width - d, s.y + d], [s.x + d, s.y + s.height - d], [s.x + s.width - d, s.y + s.height - d]].map(([x, y]) => [...ctx.getImageData(Math.round(x!), Math.round(y!), 1, 1).data].slice(0, 3));
  }, [shot.toString("base64"), seen] as const);
}

export async function isWhole(page: Page, img: Locator, what: string, shape?: Shape): Promise<void> {
  const got = await drawnCorners(page, img, shape);
  CORNERS.forEach((want, i) => {
    const off = Math.max(...want.map((c, k) => Math.abs(c - got[i]![k]!)));
    expect(off, `${what}: corner ${i + 1} is the picture's own (${got[i]} for ${want})`).toBeLessThan(45);
  });
}

// ── Facts of a test's own ────────────────────────────────────────────

export const LONG_NAME = "Maximiliano Featherstonehaughton";
export const LONG_FACT = "{NAME} counted to infinity. Twice. Then, unsatisfied with the result, demanded a recount by an independent panel of mathematicians, who all quietly agreed that the second infinity was noticeably larger than the first and that nobody should ever mention it in public again.";

/** A live fact with these words, with the approved gag every live fact has. */
export function factSaying(text: string): string {
  return sql(
    `BEGIN;
     INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source)
     VALUES (:'t', :'t' || ' ' || gen_random_uuid(), true, now(), 'legacy') RETURNING id \\gset
     INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets)
     VALUES (:id, 1, '{"coreSceneOverride": "One person counts past the horizon."}', now(), true);
     COMMIT;
     SELECT :id;`,
    { t: text },
  );
}
