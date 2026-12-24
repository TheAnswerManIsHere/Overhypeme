/**
 * Acceptance tests for "an upgrade never costs a member their place or their
 * work", increment 1: the way to Pricing, through sign-in and checkout, and
 * back (docs/plans/PLAN_UPGRADE_RETURN.md, Issue #1566, W17). LOCKED once
 * merged: each test maps to one plan item in .agents/acceptance/upgrade-return.json.
 */
import { type Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { followSeededInvite } from "../helpers/seedInvite";
import { TEST_ACCOUNT_PASSWORD, currentUser } from "../helpers/testAccounts";
import {
  FACT, SOON, address, backAt, backLink, buy, cardForm, choose, confirmPhoto, createAccountHere, deliver, emailedAddress, expire, footer, giveHypium, headerBalance, hypiumOf,
  mayBuy, member, newBrowser, newPhoto, overhypesOf, pay, payAtTheBank, pressLocked, returnUrlOf, setUp, signInHere, signOut, takeOffer, account, type Person, type Purchase,
} from "./purchaseKit";

// Every test has members of its own, so they may run side by side.
test.describe.configure({ mode: "parallel" });
// Each person's browser goes with its test. Left open, its pages keep asking and drawing beside every test after it.
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });

const overhypePage = `/facts/${FACT}/overhype`;
const lockedPrivate = (page: Page) => page.getByTestId("meme-visibility-private");

/** Open the Legendary offer from the Overhype page's locked Private. */
async function lockedPrivateOffer(page: Page): Promise<void> {
  await page.goto(overhypePage);
  await pressLocked(lockedPrivate(page));
  await takeOffer(page);
}

// ── Back where they were ─────────────────────────────────────────────

const ways: Array<{ from: string; at: string; by: (page: Page) => Promise<void>; what: Purchase }> = [
  { from: "the balance in the header, over a Library tab", at: "/library?tab=memes", by: async (p) => { await p.goto("/library?tab=memes"); await headerBalance(p); }, what: "pack" },
  { from: "the footer, under a search with punctuation", at: "/search?q=a%26b%3Dc%3F%23d", by: async (p) => { await p.goto("/search?q=a%26b%3Dc%3F%23d"); await footer(p); }, what: "annual" },
];
for (const way of ways) {
  test(`${way.what} bought from ${way.from} ends on that page, saying what was bought`, async ({ browser }) => {
    const { page } = await member(browser, "way");
    await way.by(page);
    await obligation("PI-1", async () => {
      await buy(page, way.what);
      await backAt(page, way.at, way.what);
    });
  });
}

test("buying from a help answer ends on that answer, and from Profile's membership section on that section", async ({ browser }) => {
  const { page } = await member(browser, "section");
  await page.goto("/help/hypium-and-membership");
  await page.locator('main a[data-app-link="/pricing"], [data-app-link="/pricing"]').first().click();
  await expect(page.getByTestId("pricing-page")).toBeVisible();
  await obligation("PI-1", async () => {
    await buy(page, "pack");
    await backAt(page, "/help/hypium-and-membership", "pack");
    await page.goto("/profile#membership");
    await page.getByTestId("membership-go-legendary").click();
    await buy(page, "monthly");
    await backAt(page, "/profile");
    await expect.poll(() => new URL(page.url()).hash, SOON).toBe("#membership");
  });
});

test("a payment a bank finishes in another tab ends on the page they left, and Stripe is told nothing about that page", async ({ browser }) => {
  const person = await member(browser, "bank");
  const at = "/search?q=my%20secret%20search";
  await person.page.goto(at);
  await footer(person.page);
  await choose(person.page, "monthly");
  await cardForm(person.page);
  await payAtTheBank(person.session);
  const url = await returnUrlOf(person.session);
  await obligation("PI-1", async () => {
    expect([...url.searchParams.keys()].sort(), "only the price and the attempt").toEqual(["attempt", "price"]);
    expect(decodeURIComponent(url.href)).not.toContain("secret");
    const other = await person.tab();
    await other.goto(url.pathname + url.search);
    await backAt(other, at, "monthly");
  });
});

test("a checkout that timed out, started again, still ends on the page they left", async ({ browser }) => {
  const person = await member(browser, "expired");
  await lockedPrivateOffer(person.page);
  await choose(person.page, "monthly");
  await cardForm(person.page);
  await expire(person.session);
  await person.page.reload();
  await person.page.getByTestId("checkout-start-again").click();
  await obligation("PI-1", async () => {
    await pay(person.page);
    await backAt(person.page, overhypePage, "monthly");
  });
});

// ── Ready, and not chosen ────────────────────────────────────────────

test("on return the locked feature works without a reload, nothing is chosen, and nothing was made", async ({ browser }) => {
  const person = await member(browser, "ready");
  const { page } = person;
  await lockedPrivateOffer(page);
  await obligation("PI-2", async () => {
    await buy(page, "monthly");
    await backAt(page, overhypePage, "monthly");
    await expect(page.getByTestId("meme-visibility-public")).toHaveAttribute("aria-pressed", "true");
    await expect(lockedPrivate(page)).not.toHaveAttribute("aria-disabled", "true", SOON);
    // Every look is open, and none was picked.
    await expect(page.getByTestId("ai-picture-style")).toHaveValue("");
    await expect(page.getByTestId("ai-picture-style").locator("option", { hasText: "(Legendary)" })).toHaveCount(0, SOON);
    // The watermark can come off, and is still on.
    await expect(page.getByTestId("watermark-checkbox-input")).toBeEnabled();
    await expect(page.getByTestId("watermark-checkbox-input")).toBeChecked();
    expect(overhypesOf(person.email), "no Overhype was started").toBe(0);
    await lockedPrivate(page).click();
    await expect(lockedPrivate(page)).toHaveAttribute("aria-pressed", "true");
  });
});

// ── Hypium still on its way ──────────────────────────────────────────

const onItsWay = (page: Page) => page.getByText(/your hypium is on its way/i).first();
const nothingToSpend = (page: Page) => page.getByTestId("out-of-credits-offer");
const cost = (page: Page) => page.getByTestId("ai-picture-cost");

/** Nothing but the Hypium was missing: with it, the Overhype can be made. */
const canBeMade = (page: Page) => expect(page.getByTestId("ai-picture-confirm")).toBeEnabled(SOON);

/** Out of Hypium on the Overhype page, with a photo that can be drawn, go Legendary from there. */
async function legendaryForHypium(person: Person): Promise<void> {
  await person.page.goto(overhypePage);
  await person.page.getByRole("button", { name: "Upload new" }).click();
  await person.page.locator('input[type="file"]').first().setInputFiles(newPhoto());
  await confirmPhoto(person.page);
  await person.page.getByRole("button", { name: "My photos" }).click();
  await expect(person.page.locator('[data-testid="ai-picture-flow"] button:has(img[src*="/objects/uploads/"])')).toHaveCount(1);
  await expect(person.page.getByTestId("ai-picture-confirm")).toBeDisabled();
  await person.page.getByTestId("out-of-credits-legendary").click();
  await expect(person.page.getByTestId("pricing-page")).toBeVisible();
}

test("Hypium that arrives after the member is back: the page says so, sells nothing more, and is ready when it lands", async ({ browser }) => {
  const person = await member(browser, "late");
  const { page } = person;
  person.tellServerAtOnce = false;
  await legendaryForHypium(person);
  await obligation("PI-3", async () => {
    await buy(page, "monthly");
    await backAt(page, overhypePage);
    await expect(onItsWay(page)).toBeVisible(SOON);
    await expect(nothingToSpend(page)).toHaveCount(0);
    expect(hypiumOf(person.email)).toBe(0);
    await deliver(person.session);
    await expect(cost(page)).toContainText("19 Hy left after", SOON);
    await expect(onItsWay(page)).toHaveCount(0);
    await canBeMade(page);
  });
});

test("Hypium that had already arrived: the page never says it is on its way", async ({ browser }) => {
  const person = await member(browser, "early");
  const { page } = person;
  // Whether it was ever said, however briefly: a look afterwards would wait for it to go.
  let said = false;
  await page.exposeFunction("saidOnItsWay", () => { said = true; });
  await page.addInitScript(() => {
    const look = () => { if (/your hypium is on its way/i.test(document.body?.textContent ?? "")) (window as unknown as { saidOnItsWay: () => void }).saidOnItsWay(); };
    new MutationObserver(look).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await legendaryForHypium(person);
  await obligation("PI-3", async () => {
    await buy(page, "monthly");
    await backAt(page, overhypePage, "monthly");
    await expect(cost(page)).toContainText("19 Hy left after", SOON);
    await expect(onItsWay(page)).toHaveCount(0);
    await canBeMade(page);
    await expect(nothingToSpend(page)).toHaveCount(0);
    expect(said, "never said, not even for a moment").toBe(false);
  });
});

test("Hypium that takes more than a minute still arrives by itself, and another grant meanwhile is not taken for it", async ({ browser }) => {
  const person = await member(browser, "slow");
  const { page } = person;
  person.tellServerAtOnce = false;
  // The minute is the page's own, which decides when it asks again; the server keeps no time of its own for this.
  await page.clock.install();
  /** This long passes on the page, and the question that brings is asked and answered. */
  const askedAgainAfter = async (ms: number) => {
    const answered = page.waitForResponse((r) => r.url().includes("/api/stripe/checkout/attempt?"), SOON);
    await page.clock.fastForward(ms);
    await (await answered).finished();
    // One more read, begun after that answer and over after the page has acted on it: its next question is then set.
    await page.evaluate(async () => { await (await fetch("/api/config")).text(); });
  };
  await legendaryForHypium(person);
  await obligation("PI-3", async () => {
    await buy(page, "monthly");
    await backAt(page, overhypePage);
    await expect(onItsWay(page)).toBeVisible(SOON);
    giveHypium(person.email, 1);
    // Asked again past the minute, and again after that, which it does only while it is still waiting.
    await askedAgainAfter(70_000);
    await askedAgainAfter(45_000);
    await expect(onItsWay(page)).toBeVisible();
    // From the delivery until the words are gone, no more than 45 seconds of the page's own time, waits for its answers included.
    const pageTime = () => page.evaluate(() => Date.now());
    let asked = false;
    page.on("request", (r) => { asked ||= r.url().includes("/api/stripe/checkout/attempt?"); });
    await deliver(person.session);
    const delivered = await pageTime();
    const left = async () => 45_000 - (await pageTime() - delivered);
    for (let ms = await left(); !asked && ms > 0 && await onItsWay(page).count() > 0; ms = await left()) {
      await page.clock.fastForward(Math.min(2_000, ms));
      await page.waitForTimeout(100); // for a question that has just come due to be sent
    }
    await expect(onItsWay(page), "gone within 45 seconds of the page's own time").toHaveCount(0, { timeout: Math.max(1_000, await left()) });
    expect(await left(), "and not after them").toBeGreaterThanOrEqual(0);
    await expect(cost(page)).toContainText("20 Hy left after", SOON);
    await canBeMade(page);
  });
});

// ── Signed out ───────────────────────────────────────────────────────

const annualSummary = (page: Page) => page.getByTestId("checkout-summary-detail").filter({ hasText: /billed yearly/i });

test("signed out, Annual goes through signing in to Annual's checkout, and back to the page they were on", async ({ browser }) => {
  const person = await newBrowser(browser, account("signin"));
  const { page } = person;
  await page.goto("/search?q=forklift");
  await footer(page);
  await choose(page, "annual");
  await obligation("PI-4", async () => {
    await signInHere(page, person.email);
    await expect(annualSummary(page)).toBeVisible(SOON);
    await pay(page);
    await backAt(page, "/search?q=forklift", "annual");
  });
});

test("signed out with no account, Annual goes through creating one to Annual's checkout, and back to the page they were on", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page } = await newBrowser(browser);
  const email = address("newmember");
  const since = new Date();
  await followSeededInvite(page);
  await page.goto("/search?q=forklift");
  await footer(page);
  await choose(page, "annual");
  await createAccountHere(page, email);
  const link = await emailedAddress(email, "/verify-email", since);
  mayBuy(email);
  await obligation("PI-4", async () => {
    await page.goto(link);
    await setUp(page);
    await page.getByRole("button", { name: /skip/i }).click();
    await expect(annualSummary(page)).toBeVisible(SOON);
    await pay(page);
    await backAt(page, "/search?q=forklift", "annual");
  });
});

test("signed out, a Hypium pack goes through signing in to the pack's checkout", async ({ browser }) => {
  const person = await newBrowser(browser, account("signinpack"));
  await person.page.goto("/pricing");
  await choose(person.page, "pack");
  await obligation("PI-4", async () => {
    await signInHere(person.page, person.email);
    await expect(person.page.getByTestId("checkout-summary-name")).toHaveText(/hypium pack/i, SOON);
    await expect(person.page.getByTestId("checkout-quantity")).toBeVisible();
  });
});

test("signed out with the password forgotten: after resetting it from the email, in another tab, the chosen checkout is next", async ({ browser }) => {
  const person = await newBrowser(browser, account("reset"));
  const { page } = person;
  const since = new Date();
  await page.goto("/search?q=forklift");
  await footer(page);
  await choose(page, "annual");
  await page.getByRole("tab", { name: /sign in/i }).click();
  await page.getByRole("button", { name: /forgot/i }).or(page.getByRole("link", { name: /forgot/i })).click();
  await page.getByPlaceholder("your@email.com").fill(person.email);
  await page.getByRole("button", { name: /send reset link/i }).click();
  await expect(page.getByText(/check your inbox/i)).toBeVisible();
  const link = await emailedAddress(person.email, "/reset-password", since);
  const password = "a-new-password-1";
  const other = await person.tab();
  await obligation("PI-4", async () => {
    // Going back to sign in keeps the choice too.
    await page.getByRole("button", { name: /back to sign in/i }).click();
    await expect(page).toHaveURL(/\/login\?/);
    await other.goto(link);
    await other.getByPlaceholder("Min 8 characters").fill(password);
    await other.getByPlaceholder("Repeat your new password").fill(password);
    await other.locator('[type="submit"]').click();
    await signInHere(other, person.email, password);
    await expect(annualSummary(other)).toBeVisible(SOON);
    await pay(other);
    await backAt(other, "/search?q=forklift", "annual");
    // It is finished with: a later sign-in of its own does not pick it up.
    await signOut(other);
    await other.goto("/login");
    await signInHere(other, person.email, password);
    await expect.poll(() => new URL(other.url()).pathname, SOON).toBe("/");
  });
});

// ── Not buying after all ─────────────────────────────────────────────

test("Pricing leads back without buying, and still does after looking at checkout", async ({ browser }) => {
  const { page } = await member(browser, "back");
  await page.goto("/library?tab=memes");
  await footer(page);
  await obligation("PI-5", async () => {
    await choose(page, "monthly");
    await cardForm(page);
    await page.getByTestId("checkout-back").click();
    await expect(page.getByTestId("pricing-page")).toBeVisible();
    await backLink(page).click();
    await backAt(page, "/library?tab=memes");
  });
});

test("backing out of signing in leads to Pricing, which still leads back", async ({ browser }) => {
  const { page } = await newBrowser(browser);
  await page.goto("/search?q=forklift");
  await footer(page);
  await choose(page, "monthly");
  await expect(page.getByRole("tab", { name: /sign in/i })).toBeVisible();
  await obligation("PI-5", async () => {
    await page.getByRole("button", { name: /go back/i }).or(page.getByRole("link", { name: /go back/i })).click();
    await expect(page.getByTestId("pricing-page")).toBeVisible(SOON);
    await backLink(page).click();
    await backAt(page, "/search?q=forklift");
  });
});

test("signing in through a new Google account and choosing Not now on connecting it leads to Pricing, which still leads back", async ({ browser }) => {
  const existing = account("connects");
  const { page } = await newBrowser(browser);
  await page.goto("/search?q=forklift");
  await footer(page);
  await choose(page, "monthly");
  await page.getByRole("tab", { name: /sign in/i }).click();
  const opened = page.waitForEvent("popup");
  await page.getByRole("button", { name: /with google/i }).click();
  const google = await opened;
  await google.getByLabel("Email", { exact: true }).fill(address("google"));
  const closed = google.waitForEvent("close");
  await google.getByRole("button", { name: "Approve" }).click().catch(() => undefined);
  await closed;
  await page.getByTestId("sign-in-connect-existing").click();
  await page.getByLabel("Email", { exact: true }).fill(existing);
  await page.getByLabel("Password", { exact: true }).fill(TEST_ACCOUNT_PASSWORD);
  await page.locator('[type="submit"]').click();
  await expect(page.getByTestId("sign-in-connect-confirm")).toBeVisible(SOON);
  await obligation("PI-5", async () => {
    await page.getByTestId("sign-in-connect-not-now").click();
    await expect(page.getByTestId("pricing-page")).toBeVisible(SOON);
    await backLink(page).click();
    await backAt(page, "/search?q=forklift");
  });
});

// ── Unchanged ────────────────────────────────────────────────────────

test("Pricing opened on its own ends as before: a membership on Profile, a pack on Pricing, whatever was left unfinished earlier in the tab", async ({ browser }) => {
  const { page } = await member(browser, "alone");
  await lockedPrivateOffer(page);
  await choose(page, "pack");
  await cardForm(page);
  await obligation("MNC-1", async () => {
    await page.goto("/pricing");
    // Once Pricing is there to have one.
    await expect(page.getByTestId("pricing-offer-pack-price")).toBeVisible(SOON);
    await expect(backLink(page)).toHaveCount(0);
    await buy(page, "pack");
    await expect(page.getByTestId("credit-pack-confirmed")).toContainText("10 Hy added", SOON);
    expect(new URL(page.url()).pathname).toBe("/pricing");
    await page.goto("/pricing");
    await buy(page, "monthly");
    await page.waitForURL((u) => u.pathname === "/profile");
    await expect(page.getByText("You're now Legendary! Your membership is active.")).toBeVisible(SOON);
  });
});

test("prices, who may buy, and one payment for one purchase are unchanged", async ({ browser }) => {
  const person = await member(browser, "same");
  const { page } = person;
  const refused = await member(browser, "nottester", { mayNotBuy: true });
  await obligation("MNC-2", async () => {
    await page.goto("/pricing");
    await expect(page.getByTestId("pricing-offer-pack-price")).toHaveText("$2.99");
    await expect(page.getByTestId("pricing-offer-legendary-price")).toContainText("$4.99");
    await choose(page, "pack");
    await cardForm(page);
    const checkout = page.url();
    await page.reload();
    await cardForm(page);
    expect(person.sessions, "a reload is the same purchase").toHaveLength(1);
    await pay(page);
    await expect.poll(() => hypiumOf(person.email), SOON).toBe(10);
    await page.goto(checkout);
    await expect(page.getByTestId("stripe-stub-form")).toHaveCount(0);
    await page.waitForTimeout(3_000);
    expect(hypiumOf(person.email), "granted once").toBe(10);
    expect((await currentUser(page))?.["membershipTier"]).not.toBe("legendary");

    await refused.page.goto("/pricing");
    await choose(refused.page, "monthly");
    await expect(refused.page.getByTestId("checkout-refused")).toHaveText("Buying is open to testers only right now.");
  });
});
