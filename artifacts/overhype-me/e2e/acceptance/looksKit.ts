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

/** What a member picks a look with, the first of it: the dropdown, or the first picture. */
export const firstLook = (page: Page): Locator => dropdown(page).or(lookStep(page).getByRole("radio").first()).first();

/** Whether the looks are still a dropdown, asked once they are there. */
async function isDropdown(page: Page): Promise<boolean> {
  await expect(firstLook(page)).toBeVisible(SOON);
  return (await dropdown(page).count()) > 0;
}
interface Look {
  words: string;
  chosen: boolean;
  /** Marked as coming with Legendary where a member can see it: the mark itself, or the word. No other icon counts. */
  shownLegendary: boolean;
  /** Any sign of it at all: the mark, or the word, seen or only spoken. */
  anyLegendary: boolean;
}
/** Every look on offer, in order. */
export async function looksOn(page: Page): Promise<Look[]> {
  if (await isDropdown(page)) {
    return dropdown(page).locator("option").evaluateAll((all) => all.map((o) => {
      const words = (o.textContent ?? "").replace(/\s+/g, " ").trim();
      return { words, chosen: (o as HTMLOptionElement).selected, shownLegendary: /legendary/i.test(words), anyLegendary: /legendary/i.test(words) };
    }));
  }
  return lookStep(page).getByRole("radio").evaluateAll((all) => all.map((r) => {
    const words = (r.textContent ?? "").replace(/\s+/g, " ").trim();
    const mark = r.querySelector('[data-testid="legendary-mark"]');
    // Words kept for a screen reader alone are a pixel across, so they are not seen.
    const seen = (e: Element) => { const b = e.getBoundingClientRect(); return b.width >= 8 && b.height >= 8 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
    const theWord = [r, ...r.querySelectorAll("*")].some((e) => [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && /legendary/i.test(n.textContent ?? "")) && seen(e));
    return {
      words, chosen: r.getAttribute("aria-checked") === "true",
      shownLegendary: theWord || (!!mark && seen(mark)),
      anyLegendary: !!mark || /legendary/i.test(`${words} ${r.getAttribute("aria-label") ?? ""}`),
    };
  }));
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
/** How many looks come with Legendary for this member, now and settled: exactly these are marked where it is seen, and no other has any sign of it. */
export async function looksLocked(page: Page, n: number): Promise<void> {
  await expect.poll(async () => {
    const all = await looksOn(page);
    return { shown: all.filter((l) => l.shownLegendary).length, any: all.filter((l) => l.anyLegendary).length };
  }, { message: `${n} looks are marked as Legendary`, ...SOON }).toEqual({ shown: n, any: n });
}
