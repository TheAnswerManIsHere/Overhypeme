/**
 * Once a viewing as a member ends, only Exit works (plan
 * docs/plans/PLAN_SUPPORT_VIEWING_ENDED_LOCK.md), on a touch screen, with a
 * dialog open that turns the body's pointer-events off: a request refused with
 * SUPPORT_VIEWING_ENDED locks the page at once with focus on Exit, a tap
 * beneath does nothing, and a tap on Exit, which a browser turns into a click
 * only if nothing stops the touch, leaves.
 *
 * The lock's handling of the mouse, the keys, focus and what is beneath it is
 * `src/components/supportViewing/supportViewingLock.test.tsx`'s. The viewing's
 * state endpoint, its Exit and the fact are answered here by stand-ins; what
 * the real server answers for an ended viewing is asserted in the API suite
 * (`supportViewing.test.ts`). Every other request reaches the dev server
 * without the credential, as a visitor, until the viewing "ends". What this
 * test was seen to notice: docs/tests/BROWSER_TEST_PROOF.md.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:surfaces`, with the dev
 * stack up (same prerequisites as the other suites; see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";
import { boxOf } from "./helpers/box";

const FACT = 5421;
const TESS = "e2e-tess";
const now = () => new Date().toISOString();

async function viewingTab(page: Page) {
  const state = { ended: false, exits: 0 };
  // Lowest priority: everything else goes to the dev server as a visitor while live, refused once ended.
  await page.route("**/api/**", (route) => {
    if (state.ended) return route.fulfill({ status: 401, json: { error: "This viewing has ended.", code: "SUPPORT_VIEWING_ENDED" } });
    const headers = { ...route.request().headers() };
    delete headers["x-support-viewing"];
    return route.continue({ headers });
  });
  await stubPublicFacts(page, {
    facts: [factDetail({ id: FACT, text: "{NAME} out-stared the storm.", canDrawAiImage: true })],
  });
  await page.route(/\/api\/support-viewing(\?.*)?$/, (route) => route.fulfill({
    json: state.ended
      ? { state: "ended", member: { name: "Tess", handle: null }, endsAt: null, endReason: "member_stopped", now: now() }
      : { state: "live", member: { name: "Tess", handle: null }, endsAt: new Date(Date.now() + 20 * 60_000).toISOString(), endReason: null, now: now() },
  }));
  // The page as Tess sees it: signed in as her.
  // Once the viewing ends, this read is refused like every other.
  await page.route(/\/api\/auth\/user$/, (route) => state.ended ? route.fallback() : route.fulfill({
    json: { user: { id: TESS, displayName: "Tess", pronouns: "she/her", role: "registered", eligibility: "eligible" }, entitlements: {} },
  }));
  await page.route(/\/api\/support-viewing\/exit$/, (route) => { state.exits += 1; return route.fulfill({ json: { restored: true } }); });
  // The credential is set once; after Exit drops it, the next page has none.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e_seeded")) {
      sessionStorage.setItem("e2e_seeded", "1");
      sessionStorage.setItem("support_viewing", "e2e-credential");
    }
  });
  await seedIdentity(page);
  return state;
}

async function endIt(page: Page, state: { ended: boolean }) {
  state.ended = true;
  // Any request refused because the viewing ended locks the page at once.
  await page.evaluate(() => { void fetch("/api/facts/opening-tab-refused"); });
  const lock = page.getByTestId("support-viewing-lock");
  await expect(lock).toBeVisible();
  await expect(page.getByTestId("support-viewing-lock-ended")).toContainText("The member stopped your access");
  await expect(page.getByTestId("support-viewing-lock-exit")).toBeFocused();
}

test("on a touch screen, with the dialog open, a tap beneath does nothing and a tap on Exit leaves", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const phone = await context.newPage();
  const state = await viewingTab(phone);
  await phone.goto(`/facts/${FACT}?share=1`);
  const dialog = phone.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(phone.getByTestId("support-viewing-bar")).toContainText("Viewing as Tess");
  const box = await boxOf(dialog);

  await endIt(phone, state);
  const before = phone.url();
  await phone.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); // a tap on the dialog beneath
  await expect(dialog).toBeVisible();
  expect(phone.url()).toBe(before);
  expect(state.exits).toBe(0);
  await phone.getByTestId("support-viewing-lock-exit").tap();
  await phone.waitForURL("**/admin/users**", { waitUntil: "commit" });
  expect(state.exits).toBe(1);
  await context.close();
});
