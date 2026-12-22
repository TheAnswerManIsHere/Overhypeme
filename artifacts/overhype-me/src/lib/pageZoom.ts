/**
 * @purpose Whether the reader has pinch-zoomed the page in, so code that moves the page or holds its scroll can leave the zoomed view to them (Issue #2079), and the one listener that lets a zoomed page be panned while a dialog holds it (Issue #2080).
 * @subsystem public-site
 */

/** A pinch settles a hair off 1; less than this is not zoomed. */
const ZOOMED_FROM = 1.01;

/** True while the page is pinch-zoomed in. Browser (Ctrl +) zoom is not this: it lays the page out again. */
export function pageZoomed(): boolean {
  return typeof window !== "undefined" && (window.visualViewport?.scale ?? 1) > ZOOMED_FROM;
}

/**
 * Lets the reader pan a zoomed page while a dialog is open (Issue #2080). A
 * dialog holds the page behind it by cancelling, at the document, every
 * one-finger drag and wheel turn over something that cannot itself scroll
 * (Radix's react-remove-scroll), and does not ask whether the page is zoomed;
 * panning a zoomed page is that same drag. While the page is both held and
 * zoomed, neither event gets past the body, below where the hold listens.
 * Otherwise nothing changes. Called once, as the app starts.
 */
export function letZoomedPagePan(): void {
  const { body } = document;
  const pass = (e: Event) => { if (body.hasAttribute("data-scroll-locked") && pageZoomed()) e.stopPropagation(); };
  body.addEventListener("touchmove", pass, { passive: true });
  body.addEventListener("wheel", pass, { passive: true });
}
