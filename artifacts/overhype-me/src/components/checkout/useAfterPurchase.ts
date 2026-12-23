/**
 * @purpose What happens once a purchase is verified, whatever page it ends on (docs/plans/PLAN_UPGRADE_RETURN.md): the upgrade is counted once, the account, the balance and everything read for the old membership are read again, and, going back to the page the buyer left, they are told there what they bought.
 * @subsystem membership
 */
import { useCallback, useEffect } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import { pictureKeys } from "@/components/ai-picture/pictureApi";
import { toast } from "@/hooks/use-toast";
import { trackUpgradeOnce } from "@/lib/analytics";
import { hypiumArriving, readArrival } from "@/lib/hypiumArrival";
import { pageNavigation } from "@/lib/navigation";
import { adoptReturnedWork, forgetReturn } from "@/lib/purchaseMemory";
import { noteCameBackTo } from "@/lib/writing";
import type { Purchased } from "./checkoutFlow";

const NOTICE_KEY = "overhype.purchaseNotice";
const NOTICE_MS = 8_000;

/** What the buyer is told: "You're Legendary.", or what a pack added and the balance after it. */
export function boughtWords(p: Purchased): string {
  if (p.kind === "membership") return "You're Legendary.";
  const added = p.added !== null ? `${p.added} Hy added.` : "Your Hypium is in.";
  return p.balance !== null ? `${added} You now have ${p.balance} Hy.` : added;
}

const announce = (words: string) => { toast({ description: words, duration: NOTICE_MS }); };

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
    if (!at.from) { setLocation(at.otherwise, { replace: true }); return; }
    adoptReturnedWork(at.userId, at.attemptId);
    forgetReturn(at.userId, at.attemptId);
    noteCameBackTo(at.from);
    if (refreshed) {
      announce(boughtWords(p));
      setLocation(at.from, { replace: true });
      return;
    }
    // The purchase stands whatever this read did: load the page afresh, and say it there.
    try { window.sessionStorage.setItem(NOTICE_KEY, boughtWords(p)); } catch { /* the page itself shows what changed */ }
    pageNavigation.replace(at.from);
  }, [queryClient, refreshUser, setLocation]);
}

/** Says what was bought when returning needed a full page load. */
export function PurchaseNotice() {
  useEffect(() => {
    try {
      const words = window.sessionStorage.getItem(NOTICE_KEY);
      if (!words) return;
      window.sessionStorage.removeItem(NOTICE_KEY);
      announce(words);
    } catch { /* nothing kept */ }
  }, []);
  return null;
}
