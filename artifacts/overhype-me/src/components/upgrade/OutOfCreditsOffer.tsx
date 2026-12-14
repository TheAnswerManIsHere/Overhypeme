/**
 * @purpose The offer when a member has no credits left for the Overhype in hand (Phase 17, increment 5; F13): buy credits, or, for a member who is not yet Legendary, Legendary, which comes with credits every month. Named for the Overhype being made (the upsell-matches rule); the noun is the one credit word (`lib/creditWord.ts`).
 * @subsystem membership
 */
import { Link } from "wouter";
import { CREDITS } from "@/lib/creditWord";
import { CREDITS_HREF } from "@/lib/creditsLanding";
import { useIsLegendaryMember } from "@/lib/legendaryMember";

const BUTTON =
  "inline-flex h-9 items-center rounded-sm border-2 px-3 font-display text-sm uppercase tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export function OutOfCreditsOffer() {
  const legendary = useIsLegendaryMember();
  return (
    <div className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3" data-testid="out-of-credits-offer">
      <p className="font-display text-lg uppercase leading-tight">Get {CREDITS} to make this Overhype</p>
      <p className="text-sm text-muted-foreground">
        {legendary
          ? `You have none left. Buy more to make this one now.`
          : `You have none left. Buy more to make this one now, or go Legendary: it comes with ${CREDITS} every month.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href={CREDITS_HREF} className={`${BUTTON} border-primary bg-primary text-primary-foreground hover:border-orange-600 hover:bg-orange-600`} data-testid="ai-picture-buy-credits">
          Buy {CREDITS}
        </Link>
        {!legendary && (
          <Link href="/pricing" className={`${BUTTON} border-primary text-primary hover:bg-primary/10`} data-testid="out-of-credits-legendary">
            Go Legendary
          </Link>
        )}
      </div>
    </div>
  );
}
