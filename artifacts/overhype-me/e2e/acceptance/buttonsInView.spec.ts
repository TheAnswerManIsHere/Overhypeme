/**
 * Acceptance tests for "The main buttons are on screen when a page opens"
 * (docs/plans/PLAN_BUTTONS_IN_VIEW.md, Issue #2286). LOCKED once merged: each
 * test maps to one plan item in .agents/acceptance/buttons-in-view.json.
 *
 * They run against the production-mode stack (the `acceptance-auth` job), so
 * who is offered what is the server's own answer. How Safari's own bars move
 * is not theirs to show: that is David's check, on his phone.
 */
import type { Locator, Page } from "@playwright/test";
import { obligation, test } from "./fixture";
import { boxOf } from "../helpers/box";
import { json } from "../helpers/apiStubs";
import { ANALYTICS_NOTICE_STORAGE } from "../helpers/dismissedNotices";
import { startSentryFeedback, tappableAcross } from "../helpers/sentryFeedback";
import { fact, item, KINDS, sql } from "./sharingKit";
import { makeAccount } from "./walkRemovalsKit";
import {
  EVERY_SHAPE, LARGER, LONG_FACT, LONG_NAME, PHONES, SCREENS, at, expect, factSaying, footOf, hasTabBar, hiddenBy, inViewOnOpening, isWhole,
  longerThanTheScreen, mainButtons, moreBelow, offers, OFFERS, builtOnAnAiImage, opens, picture, reachRelated, relatedFacts, saysThereIsMore, scrollTo, signs, sitOnTheTabBar, withdrawFact,
} from "./buttonsInViewKit";

// Accounts, facts and items of each test's own, so the tests may run side by side.
test.describe.configure({ mode: "parallel" });
test.beforeEach(() => { test.setTimeout(480_000); });

const signUp = /\/(sign-?up|register|create-account)\b/;
const done = (page: Page) => page.context().close();

/** The page offers these, and every main button it has is fully on screen as it opens. */
async function allInView(page: Page, expected: RegExp[], what: string): Promise<Locator> {
  const buttons = await offers(page, expected, what);
  for (const b of await buttons.all()) await inViewOnOpening(page, b, `${what}: ${(await b.innerText()).replace(/\s+/g, " ")}`);
  return buttons;
}

/** Whole on screen, nothing over it, the sign that there is more included, and every part of it takes a tap. */
async function usable(page: Page, control: Locator, what: string): Promise<void> {
  await expect.poll(() => hiddenBy(page, control), { message: `${what} is clear` }).toBe("");
  expect(await tappableAcross(page, control), `${what} can be pressed`).toBe(true);
}
/** Whether two things on screen touch. */
async function meets(one: Locator, other: Locator): Promise<boolean> {
  const [a, b] = [await boxOf(one), await boxOf(other)];
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// ── PI-1 to PI-4: where the main buttons are ─────────────────────────

test("on a phone, a meme's and an Overhype's page open with their main buttons side by side above the tab bar, whatever the picture's shape", async ({ browser }) => {
  const items = KINDS.map((k) => item(k));
  await obligation("PI-1", async () => {
    for (const screen of PHONES) for (const shape of EVERY_SHAPE) {
      const page = await at(browser, screen, { shape });
      for (const i of items) {
        const what = `${i.kind}, ${shape}, ${screen}`;
        await opens(page, i.link);
        expect(await hasTabBar(page), "a phone has the tab bar").toBe(true);
        await sitOnTheTabBar(page, await allInView(page, OFFERS.visitor, what), what);
      }
      await done(page);
    }
  });
});

test("the same for whoever is looking: another member, and its maker with it public or private; with nothing to offer there is no bar", async ({ browser }) => {
  const owner = makeAccount(sql, "legendary");
  const other = makeAccount(sql, "free");
  const items = KINDS.flatMap((k) => [item(k, { owner }), item(k, { owner, isPublic: false })]);
  const withdrawn = item("ai_image", { owner });
  withdrawFact(withdrawn);
  const noFact = item("overhype", { owner });
  withdrawFact(noFact);
  const alone = [["an Overhype built on an AI Image", builtOnAnAiImage(item("overhype", { owner }))], ["an Overhype whose fact is gone", noFact]] as const;
  await obligation("PI-1", async () => {
    for (const screen of ["phone", "small"] as const) {
      const [mine, theirs] = [await at(browser, screen, { as: owner }), await at(browser, screen, { as: other })];
      for (const [n, i] of items.entries()) {
        const isPublic = n % 2 === 0;
        for (const [page, who] of [[mine, "its maker"], [theirs, "another member"]] as const) {
          if (!isPublic && page === theirs) continue;
          const what = `${isPublic ? "public" : "private"} ${i.kind}, ${who}, ${screen}`;
          await opens(page, i.link);
          await sitOnTheTabBar(page, await allInView(page, page === mine ? OFFERS.maker[i.kind][isPublic ? "public" : "private"] : OFFERS.visitor, what), what);
        }
      }
      for (const [which, i] of alone) {
        const what = `${which}, its maker, ${screen}`;
        await opens(mine, i.link);
        await sitOnTheTabBar(mine, await allInView(mine, OFFERS.maker.overhype.public, what), what);
      }
      await opens(mine, withdrawn.link);
      await expect(mainButtons(mine), "nothing to share or make").toHaveCount(0);
      const foot = await footOf(mine);
      expect(await mine.evaluate((y) => {
        for (let n = document.elementFromPoint(innerWidth / 2, y - 12); n && n !== document.body; n = n.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(n).position)) return n.outerHTML.slice(0, 120);
        return "";
      }, foot), "and no empty bar over the tab bar").toBe("");
      await done(mine);
      await done(theirs);
    }
  });
});

test("on a phone, a fact's page opens with its main buttons above the tab bar, whatever the picture's shape and however long the fact", async ({ browser }) => {
  const facts = [["a short fact", fact()], ["a long fact", factSaying(LONG_FACT)]] as const;
  const member = makeAccount(sql, "free");
  await obligation("PI-2", async () => {
    for (const screen of PHONES) for (const shape of EVERY_SHAPE) {
      const page = await at(browser, screen, { shape, name: LONG_NAME, ...(shape === "square" ? { as: member } : {}) });
      for (const [which, id] of facts) {
        const what = `${which}, ${shape}, ${screen}`;
        await opens(page, `/facts/${id}`);
        await sitOnTheTabBar(page, await allInView(page, OFFERS.fact, what), what);
      }
      await done(page);
    }
  });
});

test("on every device the main buttons stay on screen and work however far the page is scrolled, and each is there once", async ({ browser }) => {
  const items = KINDS.map((k) => item(k));
  const id = fact();
  const related = [fact(), fact()];
  // What a press leads to: Create account on its way to this very fact, or the Share window.
  const makes = (page: Page, factId: string, what: string) => expect(page, `${what}: it makes one of this fact`).toHaveURL((u) => signUp.test(u.pathname) && decodeURIComponent(decodeURIComponent(u.href)).includes(`/facts/${factId}/`));
  await obligation("PI-3", async () => {
    for (const screen of [...PHONES, ...LARGER]) {
      const page = await at(browser, screen);
      await relatedFacts(page, related);
      for (const [link, factId] of [...items.map((i) => [i.link, i.factId] as const), [`/facts/${id}`, id] as const]) {
        const what = `${link.split("/")[1]}, ${screen}`;
        const onFact = link.startsWith("/facts");
        const expected = onFact ? OFFERS.fact : OFFERS.visitor;
        await opens(page, link);
        if (onFact) { await reachRelated(page); await scrollTo(page, 0); }
        const buttons = await allInView(page, expected, what);
        const names = await buttons.allInnerTexts();
        const across = await boxOf(buttons.first());
        for (const share of [0.5, 1]) {
          await scrollTo(page, share);
          const where = `${what}, scrolled ${share * 100}%`;
          await expect.poll(() => buttons.allInnerTexts(), { message: `${where}: the same buttons` }).toEqual(names);
          for (const b of await buttons.all()) await expect.poll(() => hiddenBy(page, b), { message: `${where}: ${await b.innerText()}` }).toBe("");
          if (await hasTabBar(page)) await sitOnTheTabBar(page, buttons, what);
          else {
            const b = await boxOf(buttons.first());
            if (onFact) expect((await footOf(page)) - (b.y + b.height), `${what}: along the foot of the window`).toBeLessThan(40);
            else {
              expect(Math.abs(b.x - across.x), `${what}: still in its column`).toBeLessThan(2);
              const p = await boxOf(picture(page));
              expect(b.x, `${what}: beside the picture`).toBeGreaterThanOrEqual(p.x + p.width);
            }
          }
          // Each works where the page has been scrolled to: Share part way down, the making button at the end, past a fact's related facts.
          if (!onFact && share === 0.5) {
            await buttons.filter({ hasText: /^\s*share\s*$/i }).click();
            await expect(page.getByRole("dialog"), `${where}: Share opens`).toBeVisible();
            await page.keyboard.press("Escape");
            await expect(page.getByRole("dialog")).toHaveCount(0);
          } else if (share === 1 || screen === "phone" || screen === "laptop") {
            await buttons.filter({ hasText: onFact ? /overhype me/i : /make your own/i }).click();
            await makes(page, factId, where);
            if (share < 1) { await page.goBack(); await expect(picture(page)).toBeVisible(); }
          }
        }
      }
      await done(page);
    }
  });
});

test("on a phone held upright, a meme's or an Overhype's whole picture is on screen above the buttons when the page opens", async ({ browser }) => {
  const items = KINDS.map((k) => item(k));
  await obligation("PI-4", async () => {
    for (const screen of ["phone", "small"] as const) for (const shape of EVERY_SHAPE) {
      const page = await at(browser, screen, { shape });
      for (const i of items) {
        const what = `${i.kind}, ${shape}, ${screen}`;
        await opens(page, i.link);
        const buttons = await allInView(page, OFFERS.visitor, what);
        const [p, b] = [await boxOf(picture(page)), await boxOf(buttons.first())];
        const header = await page.evaluate(() => Math.max(0, ...[...document.querySelectorAll("[data-sticky-nav], header")].map((h) => h.getBoundingClientRect()).filter((r) => r.top <= 1).map((r) => r.bottom)));
        expect(p.y, `${what}: below the site's header`).toBeGreaterThanOrEqual(header - 1);
        expect(p.y + p.height, `${what}: above the buttons`).toBeLessThanOrEqual(b.y);
        expect(p.x, `${what}: not off the side`).toBeGreaterThanOrEqual(0);
        expect(p.x + p.width, `${what}: not off the side`).toBeLessThanOrEqual(SCREENS[screen].width);
        expect(Math.max(p.width, p.height), `${what}: still worth seeing`).toBeGreaterThan(SCREENS[screen].width * 0.6);
        await isWhole(page, picture(page), what);
      }
      await done(page);
    }
  });
});

// ── PI-5, PI-6: the sign that there is more, and the foot of the screen ──

test("on every device those pages show a fade and an arrow while there is more below, and not at the end, with a bar or without", async ({ browser }) => {
  const owner = makeAccount(sql, "legendary");
  const items = KINDS.map((k) => item(k, { owner }));
  const withdrawn = item("ai_image", { owner });
  withdrawFact(withdrawn);
  const id = fact();
  await obligation("PI-5", async () => {
    for (const screen of ["phone", "sideways", "tablet", "laptop"] as const) {
      const page = await at(browser, screen, { as: owner });
      for (const link of [...items.map((i) => i.link), withdrawn.link, `/facts/${id}`]) {
        await opens(page, link);
        if ((await longerThanTheScreen(page)) > 40) await saysThereIsMore(page, `${link}, ${screen}`);
      }
      // Where all of a page fits there is nothing to say.
      await page.setViewportSize({ width: SCREENS[screen].width, height: 6000 });
      await opens(page, items[0]!.link);
      await expect.poll(() => longerThanTheScreen(page)).toBeLessThan(3);
      await expect.poll(() => moreBelow(page), { message: "all of it fits: no sign" }).toEqual({ arrow: false, fade: false });
      expect(await signs(page), "nothing of it").toBe(0);
      await done(page);
    }
  });
});

test("Help, Report a Bug and the first-visit notice are clear of the buttons and usable, and the page's last line scrolls clear", async ({ browser }) => {
  const items = KINDS.map((k) => item(k));
  const id = fact();
  await obligation("PI-6", async () => {
    for (const screen of ["phone", "small", "sideways", "laptop"] as const) {
      const page = await at(browser, screen, { firstVisit: true });
      for (const link of [items[0]!.link, items[1]!.link, `/facts/${id}`]) {
        const what = `${link.split("/")[1]}, ${screen}`;
        await opens(page, link);
        const expected = link.startsWith("/facts") ? OFFERS.fact : OFFERS.visitor;
        const notice = page.getByTestId("analytics-notice");
        const gotIt = notice.getByRole("button", { name: "Got it" });
        const report = page.locator("#sentry-feedback .widget__actor");
        await expect(notice, "a first visit").toBeVisible();
        await startSentryFeedback(page);
        await allInView(page, expected, `${what}, with the first-visit notice`);
        await usable(page, gotIt, `${what}: Got it`);
        // On a phone Report a Bug waits for the notice to go.
        if (await hasTabBar(page)) await expect(report, `${what}: no Report a Bug under the notice`).toBeHidden();
        else expect(await meets(report, notice), `${what}: Report a Bug is clear of the notice`).toBe(false);
        await gotIt.click();
        await expect(notice).toHaveCount(0);
        const help = page.getByTestId("member-help-control");
        await expect(report).toBeVisible();
        const buttons = await allInView(page, expected, `${what}, with Help and Report a Bug`);
        for (const [control, name] of [[help, "Help"], [report, "Report a Bug"]] as const) {
          const c = await boxOf(control);
          expect(c.y + c.height, `${what}: ${name} is above the tab bar`).toBeLessThanOrEqual(await footOf(page));
          for (const b of await buttons.all()) expect(await meets(control, b), `${what}: ${name} is clear of the buttons`).toBe(false);
        }
        await help.click();
        await expect(page.getByTestId("member-help-panel"), `${what}: Help opens`).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(page.getByTestId("member-help-panel")).toBeHidden();
        await report.click();
        await expect(page.locator("#sentry-feedback form"), `${what}: Report a Bug opens`).toBeVisible();
        await page.reload();
        await expect(picture(page)).toBeVisible();
        await scrollTo(page, 1);
        const last = await page.locator("footer").evaluate((f) => {
          const words = document.createRange();
          words.selectNodeContents(f);
          return Math.max(...[...words.getClientRects()].filter((r) => r.width > 0).map((r) => r.bottom));
        });
        const [bar] = [await boxOf(mainButtons(page).first())];
        const floor = bar.x < 100 && bar.y > SCREENS[screen].height / 2 ? bar.y : await footOf(page);
        expect(last, `${what}: the footer's last line is clear`).toBeLessThanOrEqual(floor);
        // The next page is a first visit too.
        await page.evaluate((k) => localStorage.removeItem(k), ANALYTICS_NOTICE_STORAGE.name);
      }
      await done(page);
    }
  });
});

test("when the sign-in check fails, its notice is clear of the buttons and its Retry works, the first-visit notice showing too", async ({ browser }) => {
  const items = KINDS.map((k) => item(k));
  const id = fact();
  await obligation("PI-6", async () => {
    for (const [screen, firstVisit] of [["phone", false], ["small", true], ["sideways", true], ["laptop", false], ["laptop", true]] as const) {
      const page = await at(browser, screen, { firstVisit });
      let down = true;
      await page.route("**/api/auth/user", (r) => (down ? json(r, { error: "down" }, 500) : r.fallback()));
      for (const link of [...items.map((i) => i.link), `/facts/${id}`]) {
        const what = `${link.split("/")[1]}, ${screen}${firstVisit ? ", first visit" : ""}`;
        down = true;
        await opens(page, link);
        const failed = page.getByTestId("auth-failed-banner");
        await expect(failed).toBeVisible();
        await allInView(page, link.startsWith("/facts") ? OFFERS.fact : OFFERS.visitor, `${what}, with the sign-in-failed notice`);
        const retry = failed.getByRole("button", { name: "Retry" });
        await usable(page, retry, `${what}: Retry`);
        expect(await tappableAcross(page, page.getByTestId("member-help-control")), `${what}: Help can be pressed`).toBe(true);
        if (firstVisit) await usable(page, page.getByTestId("analytics-notice").getByRole("button", { name: "Got it" }), `${what}: Got it`);
        down = false;
        await retry.click();
        await expect(failed, `${what}: checked again, it goes`).toHaveCount(0);
      }
      await done(page);
    }
  });
});

// ── What must not change ─────────────────────────────────────────────

test("on those three pages the picture is never cropped to fit, and a tap on it opens the same picture full screen", async ({ browser }) => {
  const items = KINDS.map((k) => item(k));
  const id = fact();
  await obligation("MNC-1", async () => {
    for (const screen of ["phone", "sideways", "laptop"] as const) for (const shape of ["square", "landscape"] as const) {
      const page = await at(browser, screen, { shape });
      for (const link of [...items.map((i) => i.link), `/facts/${id}`]) {
        const what = `${link.split("/")[1]}, ${shape}, ${screen}`;
        await opens(page, link);
        await isWhole(page, picture(page), what);
        await picture(page).click();
        const large = page.getByRole("dialog").locator("img").first();
        await expect(large, `${what}: opens full screen`).toBeVisible();
        expect(new URL((await large.getAttribute("src"))!, page.url()).pathname.split("/").slice(0, 4), `${what}: the same picture`)
          .toEqual(new URL((await picture(page).getAttribute("src"))!, page.url()).pathname.split("/").slice(0, 4));
      }
      await done(page);
    }
  });
});

test("each button does what it did, for the same people, and asks for the same things first", async ({ browser }) => {
  const owner = makeAccount(sql, "legendary");
  const mine = KINDS.map((k) => item(k, { owner, isPublic: false }));
  const theirs = KINDS.map((k) => item(k));
  const withdrawn = item("ai_image", { owner });
  withdrawFact(withdrawn);
  const id = fact();
  await obligation("MNC-2", async () => {
    const page = await at(browser, "phone", { as: owner });
    const named = (name: string) => mainButtons(page).filter({ hasText: new RegExp(`^\\s*${name}\\s*$`, "i") });
    for (const i of mine) {
      await opens(page, i.link);
      await expect(named("Share"), `a private ${i.kind} is not shared`).toHaveCount(0);
      await named("Make it public to share").click();
      await expect(named("Share"), "once public it is").toHaveCount(1);
      await expect(named("Make it public to share")).toHaveCount(0);
      await expect(page.getByRole("dialog"), "making it public shares nothing by itself").toHaveCount(0);
      await named("Share").click();
      await expect(page.getByRole("dialog")).toBeVisible();
    }
    await opens(page, withdrawn.link);
    await expect(mainButtons(page), "an Overhype whose fact is off the site offers neither").toHaveCount(0);
    await done(page);

    const out = await at(browser, "phone");
    for (const i of theirs) {
      await opens(out, i.link);
      await mainButtons(out).filter({ hasText: /make your own/i }).click();
      await expect(out, "signed out, making goes to Create account").toHaveURL((u) => signUp.test(u.pathname));
    }
    await opens(out, `/facts/${id}`);
    await scrollTo(out, 1);
    await mainButtons(out).first().click();
    await expect(out).toHaveURL((u) => signUp.test(u.pathname) && decodeURIComponent(decodeURIComponent(u.href)).includes(`/facts/${id}/`));
    await done(out);

    // While the site is paused, sharing works and what saves something does not.
    const paused = await at(browser, "phone");
    await paused.route("**/api/config", async (r) => {
      const answer = await r.fetch();
      await r.fulfill({ response: answer, json: { ...((await answer.json()) as object), readOnlyMode: true } });
    });
    await opens(paused, theirs[0]!.link);
    await expect(paused.getByTestId("read-only-notice")).toBeVisible();
    const before = paused.url();
    // Greyed, the button sits in a wrapper that says why, and answers in its place.
    await mainButtons(paused).filter({ hasText: /make your own/i }).first().click({ force: true });
    await paused.waitForTimeout(800);
    expect(paused.url(), "nothing is made while the site is paused").toBe(before);
    await paused.keyboard.press("Escape");
    await mainButtons(paused).filter({ hasText: /^\s*share\s*$/i }).click();
    await expect(paused.getByRole("dialog").getByRole("button", { name: "Copy link" })).toBeVisible();
    await done(paused);
  });
});

test("on a computer or a tablet the meme and Overhype pages keep their two columns, their buttons beside the picture and on screen, with a long fact and the first-visit notice too", async ({ browser }) => {
  const factId = factSaying(LONG_FACT);
  const items = KINDS.map((k) => item(k, { factId }));
  await obligation("MNC-3", async () => {
    for (const screen of LARGER) for (const firstVisit of [false, true]) {
      const page = await at(browser, screen, { firstVisit });
      for (const i of items) {
        const what = `${i.kind}, ${screen}${firstVisit ? ", first visit" : ""}`;
        await opens(page, i.link);
        if (firstVisit) await expect(page.getByTestId("analytics-notice")).toBeVisible();
        const buttons = await allInView(page, OFFERS.visitor, what);
        const p = await boxOf(picture(page));
        for (const b of await buttons.all()) expect((await boxOf(b)).x, `${what}: beside the picture`).toBeGreaterThanOrEqual(p.x + p.width);
        if (i.kind === "ai_image") {
          const words = page.getByTestId("ai-image-fact");
          await expect(words).toContainText("demanded a recount");
          expect((await boxOf(words)).x, `${what}: the fact is beside the picture too`).toBeGreaterThanOrEqual(p.x + p.width);
        }
      }
      await done(page);
    }
  });
});

test("tabbing reaches the buttons in the page's order, and what has focus is never under a bar", async ({ browser }) => {
  const owner = makeAccount(sql, "legendary");
  const links = [...KINDS.map((k) => item(k, { owner }).link), `/facts/${fact()}`];
  await obligation("MNC-4", async () => {
    for (const screen of ["phone", "laptop"] as const) {
      const page = await at(browser, screen, { as: owner });
      for (const link of links) {
        const what = `${link.split("/")[1]}, ${screen}`;
        await opens(page, link);
        const onFact = link.startsWith("/facts");
        const buttons = await offers(page, onFact ? OFFERS.fact : OFFERS.maker[link.startsWith("/o/") ? "overhype" : "ai_image"].public, what);
        // What a reader meets before the buttons and after them, down the page.
        const [before, after] = [page.locator("main").getByRole("button", { name: /full screen|picture large/i }).first(), page.locator("main").getByRole("button", { name: onFact ? /^community/i : /^download$/i }).first()];
        await expect(after).toBeAttached();
        const around: string[] = [];
        const inOrder = Array.from({ length: await buttons.count() }, (_, n) => n);
        const met: number[] = [];
        for (let n = 0; n < 70; n += 1) {
          await page.keyboard.press("Tab");
          const here = await page.evaluate(() => {
            const el = document.activeElement as HTMLElement | null;
            if (!el || el === document.body || !el.closest("main, footer")) return null;
            const r = el.getBoundingClientRect();
            const [x, y] = [r.left + r.width / 2, r.top + Math.min(r.height / 2, 24)];
            const hit = document.elementFromPoint(x, y);
            const fixed = (e: Element | null) => { for (let k = e; k && k !== document.body; k = k.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(k).position)) return k; return null; };
            const bar = fixed(hit);
            return { words: (el.textContent ?? "").replace(/\s+/g, " ").trim(), under: r.height > 0 && !!bar && !bar.contains(el) ? bar.outerHTML.slice(0, 100) : "" };
          });
          if (!here) continue;
          expect(here.under, `${what}: "${here.words.slice(0, 40)}" has focus and is not under a bar`).toBe("");
          // By the element: a related fact's card has a button with the same words.
          const which = await buttons.evaluateAll((all) => all.indexOf(document.activeElement as HTMLElement));
          for (const [mark, name] of [[before, "the picture"], [after, "what is below"]] as const) if (!around.includes(name) && (await mark.evaluate((el) => el === document.activeElement))) around.push(name);
          if (which === 0 && !around.includes("the main buttons")) around.push("the main buttons");
          if (which >= 0) {
            met.push(which);
            expect(await hiddenBy(page, page.locator(":focus")), `${what}: ${here.words} is on screen when focus reaches it`).toBe("");
          }
        }
        expect(met.slice(0, inOrder.length), `${what}: met in the page's order`).toEqual(inOrder);
        expect(around, `${what}: between the picture and what is below`).toEqual(["the picture", "the main buttons", "what is below"]);
      }
      await done(page);
    }
  });
});
