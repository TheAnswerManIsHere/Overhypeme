/**
 * @purpose What happens once a purchase is verified, whatever page it ends on (docs/plans/PLAN_UPGRADE_RETURN.md): the upgrade is counted once, the account, the balance and everything read for the old membership are read again, and, going back to the page the buyer left, it is celebrated there (docs/plans/PLAN_PURCHASE_CELEBRATION.md).
 * @subsystem membership
 */
import { useCallback } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import { pictureKeys } from "@/components/ai-picture/pictureApi";
import { trackUpgradeOnce } from "@/lib/analytics";
import { hypiumArriving, readArrival } from "@/lib/hypiumArrival";
import { pageNavigation } from "@/lib/navigation";
import { adoptReturnedWork, forgetReturn } from "@/lib/purchaseMemory";
import { noteCameBackTo } from "@/lib/writing";
import { handOver, offerCelebration, type Offer } from "./celebration/PurchaseCelebration";
import { celebrates } from "./celebration/purchase";
import type { Purchased } from "./checkoutFlow";

/** What the buyer is told: "You're Legendary.", or what a pack added and the balance after it. */
export function boughtWords(p: Purchased): string {
  if (p.kind === "membership") return "You're Legendary.";
  const added = p.added !== null ? `${p.added} Hy added.` : "Your Hypium is in.";
  return p.balance !== null ? `${added} You now have ${p.balance} Hy.` : added;
}

const pathOf = (address: string) => new URL(address, window.location.origin).pathname;

export function useAfterPurchase() {
  const { refreshUser } = useAuth();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  return useCallback(async (p: Purchased, at: { userId: string; priceId: string; attemptId: string; from: string | null; otherwise: string }) => {
    if (p.kind === "membership") {
      trackUpgradeOnce(p.sessionId);
      if (await readArrival(at.priceId, at.attemptId) === "outstanding") hypiumArriving(at);
    }
    // Read again, never shown from before: a look or a cost remembered from the old membership would still read as locked.
    queryClient.removeQueries({ queryKey: pictureKeys.everyOptions });
    void queryClient.invalidateQueries();
    const refreshed = await refreshUser();
    const words = boughtWords(p);
    const offer = (address: string, short: string | null): Offer => ({
      attemptId: at.attemptId, userId: at.userId, sessionId: p.sessionId, purchase: celebrates(p.celebrate, p.sessionId, words), path: pathOf(address), words: short,
    });
    // Profile and Pricing say it themselves when the purchase ends there.
    if (!at.from) { setLocation(at.otherwise, { replace: true }); offerCelebration(offer(at.otherwise, null)); return; }
    adoptReturnedWork(at.userId, at.attemptId);
    forgetReturn(at.userId, at.attemptId);
    noteCameBackTo(at.from);
    if (refreshed) {
      setLocation(at.from, { replace: true });
      offerCelebration(offer(at.from, words));
      return;
    }
    // The purchase stands whatever this read did: load the page afresh, and say it there.
    handOver(offer(at.from, words));
    pageNavigation.replace(at.from);
  }, [queryClient, refreshUser, setLocation]);
}
