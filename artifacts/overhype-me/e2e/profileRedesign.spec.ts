/**
 * Profile redesign, increment 2 (Issue #1549, plan PLAN_PROFILE_REDESIGN.md):
 * the five groups with every control in its place and no Edit Profile; the
 * editing model (a Save per server operation, enabled exactly when its unit
 * changed, sending only that unit, keeping what was typed on a failure or
 * after the request began); and the one guard that asks before any way of
 * leaving would lose unsaved typing — the primary navigation, Back, Sign Out
 * and reload — and stays quiet when nothing is unsaved.
 *
 * Signs in once per viewport and reuses the session (an account may sign in
 * 30 times in 15 minutes: `localAuth.ts`, LOGIN_EMAIL_MAX). Every save that
 * reaches the server is undone in afterAll.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, csrfToken, signInThroughForm } from "./helpers/testAccounts";

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "phone", width: 390, height: 844 },
] as const;

type Session = Awaited<ReturnType<BrowserContext["storageState"]>>;

const GROUPS = ["You", "Account", "Membership and Hypium", "Email and notifications", "Delete account"];

const displayName = (page: Page) => page.getByLabel("Display name");
const firstName = (page: Page) => page.getByLabel("First name");
const newEmail = (page: Page) => page.getByLabel("Change your email");
const identitySave = (page: Page) => page.getByTestId("profile-identity-save");
const leaveDialog = (page: Page) => page.getByTestId("unsaved-changes-dialog");

async function openProfile(page: Page) {
  await page.goto("/profile");
  await expect(displayName(page)).toBeVisible({ timeout: 20_000 });
}

/** The account's names as the server has them, to put back after a test saves. */
async function savedNames(page: Page): Promise<{ displayName: string; firstName: string }> {
  const me = (await (await page.request.get("/api/users/me")).json()) as Record<string, string | null>;
  return { displayName: me["displayName"] ?? "", firstName: me["firstName"] ?? "" };
}

for (const vp of VIEWPORTS) {
  test.describe(`Profile redesign — ${vp.name} (${vp.width}x${vp.height})`, () => {
    let session: Session;
    let original: { displayName: string; firstName: string };

    test.beforeAll(async ({ browser }, testInfo) => {
      const { baseURL, storageState } = testInfo.project.use;
      const context = await browser.newContext({ baseURL, storageState });
      const page = await context.newPage();
      await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      original = await savedNames(page);
      session = await context.storageState();
      await context.close();
    });

    test.afterAll(async ({ browser }, testInfo) => {
      const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, storageState: session });
      const page = await context.newPage();
      await page.goto("/profile");
      const res = await page.request.patch("/api/users/me", {
        headers: { "X-CSRF-Token": await csrfToken(page), Origin: new URL(page.url()).origin },
        data: original,
      });
      expect(res.ok(), `restoring the names → ${res.status()}`).toBe(true);
      await context.close();
    });

    test.use({ storageState: async ({}, use) => { await use(session); }, viewport: { width: vp.width, height: vp.height } });

    test("the credit history is a fixed box about five lines tall that scrolls inside, with Show more under it (launch Phase 17, increment 7; F56)", async ({ page }) => {
      const lines = Array.from({ length: 12 }, (_, i) => ({
        // A line that reads on one row at every width ("You bought 1 Hypium pack"), so a row is the box's ruler:
        // the fuller words of Issue #1921 can wrap, and wrapped lines scroll in the same box.
        id: 100 - i, kind: "pack_grant", credits: 1, balanceAfter: 12 - i, createdAt: "2026-12-01T12:00:00.000Z", picture: null,
        facts: { purchase: "pack", plan: null, packs: 1, cause: null },
      }));
      await page.route(/\/api\/me\/credits(\?.*)?$/, (r) => r.fulfill({
        status: 200, contentType: "application/json", body: JSON.stringify({ balance: 12, hasOlder: true, matches: null, lines }),
      }));
      await openProfile(page);
      const box = page.getByTestId("profile-credits-lines");
      await expect(page.getByTestId("profile-credits-line")).toHaveCount(12);
      const m = await box.evaluate((el) => {
        const row = el.querySelector("li")!.getBoundingClientRect().height;
        return { shown: el.clientHeight / row, scrolls: el.scrollHeight > el.clientHeight + 1 };
      });
      expect(m.shown, `the box shows about five lines (${m.shown.toFixed(2)})`).toBeGreaterThanOrEqual(4.5);
      expect(m.shown).toBeLessThanOrEqual(5.5);
      expect(m.scrolls, "the rest scroll inside the box").toBe(true);
      await box.focus();
      await page.keyboard.press("End");
      await expect.poll(() => box.evaluate((el) => el.scrollTop), { message: "a keyboard scrolls it" }).toBeGreaterThan(0);
      await expect(page.getByRole("button", { name: "Show more" }), "Show more stays under the box").toBeVisible();

      // A fixed height: two lines sit in a box the same size as twelve do.
      const tall = await box.evaluate((el) => el.clientHeight);
      await page.unroute(/\/api\/me\/credits(\?.*)?$/);
      await page.route(/\/api\/me\/credits(\?.*)?$/, (r) => r.fulfill({
        status: 200, contentType: "application/json", body: JSON.stringify({ balance: 12, hasOlder: false, matches: null, lines: lines.slice(0, 2) }),
      }));
      await page.reload();
      await expect(page.getByTestId("profile-credits-line")).toHaveCount(2);
      expect(await box.evaluate((el) => el.clientHeight), "the box keeps its height with two lines").toBe(tall);
    });

    // Issue #1921: a history line says exactly what happened, even when that makes it long. At every width the
    // sentence wraps inside its line, and the amount and the balance after it stay whole and in view.
    const LONG = "Given back because the refund for your payment for Legendary Annual didn't go through";
    async function assertWraps(page: Page, row: ReturnType<Page["getByTestId"]>, sentence: string, keep: string[]) {
      await expect(row.getByText(sentence)).toBeVisible();
      const m = await row.evaluate((el, keep) => {
        const box = el.getBoundingClientRect();
        const inside = (t: string) => {
          const node = [...el.querySelectorAll("*")].find((n) => n.children.length === 0 && n.textContent?.includes(t));
          if (!node) return false;
          const r = node.getBoundingClientRect();
          return r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1;
        };
        return { overflows: el.scrollWidth > el.clientWidth + 1, kept: keep.map(inside), pageScrolls: document.documentElement.scrollWidth > window.innerWidth + 1 };
      }, keep);
      expect(m.overflows, "the line does not overflow sideways").toBe(false);
      expect(m.pageScrolls, "the page does not scroll sideways").toBe(false);
      expect(m.kept, `${keep.join(", ")} stay whole inside the line`).toEqual(keep.map(() => true));
    }

    test("a long Hypium history line wraps on the Profile, keeping its amount and balance (Issue #1921)", async ({ page }) => {
      const facts = { purchase: "membership", plan: "annual", packs: null, cause: "refund_failed" };
      await page.route(/\/api\/me\/credits(\?.*)?$/, (r) => r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ balance: 400, hasOlder: false, matches: null, lines: [
          { id: 2, kind: "reversal_release", credits: 400, balanceAfter: 400, createdAt: "2026-12-01T12:00:00.000Z", picture: null, facts },
        ] }),
      }));
      await openProfile(page);
      await assertWraps(page, page.getByTestId("profile-credits-line").first(), LONG, ["+400", "balance 400"]);
    });

    test("a long Hypium entry wraps on the Activity page (Issue #1921)", async ({ page }) => {
      await page.route(/\/api\/activity-feed(\?.*)?$/, (r) => r.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ total: 1, unread: 0, page: 1, limit: 20, entries: [{
          id: 1, kind: "credits_arrived", read: true, createdAt: new Date().toISOString(),
          label: "Hypium added", text: "400 Hy added to your balance.", excerpt: null,
          details: [{ label: "From", value: LONG }], link: { href: "/profile#membership", text: "See your Hypium" },
        }] }),
      }));
      await page.goto("/activity");
      await assertWraps(page, page.getByTestId("activity-entry").first(), LONG, ["400 Hy added to your balance."]);
    });

    test("five groups in order, every control in place, and no Edit Profile", async ({ page }) => {
      await openProfile(page);
      const headings = page.locator("section[data-testid^='profile-group-'] > h2");
      await expect(headings).toHaveText(GROUPS.map((g) => new RegExp(`^${g}$`, "i")));
      for (const id of ["you", "account", "membership", "email", "delete-account"]) {
        await expect(page.locator(`section#${id}`), `#${id} is a group`).toHaveCount(1);
      }
      await expect(page.getByRole("button", { name: /edit profile/i })).toHaveCount(0);

      const you = page.getByTestId("profile-group-you");
      // This member has a name and no photo, so the card asks for the photo alone (W6, Issue #1566).
      await expect(you.getByTestId("profile-identity-prompt")).toContainText("Add a photo of you");
      await expect(you.getByTestId("profile-identity-prompt")).not.toContainText("your name");
      await expect(you.getByTestId("profile-photo-choose")).toBeVisible();
      await expect(you.getByLabel("Display name")).toBeEditable();
      await expect(you.getByRole("button", { name: "she/her" })).toBeVisible();
      await expect(you.getByLabel("First name")).toBeEditable();
      await expect(you.getByLabel("Last name")).toBeEditable();

      const account = page.getByTestId("profile-group-account");
      await expect(account.getByTestId("profile-email-current")).toHaveText(FREE_ACCOUNT.email);
      await expect(account.getByLabel("Change your email")).toBeEditable();
      await expect(account.getByTestId("sign-in-connect-google")).toBeVisible();
      await expect(account.getByRole("button", { name: /(change|set a) password/i })).toBeVisible();
      await expect(account.getByTestId("profile-sign-out")).toBeVisible();

      const membership = page.getByTestId("profile-group-membership");
      await expect(membership.getByTestId("membership-go-legendary")).toBeVisible();
      await expect(membership.getByTestId("profile-credits-get-more")).toBeVisible();

      await expect(page.getByTestId("profile-group-email").getByTestId("email-choices")).toBeVisible();
      await expect(page.getByTestId("profile-group-delete-account").getByRole("button", { name: /delete my account/i })).toBeVisible();
      // The standing way into Pricing for a non-member (#1502).
      await expect(page.getByTestId("profile-go-legendary")).toBeVisible();
    });

    test("a Save enables exactly when its unit changed, and typing the saved value back disables it", async ({ page }) => {
      await openProfile(page);
      const saved = await displayName(page).inputValue();
      await expect(identitySave(page)).toBeDisabled();
      await displayName(page).fill(`${saved}x`);
      await expect(identitySave(page)).toBeEnabled();
      await displayName(page).fill(saved);
      await expect(identitySave(page)).toBeDisabled();
      // The email's Save is its own unit: the name's changes never enable it.
      await firstName(page).fill("Somebody");
      await expect(page.getByTestId("profile-email-save")).toBeDisabled();
    });

    test("saving the names sends only what changed, and leaves the email draft as typed", async ({ page }) => {
      await openProfile(page);
      const next = `Tester ${Date.now() % 100000}`;
      const bodies: unknown[] = [];
      page.on("request", (r) => { if (r.method() === "PATCH" && new URL(r.url()).pathname === "/api/users/me") bodies.push(r.postDataJSON()); });
      await newEmail(page).fill("not-sent@example.test");
      await displayName(page).fill(next);
      await identitySave(page).click();
      await expect(page.getByTestId("profile-identity-status")).toHaveText(/saved/i);
      expect(bodies).toEqual([{ displayName: next }]);
      await expect(displayName(page)).toHaveValue(next);
      await expect(identitySave(page)).toBeDisabled();
      // The profile re-read after the save left the other unit's typing alone.
      await expect(newEmail(page)).toHaveValue("not-sent@example.test");
      await expect(page.getByTestId("profile-email-save")).toBeEnabled();
      // The page's header shows the saved name.
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(new RegExp(next, "i"));
    });

    test("a name the server tidies (two spaces inside it) counts as saved once it is saved", async ({ page }) => {
      await openProfile(page);
      const n = Date.now() % 100000;
      await displayName(page).fill(`Tester  ${n}`);
      await identitySave(page).click();
      await expect(page.getByTestId("profile-identity-status")).toHaveText(/saved/i);
      await expect(displayName(page)).toHaveValue(`Tester ${n}`);
      await expect(identitySave(page)).toBeDisabled();
      await expect(page.getByText("Not saved yet.")).toHaveCount(0);
      await page.getByRole("link", { name: /^library$/i }).filter({ visible: true }).first().click();
      await expect(page).toHaveURL(/\/library/);
      await expect(leaveDialog(page)).toHaveCount(0);
    });

    test("a failed save keeps what was typed and says why, beside its Save", async ({ page }) => {
      await openProfile(page);
      await page.route("**/api/users/me", (route) =>
        route.request().method() === "PATCH"
          ? route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "That name can't be used.", memberMessage: "That name can't be used." }) })
          : route.fallback());
      await firstName(page).fill("Refused");
      await identitySave(page).click();
      await expect(page.getByTestId("profile-identity-status")).toHaveText(/That name can't be used\./);
      await expect(firstName(page)).toHaveValue("Refused");
      await expect(identitySave(page)).toBeEnabled();
    });

    test("typing after Save was pressed stays as typed and unsaved", async ({ page }) => {
      await openProfile(page);
      const before = await firstName(page).inputValue();
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      await page.route("**/api/users/me", async (route) => {
        if (route.request().method() !== "PATCH") return route.fallback();
        await held;
        // Accepted, but the account keeps its name: nothing here confirms the typing.
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true }) });
      });
      await firstName(page).fill(`${before}A`);
      await identitySave(page).click();
      await firstName(page).fill(`${before}AB`);
      release();
      await expect(identitySave(page)).toBeEnabled();
      await expect(firstName(page)).toHaveValue(`${before}AB`);
    });

    test("typing a field back to its old value while its save is in flight stays as typed once the save lands", async ({ page }) => {
      // PR #1584 round 1: the save goes through to the real server, so the
      // re-read afterwards shows the newly saved value; the typed-back old value
      // must survive it, marked unsaved. afterAll puts the names back.
      await openProfile(page);
      const before = await firstName(page).inputValue();
      const next = `${before}Z`;
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      await page.route("**/api/users/me", async (route) => {
        if (route.request().method() !== "PATCH") return route.fallback();
        await held;
        await route.continue();
      });
      await firstName(page).fill(next);
      await identitySave(page).click();
      await firstName(page).fill(before);
      // Round 4: the save will store `next`, so the typed-back value is unsaved
      // for the leave question too, while the save is still held.
      await page.getByRole("link", { name: /^library$/i }).filter({ visible: true }).first().click();
      await expect(leaveDialog(page)).toBeVisible();
      await expect(page).toHaveURL(/\/profile$/);
      await page.getByTestId("unsaved-changes-stay").click();
      await expect(firstName(page)).toHaveValue(before);
      release();
      await expect.poll(async () => ((await (await page.request.get("/api/users/me")).json()) as { firstName: string }).firstName).toBe(next);
      await expect(page.getByTestId("profile-identity-status")).toBeVisible();
      await expect(firstName(page)).toHaveValue(before);
      await expect(identitySave(page)).toBeEnabled();
    });

    test("the password form is locked while its save is in flight, and a refusal keeps what was typed", async ({ page }) => {
      await openProfile(page);
      await page.getByRole("button", { name: /(change|set a) password/i }).click();
      const current = page.getByLabel("Current Password", { exact: true });
      const fresh = page.getByLabel("New Password", { exact: true });
      const confirm = page.getByLabel("Confirm New Password", { exact: true });
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      await page.route("**/api/auth/set-password", async (route) => {
        await held;
        await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Your current password is wrong.", memberMessage: "Your current password is wrong." }) });
      });
      await current.fill("not-the-password");
      await fresh.fill("a-new-password-1");
      await confirm.fill("a-new-password-1");
      await page.getByRole("button", { name: "Save Password" }).click();
      for (const field of [current, fresh, confirm]) await expect(field).toBeDisabled();
      await expect(page.getByTestId("profile-sign-in").getByRole("button", { name: "Cancel" })).toBeDisabled();
      release();
      await expect(page.getByText("Your current password is wrong.")).toBeVisible();
      for (const field of [current, fresh, confirm]) await expect(field).toBeEditable();
      await expect(fresh).toHaveValue("a-new-password-1");
    });

    test("with nothing unsaved, leaving asks nothing", async ({ page }) => {
      await openProfile(page);
      await page.getByRole("link", { name: /^library$/i }).filter({ visible: true }).first().click();
      await expect(page).toHaveURL(/\/library/);
      await expect(leaveDialog(page)).toHaveCount(0);
    });

    test("the primary navigation asks first; Keep editing leaves the page, the URL and the typing as they were", async ({ page }) => {
      await openProfile(page);
      await firstName(page).fill("Unsaved");
      await page.getByRole("link", { name: /^library$/i }).filter({ visible: true }).first().click();
      await expect(leaveDialog(page)).toBeVisible();
      await expect(leaveDialog(page)).toContainText("Your name and pronouns has changes that aren't saved");
      await page.getByTestId("unsaved-changes-stay").click();
      await expect(leaveDialog(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/profile$/);
      await expect(firstName(page)).toHaveValue("Unsaved");

      await page.getByRole("link", { name: /^library$/i }).filter({ visible: true }).first().click();
      await page.getByTestId("unsaved-changes-leave").click();
      await expect(page).toHaveURL(/\/library/);
    });

    test("Back asks first, and staying keeps the page and the typing", async ({ page }) => {
      // Arrived inside the app, so Back stays in this document (popstate), as it
      // does for anyone who reached Profile from another page of the site.
      await page.goto("/library");
      await page.getByRole("button", { name: "Open your profile" }).filter({ visible: true }).first().click();
      await expect(displayName(page)).toBeVisible({ timeout: 20_000 });
      await newEmail(page).fill("someone-else@example.test");
      // A Back the page holds never completes, so Playwright's wait for it is cut short.
      await page.goBack({ timeout: 3_000 }).catch(() => {});
      await expect(leaveDialog(page)).toBeVisible();
      await expect(page).toHaveURL(/\/profile$/);
      await page.getByTestId("unsaved-changes-stay").click();
      await expect(newEmail(page)).toHaveValue("someone-else@example.test");

      await page.goBack({ timeout: 3_000 }).catch(() => {});
      await page.getByTestId("unsaved-changes-leave").click();
      await expect(page).toHaveURL(/\/library/);
    });

    // Older Safari and Firefox have no Navigation API, so Back and Forward move
    // the address before the page hears of it; Chromium takes that path too once
    // the API is hidden. The router is held on Profile until the question is
    // answered (src/lib/routeHold.ts), which works the same in every engine, so
    // this run stands for those browsers (PR #1584 round 2).
    test.describe("without the Navigation API", () => {
      test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
          Object.defineProperty(window, "navigation", { value: undefined, configurable: true });
        });
      });

      const arriveFromLibrary = async (page: Page) => {
        await page.goto("/");
        await page.goto("/library");
        await page.getByRole("button", { name: "Open your profile" }).filter({ visible: true }).first().click();
        await expect(displayName(page)).toBeVisible({ timeout: 20_000 });
        expect(await page.evaluate(() => (window as { navigation?: unknown }).navigation)).toBeUndefined();
      };

      test("Back asks with Profile still showing; Keep editing keeps the address and the typing; Leave goes back once", async ({ page }) => {
        await arriveFromLibrary(page);
        await newEmail(page).fill("someone-else@example.test");
        await expect(newEmail(page)).toBeFocused();
        const scrolled = await page.evaluate(() => window.scrollY);
        await page.goBack({ timeout: 3_000 }).catch(() => {});
        await expect(leaveDialog(page)).toBeVisible();
        await expect(displayName(page)).toBeVisible();
        expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
        await page.getByTestId("unsaved-changes-stay").click();
        await expect(page).toHaveURL(/\/profile$/);
        await expect(newEmail(page)).toHaveValue("someone-else@example.test");

        await page.goBack({ timeout: 3_000 }).catch(() => {});
        await expect(leaveDialog(page)).toBeVisible();
        await page.getByTestId("unsaved-changes-leave").click();
        await expect(page).toHaveURL(/\/library/);
        await expect(displayName(page)).toHaveCount(0);

        // Leaving added no entry: one more Back is the page before Library, not Profile.
        await page.goBack();
        await expect(page).not.toHaveURL(/\/(profile|library)/);
      });

      test("Forward asks the same way", async ({ page }) => {
        await arriveFromLibrary(page);
        await page.getByRole("link", { name: /^library$/i }).filter({ visible: true }).first().click();
        await expect(page).toHaveURL(/\/library/);
        await page.goBack();
        await expect(displayName(page)).toBeVisible({ timeout: 20_000 });
        await newEmail(page).fill("someone-else@example.test");

        await page.goForward({ timeout: 3_000 }).catch(() => {});
        await expect(leaveDialog(page)).toBeVisible();
        await expect(displayName(page)).toBeVisible();
        await page.getByTestId("unsaved-changes-leave").click();
        await expect(page).toHaveURL(/\/library/);
        await expect(displayName(page)).toHaveCount(0);

        await page.goBack();
        await expect(displayName(page)).toBeVisible({ timeout: 20_000 });
        await newEmail(page).fill("someone-else@example.test");
        await page.goForward({ timeout: 3_000 }).catch(() => {});
        await expect(leaveDialog(page)).toBeVisible();
        await page.getByTestId("unsaved-changes-stay").click();
        await expect(page).toHaveURL(/\/profile$/);
        await expect(newEmail(page)).toHaveValue("someone-else@example.test");
      });

      test("with nothing unsaved, Back leaves with no question and the next pages navigate normally", async ({ page }) => {
        await arriveFromLibrary(page);
        await page.goBack();
        await expect(page).toHaveURL(/\/library/);
        await expect(leaveDialog(page)).toHaveCount(0);
        await expect(displayName(page)).toHaveCount(0);
        await page.getByRole("button", { name: "Open your profile" }).filter({ visible: true }).first().click();
        await expect(displayName(page)).toBeVisible({ timeout: 20_000 });
        await page.getByRole("link", { name: /^library$/i }).filter({ visible: true }).first().click();
        await expect(page).toHaveURL(/\/library/);
      });
    });

    test("Sign Out asks before it signs out", async ({ page }) => {
      await openProfile(page);
      await displayName(page).fill("Leaving soon");
      await page.getByTestId("profile-sign-out").click();
      await expect(leaveDialog(page)).toBeVisible();
      await page.getByTestId("unsaved-changes-stay").click();
      await expect(page).toHaveURL(/\/profile$/);
      const me = await page.request.get("/api/auth/user");
      expect(((await me.json()) as { user?: unknown }).user, "still signed in").toBeTruthy();
    });

    test("reloading with unsaved typing gets the browser's own question", async ({ page }) => {
      await openProfile(page);
      // Chrome asks only on a page the person has interacted with: a real click.
      await firstName(page).click();
      await firstName(page).fill("Reloaded");
      await expect(identitySave(page)).toBeEnabled();
      const asked = page.waitForEvent("dialog");
      void page.reload().catch(() => {});
      const dialog = await asked;
      expect(dialog.type()).toBe("beforeunload");
      await dialog.dismiss();
      await expect(firstName(page)).toHaveValue("Reloaded");
    });
  });
}
