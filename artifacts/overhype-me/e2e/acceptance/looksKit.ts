/**
 * Reading and picking a look, however the form offers the looks: the dropdown
 * they were, or the pictures they became (docs/plans/PLAN_FREE_TASTE.md, Issue
 * #2429). LOCKED: every manifest whose tests use it lists it.
 *
 * A look is found by its name and nothing else, so a test that is about
 * something else (a purchase, an outfit) holds the same promise before that
 * change and after it. What the pictures need beyond words and roles: the step
 * is the form's `look` spot, and a look this member may not use says Legendary.
 */
import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixture";

const SOON = { timeout: 15_000 };
export const NO_STYLE = "No style (photoreal)";

export const lookStep = (page: Page): Locator => page.locator('[data-spot="look"]');
const dropdown = (page: Page): Locator => lookStep(page).locator("select");
const starts = (label: string) => new RegExp(`^\\s*${label.replace(/[^\w ]/g, "\\$&")}`, "i");
/** One look among the pictures, by the start of its name: open to the member or not. */
export const look = (page: Page, label: string): Locator => {
  const name = starts(label);
  return lookStep(page).getByRole("radio", { name });
};

/** Whether the looks are still a dropdown, asked once they are there. */
async function isDropdown(page: Page): Promise<boolean> {
  await expect(dropdown(page).or(lookStep(page).getByRole("radio").first()).first()).toBeVisible(SOON);
  return (await dropdown(page).count()) > 0;
}
/** Every look on offer, in order: its words, whether it is the one chosen, and whether it is marked as coming with Legendary. */
export async function looksOn(page: Page): Promise<Array<{ words: string; chosen: boolean; legendary: boolean }>> {
  const read = await isDropdown(page)
    ? await dropdown(page).locator("option").evaluateAll((all) => all.map((o) => ({ words: o.textContent ?? "", chosen: (o as HTMLOptionElement).selected })))
    : await lookStep(page).getByRole("radio").evaluateAll((all) => all.map((r) => ({ words: r.getAttribute("aria-label") ?? r.textContent ?? "", chosen: r.getAttribute("aria-checked") === "true" })));
  return read.map((l) => ({ ...l, words: l.words.replace(/\s+/g, " ").trim(), legendary: /legendary/i.test(l.words) }));
}
/** This look is the one chosen, and the only one. */
export async function lookIs(page: Page, label: string, what = `${label} is the look chosen`): Promise<void> {
  await expect.poll(async () => (await looksOn(page)).filter((l) => l.chosen).map((l) => starts(label).test(l.words)), { message: what, ...SOON }).toEqual([true]);
}
export async function pickLook(page: Page, label: string): Promise<void> {
  if (await isDropdown(page)) {
    const value = await dropdown(page).locator("option").filter({ hasText: starts(label) }).first().getAttribute("value");
    await dropdown(page).selectOption(value!);
  } else await look(page, label).click();
}
/** How many looks come with Legendary for this member, now and settled. */
export async function looksLocked(page: Page, n: number): Promise<void> {
  await expect.poll(async () => (await looksOn(page)).filter((l) => l.legendary).length, { message: `${n} looks are marked as Legendary`, ...SOON }).toBe(n);
}
