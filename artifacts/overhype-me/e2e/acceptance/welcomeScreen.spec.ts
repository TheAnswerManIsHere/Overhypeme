/**
 * Acceptance tests for "the welcome screen: from prototype to production"
 * (docs/plans/PLAN_WELCOME_SCREEN_HARDENING.md, Issue #1731). LOCKED once
 * merged: each test maps to one plan item in
 * .agents/acceptance/welcome-screen.json.
 *
 * They run against the dev stack (the `acceptance` job), whose database holds
 * no facts, so the facts, the pictures and, where a test needs it held back,
 * failed or answered for an account, the sign-in read are typed answers given
 * in the browser. Each test drives its own browser and writes nothing to the
 * server.
 *
 * Typing is judged by carrying on at the keyboard without touching the page
 * again: a value alone would hide a lost cursor.
 */
import { type BrowserContext, type Locator, type Page, type Route } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { factDetail, factSummary, json, memeDetail, stubPublicFacts } from "../helpers/apiStubs";
import { boxOf } from "../helpers/box";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
/** The ordinary ask opens, and places its focus, within this long of being due. */
const SETTLED_MS = 1500;
/** Shorter than the test's own limit, so unbuilt behaviour fails inside its obligation step. */
const SOON = { timeout: 10_000 };

const LINES = [
  "Absurd facts, starring you. Type your name and watch.",
  "A database of impossible facts. All of them are about you. Go on, type your name.",
];
const FACTS = [
  { id: 8101, text: "{NAME} taught {POSS} shadow to fetch." },
  { id: 8102, text: "{NAME} can hear sign language." },
  { id: 8103, text: "Clocks ask {NAME} what time it is." },
];
const TOTAL = 412;
const REASON_MEME = "To make your own meme, you'll need to create an account first.";
const REASON_OVERHYPE = "To create an Overhype, you'll need to create an account first.";

test.use({ viewport: PHONE, hasTouch: true, isMobile: true });
// Each test has its own browser context and answers, so they may run side by side.
test.describe.configure({ mode: "parallel" });

// ── What the browser is answered ─────────────────────────────────────────────

/** A gate the test opens: everything waiting on `opened` goes through once `open` is called. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => { open = r; });
  return { open, opened };
}

type Shape = "portrait" | "square" | "landscape";
const FILE: Record<Shape, [number, number]> = { portrait: [720, 1280], square: [1000, 1000], landscape: [1280, 720] };

function picture(shape: Shape): string {
  const [w, h] = FILE[shape];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#4a6fa5"/></svg>`;
}

interface Answers {
  /** What the list request does; changeable while the test runs. */
  facts: "three" | "none" | "fail";
  /** The #1 fact's picture: what the lookup says its shape is, or none, or a failed lookup. */
  pictureSays: Shape | "none" | "fail";
  /** The picture file itself, whatever shape was promised, or a file that will not load. */
  pictureIs: Shape | "broken";
  /** Holds the welcome screen's own facts request until opened. */
  factsAfter?: Promise<void>;
  /** Holds the picture lookup until opened. */
  pictureAfter?: Promise<void>;
  /** Holds the picture's file until opened. */
  fileAfter?: Promise<void>;
}

/** Answers the public reads, and returns every API path the page asked for, from before its first navigation. */
async function answer(page: Page, given: Partial<Answers> = {}): Promise<{ now: Answers; asked: string[] }> {
  const now: Answers = { facts: "three", pictureSays: "portrait", pictureIs: "portrait", ...given };
  const asked: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/api/")) asked.push(u.pathname + u.search);
  });
  await stubPublicFacts(page, { facts: FACTS.map((f) => factDetail(f)) });
  await page.route(/\/api\/facts(\?.*)?$/, async (route) => {
    await now.factsAfter;
    if (now.facts === "fail") return json(route, { error: "stubbed failure" }, 500);
    if (now.facts === "none") return json(route, { facts: [], total: 0 });
    const q = new URL(route.request().url()).searchParams;
    const all = FACTS.map((f, i) => ({ ...factSummary(f), rank: i + 1 }));
    return json(route, { facts: all.slice(0, Number(q.get("limit") ?? all.length)), total: TOTAL });
  });
  await page.route(/\/api\/facts\/hero-pictures(\?.*)?$/, async (route) => {
    await now.pictureAfter;
    if (now.pictureSays === "fail") return json(route, { error: "stubbed failure" }, 500);
    const ids = (new URL(route.request().url()).searchParams.get("ids") ?? "").split(",").map(Number);
    return json(route, {
      pictures: ids.map((factId) => now.pictureSays === "none"
        ? { factId, imageUrl: null, source: null, shape: null }
        : { factId, imageUrl: "/api/acceptance-picture.svg", source: "example", shape: now.pictureSays, faceMask: null }),
    });
  });
  await page.route("**/api/acceptance-picture.svg*", async (route) => {
    await now.fileAfter;
    if (now.pictureIs === "broken") return route.abort();
    return route.fulfill({ contentType: "image/svg+xml", body: picture(now.pictureIs) });
  });
  return { now, asked };
}

/** Answers the sign-in read. `user` null is signed out. */
const signedInAs = (route: Route, user: Record<string, unknown> | null) => json(route, { user, entitlements: {} });

/** An account that is set up, holding only what is given. */
const account = (own: { displayName: string | null; pronouns: string | null }) => ({
  id: "acceptance-account", email: "acceptance@example.test", role: "user", eligibility: "eligible", ...own,
});

// ── What a visitor sees and does ─────────────────────────────────────────────

const nameBox = (page: Page) => page.getByRole("textbox", { name: "Your name", exact: true });
const hypeMe = (page: Page) => page.getByRole("button", { name: "Hype me", exact: true });
const lookAround = (page: Page) => page.getByRole("button", { name: "Just look around", exact: true });
const chip = (page: Page, pronouns: string) => page.getByRole("button", { name: pronouns, exact: true });
const custom = (page: Page) => chip(page, "custom…");
const subjectBox = (page: Page) => page.getByPlaceholder("xe, fae, ey…");
const objectBox = (page: Page) => page.getByPlaceholder("xem, faer, em…");
/** The ordinary ask, over a page. */
const ask = (page: Page) => page.getByRole("dialog", { name: "Your name and pronouns" });
/** The #1 fact's part of the screen, picture included. */
const leadFact = (page: Page) => page.getByRole("region", { name: "The number one fact" });
const leadPicture = (page: Page) => leadFact(page).locator("img");
const factsPage = (page: Page) => page.getByTestId("fact-list");

/** The welcome screen: the ask with nothing of the site behind it, not a dialog over a page. */
async function expectWelcome(page: Page): Promise<void> {
  await expect(hypeMe(page)).toBeVisible();
  await expect(lookAround(page)).toBeVisible();
  await expect(ask(page)).toHaveCount(0);
  await expect(factsPage(page)).toHaveCount(0);
}

/** Nothing asks for a name, well past when an ask would have opened. */
async function expectNoAsk(page: Page): Promise<void> {
  await page.waitForTimeout(SETTLED_MS);
  await expect(hypeMe(page)).toHaveCount(0);
}

const stored = (page: Page) => page.evaluate(() => ({
  name: localStorage.getItem("fact_db_name"),
  pronouns: localStorage.getItem("fact_db_pronouns"),
}));

/** Everything the browser holds for this site, as one string. */
const everythingStored = (page: Page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));

/** A second tab of the same browser arriving on a link, which saves what the link carries. */
async function anotherTabOpens(context: BrowserContext, path: string): Promise<void> {
  const other = await context.newPage();
  await answer(other);
  await other.goto(path);
  await expect.poll(() => stored(other).then((s) => s.name ?? s.pronouns), { message: "the other tab saved what its link carried" }).toBeTruthy();
}

/** Marks this document, so a reload shows. */
const markDocument = (page: Page) => page.evaluate(() => { (window as unknown as { sameDocument: boolean }).sameDocument = true; });
const sameDocument = (page: Page) => page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument === true);

/** The picture as drawn: loaded, and on screen. */
async function expectPictureDrawn(page: Page): Promise<void> {
  await expect(leadPicture(page)).toBeVisible();
  await expect.poll(() => leadPicture(page).evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
}

// ── PI-1 · nothing typed or picked is lost ───────────────────────────────────

test("typing carries on through the facts' and the picture's arrival, tall, square or wide", async ({ browser }) => {
  for (const shape of ["portrait", "square", "landscape"] as const) {
    const page = await (await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true })).newPage();
    const first = gate();
    const hold = gate();
    await answer(page, { factsAfter: first.opened, pictureSays: shape, pictureIs: shape, pictureAfter: hold.opened });
    await page.goto("/goat");
    await nameBox(page).click();
    await page.keyboard.type("An");
    first.open();
    await expect(leadFact(page)).toContainText(/An taught his shadow/i);
    await page.keyboard.type("dr");
    hold.open();
    await expectPictureDrawn(page);
    await page.keyboard.type("ew");
    await obligation("PI-1", async () => {
      await expect(nameBox(page), `${shape}: the rest of the name went into the box`).toHaveValue("Andrew", SOON);
      await expect(nameBox(page), `${shape}: the box still has the cursor`).toBeFocused();
      await expect(nameBox(page), `${shape}: the box is on the screen`).toBeInViewport({ ratio: 1 });
    });
    await page.context().close();
  }
});

test("typing carries on when the picture turns out another shape, or will not load", async ({ browser }) => {
  for (const [says, is] of [["portrait", "landscape"], ["landscape", "portrait"], ["portrait", "broken"]] as const) {
    const page = await (await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true })).newPage();
    const lookup = gate();
    const file = gate();
    await answer(page, { pictureSays: says, pictureIs: is, pictureAfter: lookup.opened, fileAfter: file.opened });
    await page.goto("/goat");
    await expect(leadFact(page)).toContainText(/Your Name taught his shadow/i);
    await nameBox(page).click();
    await page.keyboard.type("An");
    const asksForFile = page.waitForRequest("**/api/acceptance-picture.svg*");
    lookup.open();
    await asksForFile;
    await page.keyboard.type("dr");
    const settled = is === "broken" ? page.waitForEvent("requestfailed", (r) => r.url().includes("acceptance-picture")) : null;
    file.open();
    await settled;
    if (is !== "broken") await expectPictureDrawn(page);
    await page.waitForTimeout(300);
    await page.keyboard.type("ew");
    await obligation("PI-1", async () => {
      await expect(nameBox(page), `promised ${says}, was ${is}`).toHaveValue("Andrew", SOON);
      await expect(nameBox(page)).toBeFocused();
    });
    await page.context().close();
  }
});

test("a half-filled custom pronoun set carries on through the picture's arrival", async ({ page }) => {
  const hold = gate();
  await answer(page, { pictureAfter: hold.opened });
  await page.goto("/goat");
  await nameBox(page).fill("Robin");
  await custom(page).click();
  await subjectBox(page).fill("xe");
  await objectBox(page).click();
  await page.keyboard.type("xe");
  hold.open();
  await expectPictureDrawn(page);
  await page.keyboard.type("m");
  await obligation("PI-1", async () => {
    await expect(objectBox(page), "the rest of the word went into the same box").toHaveValue("xem", SOON);
    await expect(objectBox(page)).toBeFocused();
    await expect(subjectBox(page)).toHaveValue("xe");
    await expect(nameBox(page)).toHaveValue("Robin");
  });
});

test("what was typed and picked survives a retry of the sign-in check", async ({ page }) => {
  await answer(page);
  let reads = 0;
  const second = gate();
  await page.route("**/api/auth/user", async (route) => {
    reads += 1;
    if (reads === 1) return json(route, { error: "stubbed failure" }, 500);
    await second.opened;
    return signedInAs(route, null);
  });
  await page.goto("/goat");
  await nameBox(page).fill("Amanda");
  await chip(page, "they/them").click();
  await page.getByRole("alert").getByRole("button", { name: "Retry", exact: true }).click();
  await expect.poll(() => reads, { message: "the sign-in check was asked again" }).toBe(2);
  await page.waitForTimeout(SETTLED_MS);
  await obligation("PI-1", async () => {
    await expect(nameBox(page), "the screen stays up while the check runs").toHaveValue("Amanda", SOON);
    second.open();
    await expect(page.getByRole("alert").getByRole("button", { name: /retry/i })).toHaveCount(0, SOON);
    await expect(nameBox(page)).toHaveValue("Amanda");
    await hypeMe(page).click();
    await expect.poll(() => stored(page)).toEqual({ name: "Amanda", pronouns: "they/them" });
  });
});

test("another tab saving only a name does not take the front door's form away", async ({ context, page }) => {
  await answer(page);
  await page.goto("/goat");
  await expectWelcome(page);
  await nameBox(page).click();
  await page.keyboard.type("Andr");
  await anotherTabOpens(context, "/goat?displayName=Alex");
  await page.waitForTimeout(SETTLED_MS);
  await page.keyboard.type("ew");
  await obligation("PI-1", async () => {
    await expect(nameBox(page), "the visitor's own typing, in the same box").toHaveValue("Andrew", SOON);
    await expect(nameBox(page)).toBeFocused();
    await hypeMe(page).click();
    await expect.poll(() => stored(page)).toEqual({ name: "Andrew", pronouns: "he/him" });
  });
});

test("on an ordinary ask, another tab's name fills the untouched box and leaves picked pronouns alone", async ({ context, page }) => {
  await answer(page);
  await page.goto("/search");
  await expect(ask(page)).toBeVisible();
  await chip(page, "they/them").click();
  await anotherTabOpens(context, "/goat?displayName=Amanda");
  await expect(nameBox(page), "an untouched name box takes up the other tab's name").toHaveValue("Amanda");
  await obligation("PI-1", async () => {
    await hypeMe(page).click();
    await expect.poll(() => stored(page), SOON).toEqual({ name: "Amanda", pronouns: "they/them" });
  });
});

test("on an ordinary ask, another tab's name does not move the cursor out of a custom pronoun box", async ({ context, page }) => {
  await answer(page);
  await page.goto("/search");
  await expect(ask(page)).toBeVisible();
  // Past the ask's own focus placement, so what is seen below is not it.
  await page.waitForTimeout(500);
  await custom(page).click();
  await subjectBox(page).fill("fae");
  await objectBox(page).click();
  await page.keyboard.type("fa");
  await anotherTabOpens(context, "/goat?displayName=Alex");
  await expect(nameBox(page)).toHaveValue("Alex");
  await page.waitForTimeout(500);
  await page.keyboard.type("er");
  await obligation("PI-1", async () => {
    await expect(objectBox(page)).toHaveValue("faer", SOON);
    await expect(objectBox(page)).toBeFocused();
    await expect(subjectBox(page)).toHaveValue("fae");
  });
});

test("a custom pronoun set another tab saves is the one shown and the one saved", async ({ context, page }) => {
  await answer(page);
  await page.goto("/search");
  await expect(ask(page)).toBeVisible();
  await page.waitForTimeout(500);
  const set = "xe|xem|xyr|xyrs|xemself|s";
  await anotherTabOpens(context, `/goat?pronouns=${encodeURIComponent(set)}`);
  await obligation("PI-1", async () => {
    await expect(subjectBox(page), "the arriving set is shown").toHaveValue("xe", SOON);
    await expect(objectBox(page)).toHaveValue("xem");
    await nameBox(page).fill("Amanda");
    await hypeMe(page).click();
    await expect.poll(() => stored(page)).toEqual({ name: "Amanda", pronouns: set });
  });
});

test("an account with pronouns but no name keeps its pronouns while its name is typed", async ({ page }) => {
  await answer(page);
  let own: { displayName: string | null; pronouns: string | null } = { displayName: null, pronouns: "they/them" };
  await page.route("**/api/auth/user", (route) => signedInAs(route, account(own)));
  const sent: unknown[] = [];
  await page.route("**/api/users/me", (route) => {
    if (route.request().method() !== "PATCH") return json(route, own);
    const body = route.request().postDataJSON() as { displayName: string; pronouns: string };
    sent.push(body);
    own = body;
    return json(route, own);
  });
  await page.goto("/search");
  await expect(ask(page)).toBeVisible();
  await nameBox(page).fill("Andrew");
  await hypeMe(page).click();
  await expect.poll(() => sent.length, { message: "the answer was saved to the account" }).toBe(1);
  await obligation("PI-1", async () => {
    expect(sent).toEqual([{ displayName: "Andrew", pronouns: "they/them" }]);
  });
});

// ── PI-2 · facts that do not load ────────────────────────────────────────────

for (const [how, facts] of [["the facts fail to load", "fail"], ["there are no facts", "none"]] as const) {
  test(`when ${how}, the screen says so, offers another try, and still works`, async ({ page }) => {
    const { now } = await answer(page, { facts });
    await page.goto("/goat");
    await expect(nameBox(page)).toBeVisible();
    await nameBox(page).click();
    await page.keyboard.type("Andr");
    await obligation("PI-2", async () => {
      await expect(page.getByText("The facts didn't load.", { exact: true })).toBeVisible(SOON);
      const again = page.getByRole("button", { name: "Try again", exact: true });
      await expect(again).toBeVisible();
      await expect(lookAround(page)).toBeVisible();
      await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
      await page.keyboard.type("ew");
      await expect(nameBox(page)).toHaveValue("Andrew");
      // Another try, answered while the visitor carries on typing.
      const retried = gate();
      now.facts = "three";
      now.factsAfter = retried.opened;
      await again.click();
      await nameBox(page).fill("");
      await page.keyboard.type("Andr");
      retried.open();
      await expect(leadFact(page)).toContainText(/Andr taught his shadow/i);
      await page.keyboard.type("ew");
      await expect(page.getByText("The facts didn't load.")).toHaveCount(0);
      await expect(nameBox(page)).toHaveValue("Andrew");
      await expect(nameBox(page)).toBeFocused();
      await hypeMe(page).click();
      await expect(factsPage(page)).toBeVisible();
      expect(await stored(page)).toEqual({ name: "Andrew", pronouns: "he/him" });
    });
  });
}

for (const [how, facts] of [["have failed", "fail"], ["are none at all", "none"]] as const) {
  test(`while the facts ${how}, each way out of the screen still works`, async ({ browser }) => {
    const ways: [string, (page: Page) => Promise<void>][] = [
      ["Hype me", async (page) => {
        await nameBox(page).fill("Amanda");
        await hypeMe(page).click();
        await expect(factsPage(page)).toBeVisible();
        expect(new URL(page.url()).pathname).toBe("/fresh");
        expect(await stored(page)).toEqual({ name: "Amanda", pronouns: "she/her" });
      }],
      ["Just look around", async (page) => {
        await nameBox(page).fill("Amanda");
        await lookAround(page).click();
        await expect(factsPage(page)).toBeVisible();
        expect(new URL(page.url()).pathname).toBe("/fresh");
        expect((await stored(page)).name).toBeNull();
      }],
      ["Sign in", async (page) => {
        await page.getByRole("link", { name: "Sign in", exact: true }).click();
        await page.waitForURL((u) => u.pathname === "/login" && u.searchParams.get("from") === "/fresh");
        await expect(page.getByPlaceholder("Enter your password")).toBeVisible();
      }],
    ];
    for (const [way, leave] of ways) {
      const page = await (await browser.newContext({ viewport: PHONE, hasTouch: true, isMobile: true })).newPage();
      // The facts stay unavailable throughout.
      await answer(page, { facts });
      await page.goto("/fresh");
      await expect(nameBox(page)).toBeVisible();
      await obligation("PI-2", async () => {
        await expect(page.getByText("The facts didn't load.", { exact: true }), way).toBeVisible(SOON);
        await leave(page);
      });
      await page.context().close();
    }
  });
}

test("facts already showing stay when a refresh fails; only facts that never came are missed", async ({ context, page }) => {
  await page.clock.install();
  const { now } = await answer(page);
  await page.goto("/goat");
  await expect(leadFact(page)).toContainText(/Your Name taught his shadow/i);
  // A phone that regains its signal after a minute asks again; this time, and on the automatic second try, it fails.
  now.facts = "fail";
  let failures = 0;
  page.on("response", (r) => { if (r.url().includes("/api/facts?sort=top&limit=3") && r.status() === 500) failures += 1; });
  await page.clock.fastForward(61_000);
  await context.setOffline(true);
  await context.setOffline(false);
  await expect.poll(() => failures, { message: "the refresh, and its second try, failed" }).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(300);
  await expect(leadFact(page)).toContainText(/Your Name taught his shadow/i);
  await expect(page.getByText(/Your Name can hear sign language/)).toBeVisible();
  await expect(page.getByText("The facts didn't load.")).toHaveCount(0);
  await page.reload();
  await obligation("PI-2", () => expect(page.getByText("The facts didn't load.", { exact: true })).toBeVisible(SOON));
});

// ── PI-3 · a missing or broken picture ───────────────────────────────────────

test("a picture that is missing, cannot be looked up or will not load leaves the no-picture form, with the same #1 fact", async ({ browser, page }) => {
  for (const pictureSays of ["none", "fail"] as const) {
    const other = await (await browser.newContext({ viewport: PHONE })).newPage();
    const { asked } = await answer(other, { pictureSays });
    await other.goto("/goat");
    await expect.poll(() => asked.filter((a) => a.startsWith("/api/facts/hero-pictures")).length, { message: "the lookup, and a failed one's second try" })
      .toBeGreaterThanOrEqual(pictureSays === "fail" ? 2 : 1);
    await other.waitForTimeout(300);
    await expect(leadFact(other), pictureSays).toContainText(/Your Name taught his shadow/i);
    await expect(leadFact(other)).not.toContainText(/sign language/i);
    await expect(leadPicture(other)).toHaveCount(0);
    await expect(nameBox(other)).toBeInViewport({ ratio: 1 });
    await other.context().close();
  }
  await answer(page, { pictureIs: "broken" });
  const failed = page.waitForEvent("requestfailed", (r) => r.url().includes("acceptance-picture"));
  await page.goto("/goat");
  await failed;
  await expect(leadFact(page)).toContainText(/Your Name taught his shadow/i);
  await obligation("PI-3", async () => {
    await expect(leadPicture(page), "no broken picture on the screen").toHaveCount(0, SOON);
    await expect(leadFact(page)).toContainText(/Your Name taught his shadow/i);
    await expect(leadFact(page)).not.toContainText(/sign language/i);
    await expect(nameBox(page)).toBeInViewport({ ratio: 1 });
  });
});

// ── PI-4 · waiting on a slow connection ──────────────────────────────────────

/** Holds the Facts page's own file and the sign-in read, and records whether the welcome screen is ever drawn. */
async function slowConnection(page: Page, user: Record<string, unknown> | null) {
  const file = gate();
  const signIn = gate();
  await page.route(/\/src\/pages\/Home\.tsx/, async (route) => { await file.opened; return route.continue(); });
  await page.route("**/api/auth/user", async (route) => { await signIn.opened; return signedInAs(route, user); });
  await page.addInitScript(() => {
    const w = window as unknown as { welcomeSeen: boolean };
    w.welcomeSeen = false;
    new MutationObserver(() => { if (/just look around/i.test(document.body?.innerText ?? "")) w.welcomeSeen = true; })
      .observe(document, { childList: true, subtree: true });
  });
  return { file, signIn, welcomeSeen: () => page.evaluate(() => (window as unknown as { welcomeSeen: boolean }).welcomeSeen) };
}

async function expectLoadingScreen(page: Page): Promise<void> {
  const words = page.getByText("Loading…", { exact: true });
  await expect(words).toBeVisible(SOON);
  await expect(words, "in the first view, without scrolling").toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("img", { name: "Overhype.me" }).filter({ visible: true }).first()).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => scrollY)).toBe(0);
}

test("a slow sign-in check shows the logo and that the site is loading, and a member never sees the welcome screen", async ({ browser, page }) => {
  const member = account({ displayName: "Casey", pronouns: "they/them" });
  // Whatever is shown meanwhile, a member's slow check never shows them the welcome screen.
  const other = await (await browser.newContext({ viewport: PHONE })).newPage();
  await answer(other);
  const held = await slowConnection(other, member);
  held.file.open();
  await other.goto("/goat");
  await other.waitForTimeout(SETTLED_MS);
  held.signIn.open();
  await expect(factsPage(other)).toBeVisible();
  await expectNoAsk(other);
  expect(await held.welcomeSeen(), "the welcome screen was never drawn").toBe(false);
  await other.context().close();

  await answer(page);
  const slow = await slowConnection(page, member);
  await page.goto("/goat");
  await obligation("PI-4", async () => {
    await expectLoadingScreen(page);
    slow.signIn.open();
    slow.file.open();
    await expect(factsPage(page)).toBeVisible();
    expect(await slow.welcomeSeen(), "the welcome screen was never drawn").toBe(false);
  });
});

test("signed out on a slow connection, the welcome screen works before the Facts page's file has arrived", async ({ page }) => {
  await answer(page);
  const slow = await slowConnection(page, null);
  await page.goto("/goat");
  await obligation("PI-4", async () => {
    await expectLoadingScreen(page);
    await markDocument(page);
    slow.signIn.open();
    await expect(nameBox(page)).toBeInViewport({ ratio: 1, ...SOON });
    await nameBox(page).click();
    await page.keyboard.type("Andrew");
    await expect(leadFact(page)).toContainText(/Andrew taught his shadow/i);
    expect(await sameDocument(page), "the page did not reload").toBe(true);
    slow.file.open();
    await hypeMe(page).click();
    await expect(factsPage(page)).toBeVisible();
  });
});

// ── PI-5 · what a screen reader is told ──────────────────────────────────────

/** The picker inside `within`: exactly one choice is marked, it follows the pick, and every custom box has a name. */
async function expectPickerSpeaks(within: Locator): Promise<void> {
  const pressed = within.getByRole("button", { pressed: true });
  for (const choice of ["they/them", "she/her"]) {
    await within.getByRole("button", { name: choice, exact: true }).click();
    await expect(pressed, "one choice is marked chosen").toHaveCount(1, SOON);
    await expect(pressed).toHaveText(choice);
  }
  await within.getByRole("button", { name: "custom…", exact: true }).click();
  await expect(within.getByRole("button", { name: "custom…", exact: true, pressed: true })).toBeVisible();
  for (const name of [/^subject/i, /^object/i, /^possessive adj/i, /^possessive pro/i, /^reflexive/i]) {
    await expect(within.getByRole("textbox", { name })).toBeVisible();
  }
}

test("on the welcome screen, a screen reader is told which pronouns are chosen and what each custom box is for", async ({ page }) => {
  await answer(page);
  await page.goto("/goat");
  await expectWelcome(page);
  await obligation("PI-5", () => expectPickerSpeaks(page.locator("body")));
});

test("the same picker elsewhere, in the header's name editor, says the same", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await answer(page);
  await page.addInitScript(() => {
    localStorage.setItem("fact_db_name", "Casey");
    localStorage.setItem("fact_db_pronouns", "he/him");
    localStorage.setItem("fact_db_name_explicit", "1");
  });
  await page.goto("/goat");
  await page.getByTitle("Change name & pronouns").filter({ visible: true }).first().click();
  await expect(chip(page, "they/them")).toBeVisible();
  await obligation("PI-5", () => expectPickerSpeaks(page.locator("body")));
});

// ── PI-6 · nothing of the Facts page behind it ───────────────────────────────

/** Requests only the Facts page makes: which tab to open, the hashtags, and its own list. */
const factsPageAsks = (asked: string[]) => asked.filter((a) =>
  a.startsWith("/api/facts/opening-tab") || a.startsWith("/api/hashtags") || (/^\/api\/facts\?/.test(a) && a !== "/api/facts?sort=top&limit=3"));

test("the Facts page asks for nothing and opens no tab until the visitor leaves the welcome screen", async ({ page }) => {
  const { asked } = await answer(page);
  const signIn = gate();
  await page.route("**/api/auth/user", async (route) => { await signIn.opened; return signedInAs(route, null); });
  await page.goto("/");
  await page.waitForTimeout(2 * SETTLED_MS);
  await obligation("PI-6", async () => {
    expect(factsPageAsks(asked), "requests while the sign-in check runs").toEqual([]);
    expect(new URL(page.url()).pathname, "no tab was opened while it runs").toBe("/");
    signIn.open();
    await expectWelcome(page);
    await expectPictureDrawn(page);
    await page.waitForTimeout(SETTLED_MS);
    expect(factsPageAsks(asked), "requests behind the welcome screen").toEqual([]);
    expect(new URL(page.url()).pathname, "no tab was opened behind it").toBe("/");
    await nameBox(page).fill("Andrew");
    await hypeMe(page).click();
    await page.waitForURL((u) => u.pathname === "/goat");
    await expect(factsPage(page)).toBeVisible();
    expect(factsPageAsks(asked).length, "and now it asks").toBeGreaterThan(0);
  });
});

test("a link carrying pronouns, a filter and a fragment opens the intended list after the welcome screen", async ({ page }) => {
  const { asked } = await answer(page);
  await page.goto("/?pronouns=she%2Fher&q=shadow#from-a-friend");
  await expectWelcome(page);
  await page.waitForTimeout(SETTLED_MS);
  await obligation("PI-6", async () => {
    expect(factsPageAsks(asked)).toEqual([]);
    await nameBox(page).fill("Andrew");
    await hypeMe(page).click();
    await page.waitForURL((u) => u.pathname === "/goat");
    const at = new URL(page.url());
    expect({ search: at.search, hash: at.hash }).toEqual({ search: "?q=shadow", hash: "#from-a-friend" });
    await expect(factsPage(page)).toBeVisible();
    expect(await stored(page)).toEqual({ name: "Andrew", pronouns: "she/her" });
  });
});

// ── MNC-1 · the accepted design ──────────────────────────────────────────────

for (const [screen, viewport] of [["a phone", PHONE], ["a desktop", DESKTOP]] as const) {
  test(`on ${screen}, the accepted screen: one column, one welcome line, the #1 fact, the name, two more facts, the ways out`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await answer(page);
    await page.goto("/goat");
    await expectWelcome(page);
    await expectPictureDrawn(page);
    const line = page.getByText(LINES[0]!, { exact: true }).or(page.getByText(LINES[1]!, { exact: true }));
    const inOrder: [string, Locator][] = [
      ["the welcome line", line],
      ["the #1 fact", leadFact(page).getByRole("heading")],
      ["the name", nameBox(page)],
      ["the pronouns", chip(page, "he/him")],
      ["Hype me", hypeMe(page)],
      ["the #2 fact", page.getByText(/Your Name can hear sign language/)],
      ["the #3 fact", page.getByText(/Clocks ask Your Name what time it is/)],
      ["the count", page.getByText("and 409 more, all about you.", { exact: true })],
      ["Just look around", lookAround(page)],
      ["the legal links", page.getByRole("navigation", { name: "Legal" })],
    ];
    await expect(line).toHaveCount(1);
    let above = -1;
    for (const [what, part] of inOrder) {
      await expect(part, what).toBeVisible();
      const box = await boxOf(part, what);
      expect(box.y, `${what} comes next down the screen`).toBeGreaterThan(above);
      expect(box.x, `${what} is inside the column`).toBeGreaterThanOrEqual((viewport.width - 560) / 2);
      expect(box.x + box.width, `${what} is inside the column`).toBeLessThanOrEqual(Math.min(viewport.width, (viewport.width + 560) / 2));
      above = box.y;
    }
    await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Legal" }).getByRole("link")).toHaveCount(4);
    // Off the standard card: nothing to react to, comment on or make.
    await expect(page.getByRole("button", { name: /make a meme|overhype me|comment|share/i })).toHaveCount(0);
  });
}

test("the #1 fact's picture is whole, beside the fact when tall or square and above it when wide", async ({ browser }) => {
  for (const viewport of [PHONE, DESKTOP]) {
    for (const shape of ["portrait", "square", "landscape"] as const) {
      const page = await (await browser.newContext({ viewport })).newPage();
      await answer(page, { pictureSays: shape, pictureIs: shape });
      await page.goto("/goat");
      await expectPictureDrawn(page);
      const [w, h] = FILE[shape];
      await expect.poll(async () => {
        const b = await boxOf(leadPicture(page));
        return Math.abs(b.width / b.height - w / h) / (w / h);
      }, { message: `${shape} at ${viewport.width}: the frame is the picture's own shape` }).toBeLessThan(0.03);
      const pic = await boxOf(leadPicture(page));
      const words = await boxOf(leadFact(page).getByRole("heading"));
      if (shape === "landscape") expect(pic.y + pic.height, "above the fact").toBeLessThanOrEqual(words.y + 1);
      else expect(pic.x, "beside the fact").toBeGreaterThanOrEqual(words.x + words.width - 1);
      expect(pic.x + pic.width).toBeLessThanOrEqual(viewport.width);
      await page.context().close();
    }
  }
});

test.describe("in a browser that has never been here", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test("the analytics notice is a slim strip at the very foot, and covers none of the name form", async ({ page }) => {
    await answer(page);
    await page.goto("/goat");
    await expectPictureDrawn(page);
    const strip = page.getByRole("region", { name: "How this site measures visits" });
    await expect(strip).toBeVisible();
    const box = await boxOf(strip);
    expect(box.height).toBeLessThanOrEqual(64);
    expect(Math.abs(box.y + box.height - PHONE.height)).toBeLessThanOrEqual(1);
    for (const part of [nameBox(page), hypeMe(page)]) {
      const b = await boxOf(part);
      expect(b.y + b.height).toBeLessThanOrEqual(box.y);
    }
  });
});

// ── MNC-2 · the facts and the pronouns follow the name ───────────────────────

test("all three facts rewrite as the visitor types, and pronouns follow the name until the visitor picks", async ({ page }) => {
  await answer(page);
  await page.goto("/goat");
  await expect(leadFact(page)).toContainText(/Your Name taught his shadow to fetch/i);
  await nameBox(page).fill("Amanda");
  await expect(leadFact(page)).toContainText(/Amanda taught her shadow to fetch/i);
  await expect(page.getByText(/Amanda can hear sign language/)).toBeVisible();
  await expect(page.getByText(/Clocks ask Amanda what time it is/)).toBeVisible();
  // No clue in the name: he/him (David, 2026-12-08).
  await nameBox(page).fill("Zxqv Blorp");
  await expect(leadFact(page)).toContainText(/Zxqv Blorp taught his shadow to fetch/i);
  // A pick of their own is never overridden by more typing.
  await chip(page, "they/them").click();
  await nameBox(page).fill("Amanda");
  await expect(leadFact(page)).toContainText(/Amanda taught their shadow to fetch/i);
  await nameBox(page).fill("");
  await expect(leadFact(page)).toContainText(/Your Name taught their shadow to fetch/i);
});

// ── MNC-3 · what is kept, and where the visitor goes ─────────────────────────

/** Part-way down the welcome screen: a phone it does not fit on, since on PHONE it fits exactly and cannot be scrolled. */
async function partWayDown(page: Page): Promise<void> {
  await page.setViewportSize({ width: PHONE.width, height: 560 });
  await page.evaluate(() => scrollTo(0, 200));
  expect(await page.evaluate(() => scrollY), "the visitor has scrolled").toBeGreaterThan(100);
}

test("nothing typed is stored before Hype me, which saves it and opens the address asked for at its top", async ({ page }) => {
  await answer(page);
  await page.goto("/fresh?q=shadow#kept");
  await nameBox(page).fill("Quillon");
  await chip(page, "they/them").click();
  expect(await everythingStored(page)).not.toMatch(/Quillon|they\/them/);
  await partWayDown(page);
  await hypeMe(page).click();
  await expect(factsPage(page)).toBeVisible();
  const at = new URL(page.url());
  expect(at.pathname + at.search + at.hash).toBe("/fresh?q=shadow#kept");
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(await stored(page)).toEqual({ name: "Quillon", pronouns: "they/them" });
  await page.reload();
  await expect(factsPage(page)).toBeVisible();
  await expectNoAsk(page);
});

test("Just look around stores no name, opens the address asked for at its top, and lasts the tab", async ({ context, page }) => {
  await answer(page);
  await page.goto("/fresh?q=shadow#kept");
  await nameBox(page).fill("Quillon");
  await partWayDown(page);
  await lookAround(page).click();
  await expect(factsPage(page)).toBeVisible();
  const at = new URL(page.url());
  expect(at.pathname + at.search + at.hash).toBe("/fresh?q=shadow#kept");
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(await everythingStored(page)).not.toContain("Quillon");
  await page.reload();
  await expect(factsPage(page)).toBeVisible();
  await expectNoAsk(page);
  // A fresh tab is a fresh visit.
  const fresh = await context.newPage();
  await answer(fresh);
  await fresh.goto("/goat");
  await expectWelcome(fresh);
  // A share link's name and pronouns are taken up, and leave the address with the rest of it kept.
  const linked = await context.newPage();
  await answer(linked);
  await linked.goto("/fresh?displayName=Amanda&pronouns=they%2Fthem&q=shadow#kept");
  await expect(factsPage(linked)).toBeVisible();
  await expect.poll(() => stored(linked)).toEqual({ name: "Amanda", pronouns: "they/them" });
  const left = new URL(linked.url());
  expect(left.pathname + left.search + left.hash).toBe("/fresh?q=shadow#kept");
});

// ── MNC-4 · who sees it ──────────────────────────────────────────────────────

test("a signed-out visitor with no name meets it on the front door and the four Facts lists", async ({ page }) => {
  await answer(page);
  for (const path of ["/", "/hot", "/goat", "/fresh", "/discover"]) {
    await page.goto(path);
    await expectWelcome(page);
  }
});

test("a visitor with a name, and a member, never see it", async ({ browser }) => {
  for (const who of ["named", "member"] as const) {
    const page = await (await browser.newContext({ viewport: PHONE })).newPage();
    await answer(page);
    if (who === "member") {
      await page.route("**/api/auth/user", (route) => signedInAs(route, account({ displayName: "Casey", pronouns: "they/them" })));
    } else {
      await page.addInitScript(() => {
        localStorage.setItem("fact_db_name", "Casey");
        localStorage.setItem("fact_db_pronouns", "they/them");
      });
    }
    await page.goto("/goat");
    await expect(factsPage(page), who).toBeVisible();
    await expectNoAsk(page);
    await page.context().close();
  }
});

test("a shared fact, meme or Overhype shows first, Pricing never asks, and an ordinary page asks over itself", async ({ page }) => {
  await answer(page);
  await stubPublicFacts(page, {
    facts: FACTS.map((f) => factDetail(f)),
    memeDetails: [memeDetail({ id: 8111, factId: 8101, permalinkSlug: "acceptance-shared", factText: "Alex taught his shadow to fetch." })],
    images: ["/api/memes/acceptance-shared/image", "/api/overhypes/acceptshared/image"],
  });
  await page.route(/\/api\/overhypes\/acceptshared$/, (route) => json(route, {
    slug: "acceptshared", factId: 8101, factText: "Rex taught his shadow to fetch.", imageUrl: "/api/overhypes/acceptshared/image",
    aspectRatio: "landscape", isPublic: true, ownerName: "Pat", createdAt: "2026-12-01T00:00:00Z", isOwner: false, marked: true, id: 8121,
    reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 }, reactionTotal: 0, viewerReactions: [],
  }));
  await page.goto("/facts/8101");
  await expect(page.getByText(/Your Name taught his shadow to fetch/i).filter({ visible: true }).first()).toBeVisible();
  await expectNoAsk(page);
  for (const path of ["/m/acceptance-shared", "/o/acceptshared"]) {
    await page.goto(path);
    await expect(page.getByTestId("make-your-own").filter({ visible: true }).first(), path).toBeVisible();
    await expectNoAsk(page);
  }
  await page.goto("/pricing");
  await expect(page.getByRole("main")).toBeVisible();
  await expectNoAsk(page);
  await page.goto("/search");
  await expect(ask(page)).toBeVisible();
});

// ── MNC-5 · the same panel is the ask elsewhere ──────────────────────────────

test("on an ordinary page the ask is the same panel in a dialog; it saves, and another tab's whole answer closes it", async ({ context, page }) => {
  await answer(page);
  await page.goto("/search");
  await expect(ask(page)).toBeVisible();
  await expect(ask(page)).toContainText(/Your Name taught his shadow to fetch/i);
  await expect.poll(() => ask(page).evaluate((d) => d.contains(document.activeElement)), { message: "the dialog takes the cursor" }).toBe(true);

  const second = await context.newPage();
  await answer(second);
  await second.goto("/search");
  await nameBox(second).fill("Amanda");
  await hypeMe(second).click();
  await expect(ask(second)).toHaveCount(0);
  expect(await stored(second)).toEqual({ name: "Amanda", pronouns: "she/her" });
  await expect(ask(page), "answered in the other tab").toHaveCount(0);
});

for (const [missing, held] of [
  ["its name and pronouns", { displayName: null, pronouns: null }],
  ["only its pronouns", { displayName: "Amanda", pronouns: null }],
] as const) {
  test(`a set-up account missing ${missing} is asked once, and the answer is saved to the account`, async ({ page }) => {
    await answer(page);
    let own: { displayName: string | null; pronouns: string | null } = held;
    const sent: unknown[] = [];
    await page.route("**/api/auth/user", (route) => signedInAs(route, account(own)));
    await page.route("**/api/users/me", (route) => {
      if (route.request().method() !== "PATCH") return json(route, own);
      own = route.request().postDataJSON() as typeof own;
      sent.push(own);
      return json(route, own);
    });
    await page.goto("/search");
    await expect(ask(page)).toBeVisible();
    await expect(ask(page).getByRole("link", { name: "Sign in", exact: true })).toHaveCount(0);
    if (held.displayName) await expect(nameBox(page), "the account's own name is already there").toHaveValue(held.displayName);
    else await nameBox(page).fill("Amanda");
    await hypeMe(page).click();
    await expect(ask(page)).toHaveCount(0);
    expect(sent).toEqual([{ displayName: "Amanda", pronouns: "she/her" }]);
    await page.reload();
    await expectNoAsk(page);
  });
}

// ── MNC-6 · make buttons ─────────────────────────────────────────────────────

test("signed out with no name, every make button ends at Create account, which says why, and asks no name on the way", async ({ page }) => {
  await answer(page);
  await stubPublicFacts(page, {
    facts: [factDetail({ ...FACTS[0]!, canOverhype: true })],
    memeDetails: [memeDetail({ id: 8111, factId: 8101, permalinkSlug: "acceptance-make", factText: "Alex taught his shadow to fetch." })],
    images: ["/api/memes/acceptance-make/image"],
  });
  await page.addInitScript(() => {
    const w = window as unknown as { asked: boolean };
    w.asked = false;
    new MutationObserver(() => { if (/just look around/i.test(document.body?.innerText ?? "")) w.asked = true; }).observe(document, { childList: true, subtree: true });
  });
  const journeys: [string, (p: Page) => Locator, string, string][] = [
    ["/facts/8101", (p) => p.getByRole("button", { name: /make a meme/i }), "/facts/8101/meme", REASON_MEME],
    ["/facts/8101", (p) => p.getByRole("button", { name: /overhype me/i }), "/facts/8101/overhype", REASON_OVERHYPE],
    ["/m/acceptance-make", (p) => p.getByRole("link", { name: /make your own/i }), "/facts/8101/meme", REASON_MEME],
  ];
  for (const [from, button, to, reason] of journeys) {
    await page.goto(from);
    await button(page).filter({ visible: true }).first().click();
    await page.waitForURL((u) => u.pathname === "/signup" && (u.searchParams.get("from") ?? "").split("?")[0] === to);
    await expect(page.getByText(reason, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { asked: boolean }).asked), "no name was asked").toBe(false);
  }
});

// ── MNC-7 · a phone held sideways ────────────────────────────────────────────

test("a phone held sideways is asked to turn upright, can go on anyway, and keeps that choice for the tab", async ({ context, page }) => {
  await answer(page);
  await page.goto("/goat");
  await nameBox(page).fill("Quillon");
  await partWayDown(page);
  await page.setViewportSize({ width: PHONE.height, height: PHONE.width });
  const turnUpright = (p: Page) => p.getByText("Hold your phone vertically for the best Overhype.me viewing experience");
  const message = turnUpright(page);
  const anyway = page.getByRole("button", { name: "I'm stubborn. I want to view it horizontally!" });
  await expect(message).toBeInViewport({ ratio: 1 });
  await expect(anyway).toBeInViewport({ ratio: 1 });
  await expect(nameBox(page)).toHaveCount(0);
  // Turned back, the screen is there with what was typed.
  await page.setViewportSize(PHONE);
  await expect(nameBox(page)).toHaveValue("Quillon");
  await page.setViewportSize({ width: PHONE.height, height: PHONE.width });
  await anyway.click();
  await expect(nameBox(page)).toHaveValue("Quillon");
  await page.reload();
  await expect(nameBox(page)).toBeVisible();
  await expect(message).toHaveCount(0);
  // Only that tab's: a fresh one, held sideways, is asked again.
  const fresh = await context.newPage();
  await answer(fresh);
  await fresh.setViewportSize({ width: PHONE.height, height: PHONE.width });
  await fresh.goto("/goat");
  await expect(turnUpright(fresh)).toBeInViewport({ ratio: 1 });
  await expect(nameBox(fresh)).toHaveCount(0);
});
