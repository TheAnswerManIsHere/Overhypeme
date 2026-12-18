/**
 * @purpose The member help panel's pinned header in every engine (Issue #1623, plan PLAN_HELP_PANEL_PINNED_HEADER.md): scrolled to the end of a long topic, the panel's frame has not moved, and its close button, topic and search box are on screen and uncovered. WebKit is the reason this lives here: the required suite runs Chromium only, and David reads help on an iPad. Runs at the phone and tablet sizes against the dev stack.
 * @subsystem public-site
 */
import { expect, test } from "@playwright/test";
import { seedIdentity } from "../helpers/identity";
import { expectHelpHeaderPinned } from "../helpers/memberHelp";

const SIZES_RUN = new Set(["phone-ios", "tablet"]);

test.beforeEach(({}, info) => {
  test.skip(!SIZES_RUN.has(String(info.project.metadata["size"])), "the pinned header is checked at the phone and tablet sizes");
});

test("the help panel keeps its close button, topic and search in view while its help scrolls", async ({ page }) => {
  await seedIdentity(page);
  await page.goto("/pricing");
  await page.getByTestId("member-help-control").click();
  const panel = page.getByTestId("member-help-panel");
  await expect(panel.getByTestId("member-help-body").locator("p").first()).toBeVisible();
  await expectHelpHeaderPinned(page, panel);
});
