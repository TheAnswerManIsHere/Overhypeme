/**
 * @purpose The one sign-out operation every sign-out control calls (#719), and the one statement of what "forget this browser" means: the visitor's identity and Overhype-builder drafts are cleared before the auth sign-out, whose redirect would otherwise pre-empt any clear that waits to observe the signed-out state. Deleting an account forgets the browser the same way before it leaves for its confirmation page.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { usePersonName } from "@/hooks/use-person-name";
import { clearOldBuilderStorage } from "@/components/overhype-builder/wizard/state/wizardStorage";
import { forgetPersonalise, resetIdentity } from "@/lib/analytics";
import { hypiumArrived } from "@/lib/hypiumArrival";
import { stopKeeping, tellOtherTabsSignedOut, whenSignedOutElsewhere } from "@/lib/keeping";
import { clearMakingDrafts, forgetWhoseDrafts } from "@/lib/makingDrafts";
import { clearRefusedPhotos } from "@/lib/refusedPhotos";
import { clearWriting } from "@/lib/writing";
import { forgetPurchases } from "@/lib/purchaseMemory";
import { clearIdentityDismissal } from "@/hooks/use-identity-gate";

/** Clears this browser's copy of who the person is (name, pronouns, a closed name sheet), their Overhype-builder drafts and the analytics identity. */
export function useForgetThisBrowser(): () => Promise<void> {
  const { reset } = usePersonName();
  return useCallback(() => {
    // First: nothing open here puts back what is cleared below, now or as the page goes.
    stopKeeping();
    reset();
    // A close of the name sheet in this tab is part of the browser identity (#1557).
    clearIdentityDismissal();
    clearOldBuilderStorage();
    // Where a purchase was to end, and Hypium still on its way, are this member's too.
    forgetPurchases();
    clearMakingDrafts();
    clearWriting();
    hypiumArrived();
    tellOtherTabsSignedOut();
    // Analytics forget the member too, before the sign-out's redirect replaces
    // the page (launch Phase 16, increment 3).
    resetIdentity();
    forgetPersonalise();
    // Kept photos take a moment to go; the page is about to be replaced, so it waits for them, briefly.
    return Promise.race([clearRefusedPhotos(), new Promise<void>((done) => { setTimeout(done, 1_000); })]);
  }, [reset]);
}

/** This tab's part when another one of this browser signs out: what only this tab holds goes, and the page starts again. */
export function useSignedOutElsewhere(): void {
  useEffect(() => whenSignedOutElsewhere(() => {
    stopKeeping();
    clearOldBuilderStorage();
    clearWriting(["tab"]);
    forgetWhoseDrafts();
    window.location.reload();
  }), []);
}

export function useSignOut(): () => Promise<void> {
  const { logout } = useAuth();
  const forget = useForgetThisBrowser();
  return useCallback(async () => {
    await forget();
    await logout();
  }, [logout, forget]);
}
