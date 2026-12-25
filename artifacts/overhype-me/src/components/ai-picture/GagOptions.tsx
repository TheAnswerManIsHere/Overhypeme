import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import type { GagOption } from "./pictureApi";
import { StepHeading } from "./StepHeading";
import { cn } from "@/lib/utils";

/**
 * "Fact Visualizations" (plan PLAN_PHASE7_OVERHYPES.md §6): each gag
 * the fact offers is a card showing its male example, the one example every
 * gag has (§3), whole at its own shape, never cropped to a frame (#1351). The
 * cards sit side by side at every width, one column a gag, two or three
 * (PLAN_MAKING_PAGES.md, PI-12). Tapping one picks it, at once
 * (PLAN_ONE_BUILDER.md, PI-16). The gag's one-line description, in the
 * subject's name, is read out with each card, and shown on one that has no
 * example to pick by. A fact with one gag shows that
 * gag's example, with nothing to pick (PI-26).
 */

/** An example, whole, with a small EXAMPLE band over its foot: drawn on the page, never into the file. */
export function BandedExample({ src, alt, imageClassName = "w-full" }: { src: string; alt: string; imageClassName?: string }) {
  return (
    <span className="relative block overflow-hidden rounded">
      <img src={src} alt={alt} className={cn("block h-auto", imageClassName)} loading="lazy" />
      <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/75 text-center font-display text-[9px] font-bold leading-[12px] tracking-widest text-white">
        EXAMPLE
      </span>
    </span>
  );
}

interface Props {
  /** Its number among the page's visible steps. */
  step: number;
  /** Who the AI Image will show ("you", "Sam", "your pet"): the examples star someone else. */
  who: string;
  gags: GagOption[];
  selectedGagId: number | null;
  onSelect: (gagId: number) => void;
  /** The AI Image's subject, whose name and pronouns the description is read in. */
  subjectName: string;
  subjectPronouns: string;
  /** The name is a stand-in ("your pet"), capitalised where a sentence starts with it. */
  nameIsFallback?: boolean;
}

/** Whether the fact has anything to show here: a choice, or one gag's example. */
export const hasVisualizations = (gags: GagOption[]): boolean => gags.length > 1 || !!gags[0]?.examples.male;

export function GagOptions({ step, who, gags, selectedGagId, onSelect, subjectName, subjectPronouns, nameIsFallback }: Props) {
  const only = gags.length === 1 ? gags[0]!.examples.male : null;
  if (only) {
    return (
      <section className="space-y-2" aria-labelledby="gag-options-heading">
        <StepHeading step={step} id="gag-options-heading" line={`An example of how AI pictures this fact, starring someone else; yours will star ${who}.`}>
          Fact Visualizations
        </StepHeading>
        <div className="mx-auto w-fit" data-testid="ai-picture-example">
          <BandedExample src={only} alt="An example of this fact as an AI Image, starring someone else" imageClassName="max-h-64 w-auto" />
        </div>
      </section>
    );
  }
  return (
    <section className="space-y-2" aria-labelledby="gag-options-heading">
      <StepHeading step={step} id="gag-options-heading" line={`Pick one. These are examples of different ways to picture this fact, starring someone else; yours will star ${who}.`}>
        Fact Visualizations
      </StepHeading>
      <div className={`grid items-start gap-2 sm:gap-3 ${gags.length > 2 ? "grid-cols-3" : "grid-cols-2"}`}>
        {gags.map((g, i) => {
          const picked = g.gagId === selectedGagId;
          const described = g.description
            ? <HighlightedFactText template={g.description} name={subjectName} pronouns={subjectPronouns} nameIsFallback={nameIsFallback} />
            : null;
          return (
            <button
              key={g.gagId}
              type="button"
              onClick={() => onSelect(g.gagId)}
              aria-label={`Visualization ${i + 1}`}
              aria-describedby={described ? `gag-${g.gagId}-description` : undefined}
              aria-pressed={picked}
              aria-current={picked ? "true" : undefined}
              className={`w-full rounded-lg border-2 p-1 text-left sm:p-2 transition-colors ${picked ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"}`}
              data-testid="ai-picture-gag"
            >
              {/* On a phone "Selected" has a line of its own, kept empty on the others, so choosing one moves no picture. */}
              <span className="mb-1 flex flex-col text-[10px] leading-4 tracking-tight text-muted-foreground [overflow-wrap:anywhere] sm:flex-row sm:justify-between sm:text-xs sm:tracking-normal">
                <span>Visualization {i + 1}</span>
                <span className="min-h-4 font-medium text-primary">{picked && "Selected"}</span>
              </span>
              {g.examples.male
                ? <BandedExample src={g.examples.male} alt="" />
                : !described && <span className="block py-6 text-xs text-muted-foreground">No example yet</span>}
              {described && (
                <span id={`gag-${g.gagId}-description`} className={g.examples.male ? "sr-only" : "block py-6 text-xs text-muted-foreground [overflow-wrap:anywhere]"}>{described}</span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
