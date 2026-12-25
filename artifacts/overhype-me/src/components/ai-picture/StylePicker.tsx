import { useState } from "react";
import { ChevronDown, Crown, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { lookPreviewUrl, type LookStyle } from "./pictureApi";
import { ExampleMark } from "./ExampleMark";
import { StepHeading } from "./StepHeading";

/**
 * "Stylize it" (plan PLAN_PHASE7_AI_PICTURE_FLOW.md): a labelled dropdown with
 * a visible chevron, "No style (photoreal)" first, and under it the chosen
 * style's sample where one exists, tappable to enlarge. A style without a
 * sample shows none. The catalogue's own `none` row ("Default (no style)") is
 * left out: the server draws it exactly as no style, so listing it beside
 * "No style (photoreal)" offered the same choice twice (#1352).
 *
 * The sample is the look's one site-wide sample (Q14: 1, #1289), never a
 * preview of this fact, and it reads that way (plan PLAN_OVERHYPE_GUIDANCE.md):
 * a big red EXAMPLE across it, inline and enlarged; the column's width; a
 * visible "Tap to enlarge"; and a line saying what it is and is not.
 *
 * Members-only looks (Phase 17 plan 3, L5; Q80: 3): every look is listed. A
 * look the server says this member may not pick now (`locked`, from the
 * picture options, never derived from the tier) is marked Legendary; choosing
 * it opens the offer naming it and shows its sample to browse, while the
 * selection stays where it was. While the next Overhype is the free one,
 * nothing is locked and the picker says so (`freePictureOpensLooks`).
 */

/** The picker's line while the member's free Overhype opens every look (Q80: 3, the Summary's words). */
export const FREE_LOOKS_LINE = "Your free AI Image can use any look. After that, looks come with Legendary.";

/** The catalogue's no-style row, resolved by the server as the default (`resolveRenderStyle`). */
const NO_STYLE_ID = "none";

interface Props {
  looks: LookStyle[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** Its number among the page's visible steps. */
  step: number;
  /** Who the Overhype will show, as the caption names them ("you", "Sam", "your pet"). */
  who: string;
  /** Looks this member may not pick now, as the server answered (L4). */
  locked?: ReadonlySet<string>;
  /** The next Overhype is the free one and opens every look: the picker says so. */
  freePictureOpensLooks?: boolean;
  /** A locked look was chosen: open the offer naming it. */
  onLockedLook?: (look: LookStyle) => void;
}

/** What the sample is, and is not: said under it and in its enlarged view. */
export function sampleCaption(styleLabel: string, who: string): string {
  return `This shows the ${styleLabel} style, not a preview of this fact. Your AI Image will show ${who} acting out this fact.`;
}

export function StylePicker({ looks, value, onChange, step, who, locked, freePictureOpensLooks, onLockedLook }: Props) {
  const [enlarged, setEnlarged] = useState(false);
  const [natural, setNatural] = useState<{ src: string; w: number; h: number } | null>(null);
  // A locked look being browsed: its sample shows, the selection does not change (L5).
  const [browsingId, setBrowsingId] = useState<string | null>(null);
  const isLocked = (id: string | null) => !!id && !!locked?.has(id);
  // The look whose description and sample show: the locked one browsed, else the selection.
  const shownId = isLocked(browsingId) ? browsingId : value;
  const chosen = looks.find((l) => l.id === shownId) ?? null;
  const browsing = shownId !== value;
  // The look shown is locked: one is browsed, or the selection itself became locked (a free Overhype was made).
  const lockedShown = chosen && isLocked(chosen.id) ? chosen : null;
  const selectedLabel = looks.find((l) => l.id === value && !isLocked(l.id))?.label ?? "No style";
  const sample = lookPreviewUrl(chosen?.previewImagePath ?? null);
  // The size belongs to the image it was read from: a different sample starts square until it loads.
  const dims = natural && natural.src === sample ? natural : { w: 0, h: 0 };
  const caption = chosen ? sampleCaption(chosen.label, who) : "";

  return (
    <section className="space-y-2">
      <StepHeading step={step} line="Pick how it's drawn. Leave it on No style for a realistic photo look.">
        <label htmlFor="ai-picture-style">Stylize it</label>
      </StepHeading>
      <div className="relative">
        <select
          id="ai-picture-style"
          value={shownId ?? ""}
          onChange={(e) => {
            const id = e.target.value || null;
            const look = looks.find((l) => l.id === id);
            if (look && isLocked(look.id)) {
              setBrowsingId(look.id);
              onLockedLook?.(look);
              return;
            }
            setBrowsingId(null);
            onChange(id);
          }}
          className="w-full appearance-none rounded-md border border-white/20 bg-secondary px-3 py-2 pr-9 text-sm"
          data-testid="ai-picture-style"
        >
          <option value="">No style (photoreal)</option>
          {looks.filter((l) => l.id !== NO_STYLE_ID).map((l) => (
            <option key={l.id} value={l.id}>{isLocked(l.id) ? `${l.label} (Legendary)` : l.label}</option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      </div>
      {freePictureOpensLooks && <p className="text-xs text-muted-foreground" data-testid="ai-picture-style-free-line">{FREE_LOOKS_LINE}</p>}
      {chosen?.description && <p className="text-xs text-muted-foreground">{chosen.description}</p>}
      {lockedShown && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[#ff6b35]/40 px-3 py-2" data-testid="ai-picture-style-locked">
          <p className="flex items-center gap-1.5 text-sm">
            <Crown aria-hidden className="h-4 w-4 shrink-0 text-[#ff6b35]" />
            <span>
              {lockedShown.label} comes with Legendary.{" "}
              {browsing ? `Your AI Image stays on ${selectedLabel}.` : "Pick another look to make this AI Image."}
            </span>
          </p>
          <Button type="button" variant="outlinePrimary" size="sm" onClick={() => onLockedLook?.(lockedShown)} data-testid="ai-picture-style-legendary">
            Go Legendary
          </Button>
        </div>
      )}
      {sample && chosen && (
        <>
          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={() => setEnlarged(true)}
              aria-label={`${chosen.label} style example: view larger`}
              aria-describedby="ai-picture-style-sample-caption"
              className="relative mx-auto block w-full max-w-sm overflow-hidden rounded-md border border-white/15"
              data-testid="ai-picture-style-sample"
            >
              <img
                src={sample}
                alt=""
                className="block h-auto w-full"
                loading="lazy"
                onLoad={(e) => setNatural({ src: sample, w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              />
              <ExampleMark width={dims.w} height={dims.h} />
              <span
                className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/75 px-3 py-1 text-xs font-medium text-white"
                data-testid="ai-picture-style-sample-cue"
              >
                <Maximize2 aria-hidden className="h-3.5 w-3.5" /> Tap to enlarge
              </span>
            </button>
            <p id="ai-picture-style-sample-caption" className="text-center text-xs text-muted-foreground" data-testid="ai-picture-style-sample-caption">
              {caption}
            </p>
          </div>
          <Dialog open={enlarged} onOpenChange={setEnlarged}>
            <DialogContent className="max-w-2xl">
              <DialogTitle>{chosen.label} style: an example</DialogTitle>
              <DialogDescription>{caption}</DialogDescription>
              <div
                className="relative mx-auto w-full overflow-hidden rounded"
                // A tall sample is held to most of the screen's height, at its own proportions, so the mark stays on it.
                style={dims.w > 0 ? { maxWidth: `calc(70vh * ${dims.w / dims.h})` } : undefined}
                data-testid="ai-picture-style-sample-enlarged"
              >
                <img src={sample} alt={`An example of the ${chosen.label} style`} className="block h-auto w-full" />
                <ExampleMark width={dims.w} height={dims.h} />
              </div>
            </DialogContent>
          </Dialog>
        </>
      )}
    </section>
  );
}
