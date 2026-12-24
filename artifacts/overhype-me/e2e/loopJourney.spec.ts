/**
 * The loop journey (launch Phase 6, increment 3; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md §3 and its Testing Plan): a sender makes
 * a meme captioned for a friend through the builder's Me / Someone Else
 * control, and shares it and a fact through the real share control; a fresh
 * signed-out browser opens the shared meme, an Overhype and the fact, taps the
 * one button, registers, confirms, onboards and lands on the destination
 * Q3: 3 names — the meme builder from a meme or a fact's Make a meme, the
 * fact's Overhype page from an Overhype — with the fact chosen.
 *
 * Runs against the production-mode stack (as authJourney.spec.ts does): the
 * sign-up, the stored return-to, the email confirmation and onboarding are the
 * real server's. That stack's database holds no facts, memes or Overhypes, so
 * their reads, and the meme save, are typed stubs here; that the server bakes
 * the caption's name into the meme and leaves the saver's account alone is
 * held by the API suite (`createMemeRecord.test.ts`).
 */
import { expect, test, type Browser, type Page, type Route } from "@playwright/test";
import { NO_REACTIONS, factDetail, memeDetail, stubPublicFacts } from "./helpers/apiStubs";
import { dismissedNoticesState } from "./helpers/dismissedNotices";
import { mailSinkDir, waitForEmailLink } from "./helpers/mailSink";
import { clickFinishSetUp } from "./helpers/finishSetUp";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, currentUser, signInThroughForm } from "./helpers/testAccounts";
import { POOL_INVITEE, followSeededInvite } from "./helpers/seedInvite";

const FACT_ID = 6301;
// Its words change with the pronouns, so the meme builder asks for a friend's.
const FACT_TEXT = "{NAME} taught a shark to apologise to {OBJ}.";
const MEME_SLUG = "loopmeme01";
const OVERHYPE_SLUG = "loopohyp01";
const PASSWORD = "loop-journey-password-1";
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

const fact = factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true });

/** The saved meme, as GET /api/memes/:slug returns it, captioned for Sam. */
function savedMeme(createdById: string) {
  return memeDetail({
    id: 901, factId: FACT_ID, permalinkSlug: MEME_SLUG, factText: "Sam taught a shark to apologise to her.",
    createdById, createdByName: PAID_ACCOUNT.displayName, isPublic: true,
  });
}

/** Someone else's public Overhype of the fact, as a visitor reads it. */
const overhype = {
  slug: OVERHYPE_SLUG, factId: FACT_ID, factText: "Rex taught a shark to apologise to them.", imageUrl: `/api/overhypes/${OVERHYPE_SLUG}/image`,
  aspectRatio: "landscape", isPublic: true, ownerName: "Pat", createdAt: "2026-12-01T00:00:00Z", isOwner: false, marked: true,
  id: 9301, ...NO_REACTIONS,
};

const upload = {
  objectPath: "/objects/uploads/sender.jpg", width: 800, height: 800, isLowRes: false, fileSizeBytes: 1, createdAt: "2026-01-01T00:00:00Z",
  transform: null, sourceObjectPath: null, factId: null, transformParamsHash: null, isProfile: true,
};

/**
 * Every read the shared pages and the two destinations make that this stack
 * cannot answer: the fact, the meme (owned by `memeOwner`), the Overhype,
 * the member's photos and pictures, and images.
 */
async function stubLoopReads(page: Page, memeOwner: string): Promise<void> {
  await stubPublicFacts(page, { facts: [fact], memeDetails: [savedMeme(memeOwner)] });
  await page.route(/\/api\/memes\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/overhypes\/[^/]+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(new RegExp(`/api/overhypes/${OVERHYPE_SLUG}$`), (r) => json(r, overhype));
  await page.route(/\/api\/storage\/objects\//, (r) => r.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await page.route(/\/api\/users\/me\/uploads(\?.*)?$/, (r) => json(r, { uploads: [upload], uploadCount: 1, maxUploads: 5, displayLimit: 5, nextCursor: null }));
  await page.route(/\/api\/users\/me\/ai-images/, (r) => json(r, { images: [], nextCursor: null }));
  await page.route(/\/api\/member-pictures$/, (r) => json(r, { pictures: [], credits: 1 }));
  await page.route(/\/api\/look-styles$/, (r) => json(r, []));
  await page.route(new RegExp(`/api/facts/${FACT_ID}/picture-options$`), (r) => json(r, {
    gags: [{ gagId: 9, slot: 1, description: "{NAME} lectures the shark.", examples: { male: null, female: null, pet: null } }],
    choice: false, credits: 1, nextIsFree: true, someoneElse: { available: true, reason: null, message: null },
  }));
  await page.route(/\/api\/share-copy\//, (r) => json(r, {}, 404));
}

/** The link the share control's Copy link put on the clipboard. */
async function copiedLink(page: Page): Promise<string> {
  await page.getByTestId("share-modal-copy-link").click();
  await expect(page.getByTestId("share-modal-copy-link")).toHaveText(/copied/i);
  return page.evaluate(() => navigator.clipboard.readText());
}

/**
 * A new person, in a browser that has never been here: registers through the
 * real form from wherever the button sent them (checking the name the form
 * starts from: the invite's, #1600), confirms through the captured email, onboards, and lands
 * where the sign-up recorded.
 */
async function registerConfirmOnboard(page: Page, email: string, name: string): Promise<void> {
  // Issue #1541: the button lands on Create account, already selected, with
  // Sign in beside it; nothing is clicked to get there.
  await expect(page).toHaveURL(/\/signup\?from=/);
  await expect(page.getByRole("tab", { name: "Create account" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Sign in" })).toBeVisible();
  // Without an invite the side offers no form, only the invite panel (#1816).
  await expect(page.getByTestId("invite-only-panel")).toBeVisible();
  await expect(page.getByPlaceholder("your@email.com")).toHaveCount(0);
  // The new person follows an invite, as everyone joining Seed does (launch
  // Phase 18), and comes back to the page, which now offers the form.
  await followSeededInvite(page);
  await page.reload();
  const registeredAt = new Date();
  // The invite's name fills First and Last, ahead of any name this browser was
  // personalized with, and Display Name starts as the two (#1600).
  const invited = `${POOL_INVITEE.firstName} ${POOL_INVITEE.lastName}`;
  await expect(page.getByPlaceholder("First"), "what the sign-up form starts from").toHaveValue(POOL_INVITEE.firstName);
  await expect(page.getByPlaceholder(/How facts will address you/), "what the sign-up form starts from").toHaveValue(invited);
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByPlaceholder(/How facts will address you/).fill(name);
  await page.getByPlaceholder("First").fill(name);
  await page.getByPlaceholder("Last").fill("Newcomer");
  await page.getByPlaceholder("Min 8 characters").fill(PASSWORD);
  await page.getByRole("button", { name: /create account/i }).click();
  await expect(page.getByRole("heading", { name: "CHECK YOUR EMAIL" })).toBeVisible();

  await page.goto(await waitForEmailLink({ to: email, linkPath: "/verify-email", since: registeredAt }));
  await expect(page.getByRole("heading", { name: /one quick set-up/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "they/them" }).click();
  await page.getByLabel("Month", { exact: true }).fill("6");
  await page.getByLabel("Day", { exact: true }).fill("15");
  await page.getByLabel("Year", { exact: true }).fill("1990");
  await page.getByTestId("onboard-legal-agree").check();
  await clickFinishSetUp(page);
  await page.getByRole("button", { name: "Skip for now" }).click();
}

/** A browser that has never been here (only the analytics notice dismissed, as every spec's is). */
async function freshVisitor(browser: Browser, baseURL: string | undefined, memeOwner: string): Promise<Page> {
  const context = await browser.newContext({ baseURL, storageState: dismissedNoticesState(baseURL ?? "") });
  const page = await context.newPage();
  await stubLoopReads(page, memeOwner);
  return page;
}

/** The meme builder, signed in, on this fact. */
async function expectBuilderOnFact(page: Page): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/meme$`), { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Make my meme" })).toBeVisible();
  await expect(page.getByTestId("caption-who")).toBeVisible();
}

test.describe("the loop journey (launch Phase 6, increment 3)", () => {
  test.describe.configure({ mode: "serial" });

  let memeLink = "";
  let factLink = "";
  let senderId = "";

  test("a sender makes a meme captioned for a friend, and shares it and a fact", async ({ page, context }) => {
    mailSinkDir(); // fail fast, with the reason, when not given the production-mode stack
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    const sender = await currentUser(page);
    senderId = String(sender?.["id"]);
    await stubLoopReads(page, senderId);
    const saves: Array<Record<string, unknown>> = [];
    await page.route(/\/api\/memes$/, (r) => {
      if (r.request().method() !== "POST") return r.continue();
      saves.push(r.request().postDataJSON() as Record<string, unknown>);
      return json(r, { id: 901, memeId: 901, permalinkSlug: MEME_SLUG, slug: MEME_SLUG, permalinkUrl: `/m/${MEME_SLUG}`, imageUrl: `/api/memes/${MEME_SLUG}/image` }, 201);
    });

    // The builder, on Someone Else: Sam, she/her.
    await page.goto(`/facts/${FACT_ID}/meme`);
    await expect(page.getByTestId("caption-who-me")).toHaveAttribute("aria-checked", "true");
    await page.getByTestId("caption-who-someone").click();
    await page.getByTestId("caption-someone-name").fill("Sam");
    await page.getByTestId("caption-someone-pronouns").selectOption("she/her");
    const confirm = page.getByTestId("photo-confirmation-confirm");
    const make = page.getByRole("button", { name: "Make my meme" });
    await expect(make).toBeEnabled({ timeout: 15_000 });
    await make.click();
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await expect(page).toHaveURL(new RegExp(`/m/${MEME_SLUG}$`), { timeout: 15_000 });
    expect(saves).toHaveLength(1);
    expect(saves[0], "the meme carries the friend's name and pronouns").toMatchObject({ name: "Sam", pronouns: "she/her" });
    const after = await currentUser(page);
    expect({ displayName: after?.["displayName"], pronouns: after?.["pronouns"] }, "the sender's account is unchanged")
      .toEqual({ displayName: sender?.["displayName"], pronouns: sender?.["pronouns"] });

    // The real share control on the meme, then on the fact, named for Sam.
    await page.getByTestId("meme-share").click();
    memeLink = await copiedLink(page);
    expect(new URL(memeLink).pathname).toBe(`/m/${MEME_SLUG}`);
    await page.keyboard.press("Escape");

    await page.goto(`/facts/${FACT_ID}`);
    await page.getByRole("button", { name: /^share$/i }).first().click();
    await page.getByPlaceholder("e.g. David, Raena, Sam…").fill("Sam");
    await page.getByRole("button", { name: "she/her" }).click();
    await page.getByRole("button", { name: /^next/i }).click();
    factLink = await copiedLink(page);
    expect(new URL(factLink).pathname).toBe(`/facts/${FACT_ID}`);
    expect(new URL(factLink).searchParams.get("displayName")).toBe("Sam");
    expect(new URL(factLink).searchParams.get("pronouns")).toBe("she/her");
  });

  test("a new person opens the shared meme, taps Make your own, signs up, and lands in the meme builder on that fact", async ({ browser, baseURL }) => {
    test.skip(!memeLink, "needs the sender's link");
    const page = await freshVisitor(browser, baseURL, senderId);
    await page.goto(new URL(memeLink).pathname);
    // Content first (identity flow): the meme, with no name asked.
    await expect(page.getByTestId("identity-name-input")).toHaveCount(0);
    await page.getByTestId("make-your-own").filter({ visible: true }).click();
    // Straight to Create account, which says why (Issue #1731, version 3).
    await expect(page.getByText("To make your own meme, you'll need to create an account first.")).toBeVisible();
    await registerConfirmOnboard(page, `loop-meme+${Date.now()}@example.test`, "Robin");
    await expectBuilderOnFact(page);
    expect((await currentUser(page))?.["displayName"]).toBe("Robin");
    await page.context().close();
  });

  test("a new person opens a shared Overhype, sees it before any name is asked, taps Make your own, signs up, and lands on the fact's Overhype page", async ({ browser, baseURL }) => {
    const page = await freshVisitor(browser, baseURL, senderId);
    await page.goto(`/o/${OVERHYPE_SLUG}`);
    // Q14: the picture shows first; the name sheet does not cover it.
    await expect(page.getByTestId("overhype-image")).toBeVisible();
    await expect(page.getByTestId("identity-name-input")).toHaveCount(0);
    await page.getByTestId("make-your-own").click();
    // Straight to Create account, which says why (Issue #1731, version 3).
    await expect(page.getByText("To create an Overhype, you'll need to create an account first.")).toBeVisible();
    await registerConfirmOnboard(page, `loop-overhype+${Date.now()}@example.test`, "Jordan");
    await expect(page).toHaveURL(new RegExp(`/facts/${FACT_ID}/overhype$`), { timeout: 30_000 });
    await expect(page.getByTestId("ai-picture-who")).toBeVisible();
    await page.context().close();
  });

  test("a new person opens the fact shared for Sam, makes a meme, signs up, and lands in the builder; the link's name is never saved unless they keep it", async ({ browser, baseURL }) => {
    test.skip(!factLink, "needs the sender's link");
    const page = await freshVisitor(browser, baseURL, senderId);
    const url = new URL(factLink);
    await page.goto(url.pathname + url.search);
    await page.getByTestId("fact-make-meme").click();
    // Straight to Create account, which says why, returning to the builder (Issue #1731, version 3).
    await expect(page.getByText("To make your own meme, you'll need to create an account first.")).toBeVisible();
    // The link's name personalises this browser (identity flow); the invite's
    // name fills the sign-up form ahead of it (#1600), and the account takes
    // whatever the person submits.
    await registerConfirmOnboard(page, `loop-fact+${Date.now()}@example.test`, "Casey");
    await expectBuilderOnFact(page);
    expect((await currentUser(page))?.["displayName"], "the account carries the name the person gave, not the link's").toBe("Casey");
    await page.context().close();
  });

  test("on a browser that has signed in before, reacting on a shared meme still opens Create account (Issue #1541)", async ({ browser, baseURL }) => {
    test.skip(!memeLink, "needs the sender's link");
    const page = await freshVisitor(browser, baseURL, senderId);
    // This device remembers an earlier sign-in, which alone would open Sign in.
    await page.addInitScript(() => window.localStorage.setItem("overhype.lastSignInMethod", "password"));
    await page.goto(new URL(memeLink).pathname);
    await page.getByTestId("reaction-like").filter({ visible: true }).first().click();
    await expect(page).toHaveURL(/\/signup\?from=/);
    await expect(page.getByRole("tab", { name: "Create account" })).toHaveAttribute("aria-selected", "true");
    await page.context().close();
  });
});
