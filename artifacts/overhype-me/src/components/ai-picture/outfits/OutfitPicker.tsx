import { Shirt } from "lucide-react";
import type { ReactNode } from "react";
import type { OutfitOption } from "../pictureApi";
import { StepHeading } from "../StepHeading";

/**
 * PROTOTYPE (Issue #2281; docs/plans/PLAN_VIRTUAL_OUTFITS.md): "Pick an
 * outfit", the outfits we designed that the Overhype's star can wear.
 * "Whatever the scene calls for" is first and the default. Only the outfits
 * for the photo's kind show: a person's or a pet's.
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

function Tile({ picked, onPick, label, children }: { picked: boolean; onPick: () => void; label: string; children: ReactNode }) {
  return (
    <label
      className={`flex cursor-pointer flex-col overflow-hidden rounded-lg border-2 transition-colors focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 focus-within:ring-offset-background ${picked ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"}`}
      data-testid="ai-picture-outfit"
    >
      <input type="radio" name="ai-picture-outfit" className="sr-only" checked={picked} onChange={onPick} />
      <span className="block aspect-[3/4] w-full">{children}</span>
      <span className="flex flex-1 items-center justify-center px-1 py-2 text-center text-xs font-medium leading-tight">{label}</span>
    </label>
  );
}

export function OutfitPicker({ step, who, outfits, kind, value, onChange }: Props) {
  return (
    <section className="space-y-2" data-testid="ai-picture-outfits">
      <StepHeading step={step} id="ai-picture-outfit-heading" line={`Put ${who} in one of our outfits, or let the scene decide.`}>
        Pick an outfit
      </StepHeading>
      {kind === null ? (
        <p className="text-sm text-muted-foreground" data-testid="ai-picture-outfit-waiting">Pick a photo first. Then we'll show the outfits that fit.</p>
      ) : (
        <div role="radiogroup" aria-labelledby="ai-picture-outfit-heading" className="relative grid grid-cols-3 gap-2 sm:grid-cols-5 sm:gap-3">
          <Tile picked={value === null} onPick={() => onChange(null)} label="Whatever the scene calls for">
            <span className="flex h-full w-full items-center justify-center bg-secondary"><Shirt aria-hidden className="h-8 w-8 text-muted-foreground" /></span>
          </Tile>
          {outfits.filter((o) => o.fits === kind).map((o) => (
            <Tile key={o.id} picked={value === o.id} onPick={() => onChange(o.id)} label={o.label}>
              <img src={o.imagePath} alt="" loading="lazy" className="h-full w-full object-cover" />
            </Tile>
          ))}
        </div>
      )}
    </section>
  );
}
