import { useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import type { GagOption } from "./pictureApi";
import { StepHeading } from "./StepHeading";
import { cn } from "@/lib/utils";

/**
 * "Fact Visual Interpretations" (plan PLAN_PHASE7_OVERHYPES.md §6): each gag
 * the fact offers is a card showing its male example, the one example every
 * gag has (§3), whole at its own shape, never cropped to a frame (#1351). The
 * cards sit side by side at every width, one column a gag, two or three
 * (PLAN_MAKING_PAGES.md, PI-12). Tapping one opens a large view with the gag's one-line
 * description in the subject's name, "Select this visual interpretation" and
 * Close. The page shows this only when there is a choice: a fact with one
 * gag draws that one, and the section is hidden.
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

export function GagOptions({ step, who, gags, selectedGagId, onSelect, subjectName, subjectPronouns, nameIsFallback }: Props) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const open = openIndex === null ? null : gags[openIndex] ?? null;
  const label = (i: number) => `Interpretation ${i + 1}`;

  return (
    <section className="space-y-2" aria-labelledby="gag-options-heading">
      <StepHeading step={step} id="gag-options-heading" line={`Pick one. These are examples of different ways to picture this fact, starring someone else; yours will star ${who}.`}>
        Fact Visual Interpretations
      </StepHeading>
      <div className={`grid items-start gap-2 sm:gap-3 ${gags.length > 2 ? "grid-cols-3" : "grid-cols-2"}`}>
        {gags.map((g, i) => {
          const picked = g.gagId === selectedGagId;
          return (
            <button
              key={g.gagId}
              type="button"
              onClick={() => setOpenIndex(i)}
              aria-label={`${label(i)}: view larger`}
              aria-current={picked ? "true" : undefined}
              className={`w-full rounded-lg border-2 p-1 text-left sm:p-2 transition-colors ${picked ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"}`}
              data-testid="ai-picture-gag"
            >
              {/* On a phone "Selected" has a line of its own, kept empty on the others, so choosing one moves no picture. */}
              <span className="mb-1 flex flex-col text-[10px] leading-4 tracking-tight text-muted-foreground [overflow-wrap:anywhere] sm:flex-row sm:justify-between sm:text-xs sm:tracking-normal">
                <span>{label(i)}</span>
                <span className="min-h-4 font-medium text-primary">{picked && "Selected"}</span>
              </span>
              {g.examples.male
                ? <BandedExample src={g.examples.male} alt="" />
                : <span className="block py-6 text-xs text-muted-foreground">No example yet</span>}
            </button>
          );
        })}
      </div>

      <Dialog open={open !== null} onOpenChange={(o) => { if (!o) setOpenIndex(null); }}>
        {open && (
          <DialogContent scrolls className="max-w-3xl" data-testid="ai-picture-gag-dialog">
            <DialogTitle>{label(openIndex!)}</DialogTitle>
            <DialogDescription data-testid="ai-picture-gag-description">
              {open.description
                ? <HighlightedFactText template={open.description} name={subjectName} pronouns={subjectPronouns} nameIsFallback={nameIsFallback} />
                : null}
            </DialogDescription>
            {open.examples.male && <BandedExample src={open.examples.male} alt="An example of this visual interpretation" />}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <button type="button" className="rounded-md border border-white/20 px-4 py-2 text-sm">Close</button>
              </DialogClose>
              <button
                type="button"
                className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                onClick={() => { onSelect(open.gagId); setOpenIndex(null); }}
                data-testid="ai-picture-gag-select"
              >
                Select this visual interpretation
              </button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
