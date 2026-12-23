/**
 * @purpose The "check your email" step for a signed-in account whose address is not verified yet (launch Phase 5, plan S8): makes sure a link is out (#868: an account that did not just register had none) and says where it went only once one is, resends it, and lets them sign out; once the link is followed anywhere the window says so by itself and offers "Continue here", never moving on alone (Issue #2104). Someone who arrives already verified is sent on to onboarding.
 * @subsystem accounts-auth
 */
import { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { returnToFromSearch } from "@/lib/safe-return-to";
import { useSignOut } from "@/hooks/use-sign-out";
import { LegalLinks } from "@/components/legal/LegalLinks";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useReadOnly } from "@/hooks/use-read-only";
import { resendVerification } from "@/lib/resendVerification";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useVerifiedElsewhere, type WaitingAccount } from "@/hooks/use-verified-elsewhere";
import { writingWaitsHere } from "@/lib/writing";
import { SIGN_IN_PATH } from "@/lib/safe-return-to";

export default function CheckEmail() {
  const [, setLocation] = useLocation();
  const { isAuthenticated, isLoading, user, refreshUser } = useAuth();
  const signOut = useSignOut();
  const [resendState, setResendState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [resendError, setResendError] = useState("");
  // Whether a link is out: the claim "We sent a link" is made only on "out".
  const [linkState, setLinkState] = useState<"checking" | "out" | "error">("checking");
  const [linkError, setLinkError] = useState("");
  const linkRequested = useRef(false);

  // Private writing stays in the tab it was started in (Q1: 1 of PLAN_UPGRADE_RETURN.md), so this one is worth keeping.
  const [writingWaits] = useState(writingWaitsHere);
  const returnTo = typeof window === "undefined" ? "/" : returnToFromSearch(window.location.search);

  // The account this window opened with, once it is known to be waiting. From
  // then on only the server's answer about that account changes the window:
  // no later refresh of the signed-in user moves it on or swaps the account.
  const [account, setAccount] = useState<WaitingAccount | null>(null);
  const { wait, check } = useVerifiedElsewhere(account);
  const [continueFailed, setContinueFailed] = useState(false);

  useEffect(() => {
    if (isLoading || account) return;
    if (user?.eligibility === "unverified") setAccount({ id: user.id, email: user.email ?? null });
    else if (!isAuthenticated) setLocation(SIGN_IN_PATH);
    else if (user?.eligibility) {
      setLocation(`/onboard?returnTo=${encodeURIComponent(returnTo)}`);
    }
  }, [isLoading, account, isAuthenticated, user, returnTo, setLocation]);

  const readOnly = useReadOnly();
  useEffect(() => {
    // While the site is read-only the link is not sent; it goes once the pause ends (#1109 D3).
    if (!account || linkRequested.current || readOnly) return;
    linkRequested.current = true;
    void (async () => {
      const result = await resendVerification({ ifNoneOut: true });
      // Verified elsewhere (another tab or device): nothing was sent, so the
      // screen claims nothing and asks how the account stands (#884).
      if (result.verified) await check();
      else if (result.sent) setLinkState("out");
      else {
        setLinkError(result.message);
        setLinkState("error");
      }
    })();
  }, [account, readOnly, check]);

  async function resend() {
    setResendState("sending");
    setResendError("");
    const result = await resendVerification();
    if (result.verified) {
      setResendState("idle");
      await check();
      return;
    }
    if (!result.sent) {
      setResendError(result.message);
      setResendState("error");
      return;
    }
    setResendState("sent");
    setLinkState("out");
  }

  /** Asks once more first, so a window whose session has moved to another account never carries on into that one. */
  async function continueHere() {
    setContinueFailed(false);
    const now = await check();
    // A full load, so set-up starts from the account as it stands now.
    const setUp = `/onboard?returnTo=${encodeURIComponent(returnTo)}`;
    if (now === "verified" && writingWaits) {
      // The writing is this tab's: carried on without loading the page again.
      await refreshUser();
      setLocation(setUp);
    } else if (now === "verified") window.location.assign(setUp);
    else if (now === null) setContinueFailed(true);
  }

  if (!account) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" aria-label="Loading" />
      </div>
    );
  }

  const address = <span className="text-foreground font-semibold">{account.email ?? "your address"}</span>;

  if (wait !== "waiting") {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-6 p-4">
        <div role="status" className="w-full max-w-md bg-card border border-border rounded-xl p-6 sm:p-8 shadow-lg space-y-5 text-center">
          {wait === "verified" ? (
            <>
              <h1 className="text-3xl font-display uppercase tracking-tight text-foreground">You're verified</h1>
              <p className="text-muted-foreground text-sm">{writingWaits ? "Keep this tab open: what you were writing is in it. Continue here to finish it." : "Carry on in the window that just opened. You can close this one."}</p>
              <Button variant="outline" className="w-full" onClick={() => void continueHere()}>Continue here</Button>
              {continueFailed && (
                <p className="text-destructive text-sm font-medium" role="alert">We couldn't reach Overhype.me. Try again in a moment.</p>
              )}
            </>
          ) : (
            <>
              <h1 className="text-3xl font-display uppercase tracking-tight text-foreground">Signed out here</h1>
              <p className="text-muted-foreground text-sm">This window isn't signed in to {address} any more.</p>
              <Button className="w-full" onClick={() => window.location.assign(SIGN_IN_PATH)}>Sign in</Button>
            </>
          )}
        </div>
        <LegalLinks className="text-xs text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-6 p-4">
      <div className="w-full max-w-md bg-card border border-border rounded-xl p-6 sm:p-8 shadow-lg space-y-5 text-center">
        <h1 className="text-3xl font-display uppercase tracking-tight text-foreground">Check your email</h1>
        {linkState === "checking" && readOnly ? (
          <p className="text-muted-foreground text-sm" data-testid="check-email-paused">
            Sending the link to {address} is paused while
            Overhype.me is undergoing maintenance. It goes out as soon as we're done. If you already have a link, it still works.
          </p>
        ) : linkState === "checking" ? (
          <p className="text-muted-foreground text-sm">
            <BusyLabel>Sending a link to {address}…</BusyLabel>
          </p>
        ) : linkState === "error" ? (
          <p className="text-muted-foreground text-sm">
            We couldn't send a link to {address} yet.{" "}
            <span className="text-destructive font-medium" role="alert">{linkError}</span>
          </p>
        ) : (
          <p className="text-muted-foreground text-sm">
            We've sent a link to {address}. Click it to verify your email. {writingWaits ? "Keep this tab open: what you were writing is in it." : "You can close this window."}
          </p>
        )}

        <div className="space-y-1">
          <PausedWhenReadOnly>
          <button
            type="button"
            onClick={resend}
            disabled={resendState === "sending" || resendState === "sent"}
            className="text-sm text-primary hover:underline disabled:opacity-60 disabled:no-underline"
          >
            {resendState === "sending" ? <BusyLabel>Sending…</BusyLabel> : resendState === "sent" ? "Sent. Check your inbox." : linkState === "error" ? "Send the link" : "Send the link again"}
          </button>
          </PausedWhenReadOnly>
          {resendState === "error" && (
            <p className="text-destructive text-sm font-medium" role="alert">{resendError}</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => void signOut()}
          className="text-xs text-muted-foreground hover:text-foreground underline"
        >
          Sign out
        </button>
      </div>
      <LegalLinks className="text-xs text-muted-foreground" />
    </div>
  );
}
