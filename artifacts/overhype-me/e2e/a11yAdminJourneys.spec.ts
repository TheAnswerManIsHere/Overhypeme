/**
 * Keyboard journeys on the admin screens rebuilt after increment 2a (Issue #1618, plan
 * PLAN_ACCESSIBILITY.md, increment 2b): Moderation (fact and comment reviews), Users and its
 * member sheet, Reports and its Copyright tab, and Billing's missed-event replay and Stripe
 * check. Features and AI Settings are read-only, and the Configuration address opens Billing,
 * so their page walks (`a11yKeyboard.spec.ts`) are their whole keyboard surface.
 *
 * Admin screens are held to keyboard operability, visible focus and a logical Tab order (Q2: 1).
 * As in `a11yJourneys.spec.ts`, a journey never clicks: it reaches each control with Tab or
 * Shift+Tab, uses the keys the WAI-ARIA Authoring Practices give it, and checks after each
 * step that focus is still on something on screen. The page walks open these screens with no
 * data, so each journey also walks its screen once the data is in: a row's controls, an open
 * confirmation, a window.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:smoke`, with the dev stack up and the E2E
 * accounts seeded.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { expectFocusIn, expectFocusKept, focusedName, startOfPage, tabTo } from "./a11y/journey";
import { NONE, check, markTopWindow } from "./a11y/keyboard";
import { REVIEWS, stubQueue } from "./helpers/moderationStubs";
import { FREE_ACCOUNT } from "./helpers/testAccounts";

const DESKTOP = { width: 1280, height: 900 };

/** Walks the page (or the open window `scope`) as it now stands, and fails on any keyboard problem. */
async function walkClean(page: Page, what: string, scope: string | null = null): Promise<void> {
  const { walk, problems } = await check(page, scope);
  expect(walk.forward.length, `${what} has Tab stops`).toBeGreaterThan(0);
  expect(problems, `keyboard walk of ${what}`).toEqual(NONE);
}

test.beforeEach(async ({ page, context }) => {
  await page.setViewportSize(DESKTOP);
  expect((await context.request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
});

test.describe("keyboard journeys: Moderation", () => {
  test("fact reviews: a review opened by Enter, walked, and closed by Escape back to its row", async ({ page }) => {
    await stubQueue(page);
    await page.goto("/admin/moderation");
    await expect(page.getByText(`"${REVIEWS[0]!.text}"`, { exact: true }).first()).toBeVisible();
    await walkClean(page, "the moderation queue with reviews waiting");
    await startOfPage(page);
    const open = page.getByRole("button", { name: /review →/i }).first();
    await tabTo(page, open);
    await page.keyboard.press("Enter");
    const review = page.getByRole("heading", { name: /^Review #\d+$/ });
    await expect(review).toHaveText(`Review #${REVIEWS[0]!.id}`);
    await walkClean(page, "an open review", (await markTopWindow(page))!);
    await page.keyboard.press("Escape");
    await expect(review).toHaveCount(0);
    await expect(open, "Escape gives focus back to the row's Review button").toBeFocused();
  });

  test("the section tabs by the arrow keys; a comment rejected through its window, approved by Enter", async ({ page }) => {
    await stubQueue(page);
    const comment = (id: number, text: string) => ({
      id, factId: 501, text, createdAt: "2026-12-03T00:00:00.000Z", holdReason: "new_member", aiSuggestion: null, aiReason: null,
      authorId: "u1", authorFirstName: "Kim", authorLastName: null, authorDisplayName: "Kim", authorEmail: "kim@example.test",
    });
    await page.route(/\/api\/admin\/comments\/pending$/, (r: Route) => r.fulfill({ json: { comments: [comment(71, "First comment"), comment(72, "Second comment")], trustThreshold: 3 } }));
    const sent: string[] = [];
    await page.route(/\/api\/admin\/comments\/\d+\/(approve|reject)$/, (r: Route) => { sent.push(new URL(r.request().url()).pathname); return r.fulfill({ json: { success: true } }); });
    await page.goto("/admin/moderation");
    const facts = page.getByTestId("moderation-section-facts");
    await expect(facts).toHaveAttribute("aria-selected", "true");
    await startOfPage(page);
    await tabTo(page, facts);
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("moderation-section-comments")).toBeFocused();
    await expect(page.getByTestId("moderation-section-comments")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("First comment")).toBeVisible();
    await walkClean(page, "comment reviews with comments waiting");

    const reject = page.getByRole("button", { name: /^reject$/i }).first();
    await tabTo(page, reject);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Reject comment" });
    await expectFocusIn(dialog, "opening Reject");
    await walkClean(page, "the reject window", (await markTopWindow(page))!);
    await tabTo(page, dialog.getByPlaceholder(/reason for rejection/i));
    await page.keyboard.type("Off topic");
    await tabTo(page, dialog.getByRole("button", { name: /confirm reject/i }));
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => sent).toEqual(["/api/admin/comments/71/reject"]);
    await expectFocusKept(page, "rejecting a comment");

    const approve = page.getByRole("button", { name: /^approve$/i }).first();
    await tabTo(page, approve);
    await page.keyboard.press("Enter");
    await expect(page.getByText("Second comment")).toHaveCount(0);
    await expect.poll(() => sent).toContain("/api/admin/comments/72/approve");
    await expectFocusKept(page, "approving the last comment");
  });
});

test.describe("keyboard journeys: Users", () => {
  test("a member found by typing, opened by Enter; the sheet's tabs by the arrow keys; Escape back to the result", async ({ page }) => {
    await page.goto("/admin/users");
    const search = page.getByTestId("member-search");
    await expect(search).toBeVisible();
    await startOfPage(page);
    await tabTo(page, search);
    await page.keyboard.type(FREE_ACCOUNT.email);
    const result = page.getByTestId("member-result").first();
    await expect(result).toBeVisible({ timeout: 15_000 });
    await walkClean(page, "Users with a search result");
    await tabTo(page, result);
    await page.keyboard.press("Enter");
    const sheet = page.getByTestId("member-sheet");
    await expect(sheet).toBeVisible();
    await expectFocusIn(sheet, "opening the member");
    const overview = page.getByTestId("member-tab-overview");
    await expect(overview).toHaveAttribute("aria-selected", "true");
    await tabTo(page, overview);
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("member-tab-billing")).toBeFocused();
    await expect(page.getByTestId("member-tab-billing")).toHaveAttribute("aria-selected", "true");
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
  });

  test("the page's tabs by the arrow keys; an administrator's notification switch by Space", async ({ page }) => {
    let saved: unknown = null;
    await page.route(/\/api\/admin\/users\/[^/?]+$/, (r: Route) => {
      if (r.request().method() !== "PATCH") return r.fallback();
      saved = r.request().postDataJSON();
      return r.fulfill({ json: { ok: true } });
    });
    await page.goto("/admin/users");
    const find = page.getByTestId("users-tab-find");
    await expect(find).toHaveAttribute("aria-selected", "true");
    await startOfPage(page);
    await tabTo(page, find);
    await page.keyboard.press("End");
    const admins = page.getByTestId("users-tab-administrators");
    await expect(admins).toBeFocused();
    await expect(admins).toHaveAttribute("aria-selected", "true");
    const toggle = page.getByTestId("admin-notify-disputeNotifications").first();
    await expect(toggle).toBeVisible();
    await walkClean(page, "Users, Administrators");
    await tabTo(page, toggle);
    const before = await toggle.getAttribute("aria-checked");
    await page.keyboard.press("Space");
    await expect(toggle).not.toHaveAttribute("aria-checked", before ?? "");
    await expect.poll(() => saved).toHaveProperty("disputeNotifications");
    await expectFocusKept(page, "switching a notification");
  });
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

test.describe("keyboard journeys: Reports", () => {
  test("a confirmation takes focus and Cancel gives it back; a dismissal with a note, by keyboard", async ({ page }) => {
    let open = [report(801)];
    const sent: Array<{ path: string; body: unknown }> = [];
    await page.route(/\/api\/admin\/reports\?/, (r: Route) => r.fulfill({ json: { reports: new URL(r.request().url()).searchParams.get("status") === "open" ? open : [] } }));
    await page.route(/\/api\/admin\/reports\/\d+\/(uphold|dismiss)$/, (r: Route) => {
      sent.push({ path: new URL(r.request().url()).pathname, body: r.request().postDataJSON() });
      open = [];
      return r.fulfill({ json: { ok: true } });
    });
    await page.goto("/admin/reports");
    await expect(page.getByTestId("report-card")).toBeVisible();
    await walkClean(page, "Reports with one waiting");

    const uphold = page.getByTestId("uphold-open");
    await startOfPage(page);
    await tabTo(page, uphold);
    await page.keyboard.press("Enter");
    const note = page.getByRole("textbox", { name: "Note (recorded)" });
    await expect(note, "the confirmation's note takes focus").toBeFocused();
    await walkClean(page, "Reports with a confirmation open");
    await tabTo(page, page.getByRole("button", { name: /^cancel$/i }));
    await page.keyboard.press("Enter");
    await expect(uphold, "Cancel gives focus back to the button that opened it").toBeFocused();

    const dismiss = page.getByTestId("dismiss-open");
    await tabTo(page, dismiss);
    await page.keyboard.press("Enter");
    await expect(note).toBeFocused();
    await page.keyboard.type("Not spam");
    await tabTo(page, page.getByTestId("dismiss-confirm"));
    await page.keyboard.press("Enter");
    await expect.poll(() => sent).toEqual([{ path: "/api/admin/reports/801/dismiss", body: { note: "Not spam" } }]);
    await expect(page.getByText("No reports are waiting.")).toBeVisible();
    await expectFocusKept(page, "dismissing the only report");
  });

  test("the tabs by the arrow keys; a hand-entered copyright notice's form takes focus and Cancel gives it back", async ({ page }) => {
    await page.route(/\/api\/admin\/reports\?/, (r: Route) => r.fulfill({ json: { reports: [] } }));
    await page.route(/\/api\/admin\/copyright(\?.*)?$/, (r: Route) => r.fulfill({ json: { notices: [], nextBefore: null } }));
    await page.goto("/admin/reports");
    const waiting = page.getByRole("tab", { name: "Waiting" });
    await expect(waiting).toHaveAttribute("aria-selected", "true");
    await startOfPage(page);
    await tabTo(page, waiting);
    await page.keyboard.press("End");
    const copyright = page.getByRole("tab", { name: "Copyright" });
    await expect(copyright).toBeFocused();
    await expect(copyright).toHaveAttribute("aria-selected", "true");
    const enter = page.getByRole("button", { name: /enter a notice that came by email or post/i });
    await tabTo(page, enter);
    await page.keyboard.press("Enter");
    const form = page.getByTestId("enter-notice");
    await expectFocusIn(form, "opening the notice form");
    await walkClean(page, "the copyright notice form");
    await tabTo(page, form.getByRole("button", { name: /^cancel$/i }));
    await page.keyboard.press("Enter");
    await expect(form).toHaveCount(0);
    await expect(enter, "Cancel gives focus back to the button that opened the form").toBeFocused();
  });
});

test.describe("keyboard journeys: Billing", () => {
  test("a missed Stripe event: Replay asks, Cancel gives focus back, Replay event runs it", async ({ page }) => {
    let events = [{ id: "evt_keyboard1", type: "checkout.session.completed", created: "2026-12-12T00:00:00.000Z" }];
    let replayed = "";
    await page.route(/\/api\/admin\/stripe\/missed-events$/, (r: Route) => r.fulfill({ json: { status: "ok", unprocessed: events.length, events, mode: "test" } }));
    await page.route(/\/api\/admin\/stripe\/missed-events\/[^/]+\/replay$/, (r: Route) => {
      replayed = new URL(r.request().url()).pathname;
      events = [];
      return r.fulfill({ json: { outcome: "processed" } });
    });
    await page.goto("/admin/billing");
    const panel = page.getByTestId("missed-stripe-events");
    const replay = panel.getByRole("button", { name: /^replay$/i });
    await expect(replay).toBeVisible({ timeout: 20_000 });
    await walkClean(page, "Billing with a missed event");
    await startOfPage(page);
    await tabTo(page, replay);
    await page.keyboard.press("Enter");
    const run = panel.getByRole("button", { name: /^replay event$/i });
    await expect(run, "the confirmation takes focus").toBeFocused();
    await tabTo(page, panel.getByRole("button", { name: /^cancel$/i }));
    await page.keyboard.press("Enter");
    await expect(replay, "Cancel gives focus back to Replay").toBeFocused();
    await page.keyboard.press("Enter");
    await expect(run).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => replayed).toBe("/api/admin/stripe/missed-events/evt_keyboard1/replay");
    await expect(panel.getByText(/every event stripe sent has been processed/i)).toBeVisible();
    await expectFocusKept(page, "replaying the only missed event");
  });

  test("a Stripe check finding repaired by Enter", async ({ page }) => {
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
    const repair = page.getByTestId("stripe-check-repair");
    await expect(repair).toBeVisible({ timeout: 20_000 });
    await walkClean(page, "Billing with a Stripe check finding");
    await startOfPage(page);
    await tabTo(page, repair);
    await page.keyboard.press("Enter");
    await expect.poll(() => repaired).toBe(true);
    await expect(page.getByText("Repaired from Stripe.")).toBeVisible();
    await expectFocusKept(page, `repairing (focus on ${await focusedName(page)})`);
  });
});
