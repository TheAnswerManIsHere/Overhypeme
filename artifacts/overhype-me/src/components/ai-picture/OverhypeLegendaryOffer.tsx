/**
 * @purpose The one Legendary offer on an Overhype's page for its owner's locked controls (#1995): Private, Max it and Return stay in place, greyed, and this box names what each locked one does (each control carries its own "?" to its help), under a single "Go Legendary". Whether each is locked is read from what the server says (`canMakePrivate`, `maxItLocked`, `redoLocked`).
 * @subsystem membership
 */
import { UpgradeOfferButton } from "@/components/upgrade/UpgradeOfferButton";
import { maxItFactorWords } from "@workspace/api-zod";
import { HY } from "@/lib/creditWord";

export interface LockedFeatures { private?: boolean; maxIt: boolean; redo: boolean }

interface Feature { name: string; text: string }

/** The locked features, in the order the page shows their controls. */
function lockedFeatures(locked: LockedFeatures): Feature[] {
  return [
    ...(locked.private ? [{ name: "Private", text: "Private keeps this Overhype to you alone: its link won't open for anyone else." }] : []),
    ...(locked.maxIt ? [{ name: "Max it", text: `Max it makes a sharper version of this picture, ${maxItFactorWords()} as wide and tall, for its full-screen view and download.` }] : []),
    ...(locked.redo ? [{ name: "Return", text: `Return lets you hand back one Overhype each membership month and get its ${HY} back.` }] : []),
  ];
}

function joinNames(names: string[]): string {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The offer's words for whichever features are locked: the lead, then one line each. Empty: none is, so no offer. */
export function legendaryOfferLines(locked: LockedFeatures): string[] {
  const features = lockedFeatures(locked);
  if (features.length === 0) return [];
  const names = features.map((f) => f.name);
  return [`${joinNames(names)} ${names.length === 1 ? "comes" : "come"} with Legendary.`, ...features.map((f) => f.text)];
}

export function OverhypeLegendaryOffer(locked: LockedFeatures) {
  const features = lockedFeatures(locked);
  const [lead] = legendaryOfferLines(locked);
  if (!lead) return null;
  return (
    <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-3 text-sm text-muted-foreground" data-testid="overhype-legendary-offer">
      <p>{lead}</p>
      {features.map((f) => (
        <p key={f.name}>{f.text}</p>
      ))}
      {/* The offer opens with the context of the first locked control on the page. */}
      <UpgradeOfferButton context={locked.private ? "private-overhype" : locked.maxIt ? "max-it-overhype" : "redo-overhype"} testId="overhype-legendary-upgrade" />
    </div>
  );
}
