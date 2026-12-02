import { useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import type { GagOption } from "./pictureApi";
import { StepHeading } from "./StepHeading";

/**
 * "Fact Visual Interpretations" (plan PLAN_PHASE7_OVERHYPES.md §6): each gag
 * the fact offers is a card showing its male example, the one example every
 * gag has (§3), whole at its own shape, never cropped to a frame (#1351). Tapping one opens a large view with the gag's one-line
 * description in the subject's name, "Select this visual interpretation" and
 * Close. The page shows this only when there is a choice: a fact with one
 * gag draws that one, and the section is hidden.
 */

interface Props {
  /** Its number among the page's visible steps. */
  step: number;
  /** Who the Overhype will show ("you", "Sam", "your pet"): the examples star someone else. */
  who: string;
  gags: GagOption[];
  selectedGagId: number | null;
  onSelect: (gagId: number) => void;
  /** The Overhype's subject, whose name and pronouns the description is read in. */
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
      <StepHeading step={step} id="gag-options-heading" line={`Each is a different way to picture this fact. The examples star someone else; yours will star ${who}.`}>
        Fact Visual Interpretations
      </StepHeading>
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
        {gags.map((g, i) => {
          const picked = g.gagId === selectedGagId;
          return (
            <button
              key={g.gagId}
              type="button"
              onClick={() => setOpenIndex(i)}
              aria-label={`${label(i)}: view larger`}
              aria-current={picked ? "true" : undefined}
              className={`w-full rounded-lg border-2 p-2 text-left transition-colors ${picked ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"}`}
              data-testid="ai-picture-gag"
            >
              <span className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
                <span>{label(i)}</span>
                {picked && <span className="font-medium text-primary">Selected</span>}
              </span>
              {g.examples.male
                ? <img src={g.examples.male} alt="" className="block h-auto w-full rounded" loading="lazy" />
                : <span className="block py-6 text-xs text-muted-foreground">No example yet</span>}
            </button>
          );
        })}
      </div>

      <Dialog open={open !== null} onOpenChange={(o) => { if (!o) setOpenIndex(null); }}>
        {open && (
          <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto" data-testid="ai-picture-gag-dialog">
            <DialogTitle>{label(openIndex!)}</DialogTitle>
            <DialogDescription data-testid="ai-picture-gag-description">
              {open.description
                ? <HighlightedFactText template={open.description} name={subjectName} pronouns={subjectPronouns} nameIsFallback={nameIsFallback} />
                : null}
            </DialogDescription>
            {open.examples.male && <img src={open.examples.male} alt="An example of this visual interpretation" className="w-full rounded object-contain" />}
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
