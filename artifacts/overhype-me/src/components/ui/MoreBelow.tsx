/**
 * @purpose The sign that the page itself has more below (docs/plans/PLAN_BUTTONS_IN_VIEW.md, PI-5 and PI-9): a fade and an arrow at the foot of what is being read, gone at the page's end. `Scroller` draws the same for an area that scrolls inside a page. `className` places it and names the colour it fades to; one page draws it once.
 * @subsystem frontend-shell
 */
import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { edgesOf } from "./Scroller";

export function MoreBelow({ className }: { className: string }) {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const measure = () => setMore(edgesOf(document.documentElement, "y").bottom);
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    sizes?.observe(document.body);
    return () => { window.removeEventListener("scroll", measure); window.removeEventListener("resize", measure); sizes?.disconnect(); };
  }, []);
  if (!more) return null;
  return (
    <span aria-hidden="true" data-scroll-cue="bottom" className={cn("pointer-events-none flex h-12 items-end justify-center bg-gradient-to-t to-transparent", className)}>
      <ChevronDown className="h-6 w-6 text-white drop-shadow-[0_0_3px_#111]" strokeWidth={2.5} />
    </span>
  );
}

/** On a page inside the site's `Layout`: over whatever is fixed at the foot of the screen (index.css, "What is fixed at the foot of the screen"). */
export function PageMoreBelow() {
  return <MoreBelow className="fixed inset-x-0 bottom-[calc(var(--foot-h,0px)+var(--foot-notices-h,0px))] z-20 h-8 from-background" />;
}
