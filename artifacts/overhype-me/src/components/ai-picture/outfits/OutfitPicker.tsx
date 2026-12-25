import { Shirt } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Scroller } from "@/components/ui/Scroller";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import type { OutfitOption } from "../pictureApi";
import { StepHeading } from "../StepHeading";

/**
 * PROTOTYPE (Issue #2281; docs/plans/PLAN_VIRTUAL_OUTFITS.md): "Pick an
 * outfit", the outfits we designed that the Overhype's star can wear.
 * "Whatever the scene calls for" is first and the default. Only the outfits
 * for the photo's kind show: a person's or a pet's, one row for each type,
 * which slides sideways on a phone.
 */
interface Props {
  /** Its number among the page's visible steps. */
  step: number;
  /** Who the Overhype will show ("you", "Sam", "your pet"). */
  who: string;
  outfits: OutfitOption[];
  /** What the photo shows; null until there is a photo and it has been read. */
  kind: "person" | "pet" | null;
  value: string | null;
  onChange: (id: string | null) => void;
}

function Choice({ picked, onPick, className, children }: { picked: boolean; onPick: () => void; className: string; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={picked}
      tabIndex={rovingTabIndex(picked)}
      onClick={onPick}
      className={`overflow-hidden rounded-lg border-2 transition-colors ${picked ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"} ${className}`}
      data-testid="ai-picture-outfit"
    >
      {children}
    </button>
  );
}

function OutfitRow({ title, outfits, value, onChange }: { title: string; outfits: OutfitOption[]; value: string | null; onChange: (id: string) => void }) {
  const row = useRef<HTMLElement>(null);
  // Coming back to the page, the outfit picked before is in view in its row.
  useLayoutEffect(() => {
    const picked = row.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (picked && row.current) row.current.scrollLeft = picked.offsetLeft - row.current.offsetLeft;
  }, []);
  return (
    <div className="space-y-1.5" data-testid="ai-picture-outfit-group">
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      <Scroller ref={row} axis="x" className="flex gap-2 pb-1 sm:grid sm:grid-cols-6">
        {outfits.map((o) => (
          <Choice key={o.id} picked={value === o.id} onPick={() => onChange(o.id)} className="flex w-28 shrink-0 flex-col sm:w-auto">
            <img src={o.imagePath} alt="" loading="lazy" className="block aspect-[3/4] w-full object-cover" />
            <span className="flex w-full flex-1 items-center justify-center px-1 py-2 text-center text-xs font-medium leading-tight">{o.label}</span>
          </Choice>
        ))}
      </Scroller>
    </div>
  );
}

export function OutfitPicker({ step, who, outfits, kind, value, onChange }: Props) {
  const fitting = outfits.filter((o) => o.fits === kind);
  const groups = [...new Set(fitting.map((o) => o.group))];
  return (
    <section className="space-y-2" data-testid="ai-picture-outfits">
      <StepHeading step={step} id="ai-picture-outfit-heading" line={`Put ${who} in one of our outfits, or let the scene decide.`}>
        Pick an outfit
      </StepHeading>
      {kind === null ? (
        <p className="text-sm text-muted-foreground" data-testid="ai-picture-outfit-waiting">Pick a photo first. Then we'll show the outfits that fit.</p>
      ) : (
        <div role="radiogroup" aria-labelledby="ai-picture-outfit-heading" onKeyDown={rovingKeys} className="space-y-4">
          <Choice picked={value === null} onPick={() => onChange(null)} className="flex w-full items-center gap-3 p-3 text-left text-sm font-medium">
            <Shirt aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
            Whatever the scene calls for
          </Choice>
          {groups.map((title) => (
            <OutfitRow key={title} title={title} outfits={fitting.filter((o) => o.group === title)} value={value} onChange={onChange} />
          ))}
        </div>
      )}
    </section>
  );
}
