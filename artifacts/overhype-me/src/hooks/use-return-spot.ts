/**
 * @purpose Brings the control a member left for Pricing by back on screen when they return, once what is above it has loaded, inside whatever scrolls it.
 * @subsystem membership
 */
import { useEffect, useState } from "react";
import { takeSpot } from "@/lib/leavingWork";

const MOVING = ["wheel", "touchstart", "keydown", "pointerdown"] as const;
/** How long what is above the control may still move it, once it is there. */
const SETTLE_MS = 1_000;
/** How long the control itself may take to come back. */
const WAIT_MS = 15_000;

/** `ready`: the page's own content has loaded, so nothing above the control is still to appear. */
export function useReturnSpot(ready: boolean): void {
  // Read once, and only taken: a page opened by any other way has none.
  const [spot, setSpot] = useState<string | null>(null);
  useEffect(() => { const s = takeSpot(); if (s) setSpot(s); }, []);
  useEffect(() => {
    if (!spot || !ready) return;
    let frame = 0;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      frame = 0;
      const place = document.querySelector(`[data-spot="${CSS.escape(spot)}"]`);
      if (!place) return;
      place.scrollIntoView({ block: "center", inline: "center", behavior: "instant" as ScrollBehavior });
      // Found: what is above it may still change its place for a moment, and then it is left alone.
      settle ??= setTimeout(stop, SETTLE_MS);
    };
    const again = () => { if (!frame) frame = requestAnimationFrame(show); };
    // The control itself may be slow to come back, a refused photo's most of all.
    const arriving = new MutationObserver(again);
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    const giveUp = setTimeout(() => stop(), WAIT_MS);
    // A member who has started moving keeps their place.
    function stop() {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      clearTimeout(giveUp);
      arriving.disconnect();
      sizes?.disconnect();
      for (const e of MOVING) window.removeEventListener(e, stop);
    }
    arriving.observe(document.body, { childList: true, subtree: true });
    sizes?.observe(document.body);
    for (const e of MOVING) window.addEventListener(e, stop, { passive: true });
    again();
    return stop;
  }, [spot, ready]);
}
