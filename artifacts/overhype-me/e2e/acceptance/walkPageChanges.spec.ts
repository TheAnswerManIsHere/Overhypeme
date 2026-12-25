/**
 * Acceptance tests for four page changes from David's walk (W7, W8, W13, W25;
 * docs/plans/PLAN_WALK_PAGE_CHANGES.md, Issue #1566). LOCKED once merged: each
 * test maps to one plan item in .agents/acceptance/walk-page-changes.json.
 *
 * The dev database holds no facts and no refused photos, so what a page is
 * given comes from answers in the server's own shapes. The facts list answers
 * by the filter it is asked for, matching and non-matching facts both present,
 * so a page that filtered nothing would fail.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Locator, Page } from "@playwright/test";
import { expect as baseExpect, obligation, test } from "./fixture";
import { factDetail, factSummary, json, memeItem, stubPublicFacts } from "../helpers/apiStubs";
import { boxOf } from "../helpers/box";
import { seedIdentity } from "../helpers/identity";
import { confirmPhoto } from "../helpers/photoConfirmation";
import { FACT_ID, FACT_TEXT, stubOverhypes, upload } from "../helpers/overhypeStubs";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "../helpers/testAccounts";

// Every answer is the test's own, so what is wrong shows quickly; each test has its own page and the worker's own account.
const expect = baseExpect.configure({ timeout: 10_000 });
test.use({ actionTimeout: 10_000 });
test.describe.configure({ mode: "parallel" });

const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const COMPUTER = { width: 1440, height: 900 };

const signIn = (page: Page) => signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);

// ── The Facts page's answers ─────────────────────────────────────────

const LIST = [
  factDetail({ id: 9601, text: "{NAME} lit the sun with a match.", hashtags: ["fire", "space"] }),
  factDetail({ id: 9602, text: "{NAME} taught the sea to swim.", hashtags: ["water"] }),
  factDetail({ id: 9603, text: "{NAME} boiled the ocean for tea.", hashtags: ["fire", "water"] }),
];

/** The facts list, answered by the hashtags and words asked for, as the server matches them. */
async function serveFacts(page: Page): Promise<void> {
  await stubPublicFacts(page, { facts: LIST });
  await page.route(/\/api\/facts(\?.*)?$/, (route) => {
    const p = new URL(route.request().url()).searchParams;
    const tags = (p.get("hashtag") ?? "").split(",").filter(Boolean);
    const words = (p.get("search") ?? "").toLowerCase().replace(/^#/, "");
    const facts = LIST.filter((f) => tags.every((t) => f.hashtags.includes(t)) && (!words || f.text.toLowerCase().includes(words) || f.hashtags.some((h) => h.includes(words))));
    return json(route, { facts: facts.map((f, i) => ({ ...factSummary(f), rank: i + 1 })), total: facts.length });
  });
  await page.route(/\/api\/hashtags(\?.*)?$/, (route) => json(route, { hashtags: [{ name: "fire", factCount: 2 }, { name: "water", factCount: 2 }, { name: "space", factCount: 1 }] }));
}

const sun = (page: Page) => page.getByRole("heading", { name: /lit the sun/i });
const sea = (page: Page) => page.getByRole("heading", { name: /taught the sea/i });
const ocean = (page: Page) => page.getByRole("heading", { name: /boiled the ocean/i });

/** On a phone held sideways the list waits behind "Show them anyway". */
async function showFacts(page: Page, sideways = false): Promise<void> {
  if (sideways) await page.getByTestId("rotate-show-anyway").click();
  await expect(sun(page)).toBeVisible();
}

/** One of the screens, and how it is used: a finger's tap on a phone, a mouse's click on a computer; held sideways, a phone keeps its filter box behind a button. */
interface Screen { press: (on: Locator) => Promise<void>; filterBox: () => Promise<Locator> }

/**
 * The Facts page on a phone, that phone held sideways and a computer. A phone is a touch screen: held sideways, it is
 * asked to turn upright before it shows its list, which is what `asked` looks at.
 */
async function onEachScreen(browser: Browser, look: (page: Page, screen: Screen) => Promise<void>, asked: (page: Page) => Promise<void> = async () => {}): Promise<void> {
  for (const [device, screens] of [[{ hasTouch: true, isMobile: true }, [PHONE, SIDEWAYS]], [{}, [COMPUTER]]] as const) {
    const context = await browser.newContext({ ...device, viewport: screens[0] });
    const page = await context.newPage();
    await serveFacts(page);
    await seedIdentity(page);
    for (const size of screens) {
      const sideways = size === SIDEWAYS;
      const press = (on: Locator) => ("hasTouch" in device ? on.tap() : on.click());
      const filterBox = async () => {
        const box = page.getByPlaceholder(/filter these facts/i);
        if (sideways && !(await box.isVisible())) await press(page.getByTestId("slim-filter"));
        await expect(box).toBeVisible();
        return box;
      };
      await page.setViewportSize(size);
      await page.goto("/goat");
      if (sideways) { await expect(page.getByTestId("rotate-show-anyway")).toBeVisible(); await asked(page); }
      await showFacts(page, sideways);
      await look(page, { press, filterBox });
    }
    await context.close();
  }
}

/**
 * What offers a hashtag to pick, outside the facts' own cards: a control or link whose own name is a hashtag or "# Tags",
 * or whose address filters by hashtag; or two or more things side by side that each say only a hashtag. Words that only
 * mention hashtags, in a sentence or a text box's hint, offer nothing and are not counted.
 */
const hashtagsOffered = (page: Page) => page.evaluate(() => {
  // A hashtag already in force is shown to be cleared, not offered.
  const inForce = (new URLSearchParams(location.search).get("tags") ?? "").split(",").filter(Boolean);
  const clears = [...document.querySelectorAll("button")].filter((el) => inForce.some((tag) => el.getAttribute("aria-label") === `Clear #${tag}`));
  const outside = [...document.body.querySelectorAll<HTMLElement>("*")].filter((el) => !el.closest('[data-testid="hero-fact-card"], script, style, noscript') && !clears.some((clear) => clear.contains(el))
    // A closed drop-down's choices are drawn by the browser: they count without being seen.
    && (el.matches("option") || el.checkVisibility({ visibilityProperty: true })));
  // One of the facts' hashtags, with its # or not, or any other with it; a count may follow. A number is a rank, not a hashtag.
  const isHashtag = (name: string) => /^(#?\s*(fire|water|space)|#\s*(?=\S*\p{L})[\p{L}\d_-]+)(\s*\(?\d+\)?(\s*facts?)?)?$/iu.test(name);
  // The # may be drawn as an icon.
  const isTagsButton = (name: string) => /^(#\s*|hash)?tags$/i.test(name);
  const words = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();
  // A control's names: what it shows and what a screen reader is told may differ, and either one offers.
  const namesOf = (el: HTMLElement) => [el.textContent, ...["aria-label", "value", "title", "alt", "placeholder"].map((name) => el.getAttribute(name)), ...[...el.querySelectorAll("img, svg, [aria-label], [title]")].flatMap((inner) => ["alt", "aria-label", "title"].map((name) => inner.getAttribute(name)))].map(words).filter(Boolean);
  const CONTROL = 'a, button, summary, option, input[type="button"], input[type="submit"], input[type="checkbox"], input[type="radio"], label, ' +
    ["button", "link", "option", "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio"].map((role) => `[role="${role}"]`).join(", ");
  const found = new Set<string>();
  const report = (el: HTMLElement) => found.add(el.outerHTML.slice(0, 120));
  for (const el of outside) {
    const control = el.matches(CONTROL) || getComputedStyle(el).cursor === "pointer";
    if (control && namesOf(el).some((name) => isHashtag(name) || isTagsButton(name))) report(el);
    // A link that keeps what is already in force, such as another tab of the page, offers nothing new.
    const filters = el instanceof HTMLAnchorElement ? (new URLSearchParams(el.search).get("tags") ?? "").split(",").filter(Boolean) : [];
    if (filters.some((tag) => !inForce.includes(tag))) report(el);
  }
  // Side by side: nothing but spaces, marks and counts between one and the next.
  const alone = outside.filter((el) => !el.matches("option") && isHashtag(words(el.textContent)) && ![...el.children].some((child) => isHashtag(words(child.textContent))));
  for (const [i, el] of alone.entries()) {
    const next = alone[i + 1];
    if (!next) break;
    const between = document.createRange();
    between.setStartAfter(el);
    between.setEndBefore(next);
    if (/^[\s,.·•|/()×:;&+–—\d-]*$/.test(between.toString())) { report(el); report(next); }
  }
  return [...found];
});
/** Nothing is offered now, nor in the second after: a list may be on its way. */
async function offersNoHashtags(page: Page, when: string): Promise<void> {
  for (let look = 0; look < 10; look += 1) {
    expect(await hashtagsOffered(page), `${when}: nothing outside the cards offers a hashtag`).toEqual([]);
    await page.waitForTimeout(100);
  }
}

// ── The photos' answers ──────────────────────────────────────────────

const PERSON = { state: "checked", subject: "person" };
const UNUSABLE = { state: "checked", subject: "unusable", reason: "This photo cannot be used: no clear subject. Use a photo with one clear face or pet." };
interface Photo { name: string; width?: number; height?: number; isProfile?: boolean; check?: Record<string, unknown> }
const pathOf = (name: string) => `/objects/uploads/${name}.jpg`;

const GOOD: Photo = { name: "good" };
const EDGE: Photo = { name: "edge", width: 512, height: 900 };
const SMALL: Photo = { name: "small", width: 900, height: 511 };
const REFUSED: Photo = { name: "refused", check: UNUSABLE };
const CHECKING: Photo = { name: "checking", check: { state: "pending" } };
const FAILED: Photo = { name: "failed", check: { state: "failed" } };

/** The member's stored photos, `perPage` at a time, and each one's stored check. The list is read each time, so a test can add to it. */
async function servePhotos(page: Page, photos: Photo[], perPage = 20): Promise<void> {
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => {
    const from = Number(new URL(r.request().url()).searchParams.get("cursor") ?? 0);
    return json(r, {
      uploads: photos.slice(from, from + perPage).map((p) => ({ ...upload(pathOf(p.name)), width: p.width ?? 800, height: p.height ?? 800, isProfile: p.isProfile === true, subjectCheck: p.check ?? PERSON })),
      uploadCount: photos.length, nextCursor: from + perPage < photos.length ? String(from + perPage) : null,
    });
  });
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => {
    const asked = r.request().method() === "GET" ? new URL(r.request().url()).searchParams.get("path") : (r.request().postDataJSON() as { path: string }).path;
    return json(r, { path: asked, subjectCheck: photos.find((p) => pathOf(p.name) === asked)?.check ?? PERSON });
  });
}

const photo = (scope: Page | Locator, name: string) => scope.locator(`img[src*="/uploads/${name}.jpg"]`);

/** The Overhype page with these photos; `sent` holds each Overhype asked for, so a test can read which photo went with it. */
async function openOverhypePage(page: Page, photos: Photo[], perPage?: number): Promise<{ sent: Array<Record<string, unknown>> }> {
  await signIn(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  const { commands: sent } = await stubOverhypes(page);
  await servePhotos(page, photos, perPage);
  await page.goto(`/facts/${FACT_ID}/overhype`);
  await expect(page.getByText("Who are we Overhyping?")).toBeVisible();
  return { sent };
}

/** Presses Make it and reads which photo the page sent. */
async function makeItSends(page: Page, sent: Array<Record<string, unknown>>, name: string): Promise<void> {
  await page.getByTestId("ai-picture-confirm").click();
  await expect.poll(() => sent.at(-1)?.["uploadKey"]).toBe(pathOf(name));
}

const profileCard = (page: Page) => page.getByTestId("profile-photo-card");

async function openProfile(page: Page, photos: Photo[], perPage?: number): Promise<void> {
  await signIn(page);
  await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>' }));
  await servePhotos(page, photos, perPage);
  await page.goto("/profile");
  await expect(profileCard(page)).toBeVisible();
}

const NEEDS = /at least 512 pixels/i;

// ── W7: one meme button on a fact's page ─────────────────────────────

test("a fact's page offers Make a meme once, under the fact, and nothing after the gallery repeats it", async ({ page }) => {
  await stubPublicFacts(page, { facts: [LIST[0]!], memes: { 9601: [memeItem({ id: 96011, factId: 9601, permalinkSlug: "walk-meme" })] }, images: ["/api/memes/walk-meme/image"] });
  await seedIdentity(page);
  for (const screen of [PHONE, COMPUTER]) {
    await page.setViewportSize(screen);
    await page.goto("/facts/9601");
    await expect(page.getByRole("button", { name: /^make a meme$/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Memes from this fact" })).toBeVisible();
    await expect(page.getByText(/comments \(0\)/i)).toBeVisible();
    await obligation("PI-1", async () => {
      await expect(page.getByRole("button", { name: /make a meme/i })).toHaveCount(1);
    });
  }
});

test("the Mine tab with no memes of yours offers its own Make a meme of this", async ({ page }) => {
  await signIn(page);
  await stubPublicFacts(page, { facts: [LIST[0]!] });
  await page.goto("/facts/9601");
  await page.getByRole("button", { name: /^mine/i }).click();
  await obligation("MNC-1", async () => {
    await page.getByRole("button", { name: /make a meme of this/i }).first().click();
    await expect(page).toHaveURL(/\/facts\/9601\/meme$/);
  });
});

// ── W8: no list of hashtags on the Facts page ────────────────────────

test("the Facts page has no # Tags button and no list of hashtags, on a phone, a phone held sideways and a computer", async ({ browser }) => {
  const none = (page: Page, when: string) => obligation("PI-2", async () => {
    await expect(page.getByRole("button", { name: /# ?tags/i })).toHaveCount(0);
    // A hashtag is offered only on a fact's own card, where it is a link.
    await expect(page.getByRole("button", { name: /#(fire|water|space)/i })).toHaveCount(0);
    await offersNoHashtags(page, when);
  });
  await onEachScreen(browser, async (page, { press, filterBox }) => {
    await page.waitForLoadState("networkidle"); // a list of hashtags would be read from the server, after the facts
    await none(page, "the list");
    // Nor in the filter box's use: as it is chosen, and once it has found something.
    const box = await filterBox();
    await press(box);
    await none(page, "the filter box chosen");
    await box.fill("fi");
    await expect(sea(page)).toHaveCount(0);
    await expect(sun(page)).toHaveCount(1);
    await none(page, "the filter box used");
    await page.goto("/goat?tags=fire");
    await expect(sea(page)).toHaveCount(0);
    await expect(sun(page)).toHaveCount(1);
    // Its own "Clear #fire" button is the one button that may name a hashtag here.
    await obligation("PI-2", () => offersNoHashtags(page, "a hashtag chosen"));
  }, (page) => none(page, "the message to turn upright"));
});

test("a hashtag tapped on a card or named in a link filters the facts, shows under the filter and clears there", async ({ browser }) => {
  await onEachScreen(browser, async (page, { press, filterBox }) => {
    await expect(sea(page)).toHaveCount(1);
    /**
     * Which of a control's words a reader can see: drawn, inside whatever clips them, with nothing over them and in a
     * colour that is not their background's. Its text and its name to a screen reader are there even when hidden.
     */
    const wordsSeen = (control: Locator) => control.evaluate((el) => {
      let seen = "";
      const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const holder = node.parentElement!;
        const range = document.createRange();
        range.selectNodeContents(node);
        const { left, right, top, bottom, width, height } = range.getBoundingClientRect();
        const whole = [left + 1, (left + right) / 2, right - 1].every((x) => el.contains(document.elementFromPoint(x, (top + bottom) / 2)));
        let clipped = false;
        for (let box: Element | null = holder; box && el.contains(box); box = box.parentElement) {
          const b = box.getBoundingClientRect();
          clipped ||= getComputedStyle(box).overflowX !== "visible" && (left < b.left - 1 || right > b.right + 1);
        }
        const style = getComputedStyle(holder);
        const ink = style.webkitTextFillColor || style.color;
        const drawn = width > 4 && height > 4 && holder.checkVisibility({ opacityProperty: true, visibilityProperty: true })
          && !/, 0\)$|\/ 0\)$/.test(ink) && ink !== getComputedStyle(el).backgroundColor;
        if (whole && !clipped && drawn) seen += node.textContent;
      }
      return seen;
    });
    /** The chosen hashtag as it shows: its name, on screen, right under the filter box. */
    const shows = async (tag: string) => {
      const [box, chip] = [await filterBox(), page.getByRole("button", { name: `Clear #${tag}` })];
      await expect(chip).toHaveText(`#${tag}`);
      await expect(chip).toBeInViewport({ ratio: 1 });
      await expect.poll(() => wordsSeen(chip), `#${tag} can be read`).toBe(`#${tag}`);
      const [b, c] = [await boxOf(box), await boxOf(chip)];
      expect(c.y, `#${tag} is under the filter box`).toBeGreaterThanOrEqual(b.y + b.height - 1);
      expect(c.y - (b.y + b.height), `#${tag} is right under it`).toBeLessThan(60);
      expect(c.x, `#${tag} is in line with it`).toBeGreaterThanOrEqual(b.x - 24);
      expect(c.x + c.width).toBeLessThanOrEqual(b.x + b.width + 24);
      return chip;
    };
    await obligation("PI-3", async () => {
      await press(cardOf(page, 9601).getByRole("link", { name: "#fire" }));
      await expect(sea(page)).toHaveCount(0);
      await expect(ocean(page)).toHaveCount(1);
      await expect(sun(page)).toHaveCount(1);
      await press(await shows("fire"));
      await expect(sea(page)).toHaveCount(1);
      await expect(page.getByRole("button", { name: /^clear #/i })).toHaveCount(0);

      // Named in a link: both hashtags are in force, and clearing one keeps the other.
      await page.goto("/goat?tags=fire,water");
      await expect(ocean(page)).toHaveCount(1);
      await expect(sun(page)).toHaveCount(0);
      await expect(sea(page)).toHaveCount(0);
      await shows("fire");
      await press(await shows("water"));
      await expect(sun(page)).toHaveCount(1);
      await expect(sea(page)).toHaveCount(0);
      await press(await shows("fire"));
      await expect(sea(page)).toHaveCount(1);
    });
  });
});

test("typing a hashtag's name in the filter finds the facts with that hashtag", async ({ page }) => {
  await serveFacts(page);
  await seedIdentity(page);
  await page.setViewportSize(PHONE);
  await page.goto("/goat");
  await showFacts(page);
  await obligation("MNC-2", async () => {
    await page.getByPlaceholder(/filter these facts/i).fill("water");
    await expect(sun(page)).toHaveCount(0);
    await expect(sea(page)).toHaveCount(1); // neither its words nor the next fact's hold "water"
    await expect(ocean(page)).toHaveCount(1);
  });
});

test("the four tabs stay, and the filter survives a change of tab, Back and a reload", async ({ page }) => {
  await serveFacts(page);
  await seedIdentity(page);
  await page.goto("/goat?tags=fire,water&q=tea");
  await obligation("MNC-3", async () => {
    const tabs = page.getByTestId("fact-tabs").getByRole("link");
    await expect(tabs).toHaveCount(4);
    const holds = async (where: string) => {
      await expect.poll(() => new URL(page.url()).pathname).toBe(where);
      const p = new URL(page.url()).searchParams;
      expect([p.get("tags"), p.get("q")]).toEqual(["fire,water", "tea"]);
      await expect(ocean(page)).toHaveCount(1);
      await expect(sun(page)).toHaveCount(0);
    };
    await holds("/goat");
    await page.getByTestId("fact-tabs").getByRole("link", { name: "Freshly Minted" }).click();
    await holds("/fresh");
    await page.reload();
    await holds("/fresh");
    await page.goBack();
    await holds("/goat");
  });
});

// ── W13: only photos that can be used ────────────────────────────────

test("the Overhype page's My photos leaves out refused and small photos, for you and for someone else, and starts on one it shows", async ({ page }) => {
  await openOverhypePage(page, [{ ...SMALL, isProfile: true }, REFUSED, EDGE, GOOD]);
  await obligation("PI-4", async () => {
    for (const who of ["me", "someone"]) {
      await page.getByTestId(`ai-picture-who-${who}`).click();
      await expect(photo(page, "edge")).toBeVisible();
      await expect(photo(page, "good")).toBeVisible();
      await expect(photo(page, "small")).toHaveCount(0);
      await expect(photo(page, "refused")).toHaveCount(0);
    }
  });
});

test("the Overhype page starts on the first photo it shows, never one it leaves out", async ({ page }) => {
  const { sent } = await openOverhypePage(page, [{ ...SMALL, isProfile: true }, REFUSED, EDGE, GOOD]);
  await expect(photo(page, "edge")).toBeVisible();
  await obligation("PI-4", async () => {
    await expect(photo(page, "refused")).toHaveCount(0);
    await makeItSends(page, sent, "edge");
  });
});

test("usable photos on later pages are reached on the Overhype page, and each press for more brings one", async ({ page }) => {
  // Pages of two: none usable, one usable, none usable, one usable.
  await openOverhypePage(page, [REFUSED, SMALL, GOOD, { ...SMALL, name: "small2" }, { ...REFUSED, name: "refused2" }, { ...SMALL, name: "small3" }, EDGE], 2);
  await obligation("PI-4", async () => {
    await expect(photo(page, "good")).toBeVisible();
    await expect(photo(page, "edge")).toHaveCount(0);
    await page.getByRole("button", { name: "Show more photos" }).click();
    await expect(photo(page, "edge")).toBeVisible();
    await expect(page.getByRole("button", { name: "Show more photos" })).toHaveCount(0);
    for (const hidden of ["small", "small2", "small3", "refused", "refused2"]) await expect(photo(page, hidden)).toHaveCount(0);
  });
});

test("Profile's Pick from your uploads leaves out refused and small photos", async ({ page }) => {
  await openProfile(page, [{ name: "current", isProfile: true }, SMALL, REFUSED, EDGE, GOOD]);
  await obligation("PI-5", async () => {
    await expect(photo(profileCard(page), "edge")).toBeVisible();
    await expect(photo(profileCard(page), "good")).toBeVisible();
    await expect(photo(profileCard(page), "small")).toHaveCount(0);
    await expect(photo(profileCard(page), "refused")).toHaveCount(0);
  });
});

test("usable photos on later pages are reached in Profile's picker, and each press for more brings one", async ({ page }) => {
  await openProfile(page, [{ name: "current", isProfile: true }, REFUSED, SMALL, GOOD, { ...SMALL, name: "small2" }, { ...REFUSED, name: "refused2" }, EDGE], 2);
  await obligation("PI-5", async () => {
    await expect(photo(profileCard(page), "good")).toBeVisible();
    await expect(photo(profileCard(page), "edge")).toHaveCount(0);
    await profileCard(page).getByRole("button", { name: "More" }).click();
    await expect(photo(profileCard(page), "edge")).toBeVisible();
    for (const hidden of ["small", "small2", "refused", "refused2"]) await expect(photo(profileCard(page), hidden)).toHaveCount(0);
  });
});

test("both places say what a photo needs, once and quietly, and mark no photo as unusable", async ({ page }) => {
  const photos = [{ ...GOOD, isProfile: true }, SMALL, REFUSED, EDGE];
  await openOverhypePage(page, photos);
  await expect(photo(page, "edge")).toBeVisible();
  await obligation("PI-6", async () => {
    await expect(page.getByText(NEEDS)).toHaveCount(1);
    await expect(page.getByText(/^(too small|size unknown|can't use)$/i)).toHaveCount(0);
    await expect(page.getByRole("alert").filter({ hasText: NEEDS })).toHaveCount(0);
    await page.goto("/profile");
    await expect(photo(profileCard(page), "edge")).toBeVisible();
    await expect(profileCard(page).getByText(NEEDS)).toHaveCount(1);
    await expect(profileCard(page).getByText(/^(too small|size unknown|can't use)$/i)).toHaveCount(0);
  });
});

/** Uploads a photo the check refuses; it joins the member's stored photos, as an upload does. */
async function uploadARefusedPhoto(page: Page, photos: Photo[]): Promise<void> {
  await page.route(/\/api\/storage\/upload-meme/, (r) => {
    photos.unshift({ name: "new", check: UNUSABLE });
    return json(r, { objectPath: pathOf("new"), width: 800, height: 800, isLowRes: false, fileSizeBytes: 1 });
  });
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../capture/fixtures/framing-chart.jpg"));
  await confirmPhoto(page);
  await expect(page.getByText(/no clear subject/i).first()).toBeVisible();
}

test("a photo refused after an upload or a check says why once, then is not offered", async ({ page }) => {
  const photos: Photo[] = [GOOD, { ...FAILED }];
  await openOverhypePage(page, photos);
  await uploadARefusedPhoto(page, photos);
  const why = page.getByText(/no clear subject/i);
  await expect(why.first()).toBeVisible();
  await obligation("PI-7", async () => {
    await expect(why, "the reason is said once").toHaveCount(1);
    await page.getByRole("button", { name: "My photos" }).click();
    await expect(photo(page, "good")).toBeVisible();
    await expect(photo(page, "new")).toHaveCount(0);
    await expect(why).toHaveCount(0);

    // One whose check had failed is checked again, and refused: the reason shows, and it leaves the list.
    await photo(page, "failed").click();
    photos.find((p) => p.name === "failed")!.check = UNUSABLE;
    await page.getByTestId("ai-picture-check-again").click();
    await expect(why).toHaveCount(1);
    await expect(photo(page, "failed")).toHaveCount(0);
    await photo(page, "good").click();
    await expect(why).toHaveCount(0);
    await expect(photo(page, "failed"), "it stays out after another is chosen").toHaveCount(0);
    await expect(photo(page, "new")).toHaveCount(0);
  });
});

test("back in My photos after a refused upload, the first usable photo is chosen again", async ({ page }) => {
  const photos: Photo[] = [GOOD, EDGE];
  const { sent } = await openOverhypePage(page, photos);
  await expect(photo(page, "good")).toBeVisible();
  await uploadARefusedPhoto(page, photos);
  await obligation("PI-7", async () => {
    await page.getByRole("button", { name: "My photos" }).click();
    await expect(page.getByText(/no clear subject/i)).toHaveCount(0);
    await makeItSends(page, sent, "good");
  });
});

test("Profile's picker always shows the current picture, whatever its size or check", async ({ page }) => {
  await openProfile(page, [{ name: "current", isProfile: true, width: 200, height: 200, check: UNUSABLE }, GOOD]);
  await obligation("MNC-4", async () => {
    await expect(photo(profileCard(page).getByRole("button", { name: /current profile photo|profile/i }).or(profileCard(page).getByTitle("Current profile photo")), "current").first()).toBeVisible();
  });
});

test("a photo still being checked, or whose check failed, can be chosen, and a failed check can be asked for again", async ({ page }) => {
  await openOverhypePage(page, [GOOD, CHECKING, FAILED]);
  await obligation("MNC-5", async () => {
    await photo(page, "checking").click();
    await expect(page.getByTestId("ai-picture-photo-check")).toContainText(/checking your photo/i);
    await photo(page, "failed").click();
    await expect(page.getByTestId("ai-picture-check-again")).toBeVisible();
    await page.goto("/profile");
    await expect(photo(profileCard(page), "checking")).toBeVisible();
    await expect(photo(profileCard(page), "failed")).toBeVisible();
  });
});

test("the meme builder shows every photo, small and refused ones included, and takes any of them", async ({ page }) => {
  await signIn(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  await stubOverhypes(page);
  await servePhotos(page, [GOOD, SMALL, REFUSED]);
  await page.goto(`/facts/${FACT_ID}/meme`);
  const saved: string[] = [];
  await page.route(/\/api\/memes$/, (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    saved.push((r.request().postDataJSON() as { imageSource: { uploadKey: string } }).imageSource.uploadKey);
    return json(r, { error: "Not this time." }, 500); // the builder stays open for the next photo
  });
  await obligation("MNC-6", async () => {
    for (const name of ["refused", "small", "good"]) {
      await photo(page.getByRole("button"), name).first().click();
      await page.getByRole("button", { name: "Make my meme" }).click();
      await expect.poll(() => saved.at(-1)).toBe(pathOf(name));
    }
  });
});

// ── W25: one fact card ───────────────────────────────────────────────

const LISTED = factSummary({ id: 9651, text: "{NAME} parallel parked the moon.", hashtags: ["parking"] });
/** Enough facts that a list of cards has somewhere to scroll. */
const MORE = [1, 2, 3, 4, 5].map((i) => factSummary({ id: 9651 + i, text: `{NAME} won the staring contest with star ${i}.`, rank: 7 + i }));

/** The card's own picture, asked for with the fact's number. */
async function servePictures(page: Page): Promise<void> {
  await page.route(/\/api\/facts\/hero-pictures\?/, (route) => {
    const ids = (new URL(route.request().url()).searchParams.get("ids") ?? "").split(",").map(Number);
    return json(route, { pictures: ids.map((factId) => ({ factId, imageUrl: `/api/member-pictures/examples/${factId}/image`, source: "example", shape: "portrait", faceMask: null })) });
  });
  await page.route(/\/api\/member-pictures\/examples\/\d+\/image/, (route) => route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#3a6"/></svg>' }));
}

/** The Facts page's card for the listed fact. */
const cardOf = (page: Page, id: number) => page.locator(`[data-testid="hero-fact-card"][data-fact-id="${id}"]`);

async function isTheFactsPageCard(page: Page, id: number, words: RegExp): Promise<void> {
  const card = cardOf(page, id);
  await expect(card).toHaveCount(1);
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByRole("heading", { name: words })).toBeVisible();
  // The fact's own picture, loaded: not the placeholder a card shows while it has none.
  const picture = card.locator(`img[src*="/examples/${id}/"]`);
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(card.getByText(/^#\d+$/), "no rank number outside a ranked list").toHaveCount(0);
}

test("Liked Facts, approved submissions, search results, a creator's page and More facts you'll like show the Facts page's card, with no rank", async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page);
  await stubPublicFacts(page, { facts: [LIST[0]!], related: { 9601: [LISTED, ...MORE].map((f) => factDetail({ ...f, rank: 7 })) } });
  await servePictures(page);
  const ranked = { ...LISTED, rank: 7 };
  const listed = [ranked, ...MORE];
  await page.route(/\/api\/users\/me\/liked/, (r) => json(r, { facts: listed, nextCursor: null }));
  await page.route(/\/api\/users\/me\/submissions\/counts/, (r) => json(r, { totals: { facts: { review: 0, live: listed.length, declined: 0, gone: 0 }, comments: { review: 0, live: 0, declined: 0, gone: 0 } } }));
  await page.route(/\/api\/users\/me\/submissions(\?.*)?$/, (r) => json(r, { items: listed.map((f) => ({ kind: "fact", id: f.id, text: f.text, hashtags: f.hashtags, createdAt: "2026-10-01T00:00:00.000Z", fact: f })), nextCursor: null }));
  await page.route(/\/api\/search\?/, (r) => json(r, { groups: { facts: { items: listed, total: listed.length, next: null } } }));
  await page.route(/\/api\/creators\/parker$/, (r) => json(r, { creator: { handle: "parker", displayName: "Parker", avatarUrl: null, pronouns: null, memberSince: "2026-01-01T00:00:00.000Z", counts: { memes: 0, overhypes: 0, facts: listed.length }, reactionsReceived: 0, isYou: false } }));
  await page.route(/\/api\/creators\/parker\/facts/, (r) => json(r, { items: listed, next: null }));

  for (const screen of [PHONE, COMPUTER]) {
    await page.setViewportSize(screen);
    for (const address of ["/library?tab=liked", "/library?tab=submitted&status=live", "/search?q=moon", "/search?q=moon&type=facts", "/@parker", "/facts/9601"]) {
      await page.goto(address);
      await expect(page.getByRole("heading", { name: /parallel parked the moon/i }).first(), address).toBeVisible();
      await obligation("PI-8", async () => {
        await isTheFactsPageCard(page, 9651, /parallel parked the moon/i);
        // Mixed search results and "More facts you'll like" scroll as their page does. The four lists that hold only
        // facts move one fact at a time instead (David, 2026-12-23, Issue #2202): factListOneAtATime.spec.ts holds that.
        if (address !== "/search?q=moon" && address !== "/facts/9601") return;
        // One wheel turn inside the list moves the page by exactly that much and leaves it there: no card is snapped to.
        await cardOf(page, 9653).scrollIntoViewIfNeeded();
        await page.mouse.move(screen.width / 2, screen.height / 2);
        const from = await page.evaluate(() => window.scrollY);
        await page.mouse.wheel(0, -90);
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(from - 90);
        await page.waitForTimeout(700); // longer than the Facts page takes to settle on a card
        expect(await page.evaluate(() => window.scrollY), `${address} rests where it was left`).toBe(from - 90);
      });
    }
  }
});

test("on a phone held sideways a listed card fits between the page's fixed bars", async ({ page }) => {
  await page.setViewportSize(SIDEWAYS);
  await servePictures(page);
  await page.route(/\/api\/search\?/, (r) => json(r, { groups: { facts: { items: [LISTED, ...MORE], total: 6, next: null } } }));
  await seedIdentity(page);
  await page.goto("/search?q=moon&type=facts");
  await expect(page.getByRole("heading", { name: /parallel parked the moon/i }).first()).toBeVisible();
  await obligation("PI-8", async () => {
    const card = await cardOf(page, 9652).boundingBox();
    const room = await page.evaluate(() => {
      const shown = (el: Element | null) => !!el && getComputedStyle(el).display !== "none";
      const nav = document.querySelector("[data-bottom-nav]");
      const top = Math.max(0, ...[...document.querySelectorAll("header")].filter((h) => shown(h) && ["sticky", "fixed"].includes(getComputedStyle(h).position)).map((h) => h.getBoundingClientRect().height));
      return window.innerHeight - top - (shown(nav) ? nav!.getBoundingClientRect().height : 0);
    });
    expect(card!.height).toBeLessThanOrEqual(room);
  });
});

test("the Facts page's card keeps its rank on Hot Now and G.O.A.T, and comments open under it", async ({ page }) => {
  await serveFacts(page);
  await servePictures(page);
  await seedIdentity(page);
  await obligation("MNC-7", async () => {
    for (const tab of ["/hot", "/goat"]) {
      await page.goto(tab);
      await expect(cardOf(page, 9601).getByText("#1", { exact: true })).toBeVisible();
      await expect(cardOf(page, 9602).getByText("#2", { exact: true })).toBeAttached();
    }
    await page.goto("/fresh");
    await expect(cardOf(page, 9601)).toBeVisible();
    await page.goto("/goat");
    await cardOf(page, 9601).getByTitle("Comments").click();
    await expect(cardOf(page, 9601).getByRole("link", { name: /view all/i })).toBeVisible();
  });
});

test("search suggestions keep their compact rows and open the fact, without becoming cards", async ({ page }) => {
  await serveFacts(page);
  await page.route(/\/api\/search\?/, (r) => json(r, { groups: { facts: { items: [LISTED], total: 1, next: null } } }));
  await seedIdentity(page);
  await page.setViewportSize(COMPUTER);
  await page.goto("/search");
  await obligation("MNC-8", async () => {
    await page.getByRole("main").getByRole("combobox").fill("moon");
    const row = page.getByTestId("suggestion-facts");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(/parallel parked the moon/i);
    expect((await boxOf(row)).height).toBeLessThan(80);
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(0);
    await expect(row.getByRole("img")).toHaveCount(0);
    await row.click();
    await expect(page).toHaveURL(/\/facts\/9651$/);
  });
});

test("a fact quoted beside your own comment in Submissions stays a quotation", async ({ page }) => {
  await signIn(page);
  await servePictures(page);
  const none = { review: 0, live: 0, declined: 0, gone: 0 };
  await page.route(/\/api\/users\/me\/submissions\/counts/, (r) => json(r, { totals: { facts: none, comments: { ...none, live: 1 } } }));
  await page.route(/\/api\/users\/me\/submissions(\?.*)?$/, (r) => json(r, { items: [{ kind: "comment", id: 41, text: "Can confirm, I was the moon.", hashtags: [], createdAt: "2026-10-01T00:00:00.000Z", factId: 9651, factText: "Pat parallel parked the moon.", factLive: true, hidden: false }], nextCursor: null }));
  await page.goto("/library?tab=submitted&type=comments&status=live");
  await obligation("MNC-9", async () => {
    await expect(page.getByText("Can confirm, I was the moon.")).toBeVisible();
    await expect(page.getByText("Pat parallel parked the moon.")).toBeVisible();
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^make a meme$/i })).toHaveCount(0);
  });
});
