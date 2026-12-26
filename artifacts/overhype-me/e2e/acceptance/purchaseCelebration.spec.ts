/**
 * Going Legendary, or buying Hypium, is an event (docs/plans/PLAN_PURCHASE_CELEBRATION.md, Issue #2186).
 * LOCKED once merged: .agents/acceptance/purchase-celebration.json maps each test to a plan item.
 *
 * Real purchases on the purchase stack; `purchaseCelebrationKit.ts` says how a phone's sound, tilt and
 * frames are observed. A pending item's test fails only inside its obligation step.
 */
import { NO_STYLE, lookIs } from "./looksKit";
import { test, expect, obligation } from "./fixture";
import {
  account, BOUGHT, buy, cardForm, celebration, chargesOf, choose, choosePacks, deliver, endMembership, expire, FACT, footer, hypiumOf, leaveUnsettled,
  newBrowser, newPhoto, confirmPhoto, offerSomeoneElse, onScreen, OTHER_FACT, payAtTheBank, returnUrlOf, signInHere, SOON, sql, takeOffer, tells, useUpUploads, type Person, type Purchase,
} from "./purchaseKit";
import {
  answerTilt, apart, askedForTilt, buyer, buyFrom, celebrating, contexts, drawingLoud, drawnAt, FIVE, gone, heard, heardAfter, lean, leaveBy, listen, loud, none, noneUp, onPhone, payUntouched, picture, silent, stayed, step, upFor,
} from "./purchaseCelebrationKit";
import { boxOf } from "../helpers/box";
import type { Page } from "@playwright/test";

// The stand-in card form lends the page no touch, and the browser keeps its own rule about sound.
test.use({ launchOptions: { args: ["--autoplay-policy=document-user-activation-required"], executablePath: process.env["E2E_CHROMIUM_PATH"] || undefined } });

// Every test has accounts and checkouts of its own.
test.describe.configure({ mode: "parallel" });

test.beforeAll(() => offerSomeoneElse());
// Each person's browser goes with its test. Left open, its pages keep asking and drawing beside every test after it.
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });

const id = (page: Page, testId: string) => page.getByTestId(testId);
const at = async (page: Page, path: string): Promise<void> => { await expect.poll(() => { const u = new URL(page.url()); return u.pathname + u.search; }, SOON).toBe(path); };
const aiImagePage = `/facts/${FACT}/ai-image`;
const searched = "/search?q=forklift";
/** A pack and a month of Legendary, as sold today. */
const CENTS = [299, 499];
/** Monthly, then it ends, so the same member can go Legendary again. */
async function goLegendaryAgain(person: Person, what: Purchase = "monthly"): Promise<string> {
  await buyFrom(person.page, searched, what);
  const which = await celebrating(person.page);
  await leaveBy(person.page).click();
  await endMembership(await person.checkout());
  return which;
}
/** An Overhype about somebody else, half made. */
async function halfMadeForSam(page: Page): Promise<void> {
  await page.goto(aiImagePage);
  await id(page, "ai-picture-who-someone").click();
  await id(page, "ai-picture-someone-name").fill("Sam");
  await id(page, "ai-picture-someone-pronouns").selectOption("she/her");
  await id(page, "aspect-square").click();
}
async function stillHalfMadeForSam(page: Page): Promise<void> {
  await at(page, aiImagePage);
  await expect(id(page, "ai-picture-someone-name")).toHaveValue("Sam", SOON);
  await expect(id(page, "ai-picture-someone-pronouns")).toHaveValue("she/her");
  await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true");
}
/** These words with their own capitals: Playwright finds a plain string whatever its capitals are. */
const asWritten = (words: string | RegExp) => typeof words === "string" ? new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")) : words;
/** How many lines of the celebration say this and can be seen: text the page holds but hides, or keeps for a screen reader alone, is not said to the buyer. */
const linesSaying = (page: Page, words: string | RegExp) => celebration(page).getByText(asWritten(words))
  .evaluateAll((els) => els.filter((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getBoundingClientRect().width > 40).length);
const says = (page: Page, words: string | RegExp) => expect.poll(() => linesSaying(page, words), { message: `the celebration says ${words}, where it can be seen`, ...SOON }).toBeGreaterThan(0);
const names = (page: Page) => says(page, "Casey Tester");
/** The still's own large words, in order, those that are seen: the name may be broken over lines, and the line beneath the picture says it too. */
const largeWords = (page: Page) => celebration(page).getByText("LEGENDARY", { exact: true }).evaluate((el) => [...el.parentElement!.children]
  .filter((line) => line.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && line.getBoundingClientRect().height > 20)
  .map((line) => line.textContent!.trim()).join(" "));
async function coversTheScreen(page: Page): Promise<void> {
  const box = await boxOf(celebration(page)), view = page.viewportSize()!;
  expect(box.x <= 0 && box.y <= 0 && box.x + box.width >= view.width && box.y + box.height >= view.height, `covers the screen: ${JSON.stringify(box)}`).toBe(true);
}

// ── What it celebrates ───────────────────────────────────────────────

test("a pack bought from an Overhype about somebody else celebrates over that page, with the buyer's own name and the exact Hy", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-pack");
  await halfMadeForSam(page);
  await obligation("PI-1", async () => {
    await buyFrom(page, null, "pack");
    await celebrating(page);
    await at(page, aiImagePage);
    await coversTheScreen(page);
    await says(page, "10 Hy added");
    await names(page);
    await expect(celebration(page)).not.toContainText("Sam");
  });
});

test("several packs in one payment, and each Legendary, say exactly what was bought", async ({ browser }) => {
  test.setTimeout(150_000);
  const person = await buyer(browser, "cel-amounts");
  const { page } = person;
  await page.goto(searched);
  await footer(page);
  await choose(page, "pack");
  await cardForm(page);
  await choosePacks(await person.checkout(), 3);
  await obligation("PI-1", async () => {
    await payUntouched(page);
    await celebrating(page);
    await says(page, "30 Hy added");
    await leaveBy(page).click();
    for (const [what, hy] of [["monthly", /20 Hy every month/], ["annual", /240 Hy for the year/]] as const) {
      await buyFrom(page, searched, what);
      await celebrating(page);
      await says(page, BOUGHT[what]);
      await says(page, hy);
      // What it comes with, never that it has arrived.
      await expect(celebration(page)).not.toContainText(/added|you now have/i);
      await names(page);
      await leaveBy(page).click();
      await endMembership(await person.checkout());
    }
  });
});

test("Pricing opened on its own celebrates over Pricing for a pack and over Profile for a membership, with their own confirmations beneath it", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-alone");
  await page.goto("/pricing");
  await obligation("PI-2", async () => {
    await choose(page, "pack");
    await payUntouched(page);
    await celebrating(page);
    expect(new URL(page.url()).pathname).toBe("/pricing");
    await coversTheScreen(page);
    await says(page, "10 Hy added");
    await names(page);
    await leaveBy(page).click();
    await obligation("MNC-5", () => expect(id(page, "credit-pack-confirmed").filter({ hasText: asWritten("10 Hy added"), visible: true }), "on screen, with what was added").toHaveCount(1, SOON));
    await page.goto("/pricing");
    await choose(page, "monthly");
    await payUntouched(page);
    await celebrating(page);
    expect(new URL(page.url()).pathname).toBe("/profile");
    await coversTheScreen(page);
    await says(page, /you're legendary/i);
    await says(page, "20 Hy every month");
    await names(page);
    await leaveBy(page).click();
    await obligation("MNC-5", async () => {
      expect(new URL(page.url()).pathname).toBe("/profile");
      await expect(page.getByText(/you're now legendary! your membership is active/i)).toBeVisible(SOON);
    });
  });
});

// ── Taking turns ─────────────────────────────────────────────────────

test("any five packs' celebrations in a row are five different ones, whatever else is bought and whatever could not be shown between them", async ({ browser }) => {
  test.setTimeout(240_000);
  const person = await buyer(browser, "cel-turns");
  const { page } = person;
  await page.goto(searched);
  await obligation("PI-3", async () => {
    const seen: string[] = [], legendary: string[] = [];
    for (let i = 0; i < 7; i++) {
      await buyFrom(page, searched, "pack");
      seen.push(await celebrating(page));
      await leaveBy(page).click();
      if (i === 1 || i === 3) legendary.push(await goLegendaryAgain(person));
      if (i === 2) {
        // One whose code never arrives: told in the short message, and no turn is lost by it.
        await page.route(/\/celebration\/stage/, (r) => r.abort());
        await buyFrom(page, searched, "pack");
        await tells(page, /10 Hy added/);
        await noneUp(page);
        await page.unroute(/\/celebration\/stage/);
      }
    }
    for (let i = 0; i + 5 <= seen.length; i++) expect([...seen.slice(i, i + 5)].sort(), `five in a row from ${i}: ${seen.join(", ")}`).toEqual(FIVE);
    expect(new Set(legendary).size).toBe(2);
  });
});

test("any five Legendary celebrations in a row are five different ones, and two accounts taking turns in one browser each have turns of their own", async ({ browser }) => {
  test.setTimeout(240_000);
  const person = await buyer(browser, "cel-turns-l");
  await person.page.goto(searched);
  await obligation("PI-3", async () => {
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) seen.push(await goLegendaryAgain(person, i % 2 ? "annual" : "monthly"));
    for (let i = 0; i + 5 <= seen.length; i++) expect([...seen.slice(i, i + 5)].sort(), `five in a row from ${i}: ${seen.join(", ")}`).toEqual(FIVE);
    const packs = async (n: number) => {
      const shown: string[] = [];
      for (let i = 0; i < n; i++) { await buyFrom(person.page, searched, "pack"); shown.push(await celebrating(person.page)); await leaveBy(person.page).click(); }
      return shown;
    };
    const signInAs = async (email: string) => { await person.context.clearCookies(); await person.page.goto("/login"); await signInHere(person.page, email); };
    // The other account's one pack, of the same kind, takes none of the first's turns.
    const mine = await packs(2);
    await signInAs(account("cel-turns-2"));
    await packs(1);
    await signInAs(person.email);
    mine.push(...await packs(3));
    expect([...mine].sort(), mine.join(", ")).toEqual(FIVE);
  });
});

// ── How long ─────────────────────────────────────────────────────────

const lasted = async (page: Page, during: (since: () => number) => Promise<void> = async () => undefined): Promise<number> => {
  await celebrating(page);
  const from = Date.now() - await upFor(page), since = () => Date.now() - from;
  await during(since);
  await gone(page);
  return await stayed(page) / 1000;
};
/** A tap in the middle of it. */
const tap = (page: Page, x = 160, y = 300) => page.mouse.click(x, y);
const until = async (page: Page, since: () => number, s: number) => { await page.waitForTimeout(Math.max(0, s * 1000 - since())); };

test("untouched, a pack's ends by itself after about 5.5 seconds and Legendary's after about 12.5", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-length");
  await page.goto(searched);
  await obligation("PI-4", async () => {
    await buyFrom(page, null, "pack");
    const pack = await lasted(page);
    expect(pack).toBeGreaterThan(4.3); expect(pack).toBeLessThan(7);
    await buyFrom(page, searched, "monthly");
    const legendary = await lasted(page);
    expect(legendary).toBeGreaterThan(11); expect(legendary).toBeLessThan(14.5);
  });
});

test("an early touch never shortens it, and playing near the end holds it open for three seconds after the last touch", async ({ browser }) => {
  test.setTimeout(150_000);
  const { page } = await buyer(browser, "cel-hold");
  await page.goto(searched);
  await obligation("PI-4", async () => {
    await buyFrom(page, null, "pack");
    expect(await lasted(page, async () => { await tap(page); }), "touched at once").toBeGreaterThan(4.3);
    await buyFrom(page, searched, "pack");
    let last = 0;
    const whole = await lasted(page, async (since) => { for (const s of [4, 5.5, 7]) { await until(page, since, s); await tap(page); last = since() / 1000; } });
    expect(whole - last, "after the last touch").toBeGreaterThan(2.3);
    expect(whole - last, "after the last touch").toBeLessThan(5);
    // Tapped at Legendary's invitation, the finale's 4.3 seconds follow; left alone, 6.1 would. The page's own clock times it,
    // whatever the test's distance from it, in a window small enough to be drawn in full, invitation and all, without graphics hardware.
    await page.goto(searched);
    await footer(page);
    await choose(page, "monthly");
    await cardForm(page);
    await page.setViewportSize({ width: 200, height: 320 });
    await payUntouched(page);
    await celebrating(page);
    const fromCue = page.evaluate(() => new Promise<number>((done) => {
      let cue = 0;
      const look = () => {
        const up = document.querySelector("[data-celebration]");
        if (!cue && /now!/i.test(up?.textContent ?? "")) cue = performance.now();
        if (!up) { seen.disconnect(); done(cue ? (performance.now() - cue) / 1000 : 0); }
      };
      const seen = new MutationObserver(look);
      seen.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    }));
    await page.waitForFunction(() => /now!/i.test(document.querySelector("[data-celebration]")?.textContent ?? ""), undefined, SOON);
    await tap(page, 100, 160);
    expect(await fromCue, "from the invitation to the end").toBeGreaterThan(4);
    expect(await fromCue, "from the invitation to the end").toBeLessThan(6);
    // And in all, where untouched is about 12.5.
    const tapped = await stayed(page) / 1000;
    expect(tapped).toBeGreaterThan(9); expect(tapped).toBeLessThan(11.7);
  });
});

// ── Sound ────────────────────────────────────────────────────────────

test("it is heard from the start with no touch inside it, again after its mute is pressed twice, and silent the moment it is left", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-sound", { steady: true, soundNeedsPress: true });
  await page.goto(searched);
  await obligation("PI-5", async () => {
    await buyFrom(page, null, "monthly");
    const which = await celebrating(page);
    // Its own first sound, by the page's clock and before its second. The Sky opens on a swell, heard at 3.1 seconds; the others are heard by 2.1.
    expect(await heardAfter(page), `${which}'s opening`).toBeLessThan(which === "sky" ? 3_800 : 3_000);
    // Read once: asked again and again, this would pass as soon as the line changed for the invitation.
    expect(await celebration(page).textContent()).not.toMatch(/tap for sound/i);
    // Muted and then not, inside the one celebration: it is heard again.
    await obligation("PI-6", async () => {
      const mute = celebration(page).getByRole("button", { name: "Mute" });
      await mute.click();
      await silent(page);
      await mute.click();
      await heard(page);
    });
    await leaveBy(page).click();
    await silent(page);
  });
});

test("where the phone holds the sound, one line asks and one tap starts it", async ({ browser }) => {
  const person = await buyer(browser, "cel-held");
  await person.page.goto(searched);
  await footer(person.page);
  await choose(person.page, "monthly");
  await cardForm(person.page);
  await payAtTheBank(await person.checkout());
  const url = await returnUrlOf(await person.checkout());
  await obligation("PI-5", async () => {
    // The bank's own tab: a page nobody has touched.
    const bank = await person.tab();
    await onPhone(person, bank, { soundNeedsTouch: true });
    await bank.goto(url.pathname + url.search);
    await celebrating(bank);
    await expect.poll(() => linesSaying(bank, /tap for sound/i), { message: "one line asks, where it can be seen", ...SOON }).toBe(1);
    expect(await loud(bank)).toBe(0);
    await tap(bank);
    await heard(bank);
    // Gone at once, and not only when the line changes for the invitation.
    await expect(celebration(bank)).not.toContainText(/tap for sound/i, { timeout: 2_000 });
  });
});

test("the mute is the drawing screen's, both ways, and across a reload", async ({ browser }) => {
  const person = await buyer(browser, "cel-mute", {}, { hypium: 5 });
  const { page } = person;
  /** The drawing screen's own mute, on a real Overhype being drawn. */
  const drawingMute = id(page, "ai-picture-show-mute");
  await page.goto(searched);
  await obligation("PI-6", async () => {
    await buyFrom(page, null, "pack");
    await celebrating(page);
    await celebration(page).getByRole("button", { name: "Mute" }).click();
    await silent(page);
    await leaveBy(page).click();
    await page.reload();
    const before = await contexts(page);
    await buyFrom(page, searched, "pack");
    await celebrating(page);
    await expect(celebration(page).getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "true");
    await silent(page);
    expect(await contexts(page) - before, "muted, nothing of ours claims the phone's sound").toBe(0);
    await leaveBy(page).click();
    await drawOne(page);
    await expect(drawingMute).toHaveAttribute("aria-pressed", "true", SOON);
    await drawingMute.click();
    await buyFrom(page, searched, "pack");
    await celebrating(page);
    await expect(celebration(page).getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "false");
    await heard(page);
  });
});

/** An Overhype being drawn, by its link, which goes on being drawn until `finish`. */
async function drawOne(page: Page): Promise<{ address: string; finish: () => void }> {
  let done = false;
  const createdAt = new Date().toISOString();
  const state = () => ({
    attemptId: 9001, factId: FACT, status: done ? "done" : "drawing", reason: null, creditReturned: false, aiImageId: done ? 77 : null,
    imageUrl: done ? "/og-default.png" : null, aspectRatio: "square", caption: null, drawnAs: { name: "Casey", pronouns: "they/them" }, slug: done ? "made" : null,
    createdAt, serverNow: new Date().toISOString(), gagId: null, subject: { kind: "person", name: "Casey", pronouns: "they/them" },
    pacing: { medianMs: 60_000, p90Ms: 90_000 }, showOrdinal: 0, showSeed: 1, figure: "human",
  });
  await page.route(/\/api\/member-pictures$/, (r) => (r.request().method() === "GET" ? r.fulfill({ json: { pictures: [state()], credits: 5 } }) : r.continue()));
  await page.route(/\/api\/member-pictures\/9001$/, (r) => r.fulfill({ json: { picture: state(), credits: 5 } }));
  await page.goto(`${aiImagePage}?attempt=9001`);
  await expect(id(page, "ai-picture-drawing-progress")).toBeVisible(SOON);
  const u = new URL(page.url());
  return { address: u.pathname + u.search, finish: () => { done = true; } };
}

// ── Leaving ──────────────────────────────────────────────────────────

for (const [how, leaves] of [
  ["Close", (page: Page) => leaveBy(page).click()],
  ["Escape", (page: Page) => page.keyboard.press("Escape")],
  ["Back, once it has been touched,", async (page: Page) => { await tap(page); await page.goBack(); }],
] as const) {
  test(`${how} ends it at once with its sound, does nothing else, and the short message says what was bought`, async ({ browser }) => {
    const { page } = await buyer(browser, "cel-leave");
    await halfMadeForSam(page);
    await obligation("PI-7", async () => {
      await buyFrom(page, null, "pack");
      await celebrating(page);
      await heard(page);
      await leaves(page);
      await gone(page, 600);
      await tells(page, /10 Hy added/);
      await silent(page);
      await stillHalfMadeForSam(page);
    });
  });
}

// ── For everyone ─────────────────────────────────────────────────────

for (const [who, phone] of [["with reduced motion", { reducedMotion: true }], ["without WebGL", { noWebgl: true }]] as const) {
  test(`${who}, a still says the same, with the same sound, mute and ways to leave`, async ({ browser }) => {
    const { page } = await buyer(browser, "cel-still", phone);
    await page.goto(searched);
    const said = await listen(page);
    await obligation("PI-8", async () => {
      await buyFrom(page, null, "monthly");
      await celebrating(page);
      await expect(celebration(page).locator("canvas")).toHaveCount(0);
      for (const word of [/you're legendary/i, /casey tester/i, /20 Hy every month/i]) await says(page, word);
      await expect(celebration(page).getByText("LEGENDARY", { exact: true })).toBeVisible();
      await expect.poll(() => largeWords(page), "their whole name as large, on however many lines").toMatch(/^casey tester legendary$/i);
      const mute = celebration(page).getByRole("button", { name: "Mute" });
      await heard(page);
      await mute.click();
      await expect(mute).toHaveAttribute("aria-pressed", "true");
      await silent(page);
      await mute.click();
      await expect(mute).toHaveAttribute("aria-pressed", "false");
      expect((await said()).filter((s) => /you're legendary/i.test(s)), "a screen reader is told once").toHaveLength(1);
      await leaveBy(page).click();
      await gone(page, 600);
      await tells(page, BOUGHT.monthly);
      await buyFrom(page, searched, "pack");
      await celebrating(page);
      await expect(celebration(page).getByText("+10", { exact: true })).toBeVisible();
      await names(page);
      expect(await lasted(page), "it ends by itself too").toBeLessThan(7);
    });
  });
}

test("a device that cannot keep up is given less to draw, then the still, and it still ends on time", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-slow", { frameMs: 220 });
  await page.goto(searched);
  await obligation("PI-9", async () => {
    await buyFrom(page, null, "monthly");
    const length = await lasted(page, async (since) => {
      await expect.poll(async () => (await drawnAt(page)).at(-1), { message: "the still, within nine seconds", timeout: Math.max(1, 9_000 - since()), intervals: [150] }).toBe(0);
      // The picture going is not the still coming: its words are up within the same nine seconds.
      await expect(celebration(page).getByText("LEGENDARY", { exact: true })).toBeVisible({ timeout: Math.max(1, 9_000 - since()) });
    });
    const widths = await drawnAt(page);
    // Full, lighter, lightest, and then the still.
    const drawn = widths.slice(0, -1), said = `lighter in turn, then the still: ${widths.join(", ")}`;
    expect(drawn.length, said).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < drawn.length; i++) expect(drawn[i]!, said).toBeLessThan(drawn[i - 1]!);
    expect(Math.min(...drawn), said).toBeGreaterThan(0);
    expect(length).toBeGreaterThan(11); expect(length).toBeLessThan(14.5);
  });
});

test("a screen reader is told once what was bought, played out or left early, and focus goes to Close and back to the page", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-reader");
  await page.goto(searched);
  const said = await listen(page);
  const told = async (words: RegExp) => (await said()).filter((s) => words.test(s));
  await obligation("PI-10", async () => {
    await buyFrom(page, null, "monthly");
    await celebrating(page);
    await expect(leaveBy(page)).toBeFocused();
    await gone(page);
    const legendary = await told(/you're legendary/i);
    expect(legendary, "played out").toHaveLength(1);
    expect(legendary[0]).toMatch(/20 Hy every month/);
    const focused = () => page.evaluate(() => { const e = document.activeElement; return !!e && e !== document.body && !e.closest("dialog"); });
    await expect.poll(focused, { message: "focus is on the page again, not nowhere", ...SOON }).toBe(true);
    await footer(page);
    await buyPackHere(page);
    await celebrating(page);
    await expect.poll(async () => (await told(/10 Hy added/)).length, SOON).toBe(1);
    await leaveBy(page).click();
    await tells(page, /10 Hy added/);
    await page.waitForTimeout(1_500);
    expect(await told(/10 Hy added/), "left early").toHaveLength(1);
    expect(await focused(), "and after leaving early").toBe(true);
  });
});
/** On Pricing already, without leaving this document. */
async function buyPackHere(page: Page): Promise<void> { await choose(page, "pack"); await payUntouched(page); }

// ── The five are alive ───────────────────────────────────────────────

test("each of the five answers a touch and a lean, and a tap in the invited moment sets off the finale", async ({ browser }) => {
  test.setTimeout(420_000);
  // The same browser three times over, alike in every frame and every chance, but for what the hand does.
  const hands = {
    still: async () => undefined,
    touching: async (page: Page) => { await page.mouse.move(100, 250); await page.mouse.down(); await step(page, 2); await page.mouse.move(220, 330, { steps: 4 }); },
    leaning: async (page: Page) => { for (let i = 0; i < 6; i++) { await lean(page, 32); await step(page, 1); } },
  };
  const run = async (hand: (page: Page) => Promise<unknown>, label: string): Promise<Record<string, { calm: number[]; after: number[]; finale: boolean }>> => {
    const { page } = await buyer(browser, `cel-alive-${label}`, { stepped: true });
    const out: Record<string, { calm: number[]; after: number[]; finale: boolean }> = {};
    for (let i = 0; i < 5; i++) {
      await buyFrom(page, searched, "pack");
      const which = await celebrating(page);
      await step(page, 1); await lean(page, 0);
      await step(page, 24);
      const calm = await picture(page);
      const before = label === "still" ? 0 : 1;
      await hand(page);
      if (label === "still") await step(page, 6); else if (label === "touching") await step(page, 4);
      const after = await picture(page);
      await page.mouse.up();
      // Into the invited moment, and one tap there.
      for (let n = 0; n < 60 && !(await celebration(page).getByText(/now!/i).isVisible()); n++) await step(page, 1);
      const invited = await celebration(page).getByText(/now!/i).isVisible();
      if (label === "touching") { await tap(page, 160, 320); await step(page, 3); await page.waitForTimeout(260); await step(page, 3); }
      out[which] = { calm, after, finale: invited && !(await celebration(page).getByText(/now!/i).isVisible()) && before === 1 };
      await leaveBy(page).click();
    }
    return out;
  };
  await obligation("PI-11", async () => {
    const [still, touching, leaning] = await Promise.all([run(hands.still, "still"), run(hands.touching, "touching"), run(hands.leaning, "leaning")]);
    expect(Object.keys(still).sort()).toEqual(FIVE);
    for (const which of FIVE) {
      for (const [hand, other] of [["touch", touching[which]!], ["lean", leaning[which]!]] as const) {
        const calm = apart(still[which]!.calm, other.calm), moved = apart(still[which]!.after, other.after);
        expect(moved, `${which} answers a ${hand}: ${moved.toFixed(2)}, against ${calm.toFixed(2)} before it`).toBeGreaterThan(Math.max(0.6, calm * 2.5));
      }
      expect(touching[which]!.finale, `${which}: a tap when invited sets off the finale`).toBe(true);
    }
  });
});

/** Frames in so many seconds of the story, at the kit's 41 ms each. */
const frames = (seconds: number) => Math.round(seconds / 0.041);
/** Still playing: every frame asked for has been drawn (reading one back waits for them), and the page has had time to take it down. */
const playing = async (page: Page): Promise<void> => { await picture(page); await page.waitForTimeout(700); await expect(celebration(page)).toBeVisible(); };

// These two count frames instead of seconds, so a machine too slow to draw the full thing, which rightly gets the still, tests the same story.
test("a tap in the invited moment brings Legendary's finale, and so its end, forward", async ({ browser }) => {
  test.setTimeout(150_000);
  const { page } = await buyer(browser, "cel-finale", { stepped: true });
  await page.goto(searched);
  await obligation("PI-11", async () => {
    await buyFrom(page, null, "monthly");
    await celebrating(page);
    const invited = celebration(page).getByText(/now!/i);
    await step(page, frames(5.8));
    await expect(invited).toBeHidden();
    await step(page, frames(0.8));
    await expect(invited).toBeVisible();
    await tap(page);
    await step(page, 2);
    await expect(invited).toBeHidden();
    // The finale is 4.3 seconds long. Untouched, it would only begin in another second and a half.
    await step(page, frames(3.8));
    await playing(page);
    await step(page, frames(0.8));
    await gone(page);
  });
});

test("Legendary asks about motion on the first touch and stops its story while the phone asks; a pack never asks", async ({ browser }) => {
  // Some 640 frames, each drawn on the CPU: past two and a half minutes on a slow runner (Issue #2355). The story is counted in frames here, never in seconds.
  test.setTimeout(300_000);
  const { page } = await buyer(browser, "cel-motion", { tiltPrompt: true, stepped: true });
  await page.goto(searched);
  await obligation("PI-11", async () => {
    await buyFrom(page, null, "pack");
    await celebrating(page);
    await step(page, 3); await tap(page); await step(page, 3);
    expect(await askedForTilt(page)).toBe(0);
    // The same page buys again, so whatever the pack left behind is still there. The step after Close lets the page draw by itself again.
    await leaveBy(page).click();
    await step(page, 1);
    await buyFrom(page, null, "monthly");
    await celebrating(page);
    await step(page, 3);
    await says(page, /motion/i);
    await tap(page); await step(page, 2);
    expect(await askedForTilt(page)).toBeGreaterThan(0);
    // The question stays up for longer than the whole story, and none of it is missed behind it.
    const invited = celebration(page).getByText(/now!/i);
    await step(page, frames(13));
    await expect(invited).toBeHidden();
    await playing(page);
    await answerTilt(page);
    await step(page, frames(5.5));
    await expect(invited).toBeHidden();
    await step(page, frames(1.2));
    await expect(invited).toBeVisible();
    // And it plays out from there: untouched, to about 12.4 seconds of its own time.
    await step(page, frames(5));
    await playing(page);
    await step(page, frames(1.2));
    await gone(page);
  });
});

// ── Must not change ──────────────────────────────────────────────────

test("the return is W17's in full, after it ends and when the page is reloaded during it", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-return");
  await halfMadeForSam(page);
  const offer = id(page, "watermark-upgrade");
  await offer.scrollIntoViewIfNeeded();
  await offer.click();
  await takeOffer(page);
  await obligation("MNC-1", async () => {
    await buy(page, "monthly");
    await celebrating(page);
    const kept = id(page, "watermark-checkbox"), where = async () => (await boxOf(kept)).y;
    await onScreen(kept);
    await page.waitForTimeout(500);
    const brought = await where();
    // Both ways, unevenly: the control is near the foot of the page, which a turn down alone could not move.
    await page.mouse.move(160, 300); await page.mouse.wheel(0, 900); await page.mouse.wheel(0, -600); await tap(page);
    await gone(page);
    await stillHalfMadeForSam(page);
    expect(Math.abs(await where() - brought), "the page beneath was not moved").toBeLessThan(5);
    await onScreen(kept);
    await lookIs(page, NO_STYLE, "nothing chosen for them");
    await buyFrom(page, null, "pack");
    await celebrating(page);
    await page.reload();
    await stillHalfMadeForSam(page);
    await none(page);
  });
});

test("it plays once: not on reload, Back or Forward, not when an old checkout is opened again after a newer purchase", async ({ browser }) => {
  test.setTimeout(150_000);
  const person = await buyer(browser, "cel-once");
  const { page } = person;
  await page.goto(searched);
  await footer(page);
  await choose(page, "pack");
  await cardForm(page);
  const checkout = page.url();
  await obligation("MNC-2", async () => {
    await payUntouched(page);
    await celebrating(page);
    await tap(page);
    await leaveBy(page).click();
    await page.reload(); await none(page);
    // One Back leaves the page: the celebration's own step went with it.
    await page.goBack(); await expect.poll(() => new URL(page.url()).pathname, SOON).toBe("/pricing"); await none(page, 1_000);
    await page.goForward(); await none(page, 1_000);
    await buyFrom(page, `/facts/${OTHER_FACT}`, "pack");
    await celebrating(page);
    await leaveBy(page).click();
    await page.goto(checkout);
    await page.waitForURL((u) => u.pathname !== "/checkout");
    await none(page);
    expect(hypiumOf(person.email)).toBe(20);
  });
});

test("a checkout answer that arrives after its purchase was celebrated cannot bring the celebration back", async ({ browser }) => {
  const person = await buyer(browser, "cel-late");
  const { page } = person;
  await page.goto(searched);
  await footer(page);
  await choose(page, "pack");
  await cardForm(page);
  const checkout = page.url();
  const other = await person.tab();
  await onPhone(person, other);
  let letGo = () => {};
  const asked = new Promise<void>((seen) => { void other.route(/\/api\/stripe\/credit-pack\/checkout$/, async (r) => { const answer = await r.fetch(); seen(); await new Promise<void>((go) => { letGo = go; }); await r.fulfill({ response: answer }); }); });
  await other.goto(checkout);
  await asked;
  await obligation("MNC-2", async () => {
    await page.bringToFront();
    await payUntouched(page);
    await celebrating(page);
    await leaveBy(page).click();
    letGo();
    await cardForm(other);
    await other.reload();
    await other.waitForURL((u) => u.pathname !== "/checkout");
    await none(other);
  });
});

test("two tabs that verify one purchase together play one celebration", async ({ browser }) => {
  const person = await buyer(browser, "cel-two");
  const { page } = person;
  await page.goto(searched);
  await footer(page);
  await choose(page, "pack");
  await cardForm(page);
  await payAtTheBank(await person.checkout());
  const url = await returnUrlOf(await person.checkout());
  await obligation("MNC-2", async () => {
    const tabs = [await person.tab(), await person.tab()];
    for (const t of tabs) await onPhone(person, t);
    await Promise.all(tabs.map((t) => t.goto(url.pathname + url.search)));
    await expect.poll(async () => (await Promise.all(tabs.map((t) => celebration(t).count()))).reduce((a, b) => a + b, 0), SOON).toBe(1);
    await page.waitForTimeout(2_000);
    expect((await Promise.all(tabs.map((t) => celebration(t).count()))).reduce((a, b) => a + b, 0)).toBe(1);
  });
});

test("a purchase this browser did not start, or cannot remember, gets the short message and no celebration, while one it did gets both", async ({ browser }) => {
  const person = await buyer(browser, "cel-elsewhere");
  const { page } = person;
  await page.goto(searched);
  await footer(page);
  await choose(page, "pack");
  await cardForm(page);
  const checkout = page.url();
  // The same open checkout, resumed and paid in another browser.
  const elsewhere = await newBrowser(browser, person.email);
  await elsewhere.page.goto("/login");
  await signInHere(elsewhere.page, person.email);
  await onPhone(elsewhere, elsewhere.page);
  await elsewhere.page.goto(checkout);
  await cardForm(elsewhere.page);
  await obligation("MNC-2", async () => {
    await payUntouched(elsewhere.page);
    await tells(elsewhere.page, /10 Hy added/);
    await none(elsewhere.page);
    await buyFrom(page, searched, "pack");
    await celebrating(page);
    await leaveBy(page).click();
    // A browser that keeps nothing.
    await page.addInitScript(() => { Object.defineProperty(window, "indexedDB", { get() { throw new DOMException("refused", "SecurityError"); } }); });
    await buyFrom(page, searched, "pack");
    await tells(page, /10 Hy added/);
    await none(page);
  });
});

test("nothing celebrates a payment that is abandoned, expired or not yet settled, and exactly one does once it is", async ({ browser }) => {
  test.setTimeout(150_000);
  const person = await buyer(browser, "cel-unpaid");
  const { page } = person;
  await page.goto(searched);
  await obligation("MNC-3", async () => {
    await footer(page); await choose(page, "pack"); await cardForm(page);
    await page.goto(searched); await none(page, 1_500);
    await footer(page); await choose(page, "pack"); await cardForm(page);
    await expire(await person.checkout());
    await page.reload();
    await expect(id(page, "checkout-start-again")).toBeVisible(SOON);
    await noneUp(page);
    // Paid, but the confirmation itself is kept waiting.
    let letGo = () => {};
    await page.route(/\/api\/stripe\/checkout\/confirm$/, async (r) => { await new Promise<void>((go) => { letGo = go; }); await r.continue(); });
    await buyFrom(page, searched, "pack");
    await none(page, 3_000);
    letGo();
    await celebrating(page);
    await leaveBy(page).click();
    await page.unroute(/\/api\/stripe\/checkout\/confirm$/);
    // Submitted, and the bank has not settled it.
    await buyUnsettled(person);
    await none(page, 4_000);
  });
});

test("a membership that is over before the buyer is back celebrates nothing, though the account is Legendary another way", async ({ browser }) => {
  const person = await buyer(browser, "cel-otherwise");
  const { page } = person;
  await page.goto(searched);
  await obligation("MNC-3", async () => {
    await goLegendaryAgain(person);
    await page.goto(searched); await footer(page); await choose(page, "monthly"); await cardForm(page);
    await payAtTheBank(await person.checkout());
    await endMembership(await person.checkout());
    sql(`INSERT INTO membership_entitlements (user_id, source_type, lifecycle_status, granted_by_admin_label, grant_reason, source_state_as_of)
           SELECT id, 'admin_grant', 'active', 'acceptance', 'acceptance', 1 FROM users WHERE email = :'email';
         UPDATE users SET membership_tier = 'legendary', legendary_since = now() WHERE email = :'email';`, { email: person.email });
    await page.reload();
    await at(page, searched);
    await none(page, 4_000);
  });
});

async function buyUnsettled(person: Person): Promise<void> {
  await person.page.goto(searched); await footer(person.page); await choose(person.page, "pack"); await cardForm(person.page);
  await leaveUnsettled(await person.checkout());
  await person.page.reload();
}

test("when its code cannot be fetched the short message says it, the page is usable at once, and it does not come later", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-nocode");
  await page.goto(searched);
  await obligation("MNC-4", async () => {
    await buyFrom(page, null, "pack");
    await celebrating(page);
    await leaveBy(page).click();
    await page.route(/\/celebration\/stage/, (r) => r.abort());
    await buyFrom(page, searched, "pack");
    await tells(page, /10 Hy added/);
    await footer(page);
    await page.unroute(/\/celebration\/stage/);
    await page.reload();
    await none(page);
  });
});

test("Profile's typed edits are neither asked about nor lost by leaving the celebration, and still guard the page after it", async ({ browser }) => {
  const { page } = await buyer(browser, "cel-guard");
  await page.goto("/profile");
  await page.locator("#profile-first-name").fill("Cassandra");
  const asks = page.getByRole("button", { name: "Keep editing" });
  await obligation("MNC-6", async () => {
    await buyFrom(page, null, "pack");
    await celebrating(page);
    await page.keyboard.press("Escape");
    await gone(page, 600);
    await expect(asks).toHaveCount(0);
    await expect(page.locator("#profile-first-name")).toHaveValue("Cassandra", SOON);
    await buyFrom(page, null, "pack");
    await celebrating(page);
    await tap(page);
    await page.goBack();
    await gone(page, 600);
    await expect(asks).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/profile");
    await expect(page.locator("#profile-first-name")).toHaveValue("Cassandra");
    // Back before any touch: some browsers let it leave the page (Q9), and then Profile asks as it always does.
    await buyFrom(page, null, "pack");
    await celebrating(page);
    // Once the typing is on the page beneath: before that there is nothing on it to ask about, and the draft is still kept.
    await expect(page.locator("#profile-first-name")).toHaveValue("Cassandra", SOON);
    await expect(celebration(page)).toBeVisible();
    await page.evaluate(() => { history.back(); });
    // At once: a question asked behind it could be neither read nor answered.
    await gone(page, 1_500);
    await asks.click();
    expect(new URL(page.url()).pathname).toBe("/profile");
    await expect(page.locator("#profile-first-name")).toHaveValue("Cassandra");
    // The guard itself is as it was: a Back that would leave the page still asks.
    await page.evaluate(() => { history.back(); });
    await expect(asks).toBeVisible();
  });
});

test("it is never shown to another account that signs in before it could play", async ({ browser }) => {
  const person = await buyer(browser, "cel-account");
  const { page } = person;
  const other = account("cel-account-2");
  await page.goto(searched);
  await obligation("MNC-7", async () => {
    await buyFrom(page, null, "pack");
    await celebrating(page);
    await leaveBy(page).click();
    // The account cannot be read again, so the return is a full page load; meanwhile someone else signs in.
    await footer(page); await choose(page, "pack"); await cardForm(page);
    let fail = true;
    await page.route(/\/api\/auth\/user/, (r) => (fail ? r.abort() : r.continue()));
    await person.context.clearCookies({ name: "none" });
    const swap = page.waitForEvent("framenavigated");
    await page.route(/\/search\?q=forklift$/, async (r) => {
      if (r.request().resourceType() !== "document") return r.continue();
      const fresh = await newBrowser(browser, other);
      await fresh.page.goto("/login"); await signInHere(fresh.page, other);
      await person.context.clearCookies();
      await person.context.addCookies(await fresh.context.cookies());
      fail = false;
      return r.continue();
    });
    await payUntouched(page);
    await swap;
    await at(page, searched);
    await none(page, 4_000);
    // Looked at once: the message goes by itself after eight seconds.
    expect(await page.getByText(/10 Hy added/).count(), "nothing said to them").toBe(0);
  });
});

test("the photo crop W17 reopens is there, framed and usable, after the celebration, and Escape does not close it", async ({ browser }) => {
  const person = await buyer(browser, "cel-crop");
  const { page } = person;
  useUpUploads(person.email);
  await page.goto("/profile");
  await page.locator('input[type="file"]').first().setInputFiles(newPhoto());
  // Framed their own way, not as it opens.
  const framing = () => id(page, "photo-crop-preview").evaluate((el) => {
    const small = document.createElement("canvas"), g = small.getContext("2d")!;
    small.width = small.height = 24;
    g.drawImage(el as HTMLCanvasElement, 0, 0, 24, 24);
    return [...g.getImageData(0, 0, 24, 24).data];
  });
  await expect.poll(async () => (await framing()).some((v) => v > 0)).toBe(true);
  const opened = await framing();
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(300);
  const framed = await framing();
  expect(apart(opened, framed), "zooming changed the framing").toBeGreaterThan(3);
  await id(page, "photo-crop-confirm").click();
  await confirmPhoto(page);
  await id(page, "limit-offer-cta").click();
  await takeOffer(page);
  const crop = id(page, "profile-photo-crop-dialog");
  await obligation("MNC-8", async () => {
    await choose(page, "monthly");
    await payUntouched(page);
    await celebrating(page);
    await page.waitForTimeout(1_500);
    await expect(leaveBy(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await gone(page, 600);
    await expect(crop).toBeVisible(SOON);
    await expect.poll(async () => apart(await framing(), framed), { message: "framed as they left it", ...SOON }).toBeLessThan(1);
    await id(page, "photo-crop-confirm").click();
    await confirmPhoto(page);
    await expect(crop).toHaveCount(0, SOON);
  });
});

test("one charge and one grant for each purchase, and a membership's late Hypium is on its way until it comes, with a celebration playing", async ({ browser }) => {
  const person = await buyer(browser, "cel-money");
  const { page } = person;
  await page.goto(aiImagePage);
  const onItsWay = page.getByText(/your hypium is on its way/i);
  await obligation("MNC-9", async () => {
    person.tellServerAtOnce = false;
    await buyFrom(page, null, "monthly");
    await celebrating(page);
    expect(hypiumOf(person.email), "nothing granted before its invoice").toBe(0);
    await leaveBy(page).click();
    await expect(onItsWay.first()).toBeVisible(SOON);
    await deliver(await person.checkout());
    await expect(onItsWay).toHaveCount(0, { timeout: 30_000 });
    expect(hypiumOf(person.email)).toBe(20);
    person.tellServerAtOnce = true;
    await buyFrom(page, null, "pack");
    await celebrating(page);
    expect(hypiumOf(person.email)).toBe(30);
    expect(person.sessions).toHaveLength(2);
    expect((await chargesOf(await person.checkout())).sort((a, b) => a - b), "Stripe charged for the month and the pack, once each").toEqual(CENTS);
  });
});

test("a picture still being drawn beneath it is silent, keeps its progress and a change of mute, and moves on only after it has gone", async ({ browser }) => {
  test.setTimeout(150_000);
  const { page } = await buyer(browser, "cel-drawing", {}, { hypium: 5 });
  const drawing = await drawOne(page);
  const progress = id(page, "ai-picture-drawing-progress"), goOn = id(page, "ai-picture-continue"), drawingMute = id(page, "ai-picture-show-mute");
  const bar = () => id(page, "ai-picture-bar").evaluate((el) => parseFloat((el as HTMLElement).style.width));
  // Its music really is playing, and really is heard by this test, before anything is bought.
  await page.locator("canvas").first().click();
  await expect.poll(() => drawingLoud(page), { message: "the drawing screen's own music", ...SOON }).toBeGreaterThan(0.001);
  const drawnSoFar = await bar();
  await obligation("MNC-10", async () => {
    await buyFrom(page, null, "monthly");
    await celebrating(page);
    // What was heard before it began leaves the listener's memory first.
    await page.waitForTimeout(900);
    for (let i = 0; i < 12; i++) {
      expect(await drawingLoud(page), `silent beneath the celebration, listen ${i}`).toBeLessThan(0.0003);
      await page.waitForTimeout(250);
    }
    expect(await bar(), "it went on being drawn").toBeGreaterThan(drawnSoFar);
    await celebration(page).getByRole("button", { name: "Mute" }).click();
    drawing.finish();
    // Held open well past the moment the drawing screen would have moved on.
    await page.mouse.move(160, 300); await page.mouse.down();
    await page.waitForTimeout(16_000);
    await at(page, drawing.address);
    await expect(progress).toBeVisible();
    await page.mouse.up();
    await gone(page);
    await expect(drawingMute).toHaveAttribute("aria-pressed", "true");
    await expect(id(page, "ai-picture-stage-done")).toHaveAttribute("aria-current", "step");
    await expect(goOn).toContainText(/Continue \((10|9|8)\)/, SOON);
  });
});
