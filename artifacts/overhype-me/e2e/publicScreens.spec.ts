/**
 * Public described screens (#631, Phase 2 increment 8, plan D1 and D8).
 *
 * Each test answers one UAT step's screen clause that used to be deferred to
 * "increment 8 (capture and read)": the step's Expect names the elements, text
 * and states a reader would check, and the test asserts exactly those in a
 * real browser against the dev stack. The step cites its test by name.
 *
 * Data: the dev stack's database has no facts, and an active fact can only be
 * made through the moderation pipeline, which needs AI doubles this stack
 * does not run. So the fact, meme and list endpoints are answered by typed
 * stubs (`helpers/apiStubs.ts`); the session, sign-in, config and every other
 * request reach the real server. What the API returns for these facts is
 * asserted in the API suite, which each step's other clauses cite.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:screens`, with the dev
 * stack up and the E2E test accounts seeded (same prerequisites as the other
 * suites; see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, memeDetail, memeItem, stubPublicFacts } from "./helpers/apiStubs";
import { brandOrangeRgb } from "./helpers/brandTokens";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { seedIdentity } from "./helpers/identity";
import { expectPictureFillsItsSpace } from "./helpers/itemPage";
import { ANALYTICS_NOTICE_STORAGE } from "./helpers/dismissedNotices";
import { boxOf } from "./helpers/box";

const DESKTOP = { width: 1280, height: 900 };

/** Open the meme builder from /facts/:id/meme; it opens directly on the image step. */
async function openImageStep(page: Page, factId: number, query = ""): Promise<void> {
  await page.goto(`/facts/${factId}/meme${query}`);
  await expect(page.getByText("Build your meme", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Make my meme" })).toBeVisible();
}

test.describe("Public described screens", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  // Issue #1616, increment 2: the Facts page's four tabs, each at its own address.
  test("the Facts page opens a tab, each tab asks for its own order at its own address, and back returns to the last", async ({ page }) => {
    const facts = [factDetail({ id: 541, text: "{NAME} lit the sun with a match.", hashtags: ["fire"] })];
    const requested = await stubPublicFacts(page, { facts });
    await seedIdentity(page);
    await page.goto("/");
    // Nothing is hot in the stub, so the bare address opens G.O.A.T.
    await page.waitForURL((u) => u.pathname === "/goat");
    const tabs = page.getByTestId("fact-tabs");
    await expect(tabs.getByRole("link", { name: "G.O.A.T" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { level: 3, name: /lit the sun with a match/i })).toBeVisible();
    await expect(page.getByText("#1").first()).toBeVisible();
    const sorts = () => requested.filter((u) => new URL(u).pathname === "/api/facts").map((u) => new URL(u).searchParams.get("sort"));
    for (const [name, path, sort] of [["Hot Now", "/hot", "trending"], ["Freshly Minted", "/fresh", "newest"], ["Discover", "/discover", "discover"]] as const) {
      await tabs.getByRole("link", { name }).click();
      await page.waitForURL((u) => u.pathname === path);
      await expect(tabs.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
      await expect.poll(sorts).toContain(sort);
    }
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/fresh");
    // The removed controls are gone.
    for (const gone of ["Trending", "For you", "Latest", "Next Random Fact"]) {
      await expect(page.getByRole("button", { name: gone, exact: true })).toHaveCount(0);
    }
  });

  // Walk item W8 (Issue #1566): no # Tags button and no list of hashtags; a card's hashtag still filters, and clears.
  for (const [label, viewport] of [["desktop", DESKTOP], ["phone", { width: 390, height: 844 }], ["phone held sideways", { width: 844, height: 390 }]] as const) {
    test(`a hashtag tapped on a card filters the list and shows under the filter with a way to clear it (${label})`, async ({ page }, info) => {
      await page.setViewportSize(viewport);
      const requested = await stubPublicFacts(page, { facts: [factDetail({ id: 541, text: "{NAME} lit the sun with a match.", hashtags: ["fire"] })] });
      await seedIdentity(page);
      await page.goto("/goat");
      const card = page.getByRole("heading", { level: 3, name: /lit the sun with a match/i });
      await expect(card).toBeVisible();
      await expect(page.getByRole("button", { name: /# tags/i })).toHaveCount(0);
      await expect(page.getByTestId("picked-tags")).toHaveCount(0);
      const lastTag = () => requested.map((u) => new URL(u)).filter((u) => u.pathname === "/api/facts").at(-1)?.searchParams.get("hashtag") ?? null;

      await page.getByRole("link", { name: "#fire" }).first().click();
      const clear = page.getByRole("button", { name: "Clear #fire" });
      await expect(clear).toBeVisible();
      await expect.poll(lastTag).toBe("fire");
      await page.screenshot({ path: info.outputPath("tag-in-force.png") });
      await clear.click();
      await expect(page.getByTestId("picked-tags")).toHaveCount(0);
      await expect(card).toBeVisible();
      expect(new URL(page.url()).searchParams.get("tags")).toBeNull();
    });
  }

  // PR #1640 round 1: scrolled down a long list, the tabs pin below the shell's sticky rows, never under them.
  for (const [label, viewport] of [["desktop", DESKTOP], ["phone", { width: 390, height: 844 }]] as const) {
    test(`the Facts tabs stay visible and clickable when a long list is scrolled (${label})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      const facts = Array.from({ length: 20 }, (_, i) => factDetail({ id: 900 + i, text: `{NAME} scrolls fact ${i}.`, hashtags: ["scroll"] }));
      await stubPublicFacts(page, { facts });
      await seedIdentity(page);
      await page.goto("/goat");
      const tabs = page.getByTestId("fact-tabs");
      await expect(page.getByRole("heading", { level: 3, name: /scrolls fact 0\./i })).toBeVisible();
      // A wheel gesture moves one card (Issue #1738), so the page is scrolled deep directly;
      // the list then settles on the nearest card.
      await page.evaluate(() => window.scrollTo(0, 1500));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
      for (const name of ["Hot Now", "G.O.A.T", "Freshly Minted", "Discover"]) {
        const link = tabs.getByRole("link", { name });
        await link.scrollIntoViewIfNeeded().catch(() => {});
        const topmost = await link.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !!hit && (hit === el || el.contains(hit));
        });
        expect(topmost, `${name} is the topmost element at its centre`).toBe(true);
      }
      await tabs.getByRole("link", { name: "Freshly Minted" }).click();
      await page.waitForURL((u) => u.pathname === "/fresh");
    });
  }

  // PR308 step 1 — ordinary browsing shows the usual layout and content.
  test("the Facts page, the old Top Facts address and a fact page show their usual layout and content", async ({ page }) => {
    const facts = [
      factDetail({ id: 501, text: "{NAME} counted to infinity. Twice.", hashtags: ["math"] }),
      factDetail({ id: 502, text: "{NAME} can slam a revolving door.", hashtags: ["doors"] }),
    ];
    await stubPublicFacts(page, { facts });

    // A cold visitor meets the welcome screen, never the identity sheet (Issue #1731).
    await page.goto("/");
    await expect(page.getByTestId("welcome-screen")).toBeVisible();
    await expect(page.getByTestId("identity-sheet").filter({ visible: true })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Legal" })).toBeVisible();

    // From here this test is about the Facts page itself.
    await seedIdentity(page);
    await page.goto("/");
    const navbar = page.getByRole("navigation").first();
    await expect(navbar.getByRole("link", { name: "Overhype.me" })).toBeVisible();
    await expect(navbar.getByPlaceholder("Search facts, creators, tags, memes…")).toBeVisible();
    await expect(navbar.getByRole("button", { name: /sign in/i })).toBeVisible();
    for (const link of ["Facts", "Library", "Activity"]) {
      await expect(page.getByRole("link", { name: link, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("link", { name: "Top Facts", exact: true })).toHaveCount(0);
    await expect(page.getByPlaceholder("Type your first name…")).toHaveCount(0);
    await expect(page.getByTestId("fact-tabs")).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: /counted to infinity\. twice\./i })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: /can slam a revolving door\./i })).toBeVisible();
    await expect(page.getByText(/error loading facts/i)).toHaveCount(0);
    await expect(page.getByText("Something broke")).toHaveCount(0);
    // The bare address opens a tab (G.O.A.T here: nothing in the stub is hot).
    await page.waitForURL((u) => u.pathname === "/goat");

    // The old Top Facts addresses open G.O.A.T (Issue #1616).
    for (const old of ["/top-facts", "/hall-of-fame"]) {
      await page.goto(old);
      await page.waitForURL((u) => u.pathname === "/goat");
      await expect(page.getByTestId("fact-tabs").getByRole("link", { name: "G.O.A.T" })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { name: /counted to infinity/i })).toBeVisible();
    }

    await page.goto("/facts/501");
    await expect(page.getByRole("heading", { level: 1, name: /counted to infinity\. twice\./i })).toBeVisible();
    await expect(page.getByTestId("fact-make-meme")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Memes from this fact" })).toBeVisible();
    await expect(page.getByText("Something broke")).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe("/facts/501");
  });

  // PR398 R5 — the name highlight in fact text elsewhere in the app is the brand orange.
  test("the name inside fact text is drawn in the brand orange", async ({ page }) => {
    const orange = brandOrangeRgb();
    await stubPublicFacts(page, { facts: [factDetail({ id: 510, text: "{NAME} out-ran the weekend." })] });
    await page.goto("/");

    // The welcome screen's #1 fact, read as Your Name (Issue #1731).
    const hero = page.getByTestId("welcome-hero-fact");
    await expect(hero).toBeVisible();
    await expect(hero.getByText("Your Name", { exact: true })).toHaveCSS("color", orange);
    // The rest of the sentence is not highlighted.
    await expect(hero.getByText(/out-ran the weekend/i)).not.toHaveCSS("color", orange);

    // A feed card, once the visitor has given a name of their own.
    await seedIdentity(page, "David Franklin");
    await stubPublicFacts(page, { facts: [factDetail({ id: 511, text: "{NAME} makes onions cry." })] });
    await page.goto("/");
    const card = page.getByRole("heading", { name: /makes onions cry/i }).first();
    await expect(card).toBeVisible();
    await expect(card.getByText("David Franklin", { exact: true })).toHaveCSS("color", orange);
    await expect(card.getByText(/makes onions cry/i)).not.toHaveCSS("color", orange);
  });

  // Walk item W2, Issue #1566: Community leaves out your own memes, so it said there were none right after you made one.
  test("a fact whose only meme is yours says so on Community, and never that it has none", async ({ page }) => {
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await stubPublicFacts(page, { facts: [factDetail({ id: 551, text: "{NAME} out-ran the weekend." })], images: ["/api/memes/e2e-only-mine/image"] });
    let answerMine = () => {};
    const mineAsked = new Promise<void>((resolve) => { answerMine = resolve; });
    await page.route(/\/api\/facts\/551\/memes\?/, async (route) => {
      const v = new URL(route.request().url()).searchParams.get("visibility");
      if (v !== "community") await mineAsked;
      return route.fulfill({ json: { memes: v === "my-public" ? [{ ...memeItem({ id: 5511, factId: 551, permalinkSlug: "e2e-only-mine" }), viewerOwns: true }] : [] } });
    });
    await page.goto("/facts/551");
    const empty = page.getByTestId("fact-gallery-empty");
    // Your own lists haven't answered: nothing is claimed yet.
    await expect(empty).toHaveText("Loading memes…");
    answerMine();
    await expect(empty).toHaveText("No memes from anyone else yet. What you made is under Mine.");
    await expect(page.getByText("1 total")).toBeVisible();
    await page.getByRole("button", { name: /^mine/i }).click();
    await expect(page.getByTestId("owner-tile-meme")).toHaveCount(1);
  });

  // PR256 R2 — the public feed and a fact's detail page, every section present.
  test("the public feed and a fact's detail page show every section", async ({ page }) => {
    const root = factDetail({
      id: 531,
      text: "{NAME} does not sleep. {Subj} {waits|wait}.",
      hashtags: ["legend", "night"],
      commentCount: 0,
    });
    const other = factDetail({ id: 533, text: "{NAME} can divide by zero.", hashtags: ["math"] });
    await stubPublicFacts(page, {
      facts: [root, other],
      memes: { 531: [memeItem({ id: 5311, factId: 531, permalinkSlug: "e2e-root-meme" })] },
      related: { 531: [other] },
      images: ["/api/memes/e2e-root-meme/image"],
    });

    // A visitor with a name sees the feed (a cold one meets the welcome screen, Issue #1731).
    await seedIdentity(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /does not sleep/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /can divide by zero/i })).toBeVisible();
    await expect(page.getByRole("link", { name: "#legend" }).first()).toBeVisible();

    await page.goto("/facts/531");
    await expect(page.getByRole("heading", { level: 1, name: /does not sleep/i })).toBeVisible();
    await expect(page.getByRole("link", { name: "#night" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Like, 12", exact: true }).first()).toBeVisible(); // the reaction row's 👍 count
    await expect(page.getByRole("button", { name: "Not for me" }).first()).toBeVisible();
    await expect(page.getByTestId("fact-make-meme")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Memes from this fact" })).toBeVisible();
    await expect(page.getByText("1 total")).toBeVisible();
    // The All / Images / Videos filter went with video (launch Phase 4).
    await expect(page.getByRole("button", { name: "Videos", exact: true })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Sort memes" })).toHaveValue("top");
    await expect(page.locator('img[src*="/api/memes/e2e-root-meme/image"]')).toBeVisible();
    await expect(page.getByText(/comments \(0\)/i)).toBeVisible();
    // Make a meme is asked for once, under the fact: nothing after the gallery repeats it (Phase 17 walk, W7).
    await expect(page.getByRole("button", { name: /make a meme of this/i })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "More facts you'll like" })).toBeVisible();
    // Variants are retired (plan PLAN_RETIRE_VARIANTS.md): no Alternate Phrasings section, no "Variant of" banner.
    await expect(page.getByRole("heading", { name: /alternate phrasings/i })).toHaveCount(0);
    await expect(page.getByText(/variant of/i)).toHaveCount(0);
    await expect(page.getByText("View Original Fact")).toHaveCount(0);
    await expect(page.getByText("Something broke")).toHaveCount(0);
  });

  // PR398 step 2, revised by #1552's UAT (T1, Q6: 1): the personalized sentence is the
  // picture's own, so the page carries it as the picture's description, not as text beside it.
  test("the meme page describes the picture with the creator's personalized sentence and does not repeat it beside the picture", async ({ page }) => {
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 541, text: "{NAME} makes onions cry." })],
      memeDetails: [memeDetail({
        id: 5411,
        factId: 541,
        permalinkSlug: "e2e-onions",
        factText: "David Franklin makes onions cry.",
        createdByName: "David Franklin",
      })],
      images: ["/api/memes/e2e-onions/image"],
    });
    await page.goto("/m/e2e-onions");
    const picture = page.getByTestId("meme-image");
    await expect(picture).toBeVisible();
    // The meme carries its fact in the picture, so the page does not repeat it
    // beside it; the picture's description carries it (David, #1552 UAT T1, Q6: 1).
    await expect(picture).toHaveAttribute("alt", "David Franklin makes onions cry.");
    await expect(page.getByTestId("meme-fact")).toHaveCount(0);
    // Who made it sits beside the picture, on its right.
    const byline = page.getByTestId("meme-byline");
    await expect(byline).toContainText("David Franklin");
    const [img, c] = await Promise.all([picture, byline].map(async (l) => (await boxOf(l))));
    expect(c.x).toBeGreaterThan(img.x + img.width);
    await expect(page.getByText(/\{NAME\}/)).toHaveCount(0);
  });

  // Plan PLAN_ITEM_PAGES.md (C1), and #1328 before it: the whole picture, at its own
  // proportions, as large as its column or the window allows, whichever limits it;
  // and one order of controls on a phone and a desktop.
  test("the meme page shows the whole picture as large as the space allows, portrait or landscape, phone or desktop", async ({ page }) => {
    let size = { w: 768, h: 1365 };
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 542, text: "{NAME} made it rain. Then it exploded." })],
      memeDetails: [memeDetail({ id: 5421, factId: 542, permalinkSlug: "e2e-portrait", factText: "David Franklin made it rain. Then it exploded." })],
    });
    await page.route("**/api/memes/e2e-portrait/image*", (route) => route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="${size.w}" height="${size.h}"><rect width="${size.w}" height="${size.h}" fill="#f60"/></svg>`,
    }));
    for (const viewport of [DESKTOP, { width: 1280, height: 720 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
      // 768×1365 is the saved size of the meme #1328 was filed from.
      for (const shape of [{ w: 768, h: 1365 }, { w: 884, h: 497 }]) {
        size = shape;
        await page.setViewportSize(viewport);
        await page.goto("/m/e2e-portrait");
        const where = `${viewport.width}×${viewport.height}, a ${shape.w}×${shape.h} picture`;
        await expect.poll(() => page.getByTestId("meme-image").evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(shape.h);
        await expectPictureFillsItsSpace(page, "meme", shape, where);
        // The same order on every width: who made it, the primary, the next step.
        const ys = await Promise.all(["meme-byline", "make-your-own", "meme-share"].map(async (id) => (await boxOf(page.getByTestId(id))).y));
        expect(ys, `the right column's order, ${where}`).toEqual([...ys].sort((a, b) => a - b));
      }
    }
  });

  // "Max it" for memes (PLAN_PHASE17_MEME_MAXIT.md D9; Testing Plan "Who sees what"): a visitor sees the
  // control greyed, and a tap opens the Legendary offer, on a phone and a desktop (W12, Issue #1566); a maxed meme carries
  // "Maxed", and its full-screen view opens the larger file while the page keeps its own.
  test("a meme page shows Max it greyed to a visitor, a tap opening its offer, and a maxed meme's full-screen view opens the larger file", async ({ page }) => {
    const notMine = { mine: false, state: null, sourceKind: null, failure: null, available: false, reason: null, canOverride: false, entitled: false, allowance: null };
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 561, text: "{NAME} benches the moon." })],
      memeDetails: [
        memeDetail({ id: 5611, factId: 561, permalinkSlug: "e2e-maxable", factText: "David Franklin benches the moon.", maxed: false, fullImageUrl: "/api/memes/e2e-maxable/full", maxIt: { maxed: false, ...notMine } }),
        memeDetail({ id: 5612, factId: 561, permalinkSlug: "e2e-maxed", factText: "David Franklin benches the moon.", maxed: true, fullImageUrl: "/api/memes/e2e-maxed/full", maxIt: { maxed: true, ...notMine } }),
      ],
      images: ["/api/memes/e2e-maxable/image", "/api/memes/e2e-maxed/image", "/api/memes/e2e-maxed/full"],
    });
    for (const viewport of [DESKTOP, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto("/m/e2e-maxable");
      await expect(page.getByTestId("meme-max-it-locked")).toBeVisible();
      await expect(page.getByTestId("meme-max-it-locked")).toBeDisabled();
      // No box repeats the offer below the button, as on the Overhype page.
      await expect(page.getByTestId("meme-max-it")).not.toContainText("comes with Legendary.");
      await page.getByTestId("meme-max-it-locked").click({ force: true });
      await expect(page.getByRole("dialog")).toContainText("Go Legendary to max your memes.");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByTestId("maxed-label")).toHaveCount(0);
    }
    await page.setViewportSize(DESKTOP);
    await page.goto("/m/e2e-maxed");
    await expect(page.getByTestId("maxed-label")).toBeVisible();
    await expect(page.getByTestId("meme-max-it-locked")).toHaveCount(0);
    await expect(page.getByTestId("meme-image")).toHaveAttribute("src", /\/api\/memes\/e2e-maxed\/image\?size=screen$/);
    await page.getByTestId("meme-image-open").click();
    await expect(page.getByTestId("meme-full-view").locator("img")).toHaveAttribute("src", /\/api\/memes\/e2e-maxed\/full$/);
  });

  // PR402 step 5 — logged out, the fact page's meme gallery shows the public meme.
  test("logged out, the fact page's gallery shows the public meme and not the private one", async ({ page }) => {
    // A fact page asks a visitor with no name first (identity-flow Phase 4); this test is about the page.
    await seedIdentity(page);
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 551, text: "{NAME} out-stared the sun." })],
      memes: {
        551: [
          memeItem({ id: 5511, factId: 551, permalinkSlug: "e2e-public" }),
          memeItem({ id: 5512, factId: 551, permalinkSlug: "e2e-private", isPublic: false }),
        ],
      },
      images: ["/api/memes/e2e-public/image", "/api/memes/e2e-private/image"],
    });
    await page.goto("/facts/551");
    await expect(page.getByRole("heading", { name: "Memes from this fact" })).toBeVisible();
    await expect(page.getByRole("button", { name: /community/i })).toContainText("1");
    await expect(page.locator('img[src*="/api/memes/e2e-public/image"]')).toBeVisible();
    await expect(page.locator('img[src*="/api/memes/e2e-private/image"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^mine/i })).toHaveCount(0);
  });

  // Issue #1731, version 3 (replacing PR402 step 10 and #880's guest photo panel):
  // signed out, a builder's address goes straight to Create account, carrying
  // the way back, query string included, and says what the account is for.
  test("logged out, /facts/:id/meme goes straight to Create account, which says why and returns to the builder", async ({ page }) => {
    await stubPublicFacts(page, { facts: [factDetail({ id: 40, text: "{NAME} out-ran the weekend." })] });
    await seedIdentity(page);
    await page.goto("/facts/40/meme?ref=e2e");
    await page.waitForURL((url) => url.pathname === "/signup");
    expect(new URL(page.url()).searchParams.get("from")).toBe("/facts/40/meme?ref=e2e");
    await expect(page.getByText("To make your own meme, you'll need to create an account first.")).toBeVisible();
    await expect(page.getByTestId("meme-visibility")).toHaveCount(0);
  });

  // PR402 step 7 — a plain registered account sees the control, Private dimmed with the LEGENDARY badge.
  test("a plain registered account sees the visibility control with Private dimmed and the LEGENDARY badge", async ({ page }) => {
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await stubPublicFacts(page, { facts: [factDetail({ id: 561, text: "{NAME} out-ran the weekend." })] });
    await openImageStep(page, 561);
    const control = page.getByTestId("meme-visibility");
    await expect(control).toBeVisible();
    const pub = control.getByTestId("meme-visibility-public");
    const priv = control.getByTestId("meme-visibility-private");
    await expect(pub).toBeVisible();
    await expect(pub).toHaveAttribute("aria-pressed", "true");
    await expect(priv).toBeVisible();
    await expect(priv).toHaveAttribute("aria-disabled", "true");
    await expect(priv).toHaveCSS("opacity", "0.6");
    await expect(pub).toHaveCSS("opacity", "1");
    await expect(priv.getByText("LEGENDARY", { exact: true })).toBeVisible();
  });

  // Launch Phase 4, removal 7: the unreachable standalone hashtags page and
  // its redirect home are deleted, so the address is the not-found page.
  test("/hashtags is the not-found page", async ({ page }) => {
    await page.goto("/hashtags");
    await expect(page.getByRole("heading", { name: /page not found/i })).toBeVisible();
  });

  // Launch Phase 14, increment 1: the four legal pages are reachable from every
  // page on a phone, and each shows its version. No page says it awaits a
  // lawyer's review: these are the launch versions (decisions.md, 2026-12-03).
  test("the footer links to the four legal pages on a phone, and each page renders", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPublicFacts(page, { facts: [factDetail({ id: 571, text: "{NAME} read the fine print. It blinked." })] });
    await page.goto("/");
    const legal = page.getByRole("navigation", { name: "Legal" });
    for (const name of ["Terms of Service", "Privacy Policy", "Copyright Policy", "Community Guidelines"]) {
      await legal.getByRole("link", { name }).scrollIntoViewIfNeeded();
      await expect(legal.getByRole("link", { name })).toBeVisible();
    }
    const pages: Array<[string, string]> = [
      ["/terms", "Terms of Service"],
      ["/privacy", "Privacy Policy"],
      ["/copyright", "Copyright Policy"],
      ["/guidelines", "Community Guidelines"],
    ];
    for (const [path, title] of pages) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.getByTestId("legal-version")).toHaveText(/^Version \d{4}-\d{2}-\d{2}/);
      await expect(page.getByText(/awaiting review by our lawyers/i)).toHaveCount(0);
      // Readable before anything is asked: no name sheet over a legal page.
      await expect(page.getByText("What's your name?", { exact: false })).toHaveCount(0);
    }
    await page.goto("/terms");
    await expect(page.getByText("Availeron Consulting, Inc.", { exact: false }).first()).toBeVisible();

    // A screen outside the shared layout carries the links too.
    await page.goto("/no-such-page");
    await expect(page.getByRole("navigation", { name: "Legal" }).getByRole("link", { name: "Privacy Policy" })).toBeVisible();
  });
});

// Launch Phase 14, increment 2: a first-time visitor sees the analytics notice
// once; "Got it" stores the value every other test starts from, so this test
// also proves e2e/helpers/dismissedNotices.ts still matches the component.
test.describe("Analytics notice", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("shows once to a new visitor, links to Privacy, and stays dismissed after Got it", async ({ page }) => {
    await stubPublicFacts(page, { facts: [factDetail({ id: 572, text: "{NAME} counted the visitors. All of them." })] });
    await page.goto("/");
    const notice = page.getByTestId("analytics-notice");
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    await notice.getByRole("button", { name: "Got it" }).click();
    await expect(notice).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), ANALYTICS_NOTICE_STORAGE.name)).toBe(ANALYTICS_NOTICE_STORAGE.value);
    await page.reload();
    await expect(page.getByRole("navigation", { name: "Legal" })).toBeAttached();
    await expect(page.getByTestId("analytics-notice")).toHaveCount(0);
  });
});
