import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2 } from "lucide-react";
import { LegendaryNotice } from "./LegendaryNotice";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { lookPreviewUrl, type LookStyle } from "./pictureApi";
import { ExampleMark } from "./ExampleMark";
import { FreeThisTime, LegendaryMark } from "./LegendaryMark";
import { StepHeading } from "./StepHeading";
import { Scroller } from "@/components/ui/Scroller";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { sizedPictureUrl } from "@/lib/pictureSize";

/**
 * "Stylize it" (plan PLAN_PHASE7_AI_PICTURE_FLOW.md): a row of small pictures to
 * tap, one for each look (docs/plans/PLAN_FREE_TASTE.md, Issue #2429), "No style
 * (photoreal)" first, and under it the chosen style's sample where one exists,
 * tappable to enlarge. A style without a sample is offered by its name. The catalogue's own `none` row ("Default (no style)") is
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
 * picture options, never derived from the tier) is marked Legendary; pressing
 * it opens the offer naming it and shows its sample to browse, while the
 * selection stays where it was. While the next AI Image is the free one,
 * nothing is locked and each look says "Free this time" (`freePictureOpensLooks`).
 */

/** The picker's line while the member's free AI Image opens every look (Q80: 3, the Summary's words). */
export const FREE_LOOKS_LINE = "Your free AI Image can use any look. After that, looks come with Legendary.";

/** The catalogue's no-style row, resolved by the server as the default (`resolveRenderStyle`). */
const NO_STYLE_ID = "none";
const NO_STYLE_LABEL = "No style (photoreal)";
/** Fact 34658's approved example (its AI Image, attempt 449), small: the same scene as the looks' samples, drawn with no style. */
const PHOTOREAL_PICTURE = "/images/looks/photoreal.webp";

interface Props {
  looks: LookStyle[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** Its number among the page's visible steps. */
  step: number;
  /** Who the AI Image will show, as the caption names them ("you", "Sam", "your pet"). */
  who: string;
  /** Looks this member may not pick now, as the server answered (L4). */
  locked?: ReadonlySet<string>;
  /** The next AI Image is the free one and opens every look: the picker says so. */
  freePictureOpensLooks?: boolean;
  /** A locked look was chosen: open the offer naming it. */
  onLockedLook?: (look: LookStyle) => void;
}

/** What the sample is, and is not: said under it and in its enlarged view. */
export function sampleCaption(styleLabel: string, who: string): string {
  return `This shows the ${styleLabel} style, not a preview of this fact. Your AI Image will show ${who} acting out this fact.`;
}

function Look({ label, picture, picked, mark, opensOffer = false, onPick }: { label: string; picture: string | null; picked: boolean; mark?: ReactNode; opensOffer?: boolean; onPick: () => void }) {
  // A picture that cannot be shown leaves the look on offer by its name.
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <button
      type="button" role="radio" aria-checked={picked} tabIndex={rovingTabIndex(picked)} onClick={onPick} data-arrows={opensOffer ? "look" : undefined}
      className={`relative flex w-24 shrink-0 flex-col overflow-hidden rounded-lg border-2 transition-colors sm:w-auto ${picked ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"}`}
    >
      {picture && picture !== failed && <img src={picture} alt="" loading="lazy" onError={() => setFailed(picture)} className="block aspect-[3/4] w-full object-cover" />}
      <span className="flex w-full flex-1 items-center justify-center px-1 py-2 text-center text-xs font-medium leading-tight">{label}</span>
      {mark}
    </button>
  );
}

export function StylePicker({ looks, value, onChange, step, who, locked, freePictureOpensLooks, onLockedLook }: Props) {
  const [enlarged, setEnlarged] = useState(false);
  const [natural, setNatural] = useState<{ src: string; w: number; h: number } | null>(null);
  // A locked look being browsed: its sample shows, the selection does not change (L5).
  const [browsingId, setBrowsingId] = useState<string | null>(null);
  const row = useRef<HTMLElement>(null);
  // Come back to, the look chosen before is in view in its row.
  useLayoutEffect(() => {
    const picked = row.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (picked && row.current) row.current.scrollLeft = picked.offsetLeft - row.current.offsetLeft;
  }, []);
  const offered = looks.filter((l) => l.id !== NO_STYLE_ID);
  const isLocked = (id: string | null) => !!id && !!locked?.has(id);
  // The look whose description and sample show: the locked one browsed, else the selection.
  const shownId = isLocked(browsingId) ? browsingId : value;
  const chosen = looks.find((l) => l.id === shownId) ?? null;
  const browsing = shownId !== value;
  // The look shown is locked: one is browsed, or the selection itself became locked (a free AI Image was made).
  const lockedShown = chosen && isLocked(chosen.id) ? chosen : null;
  const selectedLabel = looks.find((l) => l.id === value && !isLocked(l.id))?.label ?? "No style";
  const sample = lookPreviewUrl(chosen?.previewImagePath ?? null);
  // The size belongs to the image it was read from: a different sample starts square until it loads.
  const dims = natural && natural.src === sample ? natural : { w: 0, h: 0 };
  const caption = chosen ? sampleCaption(chosen.label, who) : "";

  return (
    <section className="space-y-2">
      <StepHeading step={step} id="ai-picture-look-heading" line="Pick how it's drawn. Leave it on No style for a realistic photo look.">
        Stylize it
      </StepHeading>
      {freePictureOpensLooks && <p className="text-xs text-muted-foreground" data-testid="ai-picture-style-free-line">{FREE_LOOKS_LINE}</p>}
      <Scroller
        ref={row} axis="x" role="radiogroup" aria-labelledby="ai-picture-look-heading" onKeyDown={rovingKeys}
        className="flex gap-2 pb-1 sm:grid sm:grid-cols-6" data-testid="ai-picture-style"
      >
        <Look label={NO_STYLE_LABEL} picture={PHOTOREAL_PICTURE} picked={value === null} onPick={() => { setBrowsingId(null); onChange(null); }} />
        {offered.map((l) => (
          <Look
            key={l.id} label={l.label} picture={sizedPictureUrl(lookPreviewUrl(l.previewImagePath), "tile")} picked={value === l.id}
            mark={isLocked(l.id) ? <LegendaryMark /> : freePictureOpensLooks ? <FreeThisTime className="absolute left-1 top-1" /> : null}
            // Pressing a locked one opens its offer, so the arrow keys only reach it.
            opensOffer={isLocked(l.id)}
            onPick={() => {
              if (isLocked(l.id)) { setBrowsingId(l.id); onLockedLook?.(l); return; }
              setBrowsingId(null);
              onChange(l.id);
            }}
          />
        ))}
      </Scroller>
      {chosen?.description && <p className="text-xs text-muted-foreground">{chosen.description}</p>}
      {lockedShown && (
        <LegendaryNotice name="style" onGo={() => onLockedLook?.(lockedShown)}>
          {lockedShown.label} comes with Legendary.{" "}
          {browsing ? `Your AI Image stays on ${selectedLabel}.` : "Pick another look to make this AI Image."}
        </LegendaryNotice>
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
