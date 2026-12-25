/**
 * AI Images (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §5–§8): the journey
 * fact page → "Overhype me" → the AI Image page → its own page → "Turn this
 * into an Overhype" → the builder, with the AI Image, its shape and the pet's name.
 * Also: the pet line and no person-or-pet question; one gag hides the
 * interpretations; the builder's picker tabs; a signed-out visitor reaching
 * the sign-up panel from "Overhype me"; Fact of the Day's two buttons. A
 * visitor's view of an Overhype and the private page are
 * `src/pages/AiImagePage.test.tsx`'s. What each test was seen to catch is in
 * docs/tests/BROWSER_TEST_PROOF.md.
 *
 * What a screen shows for a given API answer is asserted here, against typed
 * stubs (the CI dev stack has no facts, gags or AI doubles); whether the API
 * gives that answer is held by the API suite (`phase7.memberPictures.test.ts`,
 * `phase7.aiImages.*.test.ts`).
 */
import { expect, test } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { signedIn } from "./a11y/open";
import { seedIdentity } from "./helpers/identity";
import { FACT_ID, FACT_TEXT, SLUG, PIXEL, SOMEONE_ELSE_OFFERED, TICK, json, aiImagePage, stubAiImages, upload } from "./helpers/aiImageStubs";
import { expectPictureFillsItsSpace } from "./helpers/itemPage";
import { boxOf } from "./helpers/box";
import { keptOverhype } from "./helpers/overhypeDraft";
import { wheelDownTo } from "./helpers/wheel";

// Square throughout (plan PLAN_LAYOUT_STEP.md, T-5): it differs from both screens' defaults, so a silent fallback fails.
test("fact page → Overhype me → Continue: the builder opens on the picture just drawn, in its shape and with the pet's name, and the picture's own page opens it too", async ({ page }) => {
  await signedIn(page, "paid");
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  const { commands, finish } = await stubAiImages(page);

  await page.goto(`/facts/${FACT_ID}`);
  await page.getByTestId("fact-overhype-me").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/ai-image$`));
  await expect(page.getByRole("heading", { name: "Overhype Me" })).toBeVisible();
  await expect(page.getByText(/back to your (meme|overhype)/i)).toHaveCount(0);

  // The photo's stored check: a pet. No person-or-pet question; one gag, so no interpretations to pick.
  await expect(page.getByText("Pet detected! So cute - Now tell us their name so we can Overhype them.")).toBeVisible();
  await expect(page.getByText(/who's in the picture/i)).toHaveCount(0);
  await expect(page.getByText("Fact Visual Interpretations")).toHaveCount(0);
  await expect(page.getByTestId("ai-picture-fact")).toHaveText("Your pet out-lifted the forklift.");
  await page.getByTestId("ai-picture-pet-name").fill("Rex");
  await expect(page.getByTestId("ai-picture-image-name")).toHaveCount(0);
  // The Layout step (T-4, T-7): Vertical by default, its own three examples, its own line.
  await expect(page.getByTestId("aspect-portrait")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radiogroup", { name: "Layout" }).locator("img").first()).toHaveAttribute("src", /layout-examples\/ai-image-horizontal\.webp$/);
  await expect(page.getByText("The AI draws your picture in this shape", { exact: false })).toBeVisible();
  await page.getByTestId("aspect-square").click();
  await expect(page.getByTestId("layout-good-for")).toHaveText("Good for feed posts");
  await page.getByTestId("ai-picture-confirm").click();
  await expect(page.getByTestId("ai-picture-drawing-progress")).toBeVisible();
  finish();

  // Done, it holds on the finished picture; Continue opens the caption step on it (docs/plans/PLAN_ONE_BUILDER.md, PI-1).
  await page.getByTestId("ai-picture-continue").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/overhype\\?picture=${SLUG}$`));
  await expect(page.getByRole("button", { name: "Make my Overhype" })).toBeVisible();
  // The picture settled its shape and name, so the screen asks for neither: it is about the words.
  await expect(page.getByRole("heading", { name: "Adjust the text" })).toBeVisible();
  for (const settled of ["overhype-layout", "picture-source-ai", "caption-who-me"]) await expect(page.getByTestId(settled)).toHaveCount(0);
  await expect.poll(async () => (await keptOverhype(page, `${FACT_ID}@77`))["source"]).toMatchObject({ kind: "ai-picture", aiImageId: 77 });
  expect(await keptOverhype(page, `${FACT_ID}@77`)).toMatchObject({ aspectRatio: "square" });
  expect(await keptOverhype(page, FACT_ID), "nothing among the fact's photo work").toEqual({});
  await expect(page.getByTestId("ai-picture-open")).toHaveCount(0);
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({ subject: { kind: "pet", name: "Rex" }, aspectRatio: "square" });
  for (const gone of ["caption", "isPublic"]) expect(commands[0]![gone]).toBeUndefined();

  // The address keeps the picture, so a reload is still about it.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Adjust the text" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`picture=${SLUG}$`));

  // Its own page is the other way in.
  await page.goto(`/i/${SLUG}`);
  await page.getByTestId("ai-image-turn-into-overhype").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/overhype\\?picture=${SLUG}$`));
  await expect(page.getByRole("heading", { name: "Adjust the text" })).toBeVisible();
});

// Issue #2281. The real journey is acceptance/virtualOutfits.spec.ts; this holds the unfolded rows' layout.
for (const [size, viewport] of [["a phone", { width: 390, height: 844 }], ["a computer", { width: 1280, height: 900 }]] as const) {
  test(`Pick an outfit at ${size}'s width: each type is a row whose pictures load and can all be brought into view, a tap chooses one, a trip to Pricing and back keeps it, and it is what is sent`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signedIn(page, "paid");
    await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
    const { commands } = await stubAiImages(page);
    await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => json(r, { path: "/objects/uploads/rex.jpg", subjectCheck: { state: "checked", subject: "person" } }));
    const outfit = (id: string, label: string, group: string, fits = "person") => ({ id, label, group, fits, imagePath: `/images/outfits/${id}.webp` });
    await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
      gags: [{ gagId: 9, slot: 1, description: null, examples: { male: null, female: null, pet: null } }],
      choice: false, credits: 3, nextIsFree: false, someoneElse: SOMEONE_ELSE_OFFERED,
      outfits: [
        ...["rams-head-tunic", "dragon-scale-knight", "storm-wizard", "frost-monarch", "sun-champion", "forest-guardian"].map((id) => outfit(id, id, "Myth and Legend")),
        ...["glam-rocker", "disco-legend", "ringmaster", "stage-magician", "one-man-band"].map((id) => outfit(id, id, "Stage Stars")), outfit("opera-gown", "Opera Gown", "Stage Stars"),
        outfit("cat-admiral", "Pet Admiral", "Little Legends", "pet"),
      ],
    }));

    await page.goto(`/facts/${FACT_ID}/ai-image`);
    await page.getByTestId("ai-picture-outfit-row").click();
    const tiles = page.getByTestId("ai-picture-outfit");
    await expect(tiles).toHaveCount(13);
    await expect(page.getByTestId("ai-picture-outfits").getByRole("heading", { level: 3 })).toHaveText(["Myth and Legend", "Stage Stars"]);
    await tiles.first().scrollIntoViewIfNeeded();
    for (const img of await tiles.locator("img").all()) {
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    }
    for (const tile of await tiles.all()) {
      await tile.scrollIntoViewIfNeeded();
      const box = await boxOf(tile);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page itself never slides").toBeLessThanOrEqual(viewport.width);
    await tiles.filter({ hasText: "Opera Gown" }).click();
    await expect(page.getByRole("radio", { name: "Opera Gown" })).toBeChecked();

    await page.goto("/pricing");
    await page.goBack();
    await expect(page.getByTestId("ai-picture-outfit-row")).toContainText("Opera Gown");
    await page.getByTestId("ai-picture-outfit-row").click();
    await expect(page.getByRole("radio", { name: "Opera Gown" })).toBeChecked();
    const back = await boxOf(page.getByRole("radio", { name: "Opera Gown" }));
    expect(back.x + back.width, "the outfit picked is in view in its row").toBeLessThanOrEqual(viewport.width);
    await page.getByTestId("ai-picture-confirm").click();
    await expect.poll(() => commands.length).toBe(1);
    expect(commands[0]).toMatchObject({ outfitId: "opera-gown" });
  });
}

test("an AI Image you already have, picked on the drawing page, opens the caption step on that picture and draws nothing", async ({ page }) => {
  await signedIn(page, "paid");
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  const { commands } = await stubAiImages(page, { finished: true });
  await page.goto(`/facts/${FACT_ID}/ai-image`);
  await page.getByRole("button", { name: "Use this AI Image" }).click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/overhype\\?picture=${SLUG}$`));
  await expect(page.getByRole("button", { name: "Make my Overhype" })).toBeVisible();
  await expect.poll(async () => (await keptOverhype(page, `${FACT_ID}@77`))["source"]).toMatchObject({ kind: "ai-picture", aiImageId: 77 });
  expect(commands).toHaveLength(0);
});

test("a fresh Overhype on your own photo starts on Horizontal, and choosing AI Image opens the drawing page", async ({ page }) => {
  await signedIn(page, "paid");
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  await stubAiImages(page);
  await page.goto(`/facts/${FACT_ID}/overhype`);
  await expect(page.getByTestId("picture-source-photo")).toHaveAttribute("aria-checked", "true");
  // A fresh Overhype starts on Horizontal (plan PLAN_LAYOUT_STEP.md, T-4).
  await expect(page.getByTestId("aspect-landscape")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("picture-source-ai").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/ai-image$`));
  await expect(page.getByTestId("picture-source-ai")).toHaveAttribute("aria-checked", "true");
});

test("a signed-out visitor's Overhype me goes straight to Create account (Issue #1731, version 3); every fact's page shows Overhype me, and a fact with nothing to draw offers your own photo instead (#1350)", async ({ page }) => {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [
    factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true }),
    factDetail({ id: FACT_ID + 1, text: "{NAME} has nothing to draw yet.", canDrawAiImage: false }),
  ] });
  // A fact with nothing drawable yet still shows its button (David, #1350).
  await page.goto(`/facts/${FACT_ID + 1}`);
  await expect(page.getByTestId("fact-overhype-me")).toBeVisible();
  // Pressing it says the visuals aren't ready and offers your own photo instead (Q26: 1),
  // with no sign-up panel in the way, and that opens the Overhype builder.
  await page.getByTestId("fact-overhype-me").click();
  await expect(page.getByTestId("ai-picture-not-ready")).toContainText("visuals aren't ready yet");
  await expect(page.getByTestId("ai-picture-confirm")).toHaveCount(0);
  await page.getByTestId("ai-picture-not-ready-make-overhype").click();

  // The Overhype builder, signed out, is Create account (Issue #1731, version 3).
  await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === `/facts/${FACT_ID + 1}/overhype`);

  await page.goto(`/facts/${FACT_ID}`);
  await page.getByTestId("fact-overhype-me").click();
  await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === `/facts/${FACT_ID}/ai-image`);
  await expect(page.getByText("To create an Overhype, you'll need to create an account first.")).toBeVisible();
});

test("a signed-out visitor sees the fact page's hero card with its picture, no separate examples block, and the picture opens large in a modal (Issue #1731, version 4)", async ({ page }) => {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true, aiImageExamples: [
    { gagId: 9, description: "{NAME} lifts the forklift with one hand.", imageUrl: "/api/member-pictures/examples/41/image" },
  ] })] });
  await page.route(/\/api\/facts\/hero-pictures\?/, (r) => r.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ pictures: [{ factId: FACT_ID, imageUrl: "/api/member-pictures/examples/41/image", source: "example", shape: "portrait", faceMask: null }] }) }));
  await page.route(/\/api\/member-pictures\/examples\/\d+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));

  await page.goto(`/facts/${FACT_ID}`);
  const hero = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${FACT_ID}"]`);
  await expect(hero).toBeVisible();
  await hero.getByTestId("hero-picture-full").click();
  await expect(page.getByTestId("picture-lightbox")).toBeVisible();
  await page.getByTestId("picture-lightbox-close").click();
  await expect(page.getByTestId("picture-lightbox")).toHaveCount(0);
  await expect(page.getByTestId("fact-examples")).toHaveCount(0);
  await expect(page.getByTestId("fact-overhype-me")).toBeVisible();
});

test("Fact Visual Interpretations show each example image whole, whatever its shape (#1351)", async ({ page }) => {
  await signedIn(page, "paid");
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  await stubAiImages(page);
  // Two gags, so the section shows: a tall portrait example and a wide landscape one.
  const svg = (w: number, h: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#f60"/></svg>`;
  await page.route(/\/ex\/tall$/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: svg(400, 1000) }));
  await page.route(/\/ex\/wide$/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: svg(1000, 400) }));
  await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
    gags: [
      { gagId: 9, slot: 1, description: "{NAME} lifts the forklift.", examples: { male: "/ex/tall", female: null, pet: null } },
      { gagId: 10, slot: 2, description: "{NAME} lifts the warehouse.", examples: { male: "/ex/wide", female: null, pet: null } },
    ],
    choice: true, credits: 3, nextIsFree: false, someoneElse: SOMEONE_ELSE_OFFERED,
  }));

  await page.goto(`/facts/${FACT_ID}/ai-image`);
  await expect(page.getByText("Fact Visual Interpretations")).toBeVisible();
  const images = page.getByTestId("ai-picture-gag").locator("img");
  await expect(images).toHaveCount(2);
  for (const img of await images.all()) {
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    // Shown whole: the box the image is drawn in has the image's own shape,
    // so nothing of it falls outside the box (no cover-crop).
    const { natural, shown } = await img.evaluate((el: HTMLImageElement) => ({
      natural: el.naturalWidth / el.naturalHeight,
      shown: el.clientWidth / el.clientHeight,
    }));
    expect(Math.abs(shown - natural) / natural).toBeLessThan(0.03);
  }
});

test("Someone Else from a stored photo (plan PLAN_OVERHYPE_WHO_2.md): the profile photo is left out, nothing is picked, the chosen photo is drawn; the Overhype on it previews in the browser from the unmarked picture, with no server preview (Issue #1399)", async ({ page }) => {
  await signedIn(page, "paid");
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  const { commands, finish } = await stubAiImages(page, { finished: true });
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, {
    uploads: [{ ...upload("/objects/uploads/profile.jpg"), isProfile: true }, upload("/objects/uploads/mary.jpg")], nextCursor: null,
  }));
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => json(r, { path: "/objects/uploads/mary.jpg", subjectCheck: { state: "checked", subject: "person" } }));
  const previews: string[] = [];
  await page.route(/\/api\/render-preview$/, (r) => { previews.push(r.request().url()); return r.fulfill({ status: 200, contentType: "image/jpeg", body: PIXEL }); });
  const originals: string[] = [];
  await page.route(/\/api\/overhypes\/ai-picture\/\d+\/original\?/, (r) => { originals.push(r.request().url()); return r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }); });

  await page.goto(`/facts/${FACT_ID}/ai-image`);
  await page.getByTestId("ai-picture-who-someone").click();
  await page.getByTestId("ai-picture-someone-name").fill("Mary Jane");
  await expect(page.locator('img[src*="mary.jpg"]')).toBeVisible();
  await expect(page.locator('img[src*="profile.jpg"]')).toHaveCount(0);
  await expect(page.getByTestId("ai-picture-consent-box")).toHaveCount(0);
  await expect(page.getByTestId("watermark-checkbox-input")).toBeChecked();
  await expect(page.getByTestId("watermark-checkbox-input")).toBeEnabled() // the paid test account is Legendary: it may untick it, and leaves it ticked here;
  await page.locator('img[src*="mary.jpg"]').click();
  await page.getByTestId("ai-picture-consent-box").check();
  await page.getByTestId("ai-picture-confirm").click();
  await expect(page.getByTestId("ai-picture-drawing-progress")).toBeVisible();
  finish();
  await page.getByTestId("ai-picture-continue").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/overhype\\?picture=${SLUG}$`), { timeout: 15_000 });
  expect(commands[0]).toMatchObject({ uploadKey: "/objects/uploads/mary.jpg", subject: { kind: "someone", name: "Mary Jane", consent: "person", consentVersion: TICK.version } });
  expect(commands[0]!["watermark"]).toBeUndefined();

  // Drawn here, from the owner's unmarked picture, with "Made with AI" drawn over it on the canvas only.
  await expect(page.locator('canvas[aria-label="Overhype preview"]')).toHaveAttribute("data-made-with-ai", "true", { timeout: 15_000 });
  await expect.poll(() => originals.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(originals.at(-1)).toMatch(new RegExp(`/api/overhypes/ai-picture/77/original\\?factId=${FACT_ID}$`));
  expect(previews, "no server-drawn preview").toEqual([]);
});

// ── Fact of the Day's two buttons (launch Phase 12, increment 2) ────────────
// "Send this to a friend" lands on the fact's page with ?share=1, and
// "Overhype It" on its AI Image page with ?who=someone; each must
// work signed out and signed in (plan *Fact of the Day*). The email's campaign
// tags ride along and must survive.
const TAGS = "utm_source=email&utm_medium=email&utm_campaign=fact_of_the_day";

test("Fact of the Day's \"Overhype It\", signed out, is Create account, and signing up comes back to Someone Else", async ({ page }) => {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  await page.goto(`/facts/${FACT_ID}/ai-image?who=someone&${TAGS}`);
  // As "Overhype me" is (Issue #1731, version 3).
  await page.waitForURL((u) => u.pathname === "/signup" && (u.searchParams.get("from") ?? "").startsWith(`/facts/${FACT_ID}/ai-image?who=someone`));
  await expect(page.getByText("To create an Overhype, you'll need to create an account first.")).toBeVisible();
});

test("Fact of the Day's \"Overhype It\" opens a member's Overhype page on Someone Else, and on Me while that is switched off (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1)", async ({ page }) => {
  await signedIn(page, "paid");
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  await stubAiImages(page);
  await page.goto(`/facts/${FACT_ID}/ai-image?who=someone&${TAGS}`);
  await expect(page.getByTestId("ai-picture-who-someone")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("What name and pronoun should we use?")).toBeVisible();

  await stubAiImages(page, { someoneElse: { available: false, reason: "off", message: null } });
  await page.goto(`/facts/${FACT_ID}/ai-image?who=someone&${TAGS}`);
  await expect(page.getByTestId("ai-picture-who-me")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("ai-picture-who-someone")).toHaveCount(0);
  await expect(page.getByText("What name and pronoun should we use?")).toHaveCount(0);
});

test("an older AI Image's \"Made with AI\" label sits on the picture's lower-left corner, and the picture fills its space, at a laptop's, an iPad's and a phone's width, landscape or portrait, for its owner (#1472; plan PLAN_ITEM_PAGES.md)", async ({ page }) => {
  // A picture made before drawn marks (no `marked`), so the page lays the label over it. The owner's
  // column (Share, What now?, the Overhype button, the switch, Delete) is taller than a landscape picture
  // at an iPad's width: the label must follow the picture, not the row.
  const picture = (w: number, h: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#4a7"/></svg>`;
  let size = { w: 1600, h: 1200 };
  await page.route(/\/api\/ai-images\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: picture(size.w, size.h) }));
  await page.route(new RegExp(`/api/ai-images/${SLUG}$`), (r) => json(r, aiImagePage(true)));
  await page.route(/\/api\/share-copy\//, (r) => json(r, {}, 404));

  for (const shape of [{ w: 1600, h: 1200 }, { w: 1024, h: 1536 }]) {
    size = shape;
    await page.goto(`/i/${SLUG}`);
    const image = page.getByTestId("ai-image-image");
    await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(shape.w);
    for (const viewport of [{ width: 1280, height: 720 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await expect(image).toBeVisible();
      const label = page.getByTestId("made-with-ai");
      await expect(label).toBeVisible();
      const pic = (await boxOf(image));
      const tag = (await boxOf(label));
      const where = `${viewport.width}px wide, a ${shape.w}×${shape.h} picture`;
      expect(tag.y, `the label is inside the picture, ${where}`).toBeGreaterThanOrEqual(pic.y);
      expect(tag.y + tag.height, `the label's foot is on the picture, ${where}`).toBeLessThanOrEqual(pic.y + pic.height);
      expect(pic.y + pic.height - (tag.y + tag.height), `the label hugs the picture's foot, ${where}`).toBeLessThan(16);
      expect(tag.x - pic.x, `the label hugs the picture's left edge, ${where}`).toBeGreaterThanOrEqual(0);
      expect(tag.x - pic.x, `the label hugs the picture's left edge, ${where}`).toBeLessThan(16);
      expect(pic.x + pic.width, `the picture stays within the page, ${where}`).toBeLessThanOrEqual(viewport.width);
      await expectPictureFillsItsSpace(page, "ai-image", shape, where);
    }
  }
});

// The share dialog shows the fact being shared (Issue #1526, plan
// docs/plans/PLAN_SHARE_DIALOG_FACT.md): on arrival from "Send this to a
// friend" it reads the fact about a stand-in, then about the person typed in,
// never the sender, and the link it sends is still the fact's own (C1: no unit
// test catches the fact page dropping its `path`).
test("Fact of the Day's \"Send this to a friend\" opens the share dialog once, keeps the campaign tags, shows the fact for the recipient, and its link is the fact's", async ({ page }) => {
  await seedIdentity(page, "Quintessa Sender", "she/her");
  await page.addInitScript(() => {
    (window as unknown as { __opened: string[] }).__opened = [];
    window.open = ((url?: string | URL) => { (window as unknown as { __opened: string[] }).__opened.push(String(url)); return null; }) as typeof window.open;
  });
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canDrawAiImage: true })] });
  await page.goto(`/facts/${FACT_ID}?share=1&${TAGS}`);
  const dialog = page.getByRole("dialog");
  const fact = dialog.getByTestId("share-modal-fact");
  await expect(fact).toHaveText('"Your friend out-lifted the forklift."');

  await dialog.getByPlaceholder(/e\.g\. David/).fill("Raena");
  await expect(fact).toHaveText('"Raena out-lifted the forklift."');
  await dialog.getByRole("button", { name: /next/i }).click();
  await expect(fact).toHaveText('"Raena out-lifted the forklift."');
  await expect(dialog).not.toContainText("Quintessa");
  await expect(dialog).not.toContainText("{");

  await dialog.getByTestId("share-modal-whatsapp").click();
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  expect(opened).toHaveLength(1);
  const sent = decodeURIComponent(opened[0]!);
  expect(sent).toContain('"Raena out-lifted the forklift."');
  expect(sent).not.toContain("Quintessa");
  const link = new URL(sent.slice(sent.indexOf("http", 10)));
  expect(link.pathname).toMatch(new RegExp(`/facts/${FACT_ID}$`));
  expect(link.searchParams.get("displayName")).toBe("Raena");
  expect(link.searchParams.get("pronouns")).toBe("she/her");
  expect(link.searchParams.get("s")).toBe("1");

  // The flag has left the address bar, so a reload does not open it again; the tags stay.
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}\\?${TAGS}$`));
  await page.reload();
  await expect(page.getByTestId("fact-overhype-me")).toBeVisible();
  await expect(page.getByText("Who are you sharing with?")).toHaveCount(0);
});

test("on a phone, a long fact shows in full in the share dialog and the name field and Next stay reachable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await seedIdentity(page);
  const long = Array.from({ length: 12 }, (_, i) => `{NAME} once out-lifted forklift number ${i + 1} before breakfast.`).join(" ");
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: long, canDrawAiImage: true })] });
  await page.goto(`/facts/${FACT_ID}?share=1`);
  const dialog = page.getByRole("dialog");
  const fact = dialog.getByTestId("share-modal-fact");
  await expect(fact).toContainText("forklift number 12 before breakfast.");
  const name = dialog.getByPlaceholder(/e\.g\. David/);
  const next = dialog.getByRole("button", { name: /next/i });
  await expect(next).not.toBeInViewport();
  // A wheel turn over it, as a hand would: scrolling from code also moves a window that a hand cannot.
  await page.mouse.move(195, 332);
  await wheelDownTo(page, next);
  await expect(name).toBeInViewport({ ratio: 1 });
  await name.fill("Raena");
  await expect(fact).toContainText("Raena once out-lifted forklift number 12");
  await next.click();
  await expect(dialog.getByTestId("share-options")).toBeVisible();
});

