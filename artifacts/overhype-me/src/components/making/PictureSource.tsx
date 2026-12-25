/**
 * @purpose The one builder's first question, where the picture comes from (docs/plans/PLAN_ONE_BUILDER.md, PI-5): an AI Image, with its price, or the member's own photo, free. Both making pages open with it, each with its own answer chosen; a fact AI cannot draw yet offers the photo alone and says why.
 * @subsystem studio
 */
import { useId } from "react";
import { Camera, Sparkles } from "lucide-react";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { cn } from "@/lib/utils";

export type PictureSourceKind = "ai" | "photo";

interface Props {
  value: PictureSourceKind;
  onChange: (next: PictureSourceKind) => void;
  /** This member's next AI Image is their free one. */
  firstIsFree?: boolean;
  /** An AI Image is already here to use, so choosing AI costs nothing. */
  alreadyDrawn?: boolean;
  /** False when AI has nothing to draw for this fact. */
  drawable?: boolean;
}

export function PictureSource({ value, onChange, firstIsFree = false, alreadyDrawn = false, drawable = true }: Props) {
  const heading = useId();
  const options = [
    { kind: "ai" as const, Icon: Sparkles, name: "AI Image", price: alreadyDrawn ? "Already drawn" : firstIsFree ? "1 Hy, first one free" : "1 Hy", blocked: !drawable },
    { kind: "photo" as const, Icon: Camera, name: "My own photo", price: "Free", blocked: false },
  ];
  return (
    <section className="space-y-2">
      <h2 id={heading} className="font-display text-lg uppercase tracking-wide">Pick your picture</h2>
      <div role="radiogroup" aria-labelledby={heading} onKeyDown={rovingKeys} className="grid grid-cols-2 gap-2" data-testid="picture-source">
        {options.map(({ kind, Icon, name, price, blocked }) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={value === kind}
            aria-label={`${name}, ${price}`}
            disabled={blocked}
            tabIndex={rovingTabIndex(value === kind)}
            onClick={() => { if (value !== kind) onChange(kind); }}
            className={cn(
              "flex min-h-16 items-center gap-3 rounded-xl border-2 px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
              value === kind ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30",
            )}
            data-testid={`picture-source-${kind}`}
          >
            <Icon className={cn("h-5 w-5 shrink-0", value === kind ? "text-primary" : "text-white/70")} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{name}</span>
              <span className="block text-xs text-muted-foreground">{price}</span>
            </span>
          </button>
        ))}
      </div>
      {!drawable && (
        <p className="text-sm text-muted-foreground" data-testid="picture-source-not-ready">This fact's visuals aren't ready yet, so AI can't draw it. Your own photo works now.</p>
      )}
    </section>
  );
}
