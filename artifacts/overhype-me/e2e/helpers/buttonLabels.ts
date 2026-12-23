/**
 * @purpose Finds a button whose label leaves it (walk item W31, Issue #1566): every visible button, tab and link drawn as a button on the page, with any part of its text outside its own edges. Text cut off on purpose with an ellipsis, and words for screen readers alone, are not a label leaving its button.
 * @subsystem public-site
 */
import type { Page } from "@playwright/test";

/** Each offending control, as `"its words" (label 118×84 in button 160×52)`; empty when every label fits. */
export async function labelsLeavingButtons(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const EDGE = 1; // sub-pixel rounding
    const found: string[] = [];
    const drawnAsButton = (el: Element) => {
      if (!el.matches("a")) return true;
      const s = getComputedStyle(el);
      return s.display !== "inline" && (parseFloat(s.borderTopWidth) > 0 || !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(s.backgroundColor));
    };
    /** Hidden words (sr-only), or words an ellipsis shortens, between the text and its button. */
    const exempt = (node: Node, button: Element) => {
      for (let el = node.parentElement; el; el = el === button ? null : el.parentElement) {
        const s = getComputedStyle(el);
        if (s.visibility === "hidden" || s.opacity === "0") return true;
        if (s.position === "absolute" && el.clientWidth <= 1 && el.clientHeight <= 1) return true;
        if (s.textOverflow === "ellipsis" || s.webkitLineClamp !== "none") return true;
      }
      return false;
    };
    for (const button of document.querySelectorAll("button, [role='button'], [role='tab'], a[href]")) {
      if (!drawnAsButton(button)) continue;
      const box = button.getBoundingClientRect();
      if (box.width === 0 || box.height === 0 || !button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
      let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.textContent?.trim() || exempt(node, button)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) {
          if (r.width === 0) continue;
          [left, top, right, bottom] = [Math.min(left, r.left), Math.min(top, r.top), Math.max(right, r.right), Math.max(bottom, r.bottom)];
        }
      }
      if (left === Infinity) continue;
      if (left < box.left - EDGE || right > box.right + EDGE || top < box.top - EDGE || bottom > box.bottom + EDGE) {
        const size = (w: number, h: number) => `${Math.round(w)}×${Math.round(h)}`;
        found.push(`"${button.textContent!.trim().replace(/\s+/g, " ").slice(0, 60)}" (label ${size(right - left, bottom - top)} in button ${size(box.width, box.height)})`);
      }
    }
    return found;
  });
}
