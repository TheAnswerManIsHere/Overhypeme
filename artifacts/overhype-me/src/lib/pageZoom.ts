/**
 * @purpose Whether the reader has pinch-zoomed the page in, so code that moves the page or holds its scroll can leave the zoomed view to them (Issue #2079).
 * @subsystem public-site
 */

/** A pinch settles a hair off 1; less than this is not zoomed. */
const ZOOMED_FROM = 1.01;

/** True while the page is pinch-zoomed in. Browser (Ctrl +) zoom is not this: it lays the page out again. */
export function pageZoomed(): boolean {
  return typeof window !== "undefined" && (window.visualViewport?.scale ?? 1) > ZOOMED_FROM;
}
