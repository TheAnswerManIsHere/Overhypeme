/**
 * Profile (Issue #1549, plan PLAN_PROFILE_REDESIGN.md) as a member uses it: the
 * five groups with every control in place, the editing model against the real
 * server, and the one question asked before any way of leaving loses unsaved
 * typing. What a field's draft does while its own save runs, and the leave
 * question's own rules, are unit tests (putBackWhileSaving,
 * fieldDrafts, unsavedChanges); what is here needs a browser's layout, history
 * or reload, or the server's answer.
 *
 * At phone width only: nothing but the wrapping of long lines differs by width,
 * and a phone is where that breaks (docs/tests/BROWSER_TEST_PROOF.md).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signedIn } from "./a11y/open";
import { FREE_ACCOUNT, csrfToken } from "./helpers/testAccounts";

test.use({ viewport: { width: 390, height: 844 } });

const displayName = (page: Page) => page.getByLabel("Display name");
const newEmail = (page: Page) => page.getByLabel("Change your email");
const identitySave = (page: Page) => page.getByTestId("profile-identity-save");
const leaveDialog = (page: Page) => page.getByTestId("unsaved-changes-dialog");
const stay = (page: Page) => page.getByTestId("unsaved-changes-stay").click();
const leave = (page: Page) => page.getByTestId("unsaved-changes-leave").click();
const toLibrary = (page: Page) => page.getByRole("link", { name: /^library$/i }).filter({ visible: true }).first().click();

test.beforeEach(({ page }) => signedIn(page, "free"));

async function openProfile(page: Page) {
  await page.goto("/profile");
  await expect(displayName(page)).toBeVisible({ timeout: 20_000 });
}
/** Arrived inside the app, as anyone who reached Profile from another page of the site, so Back stays in this document. */
async function profileFromLibrary(page: Page) {
  await page.goto("/library");
  await page.getByRole("button", { name: "Open your profile" }).filter({ visible: true }).first().click();
  await expect(displayName(page)).toBeVisible({ timeout: 20_000 });
}
/** A Back the page holds never completes, so Playwright's wait for it is cut short. */
const back = (page: Page) => page.goBack({ timeout: 3_000 }).catch(() => {});

/** Issue #1921: a sentence that says exactly what happened wraps inside its line, and what follows it stays whole and in view. */
const LONG = "Given back because the refund for your payment for Legendary Annual didn't go through";
async function wraps(row: Locator, keep: string[]) {
  await expect(row.getByText(LONG)).toBeVisible();
  const m = await row.evaluate((el, keep) => {
    const box = el.getBoundingClientRect();
    const inside = (t: string) => {
      const r = [...el.querySelectorAll("*")].filter((n) => n.textContent?.includes(t)).at(-1)?.getBoundingClientRect();
      return !!r && r.width > 0 && r.left >= box.left - 1 && r.right <= box.right + 1;
    };
    return { overflows: el.scrollWidth > el.clientWidth + 1, cut: keep.filter((t) => !inside(t)), pageScrolls: document.documentElement.scrollWidth > window.innerWidth + 1 };
  }, [LONG, ...keep]);
  expect(m).toEqual({ overflows: false, cut: [], pageScrolls: false });
}

test("the credit history is a box five lines tall however many it holds, and a long line wraps with its amount and balance whole", async ({ page }) => {
  // A line that reads on one row at every width, so a row is the box's ruler.
  const line = { kind: "pack_grant", credits: 1, createdAt: "2026-12-01T12:00:00.000Z", picture: null, facts: { purchase: "pack", plan: null, packs: 1, cause: null } };
  const many = Array.from({ length: 12 }, (_, i) => ({ ...line, id: 100 - i, balanceAfter: 12 - i }));
  const one = [{ ...line, id: 2, kind: "reversal_release", credits: 400, balanceAfter: 400, facts: { purchase: "membership", plan: "annual", packs: null, cause: "refund_failed" } }];
  let lines: object[] = many;
  await page.route(/\/api\/me\/credits(\?.*)?$/, (r) => r.fulfill({ json: { balance: 12, hasOlder: lines === many, matches: null, lines } }));
  await openProfile(page);
  const box = page.getByTestId("profile-credits-lines");
  const rows = page.getByTestId("profile-credits-line");
  await expect(rows).toHaveCount(12);
  const m = await box.evaluate((el) => ({ tall: el.clientHeight, shown: el.clientHeight / el.querySelector("li")!.getBoundingClientRect().height }));
  expect(m.shown, "the box shows about five lines").toBeGreaterThanOrEqual(4.5);
  expect(m.shown).toBeLessThanOrEqual(5.5);
  await expect(page.getByRole("button", { name: "Show more" }), "Show more stays under the box").toBeVisible();

  lines = one;
  await page.reload();
  await expect(rows).toHaveCount(1);
  expect(await box.evaluate((el) => el.clientHeight), "the box keeps its height with one line").toBe(m.tall);
  await wraps(rows.first(), ["+400", "balance 400"]);

  // The same sentence on the Activity page.
  await page.route(/\/api\/activity-feed(\?.*)?$/, (r) => r.fulfill({ json: { total: 1, unread: 0, page: 1, limit: 20, entries: [{
    id: 1, kind: "credits_arrived", read: true, createdAt: new Date().toISOString(),
    label: "Hypium added", text: "400 Hy added to your balance.", excerpt: null,
    details: [{ label: "From", value: LONG }], link: { href: "/profile#membership", text: "See your Hypium" },
  }] } }));
  await page.goto("/activity");
  await wraps(page.getByTestId("activity-entry").first(), ["400 Hy added to your balance."]);
});

test("five groups in order, every control in place, and no Edit Profile", async ({ page }) => {
  await openProfile(page);
  await expect(page.locator("section[data-testid^='profile-group-'] > h2")).toHaveText(
    ["You", "Account", "Membership and Hypium", "Email and notifications", "Delete account"].map((g) => new RegExp(`^${g}$`, "i")));
  // The addresses links elsewhere on the site land on.
  for (const id of ["you", "account", "membership", "email", "delete-account"]) await expect(page.locator(`section#${id}`), `#${id} is a group`).toHaveCount(1);
  await expect(page.getByRole("button", { name: /edit profile/i })).toHaveCount(0);

  const you = page.getByTestId("profile-group-you");
  // This member has a name and no photo, so the card asks for the photo alone (W6, Issue #1566).
  await expect(you.getByTestId("profile-identity-prompt")).toContainText("Add a photo of you");
  await expect(you.getByTestId("profile-identity-prompt")).not.toContainText("your name");
  await expect(you.getByTestId("profile-photo-choose")).toBeVisible();
  for (const field of ["Display name", "First name", "Last name"]) await expect(you.getByLabel(field)).toBeEditable();
  await expect(you.getByRole("button", { name: "she/her" })).toBeVisible();

  const account = page.getByTestId("profile-group-account");
  await expect(account.getByTestId("profile-email-current")).toHaveText(FREE_ACCOUNT.email);
  await expect(account.getByLabel("Change your email")).toBeEditable();
  await expect(account.getByTestId("sign-in-connect-google")).toBeVisible();
  await expect(account.getByTestId("profile-sign-out")).toBeVisible();

  const membership = page.getByTestId("profile-group-membership");
  await expect(membership.getByTestId("membership-go-legendary")).toBeVisible();
  await expect(membership.getByTestId("profile-credits-get-more")).toBeVisible();
  await expect(page.getByTestId("profile-group-email").getByTestId("email-choices")).toBeVisible();
  await expect(page.getByTestId("profile-group-delete-account").getByRole("button", { name: /delete my account/i })).toBeVisible();
  // The standing way into Pricing for a non-member (#1502).
  await expect(page.getByTestId("profile-go-legendary")).toBeVisible();

  // The password form is locked while its save runs, and a refusal keeps what was typed.
  await account.getByRole("button", { name: /(change|set a) password/i }).click();
  const fields = ["Current Password", "New Password", "Confirm New Password"].map((name) => page.getByLabel(name, { exact: true }));
  let answer!: () => void;
  const held = new Promise<void>((r) => { answer = r; });
  await page.route("**/api/auth/set-password", async (r) => {
    await held;
    await r.fulfill({ status: 400, json: { error: "Your current password is wrong.", memberMessage: "Your current password is wrong." } });
  });
  for (const field of fields) await field.fill("a-new-password-1");
  await page.getByRole("button", { name: "Save Password" }).click();
  for (const field of fields) await expect(field).toBeDisabled();
  await expect(page.getByTestId("profile-sign-in").getByRole("button", { name: "Cancel" })).toBeDisabled();
  answer();
  await expect(page.getByText("Your current password is wrong.")).toBeVisible();
  for (const field of fields) await expect(field).toHaveValue("a-new-password-1");
  for (const field of fields) await expect(field).toBeEditable();
});

test("names are saved alone, a refusal keeps the typing, and leaving or signing out with something unsaved asks first", async ({ page }) => {
  await openProfile(page);
  const original = await displayName(page).inputValue();
  const n = Date.now() % 100000;
  // Two spaces, which the server stores as one.
  const typed = `Tester  ${n}`, stored = `Tester ${n}`;
  const h1 = page.getByRole("heading", { level: 1 });
  const status = page.getByTestId("profile-identity-status");

  await expect(identitySave(page)).toBeDisabled();
  await displayName(page).fill(`${original}x`);
  await expect(identitySave(page)).toBeEnabled();
  await displayName(page).fill(original);
  await expect(identitySave(page)).toBeDisabled();
  await displayName(page).fill(typed);
  await expect(page.getByTestId("profile-email-save"), "each Save is its own").toBeDisabled();

  await toLibrary(page);
  await expect(leaveDialog(page)).toContainText("Your name and pronouns has changes that aren't saved");
  await stay(page);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(displayName(page)).toHaveValue(typed);
  await page.getByTestId("profile-sign-out").click();
  await expect(leaveDialog(page)).toBeVisible();
  await stay(page);
  expect(((await (await page.request.get("/api/auth/user")).json()) as { user?: unknown }).user, "still signed in").toBeTruthy();

  const bodies: unknown[] = [];
  let refuse = true;
  await page.route("**/api/users/me", async (r) => {
    if (r.request().method() !== "PATCH") return r.fallback();
    bodies.push(r.request().postDataJSON());
    if (refuse) return r.fulfill({ status: 400, json: { error: "That name can't be used.", memberMessage: "That name can't be used." } });
    return r.continue();
  });
  await identitySave(page).click();
  await expect(status).toHaveText(/That name can't be used\./);
  await expect(displayName(page)).toHaveValue(typed);

  refuse = false;
  await newEmail(page).fill("not-sent@example.test");
  try {
    await identitySave(page).click();
    await expect(status).toHaveText(/saved/i);
    expect(bodies.at(-1), "only what changed is sent").toEqual({ displayName: stored });
    await expect(displayName(page), "as the server stored it").toHaveValue(stored);
    await expect(identitySave(page)).toBeDisabled();
    await expect(h1).toHaveText(new RegExp(stored, "i"));
    // The profile re-read after the save left the other card's typing alone, so leaving still asks, for that.
    await expect(newEmail(page)).toHaveValue("not-sent@example.test");
    await toLibrary(page);
    await expect(leaveDialog(page)).not.toContainText("name and pronouns");
    await leave(page);
    await expect(page).toHaveURL(/\/library/);
  } finally {
    const put = await page.request.patch("/api/users/me", {
      headers: { "X-CSRF-Token": await csrfToken(page), Origin: new URL(page.url()).origin }, data: { displayName: original } });
    expect(put.ok(), `restoring the name → ${put.status()}`).toBe(true);
  }
});

test("Back and reload ask first, and staying keeps the page and the typing", async ({ page }) => {
  await profileFromLibrary(page);
  // Chrome asks about a reload only on a page the person has interacted with: a real click.
  await newEmail(page).click();
  await newEmail(page).fill("someone-else@example.test");
  const asked = page.waitForEvent("dialog");
  void page.reload().catch(() => {});
  const dialog = await asked;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await expect(newEmail(page)).toHaveValue("someone-else@example.test");

  await back(page);
  await expect(leaveDialog(page)).toBeVisible();
  await expect(page).toHaveURL(/\/profile$/);
  await stay(page);
  await expect(newEmail(page)).toHaveValue("someone-else@example.test");
  await back(page);
  await leave(page);
  await expect(page).toHaveURL(/\/library/);
});

// Older Safari and Firefox have no Navigation API, so Back and Forward move the
// address before the page hears of it, and the router is held on Profile until
// the question is answered (src/lib/routeHold.ts). Chromium takes that path too
// once the API is hidden, so this stands for those browsers (PR #1584 round 2).
test("without the Navigation API, Back asks with Profile still showing where it was, and Leave goes back once", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, "navigation", { value: undefined, configurable: true }); });
  await page.goto("/");
  await profileFromLibrary(page);
  expect(await page.evaluate(() => (window as { navigation?: unknown }).navigation)).toBeUndefined();
  await newEmail(page).fill("someone-else@example.test");
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled, "the field is down the page, so losing the place would show").toBeGreaterThan(0);

  await back(page);
  await expect(leaveDialog(page)).toBeVisible();
  await expect(displayName(page)).toBeVisible();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  await stay(page);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(newEmail(page)).toHaveValue("someone-else@example.test");

  await back(page);
  await leave(page);
  await expect(page).toHaveURL(/\/library/);
  await expect(displayName(page)).toHaveCount(0);
  // Leaving added no entry: one more Back is the page before Library, not Profile.
  await page.goBack();
  await expect(page).not.toHaveURL(/\/(profile|library)/);
});
