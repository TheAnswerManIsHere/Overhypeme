/**
 * MBFO-2 stub of the cross-app "Go Legendary" upgrade modal.
 *
 * MBFO-5 WIRE-UP: the body, value-prop list, and CTA are placeholders. The
 * final version will embed Stripe Checkout (Stripe Embedded Checkout) instead
 * of redirecting to /pricing.
 *
 * Used by:
 *   - Wizard Step 2 AI source tab (free / unregistered)  — MBFO-3
 *   - Phase-5 detail-page upsells                          — MBFO-5
 *
 * Context drives the headline; the body is constant.
 */

import { Crown } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { pageNavigation } from "@/lib/navigation";
import { LEGENDARY_CREDITS_PERK, LEGENDARY_PERKS } from "@/components/pricing/legendaryPerks";

export type UpgradeModalContext =
  | "private-meme"
  | "private-overhype"
  | "detail-upsell";

interface Props {
  open: boolean;
  onClose: () => void;
  context: UpgradeModalContext;
  /** Optional override for the headline. Defaults to a context-aware string. */
  headline?: string;
}

/**
 * The shared full-page navigation seam (`lib/navigation.ts`) — tests stub it.
 * MBFO-5 will replace the destination with Stripe Embedded Checkout.
 */
export const upgradeNavigation = pageNavigation;

function navigateToUpgrade() {
  upgradeNavigation.go("/pricing");
}

const CONTEXT_HEADLINES: Record<UpgradeModalContext, string> = {
  "private-meme": "Go Legendary to keep memes private.",
  "private-overhype": "Go Legendary to keep Overhypes private.",
  "detail-upsell": "Go Legendary to unlock the full kit.",
};

// What Legendary gives, worded as the pricing page words it (#1483).
const VALUE_PROPS = [LEGENDARY_CREDITS_PERK, ...LEGENDARY_PERKS];

export function UnifiedUpgradeModal({ open, onClose, context, headline }: Props) {
  const title = headline ?? CONTEXT_HEADLINES[context];

  const handleUpgrade = () => {
    // MBFO-5 WIRE-UP: replace with Stripe Embedded Checkout in-modal.
    navigateToUpgrade();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent data-testid="unified-upgrade-modal">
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
          {VALUE_PROPS.map((prop) => (
            <li key={prop} className="flex items-start gap-2">
              <span className="text-[#ff6b35] mt-0.5" aria-hidden="true">★</span>
              <span>{prop}</span>
            </li>
          ))}
        </ul>

        <div className="flex flex-col gap-2 pt-2">
          <Button
            type="button"
            onClick={handleUpgrade}
            data-testid="unified-upgrade-cta"
          >
            Go Legendary
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Not now
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
