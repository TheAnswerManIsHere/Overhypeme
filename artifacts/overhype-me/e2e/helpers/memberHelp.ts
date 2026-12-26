/**
 * @purpose E2E helper for the member help panel's pinned header (Issue #1623): scrolled to the end of its help, the panel's frame has not moved and its close button, topic and search box are on screen and uncovered. Shared by the required help spec and the cross-browser rendering check.
 * @subsystem public-site
 */
import { expect, type Locator, type Page } from "@playwright/test";
import { expectInViewUncovered } from "./viewport";

export async function expectHelpHeaderPinned(page: Page, panel: Locator): Promise<void> {
  // Scrolled again until the end shows: help that is still arriving moves its end further down (Issue #2407).
  await expect(async () => {
    await panel.getByTestId("member-help-scroll").evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(panel.getByTestId("member-help-still-stuck"), "the text scrolled to its end").toBeInViewport({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  expect(await panel.evaluate((el) => el.scrollTop), "the frame itself never scrolls").toBe(0);
  await expectInViewUncovered(page, panel.getByRole("button", { name: "Close" }), "the close button, scrolled to the end");
  await expectInViewUncovered(page, panel.getByTestId("member-help-title"), "the topic, scrolled to the end");
  await expectInViewUncovered(page, panel.getByTestId("member-help-search"), "the search box, scrolled to the end");
}
