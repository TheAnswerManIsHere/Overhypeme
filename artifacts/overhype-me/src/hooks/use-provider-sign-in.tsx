/**
 * @purpose Starting a Google or Apple sign-in once: the first tap locks every provider button and shows which one is opening, and a page still here afterwards says the sign-in did not finish and lets the person try again. Two overlapping starts replace each other's browser-binding cookie, so only one of them can ever finish.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PROVIDER_NAME, type SignInProvider } from "@/components/auth/ProviderIcon";
import { BusyLabel } from "@/components/ui/BusyLabel";

/**
 * How long a start holds the buttons. A sign-in that works leaves this page, so
 * one still showing after this has either not finished or has its Apple sheet or
 * popup in front. Safari tells the page nothing when its own Apple sheet closes,
 * so time is the only signal there is.
 */
export const PROVIDER_START_HOLD_MS = 10_000;

export interface ProviderSignIn {
  /** The provider being opened; every provider button is locked while set. */
  opening: SignInProvider | null;
  /** Set once a start released its hold with this page still showing. */
  unfinished: { provider: SignInProvider; popup: boolean } | null;
  /** Runs `go` unless a start is already under way. */
  start: (provider: SignInProvider, go: () => void, popup?: boolean) => void;
}

export function useProviderSignIn(): ProviderSignIn {
  // A ref as well as state: two taps can land before React renders the lock.
  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [opening, setOpening] = useState<SignInProvider | null>(null);
  const [unfinished, setUnfinished] = useState<ProviderSignIn["unfinished"]>(null);

  const release = useCallback(() => {
    clearTimeout(timer.current);
    held.current = false;
    setOpening(null);
  }, []);

  useEffect(() => {
    // Back from the provider's page: the browser may restore this one as it was left, locked.
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) release(); };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      clearTimeout(timer.current);
    };
  }, [release]);

  const start = useCallback((provider: SignInProvider, go: () => void, popup = false) => {
    if (held.current) return;
    held.current = true;
    setUnfinished(null);
    setOpening(provider);
    timer.current = setTimeout(() => {
      release();
      setUnfinished({ provider, popup });
    }, PROVIDER_START_HOLD_MS);
    go();
  }, [release]);

  return { opening, unfinished, start };
}

/** A provider button's words: its own label, or "Opening Apple…" while that provider opens. */
export function ProviderButtonLabel({ provider, opening, children }: { provider: SignInProvider; opening: SignInProvider | null; children: ReactNode }) {
  return opening === provider ? <BusyLabel>Opening {PROVIDER_NAME[provider]}…</BusyLabel> : <>{children}</>;
}

/** Said when a start released its hold and this page is still showing. */
export function ProviderSignInNotice({ unfinished }: Pick<ProviderSignIn, "unfinished">) {
  return (
    <div role="status">
      {unfinished && (
        <p className="text-sm text-foreground text-center" data-testid="provider-sign-in-unfinished">
          {unfinished.popup
            ? `Finish signing in in the ${PROVIDER_NAME[unfinished.provider]} window. If it's gone, try again.`
            : `You're not signed in yet. If ${PROVIDER_NAME[unfinished.provider]} didn't finish, try again.`}
        </p>
      )}
    </div>
  );
}
