/**
 * @purpose Brings the control a member left for Pricing by back on screen when they return, once what is above it has loaded, inside whatever scrolls it.
 * @subsystem membership
 */
import { useEffect, useState } from "react";
import { takeSpot } from "@/lib/leavingWork";

/** `ready`: the page's own content has loaded, so nothing above the control is still to appear. */
export function useReturnSpot(ready: boolean): void {
  // Read once, and only taken: a page opened by any other way has none.
  const [spot, setSpot] = useState<string | null>(null);
  useEffect(() => { const s = takeSpot(); if (s) setSpot(s); }, []);
  useEffect(() => {
    if (!spot || !ready) return;
    const show = () => document.querySelector(`[data-spot="${CSS.escape(spot)}"]`)?.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior });
    const frame = requestAnimationFrame(show);
    // Pictures above it may still change its place; a member who has started moving keeps theirs.
    const late = setTimeout(show, 600);
    const stop = () => clearTimeout(late);
    for (const e of ["wheel", "touchstart", "keydown", "pointerdown"] as const) window.addEventListener(e, stop, { once: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      stop();
      for (const e of ["wheel", "touchstart", "keydown", "pointerdown"] as const) window.removeEventListener(e, stop);
    };
  }, [spot, ready]);
}
