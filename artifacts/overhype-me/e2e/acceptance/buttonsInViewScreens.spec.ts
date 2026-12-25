/**
 * Acceptance tests for increment 2 of "The main buttons are on screen when a
 * page opens" (docs/plans/PLAN_BUTTONS_IN_VIEW.md, Issue #2286): a fact's page
 * on larger screens, and the screens with one button to move on. LOCKED once
 * merged: each test maps to one plan item in
 * .agents/acceptance/buttons-in-view.json.
 */
import { obligation, test } from "./fixture";
import { boxOf } from "../helpers/box";
import { fact, sql } from "./sharingKit";
import { makeAccount } from "./walkRemovalsKit";
import {
  EVERY_SHAPE, LARGER, LONG_FACT, LONG_NAME, MASK, at, expect, factSaying, headOf, inViewOnOpening, isWhole, mainButtons, opens, picture, type Screen, type Shape,
} from "./buttonsInViewKit";
import {
  apart, askedForAName, canBeReached, cropWindow, croppingAtSignUp, croppingOnProfile, finishedDrawing, framedNow, inView, keepSentPhotos, labelAt, longLeadFact, nameWindow, signTellsTheTruth,
} from "./buttonsInViewScreensKit";

test.describe.configure({ mode: "parallel" });
test.beforeEach(() => { test.setTimeout(480_000); });

const SIZES: Screen[] = ["small", "phone", "sideways", "laptop"];

// ── PI-7: a fact's page on a computer or a tablet ────────────────────

for (const firstVisit of [false, true]) {
  test(`on a computer or a tablet a fact's page opens with its whole picture and its main buttons clear of it, whatever the shape and however long the fact${firstVisit ? ", the first-visit notice showing" : ""}`, async ({ browser }) => {
    const facts = [["a short fact", fact()], ["a long fact", factSaying(LONG_FACT)]] as const;
    await obligation("PI-7", async () => {
      for (const screen of LARGER) for (const shape of EVERY_SHAPE) {
        const page = await at(browser, screen, { shape, name: LONG_NAME, firstVisit });
        for (const [which, id] of facts) {
          const what = `${which}, ${shape}, ${screen}`;
          await opens(page, `/facts/${id}`);
          if (firstVisit) await expect(page.getByTestId("analytics-notice")).toBeVisible();
          const buttons = mainButtons(page);
          await expect(buttons.first()).toBeVisible();
          for (const b of await buttons.all()) await inViewOnOpening(page, b, `${what}: ${await b.innerText()}`);
          const top = Math.min(...(await Promise.all((await buttons.all()).map((b) => boxOf(b)))).map((b) => b.y));
          const floor = firstVisit ? Math.min(top, (await boxOf(page.getByTestId("analytics-notice"))).y) : top;
          await expect.poll(async () => { const p = await boxOf(picture(page)); return p.y >= (await headOf(page)) - 1 && p.y + p.height <= floor + 1; }, { message: `${what}: the picture is on screen, above the buttons and the notice` }).toBe(true);
          const p = await boxOf(picture(page));
          expect(Math.max(p.width, p.height), `${what}: still worth seeing`).toBeGreaterThan(180);
          await isWhole(page, picture(page), what);
        }
        await page.context().close();
      }
    });
  });
}

// ── PI-8 and PI-9: the screens with one button to move on ────────────

test("the finished drawing opens with Continue on screen, whatever the picture's shape and however long the fact", async ({ browser }) => {
  const as = makeAccount(sql, "legendary");
  const ids = { short: fact(), long: factSaying(LONG_FACT) };
  await obligation("PI-8", async () => {
    for (const screen of SIZES) {
      const page = await at(browser, screen, { as });
      const every = [["long", "portrait"], ["short", "landscape"], ["short", "square"], ["short", "portrait"]] as const;
      for (const [which, shape] of screen === "small" ? every : every.slice(0, 2)) {
        const what = `Continue, ${which} fact, ${shape}, ${screen}`;
        // Sooner than its countdown, which opens the picture by itself.
        await inView(page, await finishedDrawing(page, ids[which], shape), what, 5_000);
        await canBeReached(page, page.getByTestId("ai-picture-stage-done"), `the last line under it, ${what}`);
      }
      await page.context().close();
    }
  });
});

test("the welcome screen and the name window open with Hype me on screen, whatever the picture and however long the fact or the name", async ({ browser }) => {
  await obligation("PI-8", async () => {
    for (const screen of SIZES) for (const shape of EVERY_SHAPE) for (const where of ["welcome screen", "name window"] as const) {
      // Most people meet the welcome screen on their first visit, the notice at its foot.
      const page = await at(browser, screen, { name: null, shape, firstVisit: where === "welcome screen" && shape !== "square" });
      if (shape !== "square") await longLeadFact(page);
      const what = `${where}, ${shape}, ${screen}`;
      const go = await askedForAName(page, where);
      await inView(page, go, `Hype me on the ${what}`);
      await page.getByRole("textbox", { name: "Your name", exact: true }).fill(LONG_NAME);
      await inView(page, go, `Hype me on the ${what}, with a long name in it`);
      await canBeReached(page, page.getByRole("button", { name: "Just look around", exact: true }), `the way out of the ${what}`);
      await page.context().close();
    }
  });
});

test("cropping a photo, at sign-up or in Profile, has Use this photo on screen and the rest within reach", async ({ browser }) => {
  const as = makeAccount(sql, "legendary");
  await obligation("PI-8", async () => {
    for (const screen of SIZES) {
      const profile = await at(browser, screen, { as });
      await inView(profile, await croppingOnProfile(profile), `Use this photo in Profile, ${screen}`);
      for (const [thing, name] of [[cropWindow(profile).getByRole("button", { name: "Cancel" }), "Cancel"], [cropWindow(profile).getByRole("heading"), "its heading"], [profile.getByRole("button", { name: "Zoom in" }), "Zoom in"]] as const) await canBeReached(profile, thing, `Profile, ${screen}: ${name}`);
      await profile.context().close();
      const { page, confirm } = await croppingAtSignUp(browser, screen);
      await inView(page, confirm, `Use this photo at sign-up, ${screen}`);
      for (const [thing, name] of [[page.getByRole("button", { name: "Pick a different one" }), "Pick a different one"], [page.getByRole("button", { name: /skip/i }), "Skip"], [page.getByRole("heading", { name: /real photo/i }), "its heading"]] as const) await canBeReached(page, thing, `sign-up, ${screen}: ${name}`);
      await page.context().close();
    }
  });
});

test("those screens show a fade and an arrow while there is more below, and not at the end", async ({ browser }) => {
  const as = makeAccount(sql, "legendary");
  const id = factSaying(LONG_FACT);
  await obligation("PI-9", async () => {
    for (const screen of ["small", "sideways", "laptop"] as const) {
      for (const where of ["welcome screen", "name window"] as const) {
        const page = await at(browser, screen, { name: null, firstVisit: where === "welcome screen" });
        await longLeadFact(page);
        await askedForAName(page, where);
        await signTellsTheTruth(page, `the ${where}, ${screen}`, where === "name window" ? nameWindow(page) : undefined);
        await page.context().close();
      }
      const profile = await at(browser, screen, { as });
      await croppingOnProfile(profile);
      await signTellsTheTruth(profile, `Profile's crop, ${screen}`, cropWindow(profile));
      await finishedDrawing(profile, id, "portrait");
      await signTellsTheTruth(profile, `the finished drawing, ${screen}`);
      await profile.context().close();
      const { page } = await croppingAtSignUp(browser, screen);
      await signTellsTheTruth(page, `sign-up's crop, ${screen}`);
      await page.context().close();
    }
  });
});

// ── MNC-6: what a smaller picture still is ───────────────────────────

test("a picture on those screens and on a fact's page is whole and at its own proportions, an example's cut-out in its place", async ({ browser }) => {
  const as = makeAccount(sql, "legendary");
  const id = fact();
  await obligation("MNC-6", async () => {
    for (const screen of ["small", "laptop"] as const) for (const shape of EVERY_SHAPE) {
      const what = `${shape}, ${screen}`;
      const visitor = await at(browser, screen, { name: null, shape, masked: true });
      await askedForAName(visitor, "welcome screen");
      const welcome = visitor.getByTestId("welcome-hero-picture");
      await atItsPlace(await labelAt(visitor, welcome.getByTestId("masked-example")), `the welcome screen, ${what}`);
      await isWhole(visitor, welcome.locator("img"), `the welcome screen, ${what}`);
      await visitor.context().close();
      const member = await at(browser, screen, { as, shape, masked: true });
      // A portrait fills its place beside a phone's fact, as it did; this increment leaves that be.
      if (screen === "laptop" || shape !== "portrait") {
        await opens(member, `/facts/${id}`);
        await atItsPlace(await labelAt(member, member.getByTestId("hero-picture").first().getByTestId("masked-example")), `a fact's page, ${what}`);
        await isWhole(member, picture(member), `a fact's page, ${what}`);
      }
      await finishedDrawing(member, id, shape);
      const drawn = member.getByTestId("ai-picture-drawing-progress").locator("canvas").first();
      await isWhole(member, drawn, `the finished drawing, ${what}`, shape);
      await member.context().close();
    }
  });
});
const atItsPlace = async (label: { x: number; y: number }, what: string) => {
  const want = { x: MASK.label.x + MASK.label.w / 2, y: MASK.label.y + MASK.label.h / 2 };
  expect(Math.max(Math.abs(label.x - want.x), Math.abs(label.y - want.y)), `${what}: the label is where it was placed (${JSON.stringify(label)})`).toBeLessThan(0.03);
};

test("a cropped photo is saved as the square that was framed, on every size of screen", async ({ browser }) => {
  const as = makeAccount(sql, "legendary");
  await obligation("MNC-6", async () => {
    for (const [screen, shape] of [["small", "portrait"], ["phone", "landscape"], ["sideways", "portrait"], ["laptop", "square"]] as Array<[Screen, Shape]>) {
      const page = await at(browser, screen, { as });
      const confirm = await croppingOnProfile(page, shape);
      const untouched = await framedNow(page);
      await page.getByRole("button", { name: "Zoom in" }).evaluate((el) => (el as HTMLElement).click());
      await page.getByTestId("photo-crop-stage").evaluate((el) => (el as HTMLElement).focus());
      for (let i = 0; i < 14; i += 1) { await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowLeft"); }
      await expect.poll(async () => apart(await framedNow(page), untouched), { message: "the framing was changed" }).toBeGreaterThan(20);
      const framed = await framedNow(page);
      const sent = await keepSentPhotos(page);
      await confirm.evaluate((el) => (el as HTMLElement).click());
      await expect.poll(sent, { message: "the photo was sent" }).not.toBeNull();
      const [offSquare, ...saved] = (await sent())!;
      expect(offSquare, "it is square").toBe(0);
      expect(apart(saved, framed), `${shape}, ${screen}: what is saved is what was framed`).toBeLessThan(5);
      await page.context().close();
    }
  });
});
