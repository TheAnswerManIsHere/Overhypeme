/**
 * @purpose Reduced motion for scripted scrolling (Issue #1596, launch accessibility pass): a smooth scroll the page starts itself becomes an instant jump for anyone who has asked their device for less motion. CSS animations and Framer Motion follow the same setting elsewhere (index.css, MotionConfig in App.tsx).
 * @subsystem public-site
 */

/** True when the visitor's device asks for less motion. */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The scroll behaviour to pass to `scrollTo` / `scrollIntoView`: smooth, unless less motion was asked for. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}
