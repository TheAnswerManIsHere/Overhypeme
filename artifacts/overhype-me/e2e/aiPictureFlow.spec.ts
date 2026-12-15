/**
 * Overhypes (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §5–§8): the journey
 * fact page → "Overhype me" → the Overhype page → its own page → "Turn this
 * into a meme" → the builder, with the Overhype, its shape and the pet's name.
 * Also: the pet line and no person-or-pet question; one gag hides the
 * interpretations; the builder's picker tabs and the empty Overhypes link; a
 * visitor's view of a public Overhype; the private page; a signed-out visitor
 * reaching the sign-up panel from "Overhype me".
 *
 * What a screen shows for a given API answer is asserted here, against typed
 * stubs (the CI dev stack has no facts, gags or AI doubles); whether the API
 * gives that answer is held by the API suite (`phase7.memberPictures.test.ts`,
 * `phase7.overhypes.*.test.ts`).
 */
import { confirmPhoto } from "./helpers/photoConfirmation";
import { expect, test, type Page, type Route } from "@playwright/test";
import { NO_REACTIONS, factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { seedIdentity } from "./helpers/identity";
import { expectPictureFillsItsSpace } from "./helpers/itemPage";
import { anyLineOf } from "./helpers/voiceLines";
import { navigateInApp, scrollLevelWith, startSentryFeedback, tappableAcross } from "./helpers/sentryFeedback";

const FACT_ID = 1331;
const FACT_TEXT = "{NAME} out-lifted the forklift.";
const SLUG = "rexlift01";
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const upload = (objectPath: string) => ({
  objectPath, width: 800, height: 800, isLowRes: false, fileSizeBytes: 1, createdAt: "2026-01-01T00:00:00Z",
  transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: false,
});

/** The Overhype's state as the server returns it: its shape and drawn identity are the command's. */
const picture = (status: "drawing" | "done", sent: Record<string, unknown>) => ({
  attemptId: 5, factId: FACT_ID, status, reason: null, creditReturned: false,
  aiImageId: status === "done" ? 77 : null,
  imageUrl: status === "done" ? "/api/memes/ai-user/image?storagePath=pic.png" : null,
  aspectRatio: sent["aspectRatio"], caption: null,
  drawnAs: { name: (sent["subject"] as { name?: string }).name ?? "Alex", pronouns: (sent["subject"] as { pronouns?: string }).pronouns ?? null },
  slug: status === "done" ? SLUG : null, createdAt: "2026-11-27T00:00:00Z",
});

/** The Overhype's own page, as its owner or a visitor reads it. */
const overhypePage = (owner: boolean) => ({
  slug: SLUG, factId: FACT_ID, factText: "Rex out-lifted the forklift.", imageUrl: `/api/overhypes/${SLUG}/image`,
  aspectRatio: "landscape", isPublic: true, ownerName: "Pat", createdAt: "2026-11-27T00:00:00Z", isOwner: owner,
  id: 77, ...NO_REACTIONS,
  ...(owner ? { aiImageId: 77, drawnAs: { name: "Rex", pronouns: "he/him" }, canMakePrivate: false } : {}),
});

/** The server's answer when Someone Else is offered (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1). */
const TICK = { version: "2026-12-03", person: "I know them personally, I have their permission, and they're 18 or older.", pet: "I have permission from their owner to use this photo." };
const SOMEONE_ELSE_OFFERED = { available: true, reason: null, message: null, tick: TICK };

/** Stubs every route the Overhype page, its own page and the builder read; the Overhype draws until `finish()`. */
async function stubOverhypes(page: Page, opts: { finished?: boolean; someoneElse?: unknown } = {}): Promise<{ commands: Array<Record<string, unknown>>; finish: () => void }> {
  const commands: Array<Record<string, unknown>> = [];
  let done = false;
  const state = () => picture(done ? "done" : "drawing", commands[0]!);
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => json(r, { path: "/objects/uploads/rex.jpg", subjectCheck: { state: "checked", subject: "pet" } }));
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, { uploads: [upload("/objects/uploads/rex.jpg")], nextCursor: null }));
  await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/memes\/ai-user\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/overhypes\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, {
    images: opts.finished ? [{ id: 77, storagePath: "pic.png", permalinkSlug: SLUG }] : [], nextCursor: null,
  }));
  await page.route(/\/api\/look-styles$/, (r) => json(r, []));
  await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
    gags: [{ gagId: 9, slot: 1, description: "{NAME} lifts the forklift with one paw.", examples: { male: null, female: null, pet: null } }],
    choice: false, credits: 3, nextIsFree: false, someoneElse: opts.someoneElse ?? SOMEONE_ELSE_OFFERED,
  }));
  await page.route(new RegExp(`/api/facts/${FACT_ID}/member-pictures$`), (r) => {
    commands.push(r.request().postDataJSON() as Record<string, unknown>);
    return json(r, { picture: state(), credits: 2 }, 202);
  });
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: commands.length ? [state()] : [], credits: 2 }));
  await page.route(/\/api\/member-pictures\/5$/, (r) => json(r, { picture: state(), credits: 2 }));
  await page.route(new RegExp(`/api/overhypes/${SLUG}$`), (r) => json(r, overhypePage(true)));
  await page.route(/\/api\/share-copy\//, (r) => json(r, {}, 404));
  return { commands, finish: () => { done = true; } };
}

async function wizardDraft(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate((id) => JSON.parse(window.sessionStorage.getItem(`pending_meme_wizard_v2::${id}`) ?? "{}"), String(FACT_ID));
}

test("fact page → Overhype me → its own page → Turn this into a meme: the builder opens with the Overhype, its shape and the pet's name", async ({ page }) => {
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  const { commands, finish } = await stubOverhypes(page);

  await page.goto(`/facts/${FACT_ID}`);
  await expect(page.getByTestId("fact-make-meme")).toBeVisible();
  await page.getByTestId("fact-overhype-me").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/overhype$`));
  await expect(page.getByRole("heading", { name: "Overhype Me" })).toBeVisible();
  await expect(page.getByText(/back to your meme/i)).toHaveCount(0);

  // The photo's stored check: a pet. No person-or-pet question; one gag, so no interpretations to pick.
  await expect(page.getByText("Pet detected! So cute - Now tell us their name so we can Overhype them.")).toBeVisible();
  await expect(page.getByText(/who's in the picture/i)).toHaveCount(0);
  await expect(page.getByText("Fact Visual Interpretations")).toHaveCount(0);
  await expect(page.getByTestId("ai-picture-fact")).toHaveText("Your pet out-lifted the forklift.");
  await page.getByTestId("ai-picture-pet-name").fill("Rex");
  await expect(page.getByTestId("ai-picture-image-name")).toHaveCount(0);
  await page.getByTestId("aspect-landscape").click();
  await page.getByTestId("ai-picture-confirm").click();
  await expect(page.getByTestId("ai-picture-drawing-progress")).toBeVisible();
  finish();

  // Done, it holds on the finished picture; Continue opens its own page (#1394).
  await page.getByTestId("ai-picture-continue").click();
  await expect(page).toHaveURL(new RegExp(`/o/${SLUG}$`), { timeout: 15_000 });
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({ subject: { kind: "pet", name: "Rex" }, aspectRatio: "landscape", isPublic: true });
  expect(commands[0]!["caption"]).toBeUndefined();
  await expect(page.getByTestId("overhype-image")).toBeVisible();
  await expect(page.getByTestId("overhype-share")).toBeVisible();

  await page.getByTestId("overhype-turn-into-meme").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/meme$`));
  await expect(page.getByRole("button", { name: "Make my meme" })).toBeVisible();
  await expect(page.getByTestId("aspect-landscape")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("picker-tab-overhypes")).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => (await wizardDraft(page))["source"]).toMatchObject({ kind: "ai-picture", aiImageId: 77 });
  expect(await wizardDraft(page)).toMatchObject({ aspectRatio: "landscape", name: "Rex", pronouns: "he/him", captionChosen: true });
  await expect(page.getByTestId("ai-picture-open")).toHaveCount(0);
});

test("the builder's picker has Photos and Overhypes tabs; an empty Overhypes tab links to the Overhype page", async ({ page }) => {
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  await stubOverhypes(page);
  await page.goto(`/facts/${FACT_ID}/meme`);
  await expect(page.getByTestId("picker-tab-photos")).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("picker-tab-overhypes").click();
  // A rotating voice line: any of its lines may show (Issue #1877).
  await expect(page.getByTestId("overhypes-empty")).toHaveText(anyLineOf("builderNoOverhype"));
  await page.getByTestId("overhypes-empty-link").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/overhype$`));
});

test("a visitor sees a public Overhype and its share options, nothing of the owner's; someone else's private one says only that it is private", async ({ page }) => {
  await page.route(/\/api\/overhypes\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(new RegExp(`/api/overhypes/${SLUG}$`), (r) => json(r, overhypePage(false)));
  await page.route(/\/api\/overhypes\/secret01$/, (r) => json(r, { private: true, error: "This Overhype is private" }, 403));
  await page.goto(`/o/${SLUG}`);
  await expect(page.getByTestId("overhype-image")).toBeVisible();
  await expect(page.getByTestId("overhype-share")).toBeVisible();
  await expect(page.getByText("Overhyped by Pat")).toBeVisible();
  await expect(page.getByTestId("overhype-owner")).toHaveCount(0);

  await page.goto("/o/secret01");
  await expect(page.getByTestId("overhype-private")).toBeVisible();
  // Signed out, its Sign in returns here afterwards.
  await expect(page.getByTestId("overhype-private-sign-in")).toHaveAttribute("href", "/login?from=%2Fo%2Fsecret01");
  await expect(page.getByText("This Overhype is private")).toBeVisible();
  await expect(page.getByTestId("overhype-image")).toHaveCount(0);
});

test("a signed-out visitor's Overhype me goes straight to Create account (Issue #1731, version 3); every fact's page shows Overhype me and Make a meme, its card has no small Make a meme, and a fact with nothing to draw offers a meme instead (#1350)", async ({ page }) => {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [
    factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true }),
    factDetail({ id: FACT_ID + 1, text: "{NAME} has nothing to draw yet.", canOverhype: false }),
  ] });
  // A fact with nothing drawable yet still shows both buttons (David, #1350).
  await page.goto(`/facts/${FACT_ID + 1}`);
  await expect(page.getByTestId("fact-make-meme")).toBeVisible();
  await expect(page.getByTestId("fact-overhype-me")).toBeVisible();
  await expect(page.getByTestId("fact-card-make-meme")).toHaveCount(0);
  // Pressing it says the visuals aren't ready and offers a meme instead (Q26: 1),
  // with no sign-up panel in the way, and that opens the meme builder.
  await page.getByTestId("fact-overhype-me").click();
  await expect(page.getByTestId("ai-picture-not-ready")).toContainText("visuals aren't ready yet");
  await expect(page.getByTestId("ai-picture-confirm")).toHaveCount(0);
  await page.getByTestId("ai-picture-not-ready-make-meme").click();

  // The meme builder, signed out, is Create account (Issue #1731, version 3).
  await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === `/facts/${FACT_ID + 1}/meme`);

  await page.goto(`/facts/${FACT_ID}`);
  await expect(page.getByTestId("fact-card-make-meme")).toHaveCount(0);
  await page.getByTestId("fact-overhype-me").click();
  await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === `/facts/${FACT_ID}/overhype`);
  await expect(page.getByText("To create an Overhype, you'll need to create an account first.")).toBeVisible();
});

test("a signed-out visitor sees the fact page's hero card with its picture, no separate examples block, and the picture opens large in a modal (Issue #1731, version 4)", async ({ page }) => {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true, overhypeExamples: [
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
  await expect(page.getByTestId("fact-make-meme")).toBeVisible();
});

test("Fact Visual Interpretations show each example image whole, whatever its shape (#1351)", async ({ page }) => {
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  await stubOverhypes(page);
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

  await page.goto(`/facts/${FACT_ID}/overhype`);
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

test("Someone Else (plan PLAN_OVERHYPE_WHO.md): their full name and pronouns, a new friend's photo and the confirmation, carried into the meme", async ({ page }) => {
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  const { commands, finish } = await stubOverhypes(page);
  // Registered after the shared stubs, so these answer first: the friend's photo shows a person.
  const uploads: string[] = [];
  await page.route(/\/api\/storage\/upload-meme/, (r) => {
    uploads.push(r.request().url());
    return json(r, { objectPath: "/objects/uploads/friend.jpg", width: 800, height: 800, isLowRes: false, fileSizeBytes: 1 });
  });
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => json(r, { path: "/objects/uploads/friend.jpg", subjectCheck: { state: "checked", subject: "person" } }));
  await page.route(new RegExp(`/api/overhypes/${SLUG}$`), (r) => json(r, {
    ...overhypePage(true), factText: "Mary Jane out-lifted the forklift.", drawnAs: { name: "Mary Jane", pronouns: "she/her" },
  }));

  await page.goto(`/facts/${FACT_ID}/overhype`);
  await expect(page.getByText("Who are we Overhyping?")).toBeVisible();
  await expect(page.getByTestId("ai-picture-who-me")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/A photo of you or your pet/)).toHaveCount(0);
  await page.getByTestId("ai-picture-who-someone").click();
  await expect(page.getByText("What name and pronoun should we use?")).toBeVisible();
  await page.getByTestId("ai-picture-someone-name").fill("Mary Jane");
  await page.getByTestId("ai-picture-someone-pronouns").selectOption("she/her");
  await expect(page.getByTestId("ai-picture-fact")).toHaveText("Mary Jane out-lifted the forklift.");
  // The stored photos come first (PLAN_OVERHYPE_WHO_2.md); a new photo is the second tab.
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.getByTestId("ai-picture-friend-input").setInputFiles({ name: "friend.png", mimeType: "image/png", buffer: PIXEL });
  await confirmPhoto(page);
  await expect(page.getByTestId("ai-picture-consent")).toHaveText(TICK.person);
  expect(uploads.some((u) => u.includes("purpose=friend"))).toBe(true);
  await expect(page.getByTestId("ai-picture-confirm")).toBeDisabled();
  await page.getByTestId("ai-picture-consent-box").check();
  await page.getByTestId("ai-picture-confirm").click();
  await expect(page.getByTestId("ai-picture-drawing-progress")).toBeVisible();
  finish();
  await page.getByTestId("ai-picture-continue").click();

  await expect(page).toHaveURL(new RegExp(`/o/${SLUG}$`), { timeout: 15_000 });
  expect(commands[0]).toMatchObject({ uploadKey: "/objects/uploads/friend.jpg", subject: { kind: "someone", name: "Mary Jane", pronouns: "she/her", consent: "person", consentVersion: TICK.version } });
  await expect(page.getByTestId("made-with-ai")).toBeVisible();
  await page.getByTestId("overhype-turn-into-meme").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/meme$`));
  await expect.poll(async () => (await wizardDraft(page))["name"]).toBe("Mary Jane");
});

test("Someone Else from a stored photo (plan PLAN_OVERHYPE_WHO_2.md): the profile photo is left out, nothing is picked, the chosen photo is drawn; the meme on it previews in the browser from the unmarked picture, with no server preview (Issue #1399)", async ({ page }) => {
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  const { commands, finish } = await stubOverhypes(page, { finished: true });
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, {
    uploads: [{ ...upload("/objects/uploads/profile.jpg"), isProfile: true }, upload("/objects/uploads/mary.jpg")], nextCursor: null,
  }));
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, (r) => json(r, { path: "/objects/uploads/mary.jpg", subjectCheck: { state: "checked", subject: "person" } }));
  const previews: string[] = [];
  await page.route(/\/api\/render-preview$/, (r) => { previews.push(r.request().url()); return r.fulfill({ status: 200, contentType: "image/jpeg", body: PIXEL }); });
  const originals: string[] = [];
  await page.route(/\/api\/memes\/ai-picture\/\d+\/original\?/, (r) => { originals.push(r.request().url()); return r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }); });

  await page.goto(`/facts/${FACT_ID}/overhype`);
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
  await expect(page).toHaveURL(new RegExp(`/o/${SLUG}$`), { timeout: 15_000 });
  expect(commands[0]).toMatchObject({ uploadKey: "/objects/uploads/mary.jpg", subject: { kind: "someone", name: "Mary Jane", consent: "person", consentVersion: TICK.version } });
  expect(commands[0]!["watermark"]).toBeUndefined();

  await page.getByTestId("overhype-turn-into-meme").click();
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/meme$`));
  // Drawn here, from the owner's unmarked picture, with "Made with AI" drawn over it on the canvas only.
  await expect(page.locator('canvas[aria-label="Meme preview"]')).toHaveAttribute("data-made-with-ai", "true", { timeout: 15_000 });
  await expect.poll(() => originals.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(originals.at(-1)).toMatch(new RegExp(`/api/memes/ai-picture/77/original\\?factId=${FACT_ID}$`));
  expect(previews, "no server-drawn preview").toEqual([]);
});

// ── Fact of the Day's two buttons (launch Phase 12, increment 2) ────────────
// "Send this to a friend" lands on the fact's page with ?share=1, and
// "Overhype It" on its Overhype page with ?who=someone; each must
// work signed out and signed in (plan *Fact of the Day*). The email's campaign
// tags ride along and must survive.
const TAGS = "utm_source=email&utm_medium=email&utm_campaign=fact_of_the_day";

for (const signedIn of [false, true]) {
  const who = signedIn ? "a member" : "a signed-out visitor";

  test(`Fact of the Day's "Send this to a friend" opens the share dialog for ${who}, once, and keeps the campaign tags`, async ({ page }) => {
    if (signedIn) await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    else await seedIdentity(page);
    await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
    await page.goto(`/facts/${FACT_ID}?share=1&${TAGS}`);
    await expect(page.getByRole("dialog").getByText("Who are you sharing with?")).toBeVisible();
    // The flag leaves the address bar (a reload does not reopen it); the tags stay.
    await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}\\?${TAGS}$`));
    await page.keyboard.press("Escape");
    await expect(page.getByText("Who are you sharing with?")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("fact-overhype-me")).toBeVisible();
    await expect(page.getByText("Who are you sharing with?")).toHaveCount(0);
  });

  test(`Fact of the Day's "Overhype It" opens the Overhype page on Someone Else for ${who}`, async ({ page }) => {
    if (signedIn) await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    else await seedIdentity(page);
    await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
    await stubOverhypes(page);
    await page.goto(`/facts/${FACT_ID}/overhype?who=someone&${TAGS}`);
    if (signedIn) await expect(page.getByTestId("ai-picture-flow")).toBeVisible();
    if (signedIn) {
      await expect(page.getByTestId("ai-picture-who-someone")).toHaveAttribute("aria-checked", "true");
      await expect(page.getByText("What name and pronoun should we use?")).toBeVisible();
    } else {
      // Signed out, it is Create account, as "Overhype me" is, and signing up
      // brings them back here, on Someone Else (Issue #1731, version 3).
      await page.waitForURL((u) => u.pathname === "/signup" && (u.searchParams.get("from") ?? "").startsWith(`/facts/${FACT_ID}/overhype?who=someone`));
      await expect(page.getByText("To create an Overhype, you'll need to create an account first.")).toBeVisible();
    }
  });
}

test("Fact of the Day's \"Overhype It\" lands on Me while Someone Else is switched off (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1)", async ({ page }) => {
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  await stubOverhypes(page, { someoneElse: { available: false, reason: "off", message: null } });
  await page.goto(`/facts/${FACT_ID}/overhype?who=someone&${TAGS}`);
  await expect(page.getByTestId("ai-picture-flow")).toBeVisible();
  await expect(page.getByTestId("ai-picture-who-me")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("ai-picture-who-someone")).toHaveCount(0);
  await expect(page.getByText("What name and pronoun should we use?")).toHaveCount(0);
});

test("an older Overhype's \"Made with AI\" label sits on the picture's lower-left corner, and the picture fills its space, at a laptop's, an iPad's and a phone's width, landscape or portrait, for its owner (#1472; plan PLAN_ITEM_PAGES.md)", async ({ page }) => {
  // A picture made before drawn marks (no `marked`), so the page lays the label over it. The owner's
  // column (Share, What now?, the meme button, the switch, Delete) is taller than a landscape picture
  // at an iPad's width: the label must follow the picture, not the row.
  const picture = (w: number, h: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#4a7"/></svg>`;
  let size = { w: 1600, h: 1200 };
  await page.route(/\/api\/overhypes\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: picture(size.w, size.h) }));
  await page.route(new RegExp(`/api/overhypes/${SLUG}$`), (r) => json(r, overhypePage(true)));
  await page.route(/\/api\/share-copy\//, (r) => json(r, {}, 404));

  for (const viewport of [{ width: 1280, height: 720 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
    for (const shape of [{ w: 1600, h: 1200 }, { w: 1024, h: 1536 }]) {
      size = shape;
      await page.setViewportSize(viewport);
      await page.goto(`/o/${SLUG}`);
      const image = page.getByTestId("overhype-image");
      await expect(image).toBeVisible();
      await expect.poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(shape.w);
      const label = page.getByTestId("made-with-ai");
      await expect(label).toBeVisible();
      const pic = (await image.boundingBox())!;
      const tag = (await label.boundingBox())!;
      const where = `${viewport.width}px wide, a ${shape.w}×${shape.h} picture`;
      expect(tag.y, `the label is inside the picture, ${where}`).toBeGreaterThanOrEqual(pic.y);
      expect(tag.y + tag.height, `the label's foot is on the picture, ${where}`).toBeLessThanOrEqual(pic.y + pic.height);
      expect(pic.y + pic.height - (tag.y + tag.height), `the label hugs the picture's foot, ${where}`).toBeLessThan(16);
      expect(tag.x - pic.x, `the label hugs the picture's left edge, ${where}`).toBeGreaterThanOrEqual(0);
      expect(tag.x - pic.x, `the label hugs the picture's left edge, ${where}`).toBeLessThan(16);
      expect(pic.x + pic.width, `the picture stays within the page, ${where}`).toBeLessThanOrEqual(viewport.width);
      await expectPictureFillsItsSpace(page, "overhype", shape, where);
    }
  }
});

// The share dialog shows the fact being shared (Issue #1526, plan
// docs/plans/PLAN_SHARE_DIALOG_FACT.md): on arrival from "Send this to a
// friend" it reads the fact about a stand-in, then about the person typed in,
// never the sender, and the link it sends is still the fact's own (C1: no unit
// test catches the fact page dropping its `path`).
test("the share dialog from \"Send this to a friend\" shows the fact for the recipient, and its link is the fact's", async ({ page }) => {
  await seedIdentity(page, "Quintessa Sender", "she/her");
  await page.addInitScript(() => {
    (window as unknown as { __opened: string[] }).__opened = [];
    window.open = ((url?: string | URL) => { (window as unknown as { __opened: string[] }).__opened.push(String(url)); return null; }) as typeof window.open;
  });
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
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
});

test("on a phone, a long fact shows in full in the share dialog and the name field and Next stay reachable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await seedIdentity(page);
  const long = Array.from({ length: 12 }, (_, i) => `{NAME} once out-lifted forklift number ${i + 1} before breakfast.`).join(" ");
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: long, canOverhype: true })] });
  await page.goto(`/facts/${FACT_ID}?share=1`);
  const dialog = page.getByRole("dialog");
  const fact = dialog.getByTestId("share-modal-fact");
  await expect(fact).toContainText("forklift number 12 before breakfast.");
  const name = dialog.getByPlaceholder(/e\.g\. David/);
  await name.scrollIntoViewIfNeeded();
  await expect(name).toBeInViewport();
  await name.fill("Raena");
  await expect(fact).toContainText("Raena once out-lifted forklift number 12");
  const next = dialog.getByRole("button", { name: /next/i });
  await next.scrollIntoViewIfNeeded();
  await expect(next).toBeInViewport();
  await next.click();
  await expect(dialog.getByTestId("share-options")).toBeVisible();
});

test("on a phone, Report a Bug sits in the Overhype page's top bar and never over Make it (launch Phase 17, increment 7; David's F49)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  await stubOverhypes(page);
  await page.goto(`/facts/${FACT_ID}`);
  const { actor } = await startSentryFeedback(page);
  await expect(actor, "the floating button shows on the fact page").toBeVisible();

  await navigateInApp(page, `/facts/${FACT_ID}/overhype`);
  const flow = page.getByTestId("ai-picture-flow");
  await expect(flow).toBeVisible();
  const make = page.getByTestId("ai-picture-confirm");
  await expect(make).toBeVisible();
  await expect(page.getByTestId("ai-picture-report-bug"), "Report a Bug is in the top bar").toBeVisible();
  await expect(actor, "the floating button is hidden while the page is open").toBeHidden();
  // Make it level with where the floating button sits, which covered its left end.
  await scrollLevelWith(flow, make, actor);
  expect(await tappableAcross(page, make), "nothing covers Make it").toBe(true);

  await page.getByTestId("ai-picture-back").click();
  await expect(flow).toHaveCount(0);
  await expect(actor, "the floating button is back once the page closes").toBeVisible();
});
