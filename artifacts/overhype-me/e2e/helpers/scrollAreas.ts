/**
 * @purpose Finds every area on a page that a reader can scroll, however it was made, and says which of them do not show it (walk item W15): an edge with more beyond it and no fade and arrow, or an arrow at an edge with nothing beyond. Each area is read as it stands, in the middle, and at its end.
 * @subsystem frontend-shell
 */
import type { Page } from "@playwright/test";

/** One line for each area whose cue is wrong; empty when every one is right. */
export async function scrollAreasWithoutCues(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const SLACK = 2;
    const wrong: string[] = [];
    const frame = () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    const isScroll = (v: string) => v === "auto" || v === "scroll" || v === "overlay";

    const areas = [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => {
      // The browser draws these and scrolls them itself; the admin page's own scroll is the page's.
      if (el.matches("textarea, input, select, option, [data-page-scroll]")) return false;
      if (el.clientWidth === 0 || el.clientHeight === 0 || !el.checkVisibility({ visibilityProperty: true })) return false;
      const s = getComputedStyle(el);
      return (isScroll(s.overflowX) && el.scrollWidth > el.clientWidth + SLACK) || (isScroll(s.overflowY) && el.scrollHeight > el.clientHeight + SLACK);
    });

    // Beside an area taller than the screen, the arrow is worth nothing unless it is in the part on screen.
    const arrowsOffScreen = (el: HTMLElement) => {
      const box = el.getBoundingClientRect();
      if (box.top > 0 || box.bottom < innerHeight) return false;
      return [...(el.parentElement?.querySelectorAll(":scope > [data-scroll-cue='left'], :scope > [data-scroll-cue='right']") ?? [])]
        .some((n) => { const a = (n.firstElementChild ?? n).getBoundingClientRect(); return a.top < 0 || a.bottom > innerHeight; });
    };

    for (const el of areas) {
      // A tall area is read with the screen inside it.
      if (el.getBoundingClientRect().height > innerHeight * 1.5) { el.scrollIntoView({ block: "center", behavior: "instant" }); await frame(); }
      const s = getComputedStyle(el);
      const x = isScroll(s.overflowX) ? el.scrollWidth - el.clientWidth : 0;
      const y = isScroll(s.overflowY) ? el.scrollHeight - el.clientHeight : 0;
      const name = `${el.tagName.toLowerCase()}${el.dataset.testid ? `[${el.dataset.testid}]` : ""}.${String(el.className).slice(0, 60)}`;
      const was = [el.scrollLeft, el.scrollTop] as const;
      for (const [place, share] of [["as it opens", null], ["in the middle", 0.5], ["at its end", 1]] as const) {
        if (share !== null) el.scrollTo({ left: x * share, top: y * share, behavior: "instant" });
        await frame();
        const more = {
          left: x > SLACK && el.scrollLeft > SLACK,
          right: x > SLACK && el.scrollLeft < x - SLACK,
          top: y > SLACK && el.scrollTop > SLACK,
          bottom: y > SLACK && el.scrollTop < y - SLACK,
        };
        const expected = Object.entries(more).filter(([, yes]) => yes).map(([edge]) => edge).sort();
        const shown = [...(el.parentElement?.children ?? [])]
          .filter((n) => n.hasAttribute("data-scroll-cue") && n.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
          .map((n) => n.getAttribute("data-scroll-cue")!).sort();
        const mask = getComputedStyle(el).maskImage;
        if (shown.join() !== expected.join()) wrong.push(`${name} ${place}: more ${expected.join(", ") || "nowhere"}, arrows ${shown.join(", ") || "none"}`);
        else if (arrowsOffScreen(el)) wrong.push(`${name} ${place}: an arrow is off the screen`);
        else if (expected.length > 0 && !/transparent|rgba\(0, 0, 0, 0\)/.test(mask)) wrong.push(`${name} ${place}: no fade`);
      }
      el.scrollTo({ left: was[0], top: was[1], behavior: "instant" });
      await frame();
    }
    return wrong;
  });
}
