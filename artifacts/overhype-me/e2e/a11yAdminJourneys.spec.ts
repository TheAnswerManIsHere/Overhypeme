/**
 * The admin screens with their data in, walked by keyboard (Issue #1618, plan
 * PLAN_ACCESSIBILITY.md, increment 2b): Moderation, Users and its member sheet,
 * Reports and its Copyright tab, and Billing. Admin screens are held to keyboard
 * operability, visible focus and a logical Tab order (Q2: 1). The page guard
 * (`a11yGuard.spec.ts`) walks each admin page as it opens, with no data, so it
 * never meets a row's controls, an open confirmation or a window; these walks do.
 *
 * What a key does, and where focus goes after it, needs no browser:
 * `src/pages/admin/adminFocus.test.tsx`, `src/lib/focusFoundation.test.tsx` and
 * `src/__tests__/keyboardHandlers.guard.test.ts`. What each walk was seen to
 * notice: docs/tests/BROWSER_TEST_PROOF.md.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:smoke`, with the dev stack up and the E2E
 * accounts seeded.
 */
import { FACT, stubWorkspace } from "./helpers/workspaceStubs";
import { expect, test, type Page, type Route } from "@playwright/test";
import { NONE, check, markTopWindow } from "./a11y/keyboard";
import { REVIEWS, stubQueue } from "./helpers/moderationStubs";
import { FREE_ACCOUNT } from "./helpers/testAccounts";

/** Walks the page (or the open window `scope`) as it now stands, and fails on any keyboard problem. */
async function walkClean(page: Page, what: string, scope: string | null = null): Promise<void> {
  const { walk, problems } = await check(page, scope);
  expect(walk.forward.length, `${what} has Tab stops`).toBeGreaterThan(0);
  expect(problems, `keyboard walk of ${what}`).toEqual(NONE);
}

test.use({ viewport: { width: 1280, height: 900 } });
test.beforeEach(async ({ context }) => {
  expect((await context.request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
});

test("Moderation: reviews waiting, a review open and closed by Escape, comments waiting, the reject window", async ({ page }) => {
  await stubQueue(page);
  await page.route(/\/api\/admin\/comments\/pending$/, (r: Route) => r.fulfill({ json: { trustThreshold: 3, comments: [{
    id: 71, factId: 501, text: "First comment", createdAt: "2026-12-03T00:00:00.000Z", holdReason: "new_member", aiSuggestion: null, aiReason: null,
    authorId: "u1", authorFirstName: "Kim", authorLastName: null, authorDisplayName: "Kim", authorEmail: "kim@example.test",
  }] } }));
  await page.goto("/admin/moderation");
  await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
  await walkClean(page, "the moderation queue with reviews waiting");
  const open = page.getByRole("button", { name: /review →/i }).first();
  await open.focus();
  await page.keyboard.press("Enter");
  const review = page.getByRole("heading", { name: `Review #${REVIEWS[0]!.id}`, exact: true });
  await expect(review).toBeVisible();
  await walkClean(page, "an open review", (await markTopWindow(page))!);
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await expect(open, "Escape gives focus back to the row's Review button").toBeFocused();

  await page.getByTestId("moderation-section-comments").click();
  await expect(page.getByText("First comment")).toBeVisible();
  await walkClean(page, "comment reviews with a comment waiting");
  await page.getByRole("button", { name: /^reject$/i }).click();
  await expect(page.getByRole("dialog", { name: "Reject comment" })).toBeVisible();
  await walkClean(page, "the reject window", (await markTopWindow(page))!);
});

test("The gags screen: a picture gag, a video gag, and two versions compared", async ({ page }) => {
  await stubWorkspace(page);
  await page.goto(`/admin/facts?focus=${FACT}&tab=gags&gag=p11`);
  await expect(page.getByTestId("gag-render-open").first()).toBeVisible();
  await walkClean(page, "a picture gag", (await markTopWindow(page))!);
  await page.locator('[data-gag="v32"]').click();
  await expect(page.getByTestId("reel-render-button").nth(1)).toBeVisible();
  await walkClean(page, "a video gag", (await markTopWindow(page))!);
  // A fresh page: the walk's mark on the sheet would otherwise still name it.
  await page.goto(`/admin/facts?focus=${FACT}&tab=gags&gag=p11`);
  await page.getByTestId("versions-compare").first().click();
  await expect(page.getByTestId("compare")).toBeVisible();
  await walkClean(page, "two versions compared", (await markTopWindow(page))!);
});

test("Users: a search result, the member sheet's Billing tab, the administrators' switches", async ({ page }) => {
  await page.goto("/admin/users");
  await page.getByTestId("member-search").fill(FREE_ACCOUNT.email);
  const result = page.getByTestId("member-result").first();
  await expect(result).toBeVisible({ timeout: 15_000 });
  await walkClean(page, "Users with a search result");
  await result.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByTestId("member-sheet");
  await expect(sheet).toBeVisible();
  await page.getByTestId("member-tab-billing").click();
  // The Billing tab loads its membership and its payment history separately
  // after it opens, and what each adds (the lifetime grant, the history's rows
  // and Show more) is Tab stops: walk it once nothing in the sheet is still
  // loading, or the forward and backward walks see different stops (CI Phase
  // 2a, Issue #1971; PR #1989 round 1, both orders).
  await expect(sheet.getByText("Loading billing…")).toHaveCount(0, { timeout: 15_000 });
  await expect(sheet.getByText("Loading the payment history…")).toHaveCount(0, { timeout: 15_000 });
  await expect(sheet.locator(".animate-spin")).toHaveCount(0, { timeout: 15_000 });
  await walkClean(page, "the member sheet", (await markTopWindow(page))!);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(result, "Escape gives focus back to the result").toBeFocused();

  await page.getByTestId("users-tab-administrators").click();
  await expect(page.getByTestId("admin-notify-disputeNotifications").first()).toBeVisible();
  await walkClean(page, "Users, Administrators");
});

/** One open report about a fact, with a hidden-item restriction, and its actions. */
function report(id: number) {
  return {
    id, reference: `R-${id}`, targetKind: "fact", targetKey: "501", existed: true,
    preview: { text: "Alex counted to infinity. Twice.", slug: null, factId: 501 },
    category: "spam", intimate: false, intake: "member", details: "Looks like spam", form: null,
    reporter: { memberId: "m1" }, status: "open", createdAt: "2026-12-12T00:00:00.000Z", deadlineAt: null,
    assessed: false, resolution: null, resolutionNote: null, closedAt: null, quarantineId: null,
    restrictions: [], preservation: "none", addressDismissed: 0, itemReports: 1, ownerReports: 1,
    ownerId: null, ownerStrikes: null, copies: [],
  };
}

test("Reports: one waiting, its confirmation open, and the form for a copyright notice", async ({ page }) => {
  await page.route(/\/api\/admin\/reports\?/, (r: Route) => r.fulfill({ json: { reports: [report(801)] } }));
  await page.route(/\/api\/admin\/copyright(\?.*)?$/, (r: Route) => r.fulfill({ json: { notices: [], nextBefore: null } }));
  await page.goto("/admin/reports");
  await expect(page.getByTestId("report-card")).toBeVisible();
  await walkClean(page, "Reports with one waiting");
  await page.getByTestId("uphold-open").click();
  await expect(page.getByRole("textbox", { name: "Note (recorded)" })).toBeVisible();
  await walkClean(page, "Reports with a confirmation open");
  await page.getByRole("tab", { name: "Copyright" }).click();
  await page.getByRole("button", { name: /enter a notice that came by email or post/i }).click();
  await expect(page.getByTestId("enter-notice")).toBeVisible();
  await walkClean(page, "the copyright notice form");
});

test("Billing: a missed Stripe event with its question open, and a Stripe check finding, which a key repairs with focus kept", async ({ page }) => {
  const events = [{ id: "evt_keyboard1", type: "checkout.session.completed", created: "2026-12-12T00:00:00.000Z" }];
  await page.route(/\/api\/admin\/stripe\/missed-events$/, (r: Route) => r.fulfill({ json: { status: "ok", unprocessed: 1, events, mode: "test" } }));
  const item = {
    id: 61, objectId: "sub_keyboard", kind: "subscription", title: "A membership Stripe has and we do not", action: "repair",
    sentence: "Stripe shows an active membership that our records do not.", explained: true, why: "A delivery was missed.",
    todo: "Repair it from Stripe.", repairable: true, heldByBrake: false, member: { id: "m1", label: "Kim" },
    firstSeenAt: "2026-12-12T00:00:00.000Z", lastVerifiedAt: "2026-12-12T00:00:00.000Z", notRechecked: false, links: [],
  };
  await page.route(/\/api\/admin\/stripe\/check$/, (r: Route) => r.fulfill({ json: {
    mode: "test", declared: true, lastCompleteRunAt: "2026-12-12T00:00:00.000Z", running: null, overdue: false, items: [item], repaired: [],
    lastRun: { jobId: 1, startedAt: "2026-12-12T00:00:00.000Z", finishedAt: "2026-12-12T00:01:00.000Z", actor: "cron", complete: true, incomplete: [],
      windowFrom: "2026-12-05T00:00:00.000Z", windowTo: "2026-12-12T00:00:00.000Z", examined: 10, findings: 1, newItems: 1, resolved: 0, open: 1, passedOverDeleted: 0 },
  } }));
  let repaired = false;
  await page.route(/\/api\/admin\/stripe\/check\/items\/61\/repair$/, (r: Route) => { repaired = true; return r.fulfill({ json: { outcome: "repaired" } }); });
  await page.goto("/admin/billing");
  const panel = page.getByTestId("missed-stripe-events");
  await panel.getByRole("button", { name: /^replay$/i }).click({ timeout: 20_000 });
  await expect(panel.getByRole("button", { name: /^replay event$/i })).toBeVisible();
  const repair = page.getByTestId("stripe-check-repair");
  await expect(repair).toBeVisible();
  await walkClean(page, "Billing with a missed event's question and a Stripe check finding");
  await repair.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => repaired).toBe(true);
  await expect(page.getByText("Repaired from Stripe.")).toBeVisible();
  // The button is off while the repair runs, which drops focus to the page's body (`lib/focusKeeper.ts`).
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body), { message: "focus is kept", timeout: 5_000 }).toBe(true);
});
