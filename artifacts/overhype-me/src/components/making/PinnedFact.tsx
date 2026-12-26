/**
 * @purpose The fact's text as it stays pinned over the drawing form, so nobody forgets which one they are Overhyping (docs/plans/PLAN_ONE_BUILDER.md, PI-21): whole at the largest size that fits its room, and one too long for that at the smallest shows its beginning and an ellipsis.
 * @subsystem studio
 */
import { useLayoutEffect, useRef, type ReactNode } from "react";

/** The largest that fits is used; under 14 px it is no longer readable. */
const SIZES = [20, 16, 14];
const LINE = 1.375;
/** Never taller than this, however much room there is. */
const MAX_HEIGHT = 128;
/** The space above and below it in its bar. */
const PADDING = 16;

/** Its room: the top row, this and the make button leave half the screen to the form. */
function room(): number {
  const root = getComputedStyle(document.documentElement);
  const height = (name: string, usual: number) => parseFloat(root.getPropertyValue(name)) || usual;
  return Math.min(MAX_HEIGHT, window.innerHeight / 2 - height("--making-row-h", 48) - height("--making-foot-h", 96) - PADDING);
}

function fit(el: HTMLElement): void {
  const max = room();
  el.style.removeProperty("-webkit-line-clamp");
  for (const size of SIZES) {
    el.style.fontSize = `${size}px`;
    if (el.scrollHeight <= max) return;
  }
  el.style.setProperty("-webkit-line-clamp", String(Math.max(1, Math.floor(max / (SIZES.at(-1)! * LINE)))));
}

export function PinnedFact({ children, testId }: { children: ReactNode; testId: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  // After every render: the name in it, or the line over the button, may have changed.
  useLayoutEffect(() => { if (ref.current) fit(ref.current); });
  // And when the screen turns or its font arrives.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const again = () => fit(el);
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again);
    sizes?.observe(el);
    window.addEventListener("resize", again);
    return () => { sizes?.disconnect(); window.removeEventListener("resize", again); };
  }, []);
  return (
    <p ref={ref} style={{ lineHeight: LINE }} className="overflow-hidden break-words font-display [-webkit-box-orient:vertical] [display:-webkit-box]" data-testid={testId}>
      {/* One box, so a clamp counts lines and not the coloured name's pieces. */}
      <span>{children}</span>
    </p>
  );
}
