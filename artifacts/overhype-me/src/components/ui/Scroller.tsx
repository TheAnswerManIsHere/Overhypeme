/**
 * @purpose The one thing in the app that makes an area scroll (walk item W15, Issue #1566; decisions.md 2026-12-23): it shows a fade and an arrow at every edge with more beyond it, and nothing at an edge without, so a reader on a phone, which hides scrollbars, always knows there is more. scripts/check-scroll-areas.mjs refuses a scrolling area made any other way, and e2e/a11yGuard.spec.ts reads the cue on every listed screen. The page's own scroll, and boxes the browser draws and scrolls itself (a text field, a native select), are outside the rule. The fade is a mask, which cuts off everything drawn inside the area, a `fixed` window included: open one from in here through a portal.
 * @subsystem frontend-shell
 */
import { createElement, useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

type Edge = "top" | "right" | "bottom" | "left";
type Edges = Record<Edge, boolean>;
const NONE: Edges = { top: false, right: false, bottom: false, left: false };
const ARROWS = { top: ChevronUp, right: ChevronRight, bottom: ChevronDown, left: ChevronLeft } as const;

/** Browsers round a scroll position; less than this is no scroll at all. */
const SLACK_PX = 2;
/** An area shorter (or narrower) than this gets the small cue, so its last line can still be read. */
const SMALL_PX = 140;

/** Which edges have more beyond them. */
export function edgesOf(el: Pick<HTMLElement, "scrollLeft" | "scrollTop" | "scrollWidth" | "scrollHeight" | "clientWidth" | "clientHeight">, axis: "x" | "y" | "both"): Edges {
  const x = axis !== "y";
  const y = axis !== "x";
  return {
    left: x && el.scrollLeft > SLACK_PX,
    right: x && el.scrollLeft + el.clientWidth < el.scrollWidth - SLACK_PX,
    top: y && el.scrollTop > SLACK_PX,
    bottom: y && el.scrollTop + el.clientHeight < el.scrollHeight - SLACK_PX,
  };
}

/** The content itself fades, so it reads right on whatever is behind the area. */
function fadeStyle(e: Edges, px: number): CSSProperties {
  const along = (to: string, start: boolean, end: boolean) =>
    `linear-gradient(to ${to}, ${start ? "transparent, #000 " + px + "px" : "#000, #000 0px"}, ${end ? `#000 calc(100% - ${px}px), transparent` : "#000 100%"})`;
  const images = [
    ...(e.left || e.right ? [along("right", e.left, e.right)] : []),
    ...(e.top || e.bottom ? [along("bottom", e.top, e.bottom)] : []),
  ];
  if (images.length === 0) return {};
  const maskImage = images.join(", ");
  return { maskImage, WebkitMaskImage: maskImage, ...(images.length > 1 ? { maskComposite: "intersect", WebkitMaskComposite: "source-in" } : {}) };
}

/** How far past the screen a picture starts loading, as a browser does by itself on a fast connection. */
const LOAD_AHEAD_PX = 1250;

/**
 * A browser loads a lazy picture shortly before it is scrolled to, but a mask,
 * which the fade is, ends that at the area's edge (measured in Chromium): each
 * picture would arrive blank. So those near the screen are asked for here.
 */
function loadAhead(el: HTMLElement): void {
  for (const img of el.querySelectorAll<HTMLImageElement>("img[loading='lazy']")) {
    const b = img.getBoundingClientRect();
    if (b.top < window.innerHeight + LOAD_AHEAD_PX && b.bottom > -LOAD_AHEAD_PX && b.left < window.innerWidth + LOAD_AHEAD_PX && b.right > -LOAD_AHEAD_PX) img.loading = "eager";
  }
}

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

/** Whether a keyboard could scroll this area only by stopping on the area itself: it scrolls, and nothing in it takes focus. */
export function needsOwnStop(el: HTMLElement, edges: Edges): boolean {
  return Object.values(edges).some(Boolean) && !el.querySelector(FOCUSABLE);
}

/** Measure an area now, and again whenever it or anything in it changes size: a row that gains a photo without changing its own width has more to show too. */
export function watchContents(el: HTMLElement, measure: () => void): () => void {
  measure();
  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  const watch = () => { sizes?.disconnect(); sizes?.observe(el); for (const child of el.children) sizes?.observe(child); };
  watch();
  const contents = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => { watch(); measure(); });
  contents?.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden", "open", "disabled"] });
  // A picture's load does not bubble, but it can be caught on the way down.
  el.addEventListener("load", measure, true);
  return () => { sizes?.disconnect(); contents?.disconnect(); el.removeEventListener("load", measure, true); };
}

export interface ScrollerProps extends HTMLAttributes<HTMLElement> {
  /** The way it scrolls: up and down, sideways, or both. */
  axis: "x" | "y" | "both";
  /** The scrolling element itself (a list, a nav, a pre); a div otherwise. */
  as?: "div" | "ul" | "ol" | "nav" | "pre" | "p";
  /** The area's place and size, border and background: what stays still. `className` styles what scrolls. */
  frame?: string;
  /** The scrolling element. */
  ref?: Ref<HTMLElement>;
  children?: ReactNode;
}

export function Scroller({ axis, as = "div", frame, className, style, tabIndex, onScroll, children, ref, ...rest }: ScrollerProps) {
  const area = useRef<HTMLElement>(null);
  useImperativeHandle(ref, () => area.current!, []);
  const [edges, setEdges] = useState<Edges>(NONE);
  const [small, setSmall] = useState(false);
  // An area a keyboard could not otherwise scroll takes focus itself, while it scrolls.
  const [ownStop, setOwnStop] = useState(false);

  const measure = useCallback(() => {
    const el = area.current;
    if (!el) return;
    const next = edgesOf(el, axis);
    setEdges((was) => ((Object.keys(next) as Edge[]).every((k) => was[k] === next[k]) ? was : next));
    setSmall((axis === "x" ? el.clientHeight : Math.min(el.clientHeight, el.clientWidth)) < SMALL_PX);
    if (Object.values(next).some(Boolean)) loadAhead(el);
    setOwnStop(needsOwnStop(el, next));
  }, [axis]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    return watchContents(el, measure);
  }, [measure]);

  const fade = small ? 24 : 48;
  return (
    <div className={cn("relative flex min-w-0 flex-col", frame)} data-scroll-frame="">
      {createElement(as, {
        ...rest,
        ref: area,
        className: cn(
          "min-h-0 min-w-0 flex-auto",
          axis === "x" ? "overflow-x-auto overflow-y-hidden" : axis === "y" ? "overflow-y-auto overflow-x-hidden" : "overflow-auto",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
          className,
        ),
        style: { ...style, ...fadeStyle(edges, fade) },
        tabIndex: tabIndex ?? (ownStop ? 0 : undefined),
        onScroll: (e: React.UIEvent<HTMLElement>) => { measure(); onScroll?.(e); },
        "data-scroller": axis,
      }, children)}
      {(Object.keys(ARROWS) as Edge[]).filter((edge) => edges[edge]).map((edge) => {
        const Arrow = ARROWS[edge];
        return (
          <span
            key={edge}
            aria-hidden="true"
            data-scroll-cue={edge}
            className={cn(
              "pointer-events-none absolute z-10 flex items-center justify-center text-foreground",
              edge === "top" && "inset-x-0 top-0",
              edge === "bottom" && "inset-x-0 bottom-0",
              edge === "left" && "inset-y-0 left-0",
              edge === "right" && "inset-y-0 right-0",
            )}
          >
            {/* Beside an area taller than the screen, the arrow stays in the part of it on screen. */}
            <Arrow className={cn(small ? "h-4 w-4" : "h-6 w-6", !small && (edge === "left" || edge === "right") && "sticky bottom-32 top-24", "drop-shadow-[0_0_3px_hsl(var(--background))]")} strokeWidth={2.5} />
          </span>
        );
      })}
    </div>
  );
}
