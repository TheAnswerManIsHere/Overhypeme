/**
 * The fact workspace (prototype, Issue #2235; plan
 * docs/plans/PLAN_FACT_GAG_WORKSPACE.md, *Done when*): what only a browser can
 * show. A fact fills the screen from Facts and from Moderation; the field being
 * typed in, the result and the main button are on screen together at every size;
 * and a video gag's whole loop pays for exactly the renders that were asked for.
 *
 * Every answer comes from a pretend server (`helpers/workspaceStubs.ts`), so
 * nothing here can draw a picture or buy a clip.
 */
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { boxOf } from "./helpers/box";
import { FACT, REVIEW, stubWorkspace } from "./helpers/workspaceStubs";

const LONG_FACT = `{NAME} ${"outlasted every clock in the building, then the building. ".repeat(40)}`.slice(0, 2000);
const SIZES = [
  { name: "computer", width: 1440, height: 900 },
  { name: "tablet on its side", width: 1024, height: 768 },
  { name: "upright tablet", width: 834, height: 1112 },
  { name: "phone", width: 390, height: 844 },
];
/** What an iPhone's keyboard leaves of 844. */
const KEYBOARD_LEAVES = 508;

const FROM = [
  { place: "Moderation", at: (gag: string) => `/admin/moderation?review=${REVIEW}&gag=${gag}` },
  { place: "Facts", at: (gag: string) => `/admin/facts?focus=${FACT}&tab=gags&gag=${gag}` },
];

const card = (page: Page, gag: string): Locator => (gag.startsWith("v") ? page.locator(`[data-reel-gag="${gag.slice(1)}"]`) : page.locator(`[data-testid="gag-card"][data-gag-slot="${Number(gag.slice(1)) - 10}"]`));
/** The open fact: a page of its own, so nothing else on screen is a main region. */
const factPage = (page: Page): Locator => page.getByRole("main", { name: /^(Fact|Review) #/ });
async function whole(l: Locator, what: string) {
  await expect(l, `${what} is on screen, whole`).toBeInViewport({ ratio: 0.99 });
}
/** The words being typed, the result and the button that makes the next one, all on screen at once. */
async function everythingInReach(page: Page, gag: string, field: Locator, button: Locator) {
  await field.scrollIntoViewIfNeeded();
  await field.focus();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  const stage = card(page, gag).getByTestId("gag-stage");
  await whole(stage, "the result");
  expect((await boxOf(stage)).height, "a useful preview").toBeGreaterThanOrEqual(90);
  await whole(button, "the main button");
  await expect(field, "the field").toBeInViewport({ ratio: 0.2 });
  await expect(field).toBeFocused();
  expect(await page.evaluate(() => [document.documentElement, document.querySelector('[data-workspace-page] [role="main"]')!].every((e) => e.scrollWidth <= e.clientWidth)), "nothing runs off the side").toBe(true);
}

for (const size of SIZES) {
  for (const from of FROM) {
    test(`${size.name}, from ${from.place}: the fact fills the screen, and the words, the result and the button stay together`, async ({ page }) => {
      await page.setViewportSize(size);
      await stubWorkspace(page, { text: LONG_FACT });
      await page.goto(from.at("p13"));
      const screen = factPage(page);
      const box = (await boxOf(screen));
      expect([box.x, box.y, box.width, box.height].map(Math.round), "the whole screen").toEqual([0, 0, size.width, size.height]);
      const heights = [size.height, ...(size.name === "phone" ? [KEYBOARD_LEAVES] : [])];
      for (const height of heights) {
        await page.setViewportSize({ width: size.width, height });
        const picture = card(page, "p13");
        await everythingInReach(page, "p13", picture.getByTestId("visual-concept-textarea"), picture.getByTestId("gag-save-and-draw"));
      }
      await page.setViewportSize(size);
      // A tap on the shrunken result gives it its room back, and the list with it.
      if (size.name === "phone") await card(page, "p13").getByTestId("gag-result").click();
      await page.locator('[data-gag="v31"]').click();
      const video = card(page, "v31");
      for (const height of heights) {
        await page.setViewportSize({ width: size.width, height });
        for (const field of ["reel-place", "reel-camera-2"]) await everythingInReach(page, "v31", video.getByTestId(field), video.getByTestId("reel-render-button"));
      }
    });
  }
}

test("the address opens the same fact and gag again, Back closes it, and the list is where it was", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await stubWorkspace(page);
  await page.goto("/admin/facts");
  const row = page.getByTestId("fact-row-5020");
  await row.scrollIntoViewIfNeeded();
  const before = (await boxOf(row)).y;
  await page.getByTestId(`fact-row-${FACT}`).evaluate((el) => (el as HTMLElement).click());
  await page.getByTestId("sheet-tab-gags").click();
  await page.locator('[data-gag="v32"]').click();
  await expect(page).toHaveURL(/focus=4101&tab=gags&gag=v32/);
  await page.reload();
  await expect(card(page, "v32")).toHaveCount(1);
  await expect(page.locator('[data-gag="v32"]')).toHaveAttribute("aria-current", "true");
  await page.goto("/admin/facts");
  await row.scrollIntoViewIfNeeded();
  await page.getByTestId(`fact-row-${FACT}`).evaluate((el) => (el as HTMLElement).click());
  await expect(factPage(page)).toBeVisible();
  await page.goBack();
  await expect(factPage(page)).toHaveCount(0);
  expect(Math.abs((await boxOf(row)).y - before)).toBeLessThan(4);
  await page.goto(`/admin/reels?fact=${FACT}`);
  await expect(page, "the old Reels address leads to the fact").toHaveURL(new RegExp(`/admin/facts\\?focus=${FACT}`));
});

/** A plain tall picture, 900 by 1600, as the engine draws them. */
const TALL = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600"><rect width="900" height="1600" fill="#456"/><circle cx="450" cy="420" r="170" fill="#ec9"/><rect y="1540" width="900" height="60" fill="#e33"/></svg>');

for (const size of SIZES) {
  test(`${size.name}: the oval is drawn on the whole picture, as tall as the screen allows, and nothing behind the fact scrolls`, async ({ page }) => {
    await page.setViewportSize(size);
    await stubWorkspace(page, { picture: TALL });
    await page.goto("/admin/facts");
    await page.getByTestId(`fact-row-${FACT}`).click();
    await expect(page.getByTestId("admin-shell"), "the list has left the page").toBeHidden();
    await page.getByTestId("sheet-tab-gags").click();
    await card(page, "p11").getByTestId("gag-approve-render").click();
    const cover = page.getByTestId("gag-cover");
    const stage = await boxOf(cover.getByTestId("gag-stage"));
    const canvas = cover.getByTestId("face-mask-preview");
    await expect.poll(async () => { const b = await canvas.boundingBox(); return b ? Math.round((b.width / b.height) * 100) : 0; }, { message: "never stretched" }).toBe(56);
    const picture = await boxOf(canvas);
    await whole(canvas, "the picture");
    expect(picture.height, "it fills the column's height").toBeGreaterThan(stage.height - 24);
    if (size.width > 1000) expect(stage.height, "the column is what is between the top lines and the bar").toBeGreaterThan(size.height * 0.65);
    for (const over of [picture, await boxOf(page.getByTestId("workspace-bar").filter({ visible: true }))]) {
      await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2);
      await page.mouse.wheel(0, 900);
    }
    expect(await page.evaluate(() => [document.scrollingElement!.scrollTop, window.scrollY])).toEqual([0, 0]);
    expect(await boxOf(canvas)).toEqual(picture);
    if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/cover-${size.name.replace(/ /g, "-")}.png` });
  });
}

test("Back over unsaved picture words asks first, and keeps them when he stays", async ({ page }) => {
  await stubWorkspace(page);
  await page.goto("/admin/facts");
  await page.getByTestId(`fact-row-${FACT}`).click();
  await page.getByTestId("sheet-tab-gags").click();
  const words = card(page, "p11").getByTestId("visual-concept-textarea");
  await words.fill("{NAME} pushes the whole city down.");
  await page.goBack();
  await expect(page.getByTestId("sheet-leave-confirm")).toBeVisible();
  await page.getByTestId("sheet-leave-cancel").click();
  await expect(words).toHaveValue("{NAME} pushes the whole city down.");
  await page.goBack();
  await page.getByTestId("sheet-leave-confirm-button").click();
  await expect(factPage(page)).toHaveCount(0);
});

test("a picture gag from its scene to its approval in Moderation, by key, and no key reaches a video", async ({ page }) => {
  const server = await stubWorkspace(page);
  await page.goto(FROM[0]!.at("p12"));
  const gag = card(page, "p12");
  await gag.getByTestId("visual-concept-textarea").fill("{NAME} lifts the planet one-handed.");
  await page.getByRole("heading", { name: "Gag 2" }).click();
  await page.keyboard.press("d");
  await expect.poll(() => server.calls.renders).toEqual([{ gagId: 12, kinds: ["male"] }]);
  expect(server.calls.saves).toHaveLength(1);
  await expect(gag.getByTestId("gag-approve-render")).toBeVisible();
  // An earlier render on screen is never what a key approves.
  await page.locator('[data-gag="p11"]').click();
  await card(page, "p11").locator('[data-version="801"]').click();
  await page.keyboard.press("e");
  // Nor does any gag key do anything while a video gag is the one on screen.
  await page.locator('[data-gag="v31"]').click();
  for (const key of ["s", "d", "e"]) await page.keyboard.press(key);
  expect([server.calls.approvals, server.calls.renders.length, server.calls.takes.length]).toEqual([[], 1, 0]);
  await page.locator('[data-gag="p12"]').click();
  await page.keyboard.press("e");
  await expect.poll(() => server.calls.approvals).toEqual([911]);
  // Its face is covered next, then the gag is approved.
  await page.getByTestId("gag-cover-save").click();
  await expect.poll(() => server.calls.ovals).toEqual([911]);
  await page.getByTestId("gag-description-approve").filter({ visible: true }).click();
  await expect(page.getByTestId("gag-ready").filter({ visible: true })).toContainText("Gag 2 is approved.");
  await page.getByTestId("gag-step").filter({ visible: true, hasText: "Test renders" }).click();
  await gag.getByTestId("gag-render-rest").click();
  await expect.poll(() => server.calls.renders.at(-1)).toEqual({ gagId: 12, kinds: ["female", "pet"] });
});

test("a video gag's whole loop: saved for every browser, a lost reply found and not bought again, compared, and an older take's words brought back", async ({ page }) => {
  const server = await stubWorkspace(page);
  await page.goto(FROM[1]!.at("v32"));
  const video = card(page, "v32");
  await video.getByTestId("reel-happens-2").fill("STAR lifts two buses.");
  await expect.poll(() => server.videos[1]!.direction.beats[1]!.happens, { message: "saved as he types" }).toBe("STAR lifts two buses.");

  server.loseNextTakeReply();
  await video.getByTestId("reel-render-button").click();
  await page.locator('[data-gag="p11"]').click();
  await page.locator('[data-gag="v32"]').click();
  await expect(video.getByRole("status").filter({ hasText: "Rendering" }).first()).toBeVisible();
  expect(server.calls.takes, "one press, one render").toHaveLength(1);
  server.finishTakes();
  await expect(video.getByTestId("reel-clip")).toBeVisible({ timeout: 15_000 });

  // The same words again, on purpose: a second take.
  await video.getByTestId("reel-render-button").click();
  await expect.poll(() => server.calls.takes.length).toBe(2);
  server.finishTakes();
  await video.getByTestId("reel-choose").click();
  await expect(video.getByTestId("reel-showing")).toContainText("chosen");

  await video.getByTestId("reel-happens-2").fill("STAR lifts three buses.");
  await expect(video.getByTestId("reel-stale")).toBeVisible();
  await video.getByTestId("versions-compare").click();
  await expect(page.getByTestId("compare")).toContainText("The same words.");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("fact-sheet"), "Escape closed the comparison, not the fact").toBeVisible();
  await video.getByTestId("reel-use-words").click();
  await expect(video.getByTestId("reel-happens-2")).toHaveValue("STAR lifts two buses.");
  expect(server.calls.takes, "bringing words back pays for nothing").toHaveLength(2);

  // Another window with older words cannot write over newer ones.
  server.videos[1]!.version += 1;
  server.videos[1]!.direction = { ...server.videos[1]!.direction, turnedUp: "typed in the other window" };
  await video.getByTestId("reel-happens-1").fill("STAR waits.");
  await expect(video.getByTestId("reel-clash")).toBeVisible();
  expect(server.videos[1]!.direction.turnedUp).toBe("typed in the other window");
  await expect(video.getByTestId("reel-happens-1"), "his words are still there").toHaveValue("STAR waits.");
  await video.getByTestId("reel-clash").getByRole("button", { name: "Use the other window's" }).click();
  await expect(video.getByTestId("reel-turned-up-words")).toHaveValue("typed in the other window");
});

for (const size of [SIZES[0]!, SIZES[2]!, SIZES[3]!]) {
  test(`${size.name}: the announcer and the captions: words marked, read once, paced and placed for free, and all of it saved`, async ({ page }) => {
    await page.setViewportSize(size);
    const server = await stubWorkspace(page, { text: "When {NAME} {does|do} pushups, {SUBJ} {doesn't|don't} push {REFL} up, {SUBJ} {pushes|push} the Earth down.", ...realReel() });
    await page.goto(FROM[1]!.at("v31"));
    const video = card(page, "v31");
    await video.getByTestId("reel-choose").click();
    await video.getByTestId("reel-to-finish").click();
    const word = (w: string) => video.getByTestId("reel-word").filter({ hasText: w });
    for (const w of ["up,", "down."]) {
      await word(w).click();
      await video.getByTestId("mark-stress").click();
      await video.getByTestId("mark-orange").click();
    }
    await word("up,").click();
    await video.getByRole("button", { name: "Long wait" }).click();
    await video.getByTestId("reel-read-aloud").click();
    await expect(video.getByTestId("reel-phrase")).toHaveCount(5);
    expect(server.calls.readings, "one press, one reading").toHaveLength(1);
    await expect.poll(() => server.videos[0]!.finish?.readingId).toBe(70);

    if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/words-${size.name.replace(/ /g, "-")}.png` });

    // The last word waits a little longer, for nothing.
    const last = video.getByTestId("reel-phrase").last();
    const before = await last.textContent();
    await last.getByRole("button", { name: "Wait before, more" }).click();
    expect(await last.textContent()).not.toBe(before);
    await video.getByRole("slider", { name: "Place in the clip" }).fill("11");
    const caption = video.getByTestId("reel-caption");
    await expect(caption).toHaveText("down");
    await expect(caption.locator("span span")).toHaveCSS("color", "rgb(255, 102, 0)");
    const high = (await boxOf(caption)).y;
    const position = video.getByRole("slider", { name: "Position", exact: true });
    await position.focus();
    for (let i = 0; i < 10; i++) await page.keyboard.press("ArrowLeft");
    expect((await boxOf(caption)).y).toBeLessThan(high);
    await video.getByTestId("advanced-options-trigger").click();
    await video.getByRole("button", { name: "Text color #facc15" }).click();
    await expect(caption).toHaveCSS("color", "rgb(250, 204, 21)");
    await expect.poll(() => server.videos[0]!.finish?.captions).toMatchObject({ y: 64, color: "#facc15" });
    expect(server.calls.readings, "pace and captions pay for nothing").toHaveLength(1);
    if (process.env["SHOTS"]) await page.screenshot({ path: `${process.env["SHOTS"]}/finish-${size.name.replace(/ /g, "-")}.png` });
    await video.getByTestId("captions-on").click();
    await expect(caption).toHaveCount(0);
  });
}

/** A real clip and reading to look at, when the shots are for a person; else the stub's own. */
function realReel(): { clip?: Buffer; voice?: { sound: Buffer; words: Array<[number, number]> } } {
  const dir = process.env["REEL_ASSETS"];
  return dir ? { clip: readFileSync(`${dir}/clip.mp4`), voice: { sound: readFileSync(`${dir}/voice.mp3`), words: JSON.parse(readFileSync(`${dir}/words.json`, "utf8")) } } : {};
}

test("the published site has the picture gags in this screen, and nothing about video", async ({ page }) => {
  await stubWorkspace(page, { devSite: false });
  await page.goto(FROM[1]!.at("p11"));
  await expect(card(page, "p11").getByTestId("gag-save-and-draw")).toBeVisible();
  await expect(factPage(page)).not.toContainText(/video/i);
});
