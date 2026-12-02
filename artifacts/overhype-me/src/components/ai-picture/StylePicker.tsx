import { useState } from "react";
import { ChevronDown, Maximize2 } from "lucide-react";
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
 */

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
}

/** What the sample is, and is not: said under it and in its enlarged view. */
export function sampleCaption(styleLabel: string, who: string): string {
  return `This shows the ${styleLabel} style, not a preview of this fact. Your Overhype will show ${who} acting out this fact.`;
}

export function StylePicker({ looks, value, onChange, step, who }: Props) {
  const [enlarged, setEnlarged] = useState(false);
  const [natural, setNatural] = useState<{ src: string; w: number; h: number } | null>(null);
  const chosen = looks.find((l) => l.id === value) ?? null;
  const sample = lookPreviewUrl(chosen?.previewImagePath ?? null);
  // The size belongs to the image it was read from: a different sample starts square until it loads.
  const dims = natural && natural.src === sample ? natural : { w: 0, h: 0 };
  const caption = chosen ? sampleCaption(chosen.label, who) : "";
  // Read the sample's own size once it has loaded, whether the load event comes
  // after mounting or the image was already loaded (cached) when it mounted.
  const measure = (img: HTMLImageElement | null) => {
    if (!img || !sample || !img.complete || img.naturalWidth === 0) return;
    if (natural?.src === sample && natural.w === img.naturalWidth && natural.h === img.naturalHeight) return;
    setNatural({ src: sample, w: img.naturalWidth, h: img.naturalHeight });
  };

  return (
    <section className="space-y-2">
      <StepHeading step={step} line="Pick how it's drawn. Leave it on No style for a realistic photo look.">
        <label htmlFor="ai-picture-style">Stylize it</label>
      </StepHeading>
      <div className="relative">
        <select
          id="ai-picture-style"
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || null)}
          className="w-full appearance-none rounded-md border border-white/20 bg-secondary px-3 py-2 pr-9 text-sm"
          data-testid="ai-picture-style"
        >
          <option value="">No style (photoreal)</option>
          {looks.filter((l) => l.id !== NO_STYLE_ID).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      </div>
      {chosen?.description && <p className="text-xs text-muted-foreground">{chosen.description}</p>}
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
                ref={measure}
                onLoad={(e) => measure(e.currentTarget)}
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
