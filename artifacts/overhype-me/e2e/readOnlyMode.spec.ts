/**
 * Read-only mode in a real browser, against the dev stack's real switch
 * (launch Phase 16, increment 4, and #1109): what only a browser can tell.
 *
 * An admin turns the switch on from Operations. Their notice follows at once,
 * carries the admin's warning (Q31) and pushes the admin screen down, one line
 * or several (Issues #1107, #1111). A page that has not yet learned of the
 * pause posts a real comment: the server refuses it, the app says why in
 * David's words (Q32), keeps the text and grays out. A grayed control explains
 * itself over everything else on the screen, a picture's menu included, on
 * hover and on a tap, and does nothing else. The switch goes off and the
 * controls come back without a reload.
 *
 * Which controls gray out is `src/__tests__/readOnlyPlaces.test.tsx`'s; which
 * requests the server refuses, and that a name still saves, is the API
 * suite's (`phase16.readOnlyMode.test.ts`). What this test was seen to notice:
 * docs/tests/BROWSER_TEST_PROOF.md.
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const EXPLANATION =
  "Overhype.me is undergoing maintenance. Real men get pedicures. Keep browsing but the site is read-only until we're done waiting for our toes to dry.";
const ADMIN_WARNING =
  "The site is paused for the public. Admin changes still save. If you're about to restore the database or run a repair, stop: changes made now can be lost or collide.";

const FACT = factDetail({ id: 731, text: "{NAME} gets pedicures from a tidal wave." });

async function setSwitch(page: Page, on: boolean): Promise<void> {
  const state = page.getByTestId("read-only-state");
  const wanted = on ? /^On:/ : /^Off:/;
  if (!wanted.test((await state.textContent()) ?? "")) await page.getByTestId("read-only-toggle").click();
  await expect(state).toHaveText(wanted);
}

/** The grayed-out wrapper around a control, found by the control's text. */
const paused = (page: Page, text: string | RegExp) => page.getByTestId("read-only-paused").filter({ hasText: text });

/** One Overhype of the member's own in the Library, so its picture menu can be opened. */
async function stubMyOverhype(page: Page): Promise<void> {
  const image = "/api/storage/objects/e2e-read-only-overhype.png";
  await page.route(/\/api\/users\/me\/overhypes(\?.*)?$/, (route) => route.fulfill({ json: { overhypes: [{
    id: 9101, factId: FACT.id, templateId: "t", imageUrl: image, permalinkSlug: "e2e-toes", isPublic: true,
    createdAt: new Date().toISOString(), originalWidth: 1, originalHeight: 1, uploadFileSizeBytes: 1,
    reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 }, reactionTotal: 0, viewerReactions: [],
  }], nextCursor: null } }));
  await page.route((url) => url.pathname === image, (route) => route.fulfill({ contentType: "image/png",
    body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64") }));
}

/** The explanation shows, and nothing covers it where it is drawn. */
async function expectExplainedOnTop(page: Page): Promise<void> {
  const words = page.getByTestId("read-only-explanation");
  await expect(words).toHaveText(EXPLANATION);
  expect(await words.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), "the explanation is drawn over everything else").toBe(true);
}

/** How far below the notice the admin screen starts, and how tall the notice is. */
async function shellBelowNotice(page: Page): Promise<{ gap: number; height: number }> {
  const n = await page.getByTestId("read-only-notice").boundingBox();
  const shell = await page.getByTestId("admin-shell").boundingBox();
  return n && shell ? { gap: Math.round(shell.y - (n.y + n.height)), height: n.height } : { gap: NaN, height: 0 };
}

test("read-only mode: the notice, a refused comment, the grayed controls' explanation, and everything back without a reload", async ({ browser }) => {
  const adminContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  expect((await adminContext.request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
  const admin = await adminContext.newPage();
  admin.on("dialog", (d) => void d.accept());
  const memberContext = await browser.newContext();
  const member = await memberContext.newPage();
  const phoneContext = await browser.newContext({ viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true });
  try {
    await admin.goto("/admin/operations");
    await setSwitch(admin, false);
    await signInThroughForm(member, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await stubPublicFacts(member, { facts: [FACT] });
    // A comment reaches the real server.
    await member.route(/\/api\/facts\/\d+\/comments/, (route) => (route.request().method() === "POST" ? route.continue() : route.fallback()));
    await member.goto(`/facts/${FACT.id}`);
    await expect(member.getByText("POST COMMENT")).toBeVisible();
    await expect(member.getByTestId("read-only-paused")).toHaveCount(0);

    await setSwitch(admin, true);
    // At once: well inside the minute the notice's own read would take (Issue #1111).
    await expect(admin.getByTestId("read-only-notice")).toHaveText(ADMIN_WARNING, { timeout: 5_000 });
    await expect.poll(async () => (await shellBelowNotice(admin)).gap, { message: "the admin screen starts right below the notice" }).toBe(0);
    await admin.setViewportSize({ width: 393, height: 852 });
    await expect.poll(async () => (await shellBelowNotice(admin)).gap, { message: "and below its several lines on a phone" }).toBe(0);
    expect((await shellBelowNotice(admin)).height, "the notice wraps on a phone").toBeGreaterThan(40);

    // The page that does not know yet: a real comment is refused.
    const box = member.getByPlaceholder("Smack some knowledge on us...");
    await box.fill("Toes of steel.");
    await member.getByText("POST COMMENT").click();
    // The toast list only: its screen-reader announcement carries the same words for a moment.
    await expect(member.getByLabel("Notifications (F8)").getByText("Real men get pedicures. We can't process any data until we're done waiting for our toes to dry.")).toBeVisible();
    await expect(box).toHaveValue("Toes of steel.");
    await expect(member.getByTestId("read-only-notice")).toHaveText(EXPLANATION);
    await expect(paused(member, "POST COMMENT")).toBeVisible();

    // Hovering explains, over the picture's open menu.
    await stubMyOverhype(member);
    await member.goto("/library?tab=overhypes");
    await member.getByRole("img", { name: "Overhype" }).first().hover();
    await member.getByTestId("tile-menu").first().click();
    await paused(member, "Delete").first().hover();
    await expectExplainedOnTop(member);

    // On a touch screen a tap explains, over the menu's sheet, and opens nothing.
    await phoneContext.addCookies(await memberContext.cookies());
    const phone = await phoneContext.newPage();
    await stubMyOverhype(phone);
    await phone.goto("/library?tab=overhypes");
    await phone.getByTestId("tile-menu").first().tap();
    // A person can tap a disabled control; Playwright has to be told to.
    await paused(phone, "Delete").first().tap({ force: true });
    await expectExplainedOnTop(phone);
    await expect(phone.getByTestId("delete-confirm-message")).toHaveCount(0);

    // Off again: the page finds out when its tab comes back into view, with no reload.
    await setSwitch(admin, false);
    await expect(admin.getByTestId("read-only-notice")).toHaveCount(0, { timeout: 5_000 });
    await member.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(member.getByTestId("read-only-notice")).toHaveCount(0);
    await expect(member.getByTestId("read-only-paused")).toHaveCount(0);
  } finally {
    // Never leave the shared dev stack paused, whatever failed.
    const csrf = (await adminContext.cookies()).find((c) => c.name === "csrf_token")?.value ?? "";
    await adminContext.request.put("/api/admin/operations/read-only", { data: { on: false }, headers: { "X-CSRF-Token": csrf } }).catch(() => undefined);
    await phoneContext.close();
    await memberContext.close();
    await adminContext.close();
  }
});
