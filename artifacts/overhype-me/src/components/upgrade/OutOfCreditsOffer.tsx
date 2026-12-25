/**
 * @purpose The offer when a member has no Hypium left for the AI Image in hand (Phase 17, increment 5; F13): buy Hypium, or, for a member who is not yet Legendary, Legendary, which comes with Hypium every month. What a member can do for free goes under it, as its children. Named for the AI Image being made (the upsell-matches rule); the noun is the one currency word (`lib/creditWord.ts`).
 * @subsystem membership
 */
import type { ReactNode } from "react";
import { HYPIUM, hy } from "@/lib/creditWord";
import { HypiumCoin } from "@/components/ui/HypiumCoin";
import { PricingLink } from "@/components/pricing/PricingLink";
import { useIsLegendaryMember } from "@/lib/legendaryMember";

const BUTTON =
  "inline-flex h-9 items-center rounded-sm border-2 px-3 font-display text-sm uppercase tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export function OutOfCreditsOffer({ children }: { children?: ReactNode }) {
  const legendary = useIsLegendaryMember();
  return (
    <div className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3" data-testid="out-of-credits-offer">
      <p className="font-display text-lg uppercase leading-tight">Get {HYPIUM} to make this AI Image</p>
      <p className="text-sm text-muted-foreground">
        {legendary
          ? `You have none left. Buy more to make this one now.`
          : `You have none left. Buy more to make this one now, or go Legendary: it comes with ${HYPIUM} every month.`}
      </p>
      <p className="text-sm text-muted-foreground">{hy(1)} makes an AI Image. An Overhype on your own photo is free.</p>
      <div className="flex flex-wrap gap-2">
        <PricingLink spot="make" pack className={`${BUTTON} border-primary bg-primary text-primary-foreground hover:border-orange-600 hover:bg-orange-600`} data-testid="ai-picture-buy-credits">
          <HypiumCoin variant="stack" className="mr-1.5 h-4 w-4" />Buy {HYPIUM}
        </PricingLink>
        {!legendary && (
          <PricingLink spot="make" className={`${BUTTON} border-primary text-primary hover:bg-primary/10`} data-testid="out-of-credits-legendary">
            Go Legendary
          </PricingLink>
        )}
      </div>
      {children}
    </div>
  );
}
