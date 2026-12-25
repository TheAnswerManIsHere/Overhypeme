/**
 * Acceptance tests for increment 2 of "The main buttons are on screen when a
 * page opens" (docs/plans/PLAN_BUTTONS_IN_VIEW.md, Issue #2286): fact cards in
 * lists. LOCKED once merged: each test maps to one plan item in
 * .agents/acceptance/buttons-in-view.json.
 *
 * A member of each test's own has submitted three facts and another likes them,
 * so each list is the server's own answer. Only a fact's related facts, which the server
 * chooses by meaning, and the returning visitor's strip are answered here.
 */
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { obligation, test } from "./fixture";
import { json } from "../helpers/apiStubs";
import { boxOf } from "../helpers/box";
import { sql } from "./sharingKit";
import { makeAccount, type Account } from "./walkRemovalsKit";
import { EVERY_SHAPE, SCREENS, at, expect, footOf, headOf, hiddenBy, isWhole, moreBelow, reachRelated, relatedFacts, signs, type Screen } from "./buttonsInViewKit";
import { labelAt, signIsTrueHere, signTellsTheTruth } from "./buttonsInViewScreensKit";

test.describe.configure({ mode: "parallel" });
test.beforeEach(() => { test.setTimeout(480_000); });

interface Library { owner: Account; reader: Account; handle: string; word: string; facts: string[] }
/** A member with a public name, three live facts they submitted, found by a word of their own, and another member who likes them: only someone else's card has every reaction. */
function library(): Library {
  const [owner, reader] = [makeAccount(sql, "legendary"), makeAccount(sql, "free")];
  const handle = `biv${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const word = `moon${randomUUID().replace(/[^a-z]/g, "").slice(0, 8)}zq`;
  sql("UPDATE users SET handle = :'h' WHERE id = :'u';", { h: handle, u: owner.id });
  const facts = [1, 2, 3].map((n) => sql(
    `BEGIN;
     INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source, submitted_by_id)
     VALUES ('{NAME} parallel parked ' || :'w' || ' number ' || :'n' || '. {Subj} {waits|wait} for no tow truck.', 'parked ' || :'w' || ' ' || :'n', true, now(), 'legacy', :'u') RETURNING id \\gset
     INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets) VALUES (:id, 1, '{"coreSceneOverride": "One person guides the moon."}', now(), true);
     INSERT INTO reactions (user_id, target_type, target_id, reaction_types) VALUES (:'r', 'fact', :id, '{like}');
     COMMIT;
     SELECT :id;`,
    { w: word, n: String(n), u: owner.id, r: reader.id }));
  return { owner, reader, handle, word, facts };
}

const cards = (page: Page) => page.getByTestId("hero-fact-card");
type ListName = "a creator's facts" | "facts-only search" | "search" | "Liked Facts" | "live Submissions" | "related facts";
/** Opens a list and answers its first card. */
async function openList(page: Page, lib: Library, list: ListName): Promise<Locator> {
  if (list === "related facts") {
    await relatedFacts(page, lib.facts.slice(1));
    await page.goto(`/facts/${lib.facts[0]}`);
    await expect(cards(page).first()).toBeVisible();
    await reachRelated(page);
  } else {
    await page.goto({ "a creator's facts": `/@${lib.handle}`, "facts-only search": `/search?q=${lib.word}&type=facts`, "search": `/search?q=${lib.word}`, "Liked Facts": "/library?tab=liked", "live Submissions": "/library?tab=submitted&type=facts&status=live" }[list]);
    if (list === "a creator's facts") await page.getByTestId("creator-tab-facts").click();
  }
  const card = page.getByTestId("fact-card-list").getByTestId("hero-fact-card").first();
  await expect(card).toBeVisible();
  return card;
}

/** Stops the page with this card just under the bars, where a reader stops to read it. */
async function rest(page: Page, card: Locator): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    const by = (await boxOf(card)).y - (await headOf(page)) - 12;
    if (Math.abs(by) > 1) await page.evaluate((d) => window.scrollBy({ top: d, behavior: "instant" as ScrollBehavior }), by);
    await page.waitForTimeout(500);
  }
}
/** All of it between the bars, and every button in its row on screen with nothing over it. */
async function fits(page: Page, card: Locator, what: string): Promise<void> {
  await expect.poll(async () => {
    const [head, foot, c] = [await headOf(page), await footOf(page), await boxOf(card)];
    return c.y >= head - 1 && c.y + c.height <= foot + 1 ? "" : `it is at ${Math.round(c.y)}-${Math.round(c.y + c.height)}, with ${Math.round(head)}-${Math.round(foot)} in view`;
  }, { message: `${what}: the whole card is between the bars` }).toBe("");
  const buttons = card.locator(":scope > :last-child").locator("button, a[href]").filter({ visible: true });
  for (const [one, name] of [[buttons.filter({ hasText: /^\s*overhype me\s*$/i }), "Overhype me"], [card.getByTitle("Share").filter({ visible: true }), "Share"], [card.getByTitle("Comments").filter({ visible: true }), "Comments"]] as const) await expect(one, `${what}: it has ${name}`).toHaveCount(1);
  for (const b of await buttons.all()) await expect.poll(() => hiddenBy(page, b), { message: `${what}: ${(await b.getAttribute("title")) ?? (await b.innerText())}` }).toBe("");
}
/** The card's picture has loaded, so its size is settled. */
const drawn = async (card: Locator): Promise<void> => {
  const img = card.getByTestId("hero-picture").locator("img").first();
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
};

// ── PI-10: a card in a list ──────────────────────────────────────────

test("the Facts page opens with its whole first card and every button on screen, the returning strip above it included", async ({ browser }) => {
  const lib = library();
  await obligation("PI-10", async () => {
    for (const screen of ["small", "phone", "laptop", "tablet"] as const) for (const shape of EVERY_SHAPE) for (const back of [false, true]) {
      const page = await at(browser, screen, { shape });
      if (back) {
        await page.addInitScript(() => localStorage.setItem("overhype_last_display_at", String(Date.now() - 8 * 24 * 3600 * 1000)));
        await page.route(/\/api\/fact-views\/returning-pick/, async (r) => {
          const b = (await (await page.request.get(`/api/facts/${lib.facts[0]}`)).json()) as { fact?: unknown };
          await json(r, { fact: b.fact ?? b });
        });
      }
      await page.goto("/");
      const card = cards(page).first();
      await drawn(card);
      if (back) await expect(page.getByTestId("returning-strip")).toBeVisible();
      await fits(page, card, `${shape}, ${screen}${back ? ", back after a week" : ""}`);
      expect(await page.evaluate(() => Math.round(scrollY)), "nobody has scrolled").toBe(0);
      await page.context().close();
    }
  });
});

for (const lists of [["a creator's facts", "Liked Facts"], ["search", "live Submissions"], ["related facts", "facts-only search"]] as ListName[][]) {
  test(`in ${lists.join(" and in ")}, a card where a reader stops at it is whole, with every button on screen`, async ({ browser }) => {
    const lib = library();
    await obligation("PI-10", async () => {
      for (const [screen, shapes] of [["small", EVERY_SHAPE], ["phone", ["square"]], ["sideways", ["portrait", "square"]], ["laptop", ["portrait", "square"]]] as const) for (const shape of shapes) {
        for (const list of lists) {
          const page = await at(browser, screen, { shape, as: list === "live Submissions" ? lib.owner : lib.reader });
          const card = await openList(page, lib, list);
          await rest(page, card);
          await drawn(card);
          await rest(page, card);
          await fits(page, card, `${list}, ${shape}, ${screen}`);
          await page.context().close();
        }
      }
    });
  });
}

// ── PI-9: the sign on the pages with lists ───────────────────────────

test("every page with a list of fact cards shows one fade and arrow while there is more below, clear of the card's buttons, and none at its end", async ({ browser }) => {
  const lib = library();
  await obligation("PI-9", async () => {
    for (const screen of ["phone", "laptop"] as const) {
      const [page, submitter] = [await at(browser, screen, { as: lib.reader }), await at(browser, screen, { as: lib.owner })];
      const card = await openList(submitter, lib, "live Submissions");
      await signTellsTheTruth(submitter, `live Submissions, ${screen}`);
      await rest(submitter, card);
      await fits(submitter, card, `live Submissions, ${screen}, with the sign`);
      await submitter.context().close();
      for (const list of ["a creator's facts", "facts-only search", "search", "Liked Facts", "related facts"] as const) {
        const card = await openList(page, lib, list);
        await page.evaluate(() => window.scrollTo(0, 0));
        await signTellsTheTruth(page, `${list}, ${screen}`);
        // The last card, with the page's own end still below it.
        const last = page.getByTestId("fact-card-list").getByTestId("hero-fact-card").last();
        for (const [c, which] of [[card, "first"], [last, "last"]] as const) {
          await rest(page, c);
          await drawn(c);
          await fits(page, c, `${list}, ${screen}, its ${which} card, with the sign`);
          await signIsTrueHere(page, `${list}, ${screen}, stopped at its ${which} card`);
        }
      }
      await page.goto("/");
      await drawn(cards(page).first());
      await expect.poll(() => moreBelow(page), { message: `the Facts page, ${screen}` }).toEqual({ arrow: true, fade: true });
      expect(await signs(page), "once").toBe(1);
      await fits(page, cards(page).first(), `the Facts page, ${screen}, with the sign`);
      await page.context().close();
    }
    // Sideways, once shown anyway, the Facts page scrolls freely and says the same.
    const sideways = await at(browser, "sideways");
    await sideways.goto("/");
    await sideways.getByTestId("rotate-show-anyway").click();
    await drawn(cards(sideways).first());
    await signTellsTheTruth(sideways, "the Facts page sideways, shown anyway");
    await sideways.context().close();
    // On a first visit the notice is at the foot, and the sign is over it, not on it.
    for (const screen of ["phone", "laptop"] as const) {
      const first = await at(browser, screen, { firstVisit: true });
      await first.goto("/");
      await drawn(cards(first).first());
      await signIsTrueHere(first, `the Facts page on a first visit, ${screen}`);
      const gotIt = first.getByTestId("analytics-notice").getByRole("button", { name: "Got it" });
      await expect.poll(() => hiddenBy(first, gotIt), { message: `Got it is clear of the sign, ${screen}` }).toBe("");
      await first.context().close();
    }
  });
});

// ── What must not change ─────────────────────────────────────────────

/** One finger up the glass, then lifted. */
async function swipe(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  const cdp = await page.context().newCDPSession(page);
  const t0 = Date.now() / 1000;
  const touch = (k: number) => [{ x: width / 2, y: height * (0.7 - 0.3 * k), id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: touch(0), timestamp: t0 });
  for (let i = 1; i <= 6; i += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: touch(i / 6), timestamp: t0 + 0.016 * i });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: t0 + 0.096 });
  await cdp.detach();
  await page.waitForTimeout(1500);
}
const underTheBars = async (page: Page, card: Locator) => (await boxOf(card)).y - (await headOf(page));

test("the Facts page still moves one card per swipe, and shown sideways anyway its cards keep an upright phone's size and scroll freely", async ({ browser }) => {
  await obligation("MNC-5", async () => {
    const phone = await at(browser, "phone");
    await phone.goto("/");
    await drawn(cards(phone).first());
    for (const n of [1, 2, 3]) {
      await swipe(phone);
      const y = await underTheBars(phone, cards(phone).nth(n));
      expect(y >= 0 && y <= 24, `swipe ${n} rests on card ${n + 1} (${Math.round(y)} under the bars)`).toBe(true);
    }
    await phone.context().close();

    for (const shape of ["portrait", "square"] as const) {
      const tall = await at(browser, "phone", { shape });
      await tall.setViewportSize({ width: SCREENS.sideways.height, height: SCREENS.sideways.width });
      await tall.goto("/");
      const sideways = await at(browser, "sideways", { shape });
      await sideways.goto("/");
      await sideways.getByTestId("rotate-show-anyway").click();
      for (const p of [tall, sideways]) await drawn(cards(p).first());
      const [up, side] = [await boxOf(cards(tall).first()), await boxOf(cards(sideways).first())];
      expect(Math.abs(up.width - side.width), `${shape}: about as wide as upright`).toBeLessThan(40);
      // Upright, a square card may be cut to the room it has; sideways nothing is.
      const [least, most] = [up.height - 24, shape === "portrait" ? up.height + 24 : Infinity];
      expect(side.height >= least && side.height <= most, `${shape}: as tall as upright (${Math.round(up.height)}, ${Math.round(side.height)})`).toBe(true);
      await sideways.evaluate(() => window.scrollTo({ top: 137, behavior: "instant" as ScrollBehavior }));
      await sideways.waitForTimeout(1200);
      expect(await sideways.evaluate(() => Math.round(scrollY)), "it stays where it is left").toBe(137);
      await tall.context().close();
      await sideways.context().close();
    }
  });
});

test("a picture in a list is whole, an example's cut-out in its place, and still opens its fact", async ({ browser }) => {
  const lib = library();
  await obligation("MNC-6", async () => {
    for (const screen of ["small", "sideways", "laptop"] as Screen[]) for (const shape of EVERY_SHAPE) {
      const page = await at(browser, screen, { shape, masked: true });
      const card = await openList(page, lib, "facts-only search");
      const what = `${shape}, ${screen}`;
      await rest(page, card);
      await drawn(card);
      const box = await boxOf(card.getByTestId("hero-picture"));
      // Upright, a portrait at the size it always had fills its place beside the fact; one made smaller to fit shows whole.
      if (shape !== "portrait" || screen === "laptop") {
        const frame = card.getByTestId("masked-example");
        const label = await labelAt(page, frame);
        expect(Math.max(Math.abs(label.x - 0.5), Math.abs(label.y - 0.59)), `${what}: the label is where it was placed (${JSON.stringify(label)})`).toBeLessThan(0.03);
        await isWhole(page, frame.locator("img"), what);
      } else if (screen === "small" && box.height < 299) await isWhole(page, card.getByTestId("hero-picture").locator("img"), `${what}, made smaller`);
      const id = await card.getAttribute("data-fact-id");
      await card.getByTestId("hero-picture").click();
      await expect(page).toHaveURL((u) => u.pathname === `/facts/${id}`);
      await page.context().close();
    }
  });
});
