/**
 * @purpose The one button that moves a screen on, kept on screen (docs/plans/PLAN_BUTTONS_IN_VIEW.md, PI-8): in its own place while that is on screen as the screen opens, and otherwise at the foot, the rest scrolling behind it. `useFoot` gives a screen its foot, which carries the sign that there is more below when the page itself is what scrolls; `StaysInView` wraps the button. It decides from where the button would sit, so moving it never changes the answer.
 * @subsystem frontend-shell
 */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MoreBelow } from "@/components/ui/MoreBelow";
import { useHeightVar } from "@/hooks/use-height-var";
import { cn } from "@/lib/utils";

/** The height of that sign (MoreBelow, Scroller). */
const SIGN_PX = 48;

export type Foot = HTMLElement | null;

/** The foot of a screen that has no tab bar. `page`: the page scrolls, and the foot is its last child; otherwise it follows the area that scrolls. */
export function ScreenFoot({ footRef, page, className }: { footRef: (el: Foot) => void; page: boolean; className?: string }) {
  const height = useHeightVar("--screen-foot-h");
  return (
    <div ref={page ? height : undefined} data-page-foot={page ? "" : undefined} className={cn("z-20 bg-background", page ? "sticky bottom-[var(--foot-notices-h,0px)]" : "shrink-0")}>
      {page && <MoreBelow className="absolute inset-x-0 bottom-full from-background" />}
      <div ref={footRef} data-screen-foot="" className={cn("mx-auto empty:hidden pb-[max(env(safe-area-inset-bottom),12px)] pt-2", className)} />
    </div>
  );
}

export function StaysInView({ foot, className, children }: { foot: Foot; className?: string; children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLDivElement>(null);
  const [atFoot, setAtFoot] = useState(false);
  const read = useCallback(() => {
    const el = place.current, held = button.current;
    if (!el || !held || !foot) return;
    const area = el.closest<HTMLElement>("[data-scroller]");
    const own = area && getComputedStyle(area).overflowY !== "visible" ? area : null;
    // Where it would end, on a screen nobody has scrolled, and the room there is without a foot.
    const top = el.getBoundingClientRect().top + (own ? own.scrollTop - own.getBoundingClientRect().top : window.scrollY);
    const notices = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--analytics-notice-h")) || 0;
    const room = own ? own.clientHeight + foot.offsetHeight : window.innerHeight - notices;
    // Clear of the sign that there is more below, which lies over the last of what is in view.
    setAtFoot(top + held.offsetHeight > room - SIGN_PX);
  }, [foot]);
  useLayoutEffect(() => {
    read();
    window.addEventListener("resize", read);
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    const el = place.current;
    // Whatever is above it, and the window it is in.
    for (let n: HTMLElement | null = el; n && n !== document.documentElement; n = n.parentElement) sizes?.observe(n);
    // The first-visit notice comes and goes over the foot.
    const notice = new MutationObserver(read);
    notice.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    return () => { window.removeEventListener("resize", read); sizes?.disconnect(); notice.disconnect(); };
  }, [read]);
  const held = <div ref={button} className={className}>{children}</div>;
  return (
    <>
      <div ref={place} aria-hidden="true" />
      {atFoot && foot ? createPortal(held, foot) : held}
    </>
  );
}
