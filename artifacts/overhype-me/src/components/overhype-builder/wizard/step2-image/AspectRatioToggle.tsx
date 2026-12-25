import { useEffect, useId, useRef, useState } from "react";
import type { AspectRatio } from "../../types";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { ExampleMark } from "@/components/ai-picture/ExampleMark";

/**
 * The Layout choice (plan docs/plans/PLAN_LAYOUT_STEP.md, #1893): three example
 * tiles at their true proportions and equal area, each one radio, with a
 * radio circle, name and ratio under its picture, and a line under the row
 * that says what the chosen shape is good for. The AI Image page and the Overhype
 * builder each pass their own three examples and their own fixed line (shown
 * by the caller, above the tiles, and linked here by `descriptionId`).
 *
 * The examples are fixed, site-wide and already blurred in their files (the
 * blur is baked in so no sharp copy is public); the EXAMPLE mark is drawn over
 * them. A picture that fails to load leaves its frame and the choice intact.
 */

interface Props {
  value: AspectRatio;
  onChange: (next: AspectRatio) => void;
  /** Each shape's example picture. */
  examples: Record<AspectRatio, string>;
  /** The id of the caller's fixed line on what the choice does. */
  descriptionId?: string;
}

interface Option {
  id: AspectRatio;
  name: string;
  ratio: string;
  /** The example's size at full scale: equal areas (5,184 px²), true proportions. */
  w: number;
  h: number;
}

export const LAYOUT_OPTIONS: readonly Option[] = [
  { id: "landscape", name: "Horizontal", ratio: "16:9", w: 96, h: 54 },
  { id: "square",    name: "Square",     ratio: "1:1",  w: 72, h: 72 },
  { id: "portrait",  name: "Vertical",   ratio: "9:16", w: 54, h: 96 },
];

/** What each shape suits: the same on both screens. */
export const LAYOUT_GOOD_FOR: Record<AspectRatio, string> = {
  landscape: "Good for wide screens",
  square: "Good for feed posts",
  portrait: "Good for full-screen phone posts",
};

/**
 * The row's natural width at full scale: the three tiles (96, 72 and the
 * "Vertical" label's ~46 px, each plus 12 px of padding and border) and two
 * 8 px gaps, rounded up. Below it the pictures shrink together, keeping equal
 * areas; the labels keep their size.
 */
const FULL_ROW_PX = 280;
/** The tallest example, and so the slot every picture is centred in. */
const SLOT_PX = Math.max(...LAYOUT_OPTIONS.map((o) => o.h));

/**
 * A length that is `px` at full scale and shrinks with the row below
 * FULL_ROW_PX, keeping proportions. On a short screen (640 px or less tall)
 * the pictures are drawn at two thirds, so the row fits the space a short
 * phone leaves between the Overhype builder's preview and its action bar
 * (measured at 320 × 568: about 150 px with Private chosen).
 */
function scaled(px: number): string {
  return `calc(var(--layout-scale) * min(${px}px, ${((px / FULL_ROW_PX) * 100).toFixed(3)}cqw))`;
}

/** The base path for the six example pictures. */
const BASE = `${import.meta.env.BASE_URL ?? "/"}images/layout-examples/`;
const FILE: Record<AspectRatio, string> = { landscape: "horizontal", square: "square", portrait: "vertical" };

/** One screen's three examples, by file prefix ("ai-image" or "Overhype"). */
export function layoutExamples(set: "ai-image" | "overhype"): Record<AspectRatio, string> {
  return {
    landscape: `${BASE}${set}-${FILE.landscape}.webp`,
    square: `${BASE}${set}-${FILE.square}.webp`,
    portrait: `${BASE}${set}-${FILE.portrait}.webp`,
  };
}

function ExamplePicture({ src, w, h }: { src: string; w: number; h: number }) {
  const [failed, setFailed] = useState(false);
  return (
    <span
      className="relative block overflow-hidden rounded-md bg-white/5"
      style={{ width: scaled(w), height: scaled(h) }}
      data-testid="layout-example"
    >
      {!failed && (
        <img
          src={src}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      <ExampleMark width={w} height={h} />
    </span>
  );
}

export function AspectRatioToggle({ value, onChange, examples, descriptionId }: Props) {
  const goodForId = useId();
  const groupRef = useRef<HTMLDivElement>(null);
  // A choice made here can resize the page around it (the Overhype builder's
  // preview takes the new shape), moving the row; once that has settled, the
  // chosen tile is brought back into view. Not on the first render.
  const chosenByMember = useRef(false);
  useEffect(() => {
    if (!chosenByMember.current) return;
    chosenByMember.current = false;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        // The whole tile where it fits; then its radio and name, which on the
        // smallest phones is all the open space holds (plan PLAN_LAYOUT_STEP.md, T-8).
        const tile = groupRef.current?.querySelector<HTMLElement>('[aria-checked="true"]');
        tile?.scrollIntoView({ block: "nearest" });
        tile?.querySelector<HTMLElement>('[data-testid="layout-option-label"]')?.scrollIntoView({ block: "nearest" });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return (
    <div className="space-y-2 [--layout-scale:1] [@media(max-height:640px)]:[--layout-scale:0.667]" style={{ containerType: "inline-size" }}>
      <div
        ref={groupRef}
        role="radiogroup"
        onKeyDown={rovingKeys}
        aria-label="Layout"
        aria-describedby={[descriptionId, goodForId].filter(Boolean).join(" ")}
        className="flex items-stretch gap-2"
        style={{ width: "100%", maxWidth: FULL_ROW_PX }}
      >
        {LAYOUT_OPTIONS.map((opt) => {
          const isActive = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={isActive}
              tabIndex={rovingTabIndex(isActive)}
              aria-label={`${opt.name} ${opt.ratio}`}
              data-testid={`aspect-${opt.id}`}
              onClick={() => {
                if (opt.id !== value) chosenByMember.current = true;
                onChange(opt.id);
              }}
              className={[
                "flex flex-col items-center gap-1 rounded-lg border-2 p-1 transition-colors",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white",
                isActive
                  ? "border-[#ff6b35] bg-[#ff6b35]/10"
                  : "border-white/15 hover:border-white/40",
              ].join(" ")}
            >
              <span className="flex items-center justify-center" style={{ height: scaled(SLOT_PX) }}>
                <ExamplePicture src={examples[opt.id]} w={opt.w} h={opt.h} />
              </span>
              <span
                aria-hidden
                data-testid="layout-radio"
                className={[
                  "mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border-2",
                  isActive ? "border-[#ff6b35]" : "border-white/50",
                ].join(" ")}
              >
                {isActive && <span className="h-1.5 w-1.5 rounded-full bg-[#ff6b35]" />}
              </span>
              <span className="whitespace-nowrap text-xs font-medium leading-none" data-testid="layout-option-label">{opt.name}</span>
              <span className="text-[11px] leading-none text-muted-foreground">{opt.ratio}</span>
            </button>
          );
        })}
      </div>
      <p id={goodForId} className="text-xs text-muted-foreground" data-testid="layout-good-for">
        {LAYOUT_GOOD_FOR[value]}
      </p>
    </div>
  );
}
