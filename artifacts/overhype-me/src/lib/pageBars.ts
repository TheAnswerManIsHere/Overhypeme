/**
 * @purpose The heights of the site's own bars, read from layout: the sticky ones at the top (marked data-sticky-nav) and the fixed bottom navigation (data-bottom-nav). A fact card on a short screen sizes itself by the room between them. Heights are read from layout, not from where a bar is painted: a fixed element's box lags on iOS.
 * @subsystem public-site
 */
const shown = (el: HTMLElement) => getComputedStyle(el).display !== "none";

/** The fixed bottom navigation's height, its safe-area inset included; 0 where there is none. */
export function bottomNavHeight(): number {
  const nav = document.querySelector<HTMLElement>("[data-bottom-nav]");
  return nav && shown(nav) ? nav.offsetHeight : 0;
}

/** Everything fixed to the foot of the screen that a card must end above: the navigation, and a page's main buttons where they are fixed there. */
export function footHeight(): number {
  const buttons = document.querySelector<HTMLElement>("[data-main-buttons]");
  return bottomNavHeight() + (buttons && getComputedStyle(buttons).position === "fixed" ? buttons.offsetHeight : 0);
}

/** The sign-in-failed notice stands this far over what is under it (index.css). */
const FAILED_GAP_PX = 8;

/** The first-visit and sign-in-failed notices, which stand one on the other over whatever is at the foot. */
export function noticesHeight(): number {
  const root = getComputedStyle(document.documentElement);
  const [firstVisit, signInFailed] = ["--analytics-notice-h", "--auth-failed-h"].map((name) => parseFloat(root.getPropertyValue(name)) || 0) as [number, number];
  return firstVisit + (signInFailed && signInFailed + FAILED_GAP_PX);
}

/** How far down the screen the top bars reach once stuck; 0 where there are none. */
export function topBarsHeight(): number {
  let foot = 0;
  for (const el of document.querySelectorAll<HTMLElement>("[data-sticky-nav]")) {
    const { position, top } = getComputedStyle(el);
    if ((position === "sticky" || position === "fixed") && shown(el)) foot = Math.max(foot, (parseFloat(top) || 0) + el.offsetHeight);
  }
  return foot;
}
