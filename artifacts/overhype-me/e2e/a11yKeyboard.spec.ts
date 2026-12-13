/**
 * Keyboard walks (Issue #1596, plan PLAN_ACCESSIBILITY.md, increments 2a and 2b).
 *
 * Every inventory entry not deferred to increment 2b (`a11y/keyboardScope.ts`)
 * is opened as the accessibility guard opens it, and Tab is walked from the
 * page's start to its end and back with Shift+Tab. Each open state that is a
 * window (a dialog or panel) is walked inside the window as well. A walk fails
 * on a stop with no visible focus indicator, a stop that is covered or off
 * screen, a Shift+Tab walk that does not retrace the Tab walk, a radio group or
 * tab list that is more than one Tab stop (its arrow keys are missing), a
 * window that does not close on Escape or drops focus when it does, a control the
 * pointer can use that Tab never reaches (the negative case), a positive
 * tabindex, and CSS that reorders Tab stops away from reading order. The checks
 * and why they prove those properties: `a11y/keyboard.ts`.
 *
 * The form journeys — completing each form and multi-step flow by keyboard
 * alone — are `a11yJourneys.spec.ts`, and `a11yAdminJourneys.spec.ts` for the
 * admin screens rebuilt after 2a.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:smoke`, with the dev stack
 * up and the E2E accounts seeded.
 */
import { expect, test } from "@playwright/test";
import { INVENTORY } from "./a11y/inventory";
import { DEFERRED_TO_2B } from "./a11y/keyboardScope";
import { NONE, check } from "./a11y/keyboard";
import { expectFocusKept } from "./a11y/journey";
import { openEntry, settle } from "./a11y/open";

const DESKTOP = { width: 1280, height: 900 };

test("every deferral names an inventory entry", () => {
  const ids = new Set(INVENTORY.map((e) => e.id));
  expect(Object.keys(DEFERRED_TO_2B).filter((id) => !ids.has(id))).toEqual([]);
});

test("a walk starts at the page's top even when a late control has focus", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const support = INVENTORY.find((e) => e.id === "support")!;
  await openEntry(page, support);
  await page.getByRole("button", { name: /send message/i }).focus();
  const { walk } = await check(page);
  expect(walk.forward.map((s) => s.name), "the fields above Send message are walked").toEqual(expect.arrayContaining([expect.stringContaining("#support-email")]));
});

test.describe("keyboard walks", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  for (const entry of INVENTORY) {
    if (entry.id in DEFERRED_TO_2B) continue;
    test.describe(entry.id, () => {
      if (entry.firstVisit) test.use({ storageState: { cookies: [], origins: [] } });

      test(`${entry.url} — default`, async ({ page }) => {
        await openEntry(page, entry);
        const { walk, problems } = await check(page);
        expect(walk.forward.length, "the page has Tab stops").toBeGreaterThan(0);
        expect(problems, `keyboard walk of ${entry.url}`).toEqual(NONE);
      });

      for (const state of entry.states ?? []) {
        test(`${entry.url} — ${state.name}`, async ({ page }) => {
          await openEntry(page, entry);
          await state.open(page);
          await settle(page);
          // A window open over the page holds the keyboard; walk inside it. Otherwise (a validation error) walk the page.
          const scope = await page.evaluate(() => {
            const open = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"],[role="alertdialog"],[aria-modal="true"]'))
              .filter((d) => d.getClientRects().length > 0);
            const top = open[open.length - 1];
            if (!top) return null;
            top.setAttribute("data-keyboard-walk-scope", "");
            return '[data-keyboard-walk-scope]';
          });
          const { walk, problems } = await check(page, scope);
          expect(walk.forward.length, "the state has Tab stops").toBeGreaterThan(0);
          expect(problems, `keyboard walk of ${entry.url} (${state.name})`).toEqual(NONE);
          if (scope) {
            // A window closes on Escape, and focus goes somewhere on the page, never to its body.
            await page.keyboard.press("Escape");
            await expect(page.locator(scope)).toHaveCount(0);
            await expectFocusKept(page, `Escape on ${state.name}`);
          }
        });
      }
    });
  }
});
