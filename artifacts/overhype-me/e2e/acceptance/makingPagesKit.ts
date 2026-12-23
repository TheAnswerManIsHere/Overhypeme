/**
 * What the acceptance tests of docs/plans/PLAN_MAKING_PAGES.md share (Issue
 * #1566). LOCKED with them: .agents/acceptance/making-pages.json lists it.
 *
 * What a test needs from the product beyond words, roles and test ids that
 * exist today is one thing: an area's drawn arrow carries
 * `data-scroll-cue="top|right|bottom|left"`. Where it sits, that it can be
 * seen, and that the content fades under it are measured here, not taken from
 * the attribute.
 */
import type { ElementHandle, Locator, Page } from "@playwright/test";
import { expect } from "./fixture";
import { factDetail, json, stubPublicFacts, type FactDetailBody } from "../helpers/apiStubs";
import { boxOf } from "../helpers/box";
import { upload } from "../helpers/overhypeStubs";
import { FREE_ACCOUNT, PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "../helpers/testAccounts";

export const PHONE = { width: 390, height: 844 };
export const SMALL_PHONE = { width: 320, height: 640 };
export const SIDEWAYS = { width: 844, height: 390 };
export const COMPUTER = { width: 1440, height: 900 };
/** Shorter than a test's own limit, so something unbuilt fails inside its obligation step. */
export const SOON = { timeout: 10_000 };

// ── Scrolling areas and their cue ────────────────────────────────────

export type Edge = "top" | "right" | "bottom" | "left";

/** The element that scrolls `inside`, on that axis: its nearest ancestor (or itself) with more content than room. The page itself is never one. */
export async function scrollerOf(inside: Locator, axis: "x" | "y"): Promise<ElementHandle<HTMLElement>> {
  await expect(inside).toBeAttached(SOON);
  const found = await inside.evaluateHandle((el, ax) => {
    for (let n: Element | null = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      const scrolls = /auto|scroll/.test(ax === "x" ? s.overflowX : s.overflowY);
      const more = ax === "x" ? n.scrollWidth - n.clientWidth : n.scrollHeight - n.clientHeight;
      if (scrolls && more > 1) return n;
    }
    return null;
  }, axis);
  const el = found.asElement() as ElementHandle<HTMLElement> | null;
  expect(el, "it is inside an area that scrolls").not.toBeNull();
  return el!;
}

/** The edges at which this area draws a cue: an arrow seen at that edge, over content that fades. */
export async function cuesOf(area: ElementHandle<HTMLElement>): Promise<Edge[]> {
  return area.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const near = 40;
    const fades = (n: Element | null) => {
      if (!n) return false;
      return [getComputedStyle(n), getComputedStyle(n, "::before"), getComputedStyle(n, "::after")].some((s) =>
        /gradient/.test(s.backgroundImage) || /gradient/.test(s.maskImage || s.getPropertyValue("-webkit-mask-image")));
    };
    const drawn: Edge[] = [];
    type Edge = "top" | "right" | "bottom" | "left";
    for (const cue of document.querySelectorAll<HTMLElement>("[data-scroll-cue]")) {
      const edge = cue.dataset["scrollCue"] as Edge;
      // The arrow itself: seen, inside this area, against the edge it names.
      const arrow = cue.matches("svg") ? cue : cue.querySelector("svg") ?? cue;
      const a = arrow.getBoundingClientRect();
      if (a.width < 6 || a.height < 6) continue;
      if (!arrow.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      let clear = 1;
      for (let n: Element | null = arrow; n; n = n.parentElement) clear *= Number(getComputedStyle(n).opacity);
      if (clear < 0.4) continue;
      const cx = a.x + a.width / 2, cy = a.y + a.height / 2;
      if (cx < r.left - 1 || cx > r.right + 1 || cy < r.top - 1 || cy > r.bottom + 1) continue;
      const gap = { left: cx - r.left, right: r.right - cx, top: cy - r.top, bottom: r.bottom - cy }[edge];
      if (gap > near) continue;
      // An area inside this one owns its own cue.
      const inner = [...el.querySelectorAll<HTMLElement>("*")].some((n) => {
        const s = getComputedStyle(n);
        if (!/auto|scroll/.test(s.overflowX + s.overflowY)) return false;
        const b = n.getBoundingClientRect();
        return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom;
      });
      if (inner) continue;
      if (![el, el.parentElement, cue, cue.parentElement].some(fades)) continue;
      drawn.push(edge);
    }
    return [...new Set(drawn)].sort();
  });
}

export async function expectCues(area: ElementHandle<HTMLElement>, edges: Edge[], when: string): Promise<void> {
  await expect.poll(() => cuesOf(area), { message: `${when}: a fade and an arrow at ${edges.join(" and ") || "no edge"}`, ...SOON }).toEqual([...edges].sort());
}

/** At the start, part way and the end, the cue is at exactly the edges with more beyond them. */
export async function expectCueAllAlong(area: ElementHandle<HTMLElement>, axis: "x" | "y", what: string): Promise<void> {
  const [before, after]: [Edge, Edge] = axis === "x" ? ["left", "right"] : ["top", "bottom"];
  const to = (share: number) => area.evaluate((el, [ax, s]) => {
    const x = ax === "x";
    const top = ((x ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight) * (s as number));
    el.scrollTo({ [x ? "left" : "top"]: top, behavior: "instant" as ScrollBehavior });
  }, [axis, share] as const);
  await to(0);
  await expectCues(area, [after], `${what}, at its start`);
  await to(0.5);
  await expectCues(area, [before, after], `${what}, part way`);
  await to(1);
  await expectCues(area, [before], `${what}, at its end`);
  await to(0);
}

// ── A finger ─────────────────────────────────────────────────────────

/**
 * A finger's swipe from the middle of `on` (or a point of it): `up` pixels of
 * travel upwards, negative for down. Made of single touches, which the browser
 * scrolls by, or refuses to, as it does a real finger's, and which a page's own
 * script can read. (Chromium's own synthesized scroll gesture moves nothing
 * here, with or without touch-action.) The page must have been made with touch.
 */
export async function swipe(page: Page, on: Locator, up: number, at: { x?: number; y?: number } = {}): Promise<void> {
  const b = await boxOf(on);
  await swipeAt(page, b.x + b.width * (at.x ?? 0.5), b.y + b.height * (at.y ?? 0.5), up);
}
export async function swipeAt(page: Page, x: number, y: number, up: number): Promise<void> {
  const h = await page.evaluate(() => window.innerHeight);
  expect(y > 0 && y < h && y - up > 0 && y - up < h, `a swipe of ${up} from ${Math.round(y)} stays on a screen ${h} tall`).toBe(true);
  const cdp = await page.context().newCDPSession(page);
  // Each touch carries its own time, so a loaded machine makes the same swipe.
  const t0 = Date.now() / 1000;
  const steps = 10;
  const point = (i: number) => [{ x, y: y - (up * i) / steps, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(0), timestamp: t0 });
  for (let i = 1; i <= steps; i += 1) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(i), timestamp: t0 + (16 * i) / 1000 });
    await page.waitForTimeout(8);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: t0 + (16 * steps) / 1000 });
  await cdp.detach();
}

export const pageY = (page: Page): Promise<number> => page.evaluate(() => Math.round(window.scrollY));
export const toFoot = async (page: Page): Promise<void> => {
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" as ScrollBehavior }));
};

// ── The making pages ─────────────────────────────────────────────────

export const FACT = 7431;
export const memePage = `/facts/${FACT}/meme`;
export const overhypePage = `/facts/${FACT}/overhype`;
/** A template whose words change with the pronouns, so every control is there. */
export const TEXT = "{NAME} out-lifted the forklift. {Subj} {was|were} not even trying.";

export const makeMeme = (page: Page): Locator => page.getByRole("button", { name: "Make my meme" });
export const makeIt = (page: Page): Locator => page.getByTestId("ai-picture-confirm");
export const closePage = (page: Page): Locator => page.getByRole("button", { name: /^close/i }).filter({ visible: true }).first();
export const preview = (page: Page): Locator => page.locator('canvas[aria-label="Meme preview"]');

/** One page of the two, by what is on it. */
export const PAGES = [
  { name: "the meme builder", address: memePage, make: makeMeme },
  { name: "the Overhype page", address: overhypePage, make: makeIt },
] as const;

export const picture = (w: number, h: number, colour = "#3a6") =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${colour}"/><circle cx="${w / 2}" cy="${h / 4}" r="${Math.min(w, h) / 8}" fill="#fff"/></svg>`;

export interface Gag { gagId: number; slot: number; description: string; examples: { male: string | null; female: null; pet: null } }
export const gag = (n: number, w = 800, h = 1200): Gag => ({
  gagId: n, slot: n, description: `{NAME} lifts forklift number ${n}.`, examples: { male: `/api/member-pictures/examples/${n}/image?size=${w}x${h}`, female: null, pet: null },
});

export interface MakingStubs {
  text?: string;
  canOverhype?: boolean;
  /** The member's stored photos, as [width, height]. */
  photos?: Array<[number, number]>;
  gags?: Gag[];
  credits?: number;
  nextIsFree?: boolean;
  facts?: FactDetailBody[];
}

/** Everything the two pages read, in the server's own shapes: the dev database holds no facts, photos or gags. Answers what was asked for, in order. */
export async function serveMaking(page: Page, o: MakingStubs = {}): Promise<{ asked: string[]; set: (next: MakingStubs) => void; commands: Array<Record<string, unknown>>; memes: Array<Record<string, unknown>> }> {
  let now: MakingStubs = { ...o };
  const asked: string[] = [];
  const commands: Array<Record<string, unknown>> = [];
  const memes: Array<Record<string, unknown>> = [];
  page.on("request", (r) => { const u = new URL(r.url()); if (u.pathname.startsWith("/api/")) asked.push(`${r.method()} ${u.pathname}${u.search}`); });
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT, text: o.text ?? TEXT, canOverhype: o.canOverhype ?? true }), ...(o.facts ?? [])] });
  await page.route(/\/api\/facts\/hero-pictures\?/, (r) => json(r, { pictures: [] }));
  const photos = () => now.photos ?? [[800, 1200]];
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => json(r, { path: new URL(r.request().url()).searchParams.get("path"), subjectCheck: { state: "checked", subject: "person" } }));
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, {
    uploads: photos().map(([width, height], i) => ({ ...upload(`/objects/uploads/p${i}-${width}x${height}.jpg`), width, height, subjectCheck: { state: "checked", subject: "person" } })), nextCursor: null,
  }));
  const drawn = /(\d+)x(\d+)/;
  await page.route(/\/api\/(storage\/objects\/uploads\/p|member-pictures\/examples\/)/, (r) => {
    const m = drawn.exec(r.request().url());
    return r.fulfill({ status: 200, contentType: "image/svg+xml", body: picture(Number(m?.[1] ?? 800), Number(m?.[2] ?? 1200)) });
  });
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, { images: [], nextCursor: null }));
  await page.route(/\/api\/look-styles$/, (r) => json(r, []));
  await page.route(/\/api\/facts\/\d+\/picture-options$/, (r) => json(r, {
    gags: now.gags ?? [gag(1)], choice: (now.gags ?? []).length > 1, credits: now.credits ?? 3, nextIsFree: now.nextIsFree ?? false,
    someoneElse: { available: true, reason: null, message: null, tick: { version: "v1", person: "I have their permission.", pet: "I have their owner's permission." } },
  }));
  const attempt = () => ({
    attemptId: 5, factId: FACT, status: "drawing", reason: null, creditReturned: false, aiImageId: null, imageUrl: null, aspectRatio: "portrait", caption: null,
    drawnAs: { name: "Casey", pronouns: null }, slug: null, createdAt: "2026-12-01T00:00:00Z",
  });
  await page.route(new RegExp(`/api/facts/${FACT}/member-pictures$`), (r) => {
    commands.push(r.request().postDataJSON() as Record<string, unknown>);
    return json(r, { picture: attempt(), credits: (now.credits ?? 3) - 1 }, 202);
  });
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: commands.length ? [attempt()] : [], credits: now.credits ?? 3 }));
  await page.route(/\/api\/member-pictures\/5$/, (r) => json(r, { picture: attempt(), credits: now.credits ?? 3 }));
  await page.route(/\/api\/memes$/, (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    memes.push(r.request().postDataJSON() as Record<string, unknown>);
    return json(r, { memeId: 1, permalinkSlug: "made-one", permalinkUrl: "/m/made-one" }, 201);
  });
  return { asked, set: (next) => { now = { ...now, ...next }; }, commands, memes };
}

/** The free account, or the Legendary one, through the real form. */
export const signIn = (page: Page, who: "free" | "paid" = "free") =>
  signInThroughForm(page, (who === "free" ? FREE_ACCOUNT : PAID_ACCOUNT).email, TEST_ACCOUNT_PASSWORD);

/** Opened, and past anything still loading. */
export async function open(page: Page, address: string): Promise<void> {
  await page.goto(address);
  const make = address.startsWith(memePage) ? makeMeme(page) : makeIt(page);
  await expect(make).toBeVisible();
  await expect(page.locator('button:has(img[src*="/objects/uploads/p0"])').first()).toBeVisible();
  await expect(make).toBeEnabled();
}

/** Nothing else is drawn over it: it answers a tap along its whole length. */
export async function tappableAcross(target: Locator): Promise<boolean> {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [0.04, 0.25, 0.5, 0.75, 0.96].every((s) => {
      const hit = document.elementFromPoint(r.left + r.width * s, r.top + r.height / 2);
      return !!hit && (el === hit || el.contains(hit));
    });
  });
}

/** On screen, and nothing locked or floating is over any part of it. Reads only: it scrolls and presses nothing. */
export async function inTheOpen(target: Locator, what: string): Promise<void> {
  await expect.poll(async () => {
    if (!(await target.count())) return "not there";
    return target.first().evaluate((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.top < 0 || r.bottom > window.innerHeight) return `off screen (${Math.round(r.top)} to ${Math.round(r.bottom)} of ${window.innerHeight})`;
      for (const s of [0.1, 0.5, 0.9]) {
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height * s);
        if (!hit || !(el === hit || el.contains(hit) || hit.contains(el))) return `covered at ${Math.round(r.top + r.height * s)}`;
      }
      return "in the open";
    });
  }, { message: what, timeout: 15_000 }).toBe("in the open");
}
