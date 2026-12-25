/**
 * @purpose The rendering checks' page list (Issue #1839, plan PLAN_CROSS_BROWSER_RENDERING.md; every page since David's Q5: 3): eight hand-described pages, each reusing the accessibility inventory's entry for its route, account and data, plus its key elements, declared composite controls, and the state adapter that sets up its long state (a long name, long text and real-shaped pictures) with a readiness check proving that content is on screen; then every other entry of the accessibility inventory (which `coverage.ts` holds to every route), checked in its ordinary state with its main heading as an optional key, admin pages at laptop and desktop sizes only.
 * @subsystem public-site
 */
import { expect, type Page } from "@playwright/test";
import { INVENTORY, type ScanEntry } from "../a11y/inventory";
import { factDetail, json, overhypeDetail, overhypeItem, stubPublicFacts, NO_REACTIONS } from "../helpers/apiStubs";
import type { CompositePair, KeyElement, RuleException } from "./rules";
import { picture, SHAPES, type Shape } from "./pictures";
import type { Size } from "../../playwright.rendering.config";

export type State = "ordinary" | "long";

/** 32 characters, one space: the longest-looking name a person is likely to give. */
export const LONG_NAME = "Maximiliano Featherstonehaughton";
/** Fact text about as long as a fact runs; starts as the inventory's does, so its ready checks still hold. */
export const LONG_FACT = "{NAME} counted to infinity. Twice. Then, unsatisfied with the result, demanded a recount by an independent panel of mathematicians, who all quietly agreed that the second infinity was noticeably larger than the first and that nobody should ever mention it in public again.";
const LONG_OTHER = "{NAME} can slam a revolving door so hard that it keeps spinning for a week, powers the whole neighbourhood, and gets a thank-you card from the electricity company every single month of the year.";

export interface RenderPage {
  /** The inventory entry this page opens through. */
  id: string;
  /** Shown in the gallery. */
  title: string;
  /** The sizes this page is checked at; every size when absent. */
  sizes?: Size["id"][];
  keys: KeyElement[];
  composites?: CompositePair[];
  exceptions?: RuleException[];
  states: State[];
  /** Extra readiness for every state: the page's real content arrived, not only its frame. */
  ready?: (page: Page) => Promise<void>;
  /** Sets up the long state: runs after the entry's own preparation, so its routes win. */
  long?: {
    /** The name to show: typed into a field after load, or set on the account or the browser. */
    name: "browser" | "account" | "typed" | "none";
    prepare: (page: Page) => Promise<void>;
    /** After load, before readiness (typing the name, say). */
    after?: (page: Page) => Promise<void>;
    /** Proves the long content is on screen. */
    ready: (page: Page) => Promise<void>;
  };
}

export function entryFor(id: string): ScanEntry {
  const e = INVENTORY.find((x) => x.id === id);
  if (!e) throw new Error(`no inventory entry "${id}"`);
  return e;
}

// ── Pictures ────────────────────────────────────────────────────────────────

/** Answers a picture path with a real-shaped PNG. */
async function servePictures(page: Page, routes: Array<[RegExp, Shape]>): Promise<void> {
  for (const [re, shape] of routes) {
    await page.route(re, (r) => r.fulfill({ status: 200, contentType: "image/png", body: picture(shape) }));
  }
}

/** Every fact gets an example picture, its shape chosen by `shapeOf`. */
async function stubHeroPictures(page: Page, shapeOf: (factId: number) => Shape): Promise<void> {
  await page.route(/\/api\/facts\/hero-pictures\?/, (route) => {
    const ids = (new URL(route.request().url()).searchParams.get("ids") ?? "").split(",").filter(Boolean).map(Number);
    return json(route, { pictures: ids.map((id) => ({ factId: id, imageUrl: `/api/member-pictures/examples/${id}/image?shape=${shapeOf(id)}`, source: "example", shape: shapeOf(id), faceMask: null })) });
  });
  await page.route(/\/api\/member-pictures\/examples\/\d+\/image/, (route) => {
    const shape = (new URL(route.request().url()).searchParams.get("shape") ?? "portrait") as Shape;
    return route.fulfill({ status: 200, contentType: "image/png", body: picture(shape) });
  });
}

/** Every <img> whose address matches has finished loading at the natural size of its shape. */
async function picturesLoaded(page: Page, match: RegExp, what: string): Promise<void> {
  // A lazy picture below the fold loads only when scrolled near, and how near
  // differs by engine (Firefox waits longest); ask for it now, so the cell
  // waits on the picture arriving rather than on the engine's lazy margin.
  await page.evaluate((src) => {
    const re = new RegExp(src);
    for (const i of document.images) if (re.test(i.currentSrc || i.src) && i.loading === "lazy") i.loading = "eager";
  }, match.source);
  const read = () => page.evaluate((src) => {
    const re = new RegExp(src);
    return [...document.images].filter((i) => re.test(i.currentSrc || i.src)).map((i) => (i.complete && i.naturalWidth > 1 ? `${i.naturalWidth}x${i.naturalHeight}` : "loading"));
  }, match.source);
  await expect.poll(async () => { const s = await read(); return s.length > 0 && !s.includes("loading"); },
    { message: `${what}: real-shaped pictures on the page and loaded`, timeout: 20_000 }).toBe(true);
  const allowed = Object.values(SHAPES).map((s) => `${s.width}x${s.height}`);
  for (const s of await read()) expect(allowed, `${what}: a picture loaded at ${s}`).toContain(s);
}

async function longTextShown(page: Page, where: Parameters<Page["getByTestId"]>[0] | null, what: string): Promise<void> {
  const scope = where ? page.getByTestId(where).first() : page.locator("body");
  await expect(scope, `${what}: the long name is on screen`).toContainText(LONG_NAME, { timeout: 20_000 });
}

/** The facts every long state shows, at the inventory's ids so its routes and ready checks still fit. */
async function longFacts(page: Page): Promise<void> {
  await stubPublicFacts(page, {
    facts: [
      factDetail({ id: 501, text: LONG_FACT, hashtags: ["math", "infinity", "recounts", "mathematicians"], canDrawAiImage: true }),
      factDetail({ id: 502, text: LONG_OTHER, hashtags: ["doors"] }),
    ],
    overhypes: { 501: [overhypeItem({ id: 9001, factId: 501, permalinkSlug: "a11y-overhype" })] },
    overhypeDetails: [overhypeDetail({ id: 9001, factId: 501, permalinkSlug: "a11y-overhype", factText: LONG_FACT.replace("{NAME}", LONG_NAME) })],
    images: [],
  });
  await servePictures(page, [[/\/api\/overhypes\/[^/]+\/image/, "landscape"]]);
}

/**
 * Overrides the signed-in account's name in both reads that carry it: the
 * session's user, which the browser copy follows (AccountIdentityMirror), and
 * the profile the settings page shows.
 */
async function accountName(page: Page, name: string): Promise<void> {
  await page.route(/\/api\/auth\/user$/, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { user?: Record<string, unknown> | null };
    if (body.user) body.user["displayName"] = name;
    await route.fulfill({ response: res, json: body });
  });
  await page.route(/\/api\/users\/me$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    body["displayName"] = name;
    await route.fulfill({ response: res, json: body });
  });
}

/** A tile's menu button and its Share sit over its picture link by design, on every page that lists pictures (Phase 17, increment 4). */
const IMAGE_CARD_MENU: RuleException = { rule: "R2", selector: '[data-testid="tile-menu"], [data-testid="tile-share"]', reason: "a picture tile draws its menu button and its Share over the picture's link on purpose" };

// ── The pages ───────────────────────────────────────────────────────────────

const tid = (id: string) => (p: Page) => p.getByTestId(id);

const DESCRIBED: RenderPage[] = [
  {
    id: "home-first-visit", title: "Home, first visit",
    keys: [
      { name: "name field", kind: "control", firstView: true, locate: tid("welcome-name-input") },
      { name: "Hype me", kind: "control", locate: tid("welcome-hype-me") },
      { name: "look around", kind: "control", locate: tid("welcome-look-around") },
      { name: "number one fact", kind: "block", locate: tid("welcome-hero-fact") },
    ],
    states: ["ordinary", "long"],
    ready: async (page) => { await expect(page.getByTestId("welcome-hero-fact")).toBeVisible(); },
    long: {
      name: "typed",
      prepare: async (page) => { await longFacts(page); await stubHeroPictures(page, () => "portrait"); },
      // Typed until the fact shows it: a name typed before the panel has wired
      // its field up is dropped, and a slower engine wires it up later.
      after: async (page) => {
        await expect(async () => {
          await page.getByTestId("welcome-name-input").fill(LONG_NAME, { timeout: 15_000 });
          await expect(page.getByTestId("welcome-hero-fact").first()).toContainText(LONG_NAME, { timeout: 3_000 });
        }).toPass({ timeout: 40_000 });
      },
      ready: async (page) => {
        await longTextShown(page, "welcome-hero-fact", "welcome");
        await picturesLoaded(page, /member-pictures\/examples/, "welcome");
      },
    },
  },
  {
    id: "top-facts", title: "Facts list (G.O.A.T)",
    keys: [
      { name: "tabs", kind: "block", locate: tid("fact-tabs") },
      { name: "first fact card", kind: "block", locate: tid("hero-fact-card") },
    ],
    states: ["ordinary", "long"],
    ready: async (page) => { await expect(page.getByTestId("hero-fact-card").first()).toBeVisible(); },
    long: {
      name: "browser",
      prepare: async (page) => { await longFacts(page); await stubHeroPictures(page, (id) => (id === 501 ? "portrait" : "landscape")); },
      ready: async (page) => {
        await longTextShown(page, "hero-fact-card", "Facts list");
        await picturesLoaded(page, /member-pictures\/examples/, "Facts list");
      },
    },
  },
  {
    id: "fact", title: "A fact",
    keys: [
      { name: "fact text", kind: "block", locate: (p) => p.locator("h1").first() },
      { name: "Overhype me", kind: "control", locate: tid("fact-overhype-me") },
    ],
    exceptions: [IMAGE_CARD_MENU],
    states: ["ordinary", "long"],
    long: {
      name: "browser",
      prepare: async (page) => { await longFacts(page); await stubHeroPictures(page, () => "landscape"); },
      ready: async (page) => {
        await longTextShown(page, null, "fact");
        await picturesLoaded(page, /member-pictures\/examples/, "fact");
      },
    },
  },
  {
    id: "search", title: "Search",
    keys: [
      { name: "results", kind: "block", locate: tid("search-results") },
    ],
    states: ["ordinary", "long"],
    long: {
      name: "browser",
      prepare: async (page) => {
        await longFacts(page);
        const group = <T,>(items: T[]) => ({ items, total: items.length, next: null });
        await page.route(/\/api\/search\?/, (r) => json(r, {
          q: "infinity",
          groups: {
            facts: group([factDetail({ id: 501, text: LONG_FACT, hashtags: ["math"] }), factDetail({ id: 502, text: LONG_OTHER, hashtags: ["doors"] })]),
            creators: group([{ handle: "featherstonehaughton", displayName: LONG_NAME, avatarUrl: null }]),
            tags: group([{ name: "extraordinarilylongtagname", factCount: 1 }]),
            overhypes: group([{ id: 9001, permalinkSlug: "a11y-overhype", imageUrl: "/api/overhypes/a11y-overhype/image", factId: 501, aspectRatio: "landscape", createdAt: "2026-12-01T00:00:00Z", reactionCounts: NO_REACTIONS, reactionTotal: 0 }]),
            "ai-images": group([]),
          },
        }));
      },
      ready: async (page) => {
        await longTextShown(page, "search-results", "search");
        await picturesLoaded(page, /\/api\/overhypes\/[^/]+\/image/, "search");
      },
    },
  },
  {
    id: "overhype-builder", title: "Overhype builder",
    keys: [
      { name: "preview", kind: "block", locate: (p) => p.locator('canvas[aria-label="Overhype preview"]') },
      { name: "Make my Overhype", kind: "control", locate: (p) => p.getByRole("button", { name: "Make my Overhype" }) },
    ],
    exceptions: [IMAGE_CARD_MENU],
    states: ["ordinary", "long"],
    long: {
      name: "account",
      prepare: async (page) => {
        await longFacts(page);
        await accountName(page, LONG_NAME);
        const upload = { objectPath: "/objects/uploads/render-portrait.png", width: 1080, height: 1350, isLowRes: false, fileSizeBytes: 1, createdAt: "2026-01-01T00:00:00Z", transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: true };
        await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, { uploads: [upload], uploadCount: 1, maxUploads: 5, displayLimit: 5, nextCursor: null }));
        await servePictures(page, [[/\/api\/storage\/objects\//, "portrait"]]);
      },
      ready: async (page) => {
        await picturesLoaded(page, /\/api\/storage\/objects\//, "builder photo");
        await expect(page.locator('canvas[aria-label="Overhype preview"]')).toBeVisible();
      },
    },
  },
  {
    id: "profile", title: "Profile settings",
    keys: [
      { name: "heading", kind: "block", locate: (p) => p.getByRole("heading", { name: /^account$/i }).first() },
    ],
    states: ["ordinary", "long"],
    long: {
      name: "account",
      prepare: async (page) => { await accountName(page, LONG_NAME); },
      ready: async (page) => {
        await expect.poll(async () => page.evaluate((n) => document.body.innerText.includes(n) || [...document.querySelectorAll("input")].some((i) => i.value === n), LONG_NAME),
          { message: "profile: the long name is on screen", timeout: 20_000 }).toBe(true);
      },
    },
  },
  {
    id: "pricing", title: "Pricing",
    keys: [
      { name: "heading", kind: "block", locate: (p) => p.locator("h1").first() },
      { name: "offers", kind: "block", locate: tid("pricing-offers") },
      { name: "first offer's button", kind: "control", locate: (p) => p.getByTestId("pricing-offers").getByRole("button").first() },
    ],
    // Shows no name, text or pictures the suite can change.
    states: ["ordinary"],
  },
  {
    id: "login", title: "Sign in",
    keys: [
      { name: "email", kind: "control", firstView: true, locate: (p) => p.getByPlaceholder("your@email.com") },
      { name: "password", kind: "control", firstView: true, locate: (p) => p.getByPlaceholder("Enter your password") },
      { name: "sign-in submit", kind: "control", firstView: true, locate: (p) => p.getByRole("button", { name: /sign in/i }).and(p.locator('[type="submit"]')) },
    ],
    composites: [{ name: "password reveal", outer: (p) => p.getByPlaceholder("Enter your password"), inner: (p) => p.getByRole("button", { name: /show password/i }) }],
    // Shows no name, text or pictures the suite can change.
    states: ["ordinary"],
  },
];

// ── Every other page ────────────────────────────────────────────────────────

/** Admin is used by the team on a computer (David, Q5: 3), so it is checked at the two computer sizes. */
const ADMIN_SIZES: Size["id"][] = ["laptop", "desktop"];

const titleOf = (id: string) => (id.charAt(0).toUpperCase() + id.slice(1)).replace(/-/g, " ");

/**
 * Every inventory entry the list above does not describe, in its ordinary
 * state: R1, R2 and R4 hold on the whole page, and its first drawn main
 * heading, where it has one, is held to R3 as a key block.
 */
/** A show/hide-password button drawn inside its field, wherever a page has one. */
const REVEAL = 'div:has(> button:is([aria-label="Show password"],[aria-label="Hide password"]))';
const PASSWORD_REVEAL: CompositePair = {
  name: "password reveal",
  outer: (p) => p.locator(`${REVEAL} input`),
  inner: (p) => p.locator(`${REVEAL} > button:is([aria-label="Show password"],[aria-label="Hide password"])`),
};

const GENERATED: RenderPage[] = INVENTORY.filter((e) => !DESCRIBED.some((p) => p.id === e.id)).map((e) => ({
  id: e.id,
  title: e.audience === "admin" ? `Admin: ${titleOf(e.id.replace(/^admin-/, ""))}` : titleOf(e.id),
  // The first heading drawn: a page may also carry one for screen readers only (Tailwind's sr-only).
  keys: [{ name: "main heading", kind: "block", optional: true, locate: (p) => p.locator("h1:not(.sr-only):visible").first() }],
  composites: [PASSWORD_REVEAL],
  exceptions: [IMAGE_CARD_MENU],
  states: ["ordinary"],
  ...(e.audience === "admin" ? { sizes: ADMIN_SIZES } : {}),
}));

export const PAGES: RenderPage[] = [...DESCRIBED, ...GENERATED];
