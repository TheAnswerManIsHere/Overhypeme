/**
 * @purpose Arrow keys for the app's own radio groups and tab lists (Issue #1596, launch accessibility pass, increment 2), as the WAI-ARIA Authoring Practices give them: the group is one Tab stop — its chosen item — and the arrow keys, Home and End move the choice within it. A radio group takes all four arrows; a horizontal tab list takes Left and Right, a vertical one Up and Down. Moving the choice activates the item the way a click does, so each widget keeps its one onClick; an item whose press opens something instead (a locked choice) is only reached.
 * @subsystem frontend-shell
 */
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

const ITEM = '[role="radio"],[role="tab"]';
const GROUP = '[role="radiogroup"],[role="tablist"]';

/** The item's tabIndex: only the chosen item is a Tab stop (a roving tabindex). */
export function rovingTabIndex(chosen: boolean): 0 | -1 {
  return chosen ? 0 : -1;
}

/**
 * The group's onKeyDown. Put it on the element with role="radiogroup" or
 * role="tablist"; give each item role="radio" or role="tab" and
 * tabIndex={rovingTabIndex(chosen)}.
 */
export function rovingKeys(e: ReactKeyboardEvent<HTMLElement>): void {
  const group = e.currentTarget;
  const items = Array.from(group.querySelectorAll<HTMLElement>(ITEM)).filter((el) =>
    el.closest(GROUP) === group && !(el as HTMLButtonElement).disabled && el.getAttribute("aria-disabled") !== "true");
  const at = items.indexOf(e.target as HTMLElement);
  if (at < 0 || items.length === 0) return;
  const tabs = group.getAttribute("role") === "tablist";
  const vertical = group.getAttribute("aria-orientation") === "vertical";
  const back = tabs ? (vertical ? ["ArrowUp"] : ["ArrowLeft"]) : ["ArrowLeft", "ArrowUp"];
  const forward = tabs ? (vertical ? ["ArrowDown"] : ["ArrowRight"]) : ["ArrowRight", "ArrowDown"];
  let next: number;
  if (back.includes(e.key)) next = (at - 1 + items.length) % items.length;
  else if (forward.includes(e.key)) next = (at + 1) % items.length;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = items.length - 1;
  else return;
  e.preventDefault();
  const target = items[next]!;
  target.focus();
  // One marked `data-arrows="look"` does something other than being chosen when it is pressed: the arrows only reach it.
  if (next !== at && target.dataset.arrows !== "look") target.click();
}
