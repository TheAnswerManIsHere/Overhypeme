/**
 * @purpose The one Legendary offer on an Overhype's page for its owner's locked controls (#1995): Max it and Return stay in place, greyed (`LegendaryLockedButton`), and this names what each locked one does, with a single "Go Legendary". Whether each is locked is the components' own predicates (`maxItLocked`, `redoLocked`), which read what the server says.
 * @subsystem membership
 */
import { UpgradeOfferButton } from "@/components/upgrade/UpgradeOfferButton";
import { maxItFactorWords } from "@workspace/api-zod";
import { HY } from "@/lib/creditWord";

/** The offer's words for whichever of Max it and Return are locked. Empty: neither is, so no offer. */
export function legendaryOfferLines({ maxIt, redo }: { maxIt: boolean; redo: boolean }): string[] {
  if (!maxIt && !redo) return [];
  const lead = maxIt && redo ? "Max it and Return come with Legendary." : maxIt ? "Max it comes with Legendary." : "Return comes with Legendary.";
  return [
    lead,
    ...(maxIt ? [`Max it makes a sharper version of this picture, ${maxItFactorWords()} as wide and tall, for its full-screen view and download.`] : []),
    ...(redo ? [`Return lets you hand back one Overhype each membership month and get its ${HY} back.`] : []),
  ];
}

export function OverhypeLegendaryOffer({ maxIt, redo }: { maxIt: boolean; redo: boolean }) {
  const lines = legendaryOfferLines({ maxIt, redo });
  if (lines.length === 0) return null;
  return (
    <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-3 text-sm text-muted-foreground" data-testid="overhype-legendary-offer">
      {lines.map((line) => <p key={line}>{line}</p>)}
      {/* The offer opens with the context of the first locked control: Max it's when it is locked, else Return's. */}
      <UpgradeOfferButton context={maxIt ? "max-it-overhype" : "redo-overhype"} testId="overhype-legendary-upgrade" />
    </div>
  );
}
