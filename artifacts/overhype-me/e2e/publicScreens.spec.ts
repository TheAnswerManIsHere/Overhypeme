/**
 * Public described screens (#631, Phase 2 increment 8, plan D1 and D8).
 *
 * What a public screen shows that only a browser can tell: where things sit, and what a page
 * puts together from answers its unit tests see one at a time. What each test was seen to catch
 * is in docs/tests/BROWSER_TEST_PROOF.md.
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
import { expect, test } from "@playwright/test";
import { factDetail, memeDetail, memeItem, stubPublicFacts } from "./helpers/apiStubs";
import { signedIn } from "./a11y/open";
import { seedIdentity } from "./helpers/identity";
import { expectPictureFillsItsSpace } from "./helpers/itemPage";
import { boxOf } from "./helpers/box";

const DESKTOP = { width: 1280, height: 900 };

test.describe("Public described screens", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  // PR #1640 round 1: scrolled down a long list, the tabs pin below the shell's sticky rows, never under them.
  test("the Facts tabs stay pinned and uncovered when a long list is scrolled, on a desktop and a phone", async ({ page }) => {
    const facts = Array.from({ length: 20 }, (_, i) => factDetail({ id: 900 + i, text: `{NAME} scrolls fact ${i}.`, hashtags: ["scroll"] }));
    await stubPublicFacts(page, { facts });
    await seedIdentity(page);
    for (const viewport of [DESKTOP, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto("/goat");
      await expect(page.getByRole("heading", { level: 3, name: /scrolls fact 0\./i })).toBeVisible();
      // A wheel gesture moves one card (Issue #1738), so the page is scrolled deep directly;
      // the list then settles on the nearest card.
      await page.evaluate(() => window.scrollTo(0, 1500));
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
      // Read where they are: Playwright's own scrolling would bring a tab that had gone back into view.
      const topmost = await page.getByTestId("fact-tabs").getByRole("link", { name: "G.O.A.T" }).evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && (hit === el || el.contains(hit));
      });
      expect(topmost, `the tabs are on screen and uncovered at ${viewport.width}px`).toBe(true);
    }
  });

  // Walk item W2, Issue #1566: Community leaves out your own memes, so it said there were none right after you made one.
  test("a fact whose only meme is yours says so on Community, and never that it has none", async ({ page }) => {
    await signedIn(page, "free");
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

  test("logged out, a fact's page shows its memes with no Mine tab, its comments and more facts", async ({ page }) => {
    // A fact page asks a visitor with no name first (identity-flow Phase 4); this test is about the page.
    await seedIdentity(page);
    const other = factDetail({ id: 533, text: "{NAME} can divide by zero.", hashtags: ["math"] });
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 531, text: "{NAME} does not sleep.", hashtags: ["night"], commentCount: 0 }), other],
      memes: { 531: [memeItem({ id: 5311, factId: 531, permalinkSlug: "e2e-root-meme" })] },
      related: { 531: [other] },
      images: ["/api/memes/e2e-root-meme/image"],
    });
    await page.goto("/facts/531");
    await expect(page.getByRole("heading", { level: 1, name: /does not sleep/i })).toBeVisible();
    await expect(page.locator('img[src*="/api/memes/e2e-root-meme/image"]')).toBeVisible();
    await expect(page.getByRole("button", { name: /community/i })).toContainText("1");
    await expect(page.getByRole("button", { name: /^mine/i })).toHaveCount(0);
    await expect(page.getByText(/comments \(0\)/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: "More facts you'll like" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /can divide by zero/i })).toBeVisible();
  });

  // Plan PLAN_ITEM_PAGES.md (C1), and #1328 before it: the whole picture, at its own
  // proportions, as large as its column or the window allows, whichever limits it;
  // and one order of controls on a phone and a desktop, beside the picture where there is room.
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
    // 768×1365 is the saved size of the meme #1328 was filed from.
    for (const shape of [{ w: 768, h: 1365 }, { w: 884, h: 497 }]) {
      size = shape;
      await page.goto("/m/e2e-portrait");
      const picture = page.getByTestId("meme-image");
      await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalHeight)).toBe(shape.h);
      for (const viewport of [DESKTOP, { width: 1280, height: 720 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        const where = `${viewport.width}×${viewport.height}, a ${shape.w}×${shape.h} picture`;
        await expect(picture).toBeVisible();
        await expectPictureFillsItsSpace(page, "meme", shape, where);
        // Beside the picture: who made it, the primary, the next step. On a phone the two are pinned, side by side (buttonsInView.spec.ts).
        const [byline, primary, next] = await Promise.all(["meme-byline", "make-your-own", "meme-share"].map((id) => boxOf(page.getByTestId(id))));
        if (viewport.width >= 768) {
          expect(byline!.y < primary!.y && primary!.y < next!.y, `the right column's order, ${where}`).toBe(true);
          const box = await boxOf(picture);
          expect(byline!.x, `beside the picture, ${where}`).toBeGreaterThan(box.x + box.width);
        } else expect(primary!.x, `the primary first, ${where}`).toBeLessThan(next!.x);
      }
    }
  });

  // PLAN_BUTTONS_IN_VIEW.md: with a phone's text at twice its size the two pinned buttons may stand one on the other, and never overlap.
  test("a phone's pinned buttons, tab bar and sign that there is more stay apart with text at twice its size", async ({ page }) => {
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 543, text: "{NAME} made it rain. Then it exploded." })],
      memeDetails: [memeDetail({ id: 5431, factId: 543, permalinkSlug: "e2e-large-text", factText: "David Franklin made it rain." })],
      images: ["/api/memes/e2e-large-text/image"],
    });
    for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 664 }]) for (const path of ["/m/e2e-large-text", "/facts/543"]) {
      await page.setViewportSize(viewport);
      await page.goto(path);
      await expect(page.locator("[data-main-buttons]")).toBeVisible();
      await page.addStyleTag({ content: "html { font-size: 200%; }" });
      const where = `${path}, ${viewport.width} wide`;
      await expect.poll(async () => {
        const stack = await Promise.all([page.locator('[data-main-buttons] :is(button, a)').first(), page.locator('[data-main-buttons] :is(button, a)').last(), page.locator("[data-main-buttons]"), page.locator("[data-bottom-nav]"), page.locator('[data-scroll-cue="bottom"]').last()].map((l) => boxOf(l)));
        const [one, two, bar, nav, sign] = stack as [typeof stack[0], typeof stack[0], typeof stack[0], typeof stack[0], typeof stack[0]];
        const apart = one!.x + one!.width <= two!.x + 0.5 || one!.y + one!.height <= two!.y + 0.5;
        const inside = [one!, two!].every((b) => b.x >= 0 && b.x + b.width <= viewport.width + 0.5 && b.y >= bar!.y && b.y + b.height <= bar!.y + bar!.height);
        return apart && inside && bar!.y + bar!.height <= nav!.y + 1 && sign!.y + sign!.height <= bar!.y + 1 && nav!.y + nav!.height <= viewport.height + 1;
      }, { message: `each has its own room, ${where}` }).toBe(true);
    }
  });

  // PLAN_PHASE17_MEME_MAXIT.md, D9. Who sees the control, and what it offers, is MemeMaxIt.test.tsx's.
  test("a maxed meme says so, and its full-screen view opens the larger file while the page keeps its own", async ({ page }) => {
    const notMine = { mine: false, state: null, sourceKind: null, failure: null, available: false, reason: null, canOverride: false, entitled: false, allowance: null };
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 561, text: "{NAME} benches the moon." })],
      memeDetails: [
        memeDetail({ id: 5612, factId: 561, permalinkSlug: "e2e-maxed", factText: "David Franklin benches the moon.", maxed: true, fullImageUrl: "/api/memes/e2e-maxed/full", maxIt: { maxed: true, ...notMine } }),
      ],
      images: ["/api/memes/e2e-maxed/image", "/api/memes/e2e-maxed/full"],
    });
    await page.goto("/m/e2e-maxed");
    await expect(page.getByTestId("maxed-label")).toBeVisible();
    await expect(page.getByTestId("meme-image")).toHaveAttribute("src", /\/api\/memes\/e2e-maxed\/image\?size=screen$/);
    await page.getByTestId("meme-image-open").click();
    await expect(page.getByTestId("meme-full-view").locator("img")).toHaveAttribute("src", /\/api\/memes\/e2e-maxed\/full$/);
  });

  // Launch Phase 14, increment 1: the four legal pages are reachable from every page on a phone,
  // whether the page is in the shared layout or not. That each opens is `a11yGuard.spec.ts`'s.
  test("the four legal links are on a page, the welcome screen and the not-found page, on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubPublicFacts(page, { facts: [factDetail({ id: 571, text: "{NAME} read the fine print. It blinked." })] });
    for (const [where, shown] of [["/", "welcome-screen"], ["/terms", "legal-version"], ["/no-such-page", "not-found"]] as const) {
      await page.goto(where);
      await expect(page.getByTestId(shown)).toBeVisible();
      const legal = page.getByRole("navigation", { name: "Legal" });
      for (const name of ["Terms of Service", "Privacy Policy", "Copyright Policy", "Community Guidelines"]) {
        await expect(legal.getByRole("link", { name }), `${name} on ${where}`).toBeVisible();
      }
    }
  });
});
