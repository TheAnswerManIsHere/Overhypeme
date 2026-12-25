/**
 * @purpose The one "Go Legendary" offer (MBFO-2; Phase 17, increment 5): every Legendary-only control and every limit Legendary raises opens it with its own context, whose headline and first perk name the thing being made and the thing being unlocked at that moment (the upsell-matches rule, F14, F47, F48); the rest of the list is the pricing page's, worded once in `legendaryPerks.ts`. The button goes to Pricing; MBFO-5 will embed Stripe Checkout instead.
 * @subsystem membership
 */

import { Crown } from "lucide-react";
import { UPLOAD_DAILY_LIMIT_LEGENDARY } from "@workspace/api-zod";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { pageNavigation } from "@/lib/navigation";
import { leaveWithWork, noteSpot } from "@/lib/leavingWork";
import { pricingHrefHere } from "@/lib/pricingRoute";
import {
  LEGENDARY_CREDITS_PERK,
  LEGENDARY_PERK,
  LEGENDARY_PERKS,
  type LegendaryPerkKey,
} from "@/components/pricing/legendaryPerks";

/** Where the offer was opened: the locked control or the limit the member met. */
export type UpgradeModalContext =
  | "private-overhype"
  | "private-ai-image"
  | "redo-ai-image"
  | "max-it-ai-image"
  | "max-it-overhype"
  | "look-ai-image"
  | "outfit-ai-image"
  | "watermark-overhype"
  | "watermark-ai-image"
  | "overhype-limit"
  | "upload-limit";

interface Props {
  open: boolean;
  onClose: () => void;
  context: UpgradeModalContext;
  /** Optional override for the headline. Defaults to the context's own. */
  headline?: string;
  /** The place to come back to, where the control pressed is one of many: its `data-spot`. Defaults to the context's own. */
  spot?: string;
}

/**
 * The shared full-page navigation seam (`lib/navigation.ts`) — tests stub it.
 * MBFO-5 will replace the destination with Stripe Embedded Checkout.
 */
export const upgradeNavigation = pageNavigation;

function navigateToUpgrade(context: UpgradeModalContext, at?: string) {
  leaveWithWork(() => {
    const spot = at ?? SPOTS[context];
    if (spot) noteSpot(spot);
    upgradeNavigation.go(pricingHrefHere());
  });
}

/** The part of a making page each offer is opened from, by its `data-spot`: where the member is brought back to. */
const SPOTS: Partial<Record<UpgradeModalContext, string>> = {
  "private-overhype": "visibility", "private-ai-image": "visibility",
  "watermark-overhype": "watermark", "watermark-ai-image": "watermark",
  "look-ai-image": "look", "upload-limit": "photo", "overhype-limit": "make",
};

interface Offer {
  headline: string;
  /** The perk being unlocked here: a perk from the pricing list, or a line only this offer states. */
  unlock: LegendaryPerkKey | { line: string };
}

/** Each context's words: the thing being made and the thing being unlocked (the upsell-matches rule). */
export const UPGRADE_OFFERS: Readonly<Record<UpgradeModalContext, Offer>> = {
  "private-overhype": { headline: "Go Legendary to keep your Overhypes private.", unlock: "private" },
  "private-ai-image": { headline: "Go Legendary to make your AI Images private again.", unlock: "private" },
  "redo-ai-image": { headline: "Go Legendary to return an AI Image you're not happy with.", unlock: "redo" },
  // "Max it" (Phase 17 plan 3, M10): the lock's offer names it, and its perk line says the allowance.
  "max-it-ai-image": { headline: "Go Legendary to max your AI Images.", unlock: "maxIt" },
  // "Max it" from an Overhype (PLAN_PHASE17_MEME_MAXIT.md D9): the Overhype page's one offer.
  "max-it-overhype": { headline: "Go Legendary to max your Overhypes.", unlock: "maxIt" },
  // A members-only look (Phase 17 plan 3, L5): the picker passes a headline naming the look (`lookOfferHeadline`).
  "look-ai-image": { headline: "Go Legendary to make AI Images in every look.", unlock: "looks" },
  // An outfit (Issue #2281): the step passes a headline naming the one pressed (`outfitOfferHeadline`).
  "outfit-ai-image": { headline: "Go Legendary to wear any of our outfits.", unlock: "outfits" },
  "watermark-overhype": { headline: "Go Legendary to make Overhypes without the watermark.", unlock: "watermark" },
  "watermark-ai-image": { headline: "Go Legendary to make AI Images without the watermark.", unlock: "watermark" },
  "overhype-limit": { headline: "Go Legendary to save more Overhypes today.", unlock: "overhypeLimit" },
  // Not on the pricing list (Phase 17 plan, increment 5: the list gains no ads and the Overhype limit only).
  "upload-limit": {
    headline: "Go Legendary to upload more photos today.",
    unlock: { line: `Upload up to ${UPLOAD_DAILY_LIMIT_LEGENDARY} photos a day` },
  },
};

/** The headline of the offer a locked look opens: it names the look (Phase 17 plan 3, L5). */
export function lookOfferHeadline(lookLabel: string): string {
  return `Go Legendary to make AI Images in ${lookLabel}.`;
}

/** The headline of the offer a locked outfit opens: it names the outfit (Issue #2281). */
export function outfitOfferHeadline(outfitLabel: string): string {
  return `Go Legendary to wear the ${outfitLabel}.`;
}

/** The offer's perk lines: the one being unlocked first, then credits and the rest of the pricing list. */
export function offerPerkLines(context: UpgradeModalContext): string[] {
  const { unlock } = UPGRADE_OFFERS[context];
  const lead = typeof unlock === "string" ? LEGENDARY_PERK[unlock] : unlock.line;
  return [lead, LEGENDARY_CREDITS_PERK, ...LEGENDARY_PERKS.filter((perk) => perk !== lead)];
}

export function UnifiedUpgradeModal({ open, onClose, context, headline, spot }: Props) {
  const title = headline ?? UPGRADE_OFFERS[context].headline;
  const [lead, ...rest] = offerPerkLines(context);

  const handleUpgrade = () => {
    // MBFO-5 WIRE-UP: replace with Stripe Embedded Checkout in-modal.
    navigateToUpgrade(context, spot);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      {/* The perks scroll on a short screen; the two buttons are always in view. */}
      <DialogContent
        scrolls
        data-testid="unified-upgrade-modal"
        foot={(
          <div className="flex flex-col gap-2 p-6 pt-2">
            <Button type="button" onClick={handleUpgrade} data-testid="unified-upgrade-cta">Go Legendary</Button>
            <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
          </div>
        )}
      >
        <DialogHeader>
          <div className="flex items-center justify-center gap-2 text-[#ff6b35]">
            <Crown className="w-6 h-6" aria-hidden="true" />
            <span className="font-mono text-xs uppercase tracking-widest">Legendary</span>
          </div>
          <DialogTitle className="font-display text-3xl uppercase text-center">
            {title}
          </DialogTitle>
          <DialogDescription className="text-center">
            Where legends are made up.
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-2 text-sm text-white/80">
          <li className="flex items-start gap-2 font-semibold text-foreground" data-testid="unified-upgrade-unlock">
            <span className="text-[#ff6b35] mt-0.5" aria-hidden="true">★</span>
            <span>{lead}</span>
          </li>
          {rest.map((prop) => (
            <li key={prop} className="flex items-start gap-2">
              <span className="text-[#ff6b35] mt-0.5" aria-hidden="true">★</span>
              <span>{prop}</span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
