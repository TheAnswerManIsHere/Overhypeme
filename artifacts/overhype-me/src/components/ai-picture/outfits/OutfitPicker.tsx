import { ChevronDown, Crown, Shirt } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Scroller } from "@/components/ui/Scroller";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import type { OutfitOption } from "../pictureApi";
import { FreeThisTime, LegendaryMark } from "../LegendaryMark";
import { LegendaryNotice } from "../LegendaryNotice";
import { StepHeading } from "../StepHeading";

/**
 * "Pick an outfit" (docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md, Issue #2281): the
 * outfits we designed that the Overhype's star can wear. It opens folded, as
 * one row naming the current choice. Unfolded, "Whatever the scene calls for"
 * is first and the default, then the outfits for the photo's kind, a person's
 * or a pet's, one row for each type, which slides sideways on a phone. A pick
 * folds it away on what was picked (David, 2026-12-25); the arrow keys only move
 * through the choices, so a keyboard can look at them all first.
 *
 * Without Legendary the two are apart (David, 2026-12-25): "Whatever the scene
 * calls for" is a choice of its own, always on show, and the button under it,
 * "Legendary outfits", is what unfolds the outfits. An outfit they have on
 * shows on that button. While their free AI Image may wear one, the button is
 * "Outfits" and says "Free this time" (Issue #2429).
 *
 * Outfits come with Legendary, or with a member's free AI Image. Whether they
 * are locked is the server's answer, never derived from the tier. While they
 * are, every outfit can still be looked at, and pressing one opens the offer
 * naming it and leaves the choice as it was. One chosen before it was locked
 * stays shown as it is, until the member picks the default or goes Legendary.
 */

export const DEFAULT_OUTFIT_LABEL = "Whatever the scene calls for";
const FREE_OUTFITS_LINE = "Your free AI Image can wear any outfit. After that, outfits come with Legendary.";

/** Where the member comes back to, by its `data-spot`: the step, or one outfit in it. */
export const OUTFIT_SPOT = "outfit";
export const outfitSpot = (id: string) => `${OUTFIT_SPOT}:${id}`;
export const isOutfitSpot = (spot: string | null) => spot === OUTFIT_SPOT || !!spot?.startsWith(`${OUTFIT_SPOT}:`);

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
  /** This member's next picture may not wear one. */
  locked: boolean;
  /** Only the member's free picture can: the step says so. */
  freePictureOpensOutfits: boolean;
  /** Go Legendary, or a locked outfit pressed: open the offer, naming it. */
  onLocked: (outfit: OutfitOption | null) => void;
  /** Back from an offer opened here: start unfolded. */
  startOpen: boolean;
}

function Choice({ picked, tabStop = picked, spot, onPick, className, children }: { picked: boolean; /** Its group's one Tab stop, when that is not the picked one. */ tabStop?: boolean; spot?: string; onPick: () => void; className: string; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={picked}
      tabIndex={rovingTabIndex(tabStop)}
      onClick={onPick}
      data-arrows="look"
      data-spot={spot}
      className={`overflow-hidden rounded-lg border-2 transition-colors ${picked ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"} ${className}`}
      data-testid="ai-picture-outfit"
    >
      {children}
    </button>
  );
}

function OutfitRow({ title, outfits, value, tabStop, locked, onPick }: { title: string; outfits: OutfitOption[]; value: string | null; tabStop: string | null; locked: boolean; onPick: (outfit: OutfitOption) => void }) {
  const row = useRef<HTMLElement>(null);
  // Unfolded again, the outfit picked before is in view in its row.
  useLayoutEffect(() => {
    const picked = row.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (picked && row.current) row.current.scrollLeft = picked.offsetLeft - row.current.offsetLeft;
  }, []);
  return (
    <div className="space-y-1.5" data-testid="ai-picture-outfit-group">
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      <Scroller ref={row} axis="x" className="flex gap-2 pb-1 sm:grid sm:grid-cols-6">
        {outfits.map((o) => (
          <Choice key={o.id} picked={value === o.id} tabStop={tabStop === o.id} spot={outfitSpot(o.id)} onPick={() => onPick(o)} className="relative flex w-28 shrink-0 flex-col sm:w-auto">
            <img src={o.imagePath} alt="" loading="lazy" className="block aspect-[3/4] w-full object-cover" />
            <span className="flex w-full flex-1 items-center justify-center px-1 py-2 text-center text-xs font-medium leading-tight">{o.label}</span>
            {locked && <LegendaryMark />}
          </Choice>
        ))}
      </Scroller>
    </div>
  );
}

export function OutfitPicker({ step, who, outfits, kind, value, onChange, locked, freePictureOpensOutfits, onLocked, startOpen }: Props) {
  const [open, setOpen] = useState(startOpen);
  const row = useRef<HTMLButtonElement>(null);
  const fitting = outfits.filter((o) => o.fits === kind);
  const groups = [...new Set(fitting.map((o) => o.group))];
  const groupedFirst = fitting.find((o) => o.group === groups[0])?.id ?? null;
  const chosen = fitting.find((o) => o.id === value) ?? null;
  // Not Legendary, by the server's answer: the outfits have a button of their own, apart from the default.
  const apart = locked || freePictureOpensOutfits;
  const pick = (id: string | null) => {
    onChange(id);
    setOpen(false);
    row.current?.focus();
    // The outfit pressed may be far below the row, and focus alone does not scroll to a button in every browser.
    row.current?.scrollIntoView?.({ block: "nearest" });
  };
  const defaultChoice = (
    <Choice
      picked={value === null}
      tabStop={apart || value === null}
      // On its own it is already in view, and keeps the focus the press gave it.
      onPick={apart ? () => { onChange(null); setOpen(false); } : () => pick(null)}
      className="flex w-full items-center gap-3 p-3 text-left text-sm font-medium"
    >
      <Shirt aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
      {DEFAULT_OUTFIT_LABEL}
    </Choice>
  );
  return (
    <section className="space-y-2" data-testid="ai-picture-outfits" data-spot={OUTFIT_SPOT}>
      <StepHeading step={step} id="ai-picture-outfit-heading" line={`Put ${who === "you" ? "yourself" : who} in one of our outfits, or let the scene decide.`}>
        Pick an outfit
      </StepHeading>
      {freePictureOpensOutfits && <p className="text-xs text-muted-foreground" data-testid="ai-picture-outfit-free-line">{FREE_OUTFITS_LINE}</p>}
      {kind === null ? (
        <p className="text-sm text-muted-foreground" data-testid="ai-picture-outfit-waiting">Pick a photo first. Then we'll show the outfits that fit.</p>
      ) : (
        <>
          {apart && <div role="radiogroup" aria-labelledby="ai-picture-outfit-heading" onKeyDown={rovingKeys}>{defaultChoice}</div>}
          <button
            ref={row}
            type="button"
            aria-expanded={open}
            aria-controls="ai-picture-outfit-choices"
            onClick={() => setOpen(!open)}
            className={`flex w-full items-center gap-3 p-2 text-left text-sm transition-colors ${
              apart
                ? `rounded-lg border-2 ${chosen ? "border-primary bg-primary/10" : "border-white/15 hover:border-white/30"}`
                : "rounded-md border border-white/20 bg-secondary hover:border-white/40"}`}
            data-testid="ai-picture-outfit-row"
          >
            {chosen
              ? <img src={chosen.imagePath} alt="" className="h-14 w-[42px] shrink-0 rounded object-cover" />
              : locked
                ? <Crown aria-hidden className="mx-2 h-5 w-5 shrink-0 text-[#ff6b35]" />
                : <Shirt aria-hidden className="mx-2 h-5 w-5 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1">
              <span className="block font-medium">
                {chosen ? chosen.label : <span>{locked ? "Legendary outfits" : apart ? "Outfits" : DEFAULT_OUTFIT_LABEL}</span>}
                {freePictureOpensOutfits && <> <FreeThisTime className="ml-1 align-middle" /></>}
              </span>
              {apart && (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {chosen && locked && <Crown aria-hidden className="h-3.5 w-3.5 shrink-0 text-[#ff6b35]" />}
                  {chosen ? (locked ? "Comes with Legendary" : "Your pick") : `${fitting.length} to look through`}
                </span>
              )}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{open ? "Hide outfits" : "Show outfits"}</span>
            <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
          </button>
          {locked && (open || chosen) && (
            <LegendaryNotice name="outfit" onGo={() => onLocked(chosen)}>
              {chosen
                ? `${chosen.label} comes with Legendary. Go Legendary, or pick “${DEFAULT_OUTFIT_LABEL}”, to make this AI Image.`
                : "Outfits come with Legendary. Have a look around, and press one you'd like to wear."}
            </LegendaryNotice>
          )}
          <div id="ai-picture-outfit-choices" hidden={!open} className="space-y-4">
            {open && (
              <div role="radiogroup" aria-labelledby={apart ? undefined : "ai-picture-outfit-heading"} aria-label={apart ? "Legendary outfits" : undefined} onKeyDown={rovingKeys} className="space-y-4">
                {!apart && defaultChoice}
                {groups.map((title) => (
                  <OutfitRow
                    key={title} title={title} outfits={fitting.filter((o) => o.group === title)} value={value} locked={locked}
                    tabStop={chosen?.id ?? (apart ? groupedFirst : null)}
                    onPick={(o) => (locked ? onLocked(o) : pick(o.id))}
                  />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
