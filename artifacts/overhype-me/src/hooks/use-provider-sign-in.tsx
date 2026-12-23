/**
 * @purpose Starting a Google or Apple sign-in once: the first tap locks every provider button and shows which one is opening, and a page still here afterwards, or come back to with Back, says the sign-in did not finish and lets the person try again. Two overlapping starts replace each other's browser-binding cookie, so only one of them can ever finish. The same hold serves someone already signed in who is connecting a provider or proving it's them (Issue #2116), in words that never say they are signed out.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { PROVIDER_NAME, type SignInProvider } from "@/components/auth/ProviderIcon";
import { BusyLabel } from "@/components/ui/BusyLabel";

/**
 * How long a start holds the buttons. A sign-in that works leaves this page, so
 * one still showing after this has either not finished or has its Apple sheet or
 * popup in front. Safari tells the page nothing when its own Apple sheet closes,
 * so time is the only signal there is.
 */
export const PROVIDER_START_HOLD_MS = 10_000;

/** A sign-in this page started: which provider, and whether it opened a popup or left the page. */
interface Attempt { provider: SignInProvider; popup: boolean }

/** The full-page trip this tab last left on, for a Back that rebuilds the page instead of restoring it. */
const LEFT_FOR_KEY = "overhype.providerSignInLeftFor";

function noteLeaving({ provider, popup }: Attempt) {
  try {
    if (popup) sessionStorage.removeItem(LEFT_FOR_KEY);
    else sessionStorage.setItem(LEFT_FOR_KEY, provider);
  } catch { /* No storage: a rebuilt page shows no notice, and its buttons still work. */ }
}

/** Reads the note once. It counts only when Back or Forward brought this page up. */
function takeLeftFor(): Attempt | null {
  try {
    const provider = sessionStorage.getItem(LEFT_FOR_KEY);
    sessionStorage.removeItem(LEFT_FOR_KEY);
    const [load] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    if (load?.type !== "back_forward") return null;
    return provider === "google" || provider === "apple" ? { provider, popup: false } : null;
  } catch {
    return null;
  }
}

export interface ProviderSignIn {
  /** The provider being opened; every provider button is locked while set. */
  opening: SignInProvider | null;
  /** Set once a start released its hold, or Back returned here, with nobody signed in. */
  unfinished: Attempt | null;
  /** Runs `go` unless a start is already under way. */
  start: (provider: SignInProvider, go: () => void, popup?: boolean) => void;
}

/**
 * `signedIn`: the start connects a provider or proves it's them, for someone
 * already signed in. Being signed in then says nothing about whether it
 * finished, so the notice asks rather than tells, and no note is left for the
 * signed-out pages to read.
 */
export function useProviderSignIn({ signedIn = false }: { signedIn?: boolean } = {}): ProviderSignIn {
  const { isAuthenticated, refreshUser } = useAuth();
  const readAccount = useRef(refreshUser);
  useEffect(() => { readAccount.current = refreshUser; });
  const attempt = useRef<Attempt | null>(null);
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
    // Back after a start. The sign-in may have worked, and a restored page still
    // holds what it knew before, so the account is read again before anything is said.
    const cameBack = async () => {
      const last = attempt.current;
      if (!last) return;
      release();
      setUnfinished(null);
      const answered = signedIn || await readAccount.current();
      // A tap made during the read is a new attempt, and wins.
      if (answered && attempt.current === last) setUnfinished(last);
    };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) void cameBack(); };
    window.addEventListener("pageshow", onPageShow);
    if (!signedIn) attempt.current ??= takeLeftFor();
    void cameBack();
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      clearTimeout(timer.current);
    };
  }, [release, signedIn]);

  const start = useCallback((provider: SignInProvider, go: () => void, popup = false) => {
    if (held.current) return;
    held.current = true;
    const started = { provider, popup };
    attempt.current = started;
    if (!signedIn) noteLeaving(started);
    setUnfinished(null);
    setOpening(provider);
    timer.current = setTimeout(() => {
      release();
      setUnfinished(started);
    }, PROVIDER_START_HOLD_MS);
    go();
  }, [release, signedIn]);

  return { opening, unfinished: isAuthenticated && !signedIn ? null : unfinished, start };
}

/** A provider button's words: its own label, or "Opening Apple…" while that provider opens. */
export function ProviderButtonLabel({ provider, opening, children }: { provider: SignInProvider; opening: SignInProvider | null; children: ReactNode }) {
  return opening === provider ? <BusyLabel>Opening {PROVIDER_NAME[provider]}…</BusyLabel> : <>{children}</>;
}

/** Said when a started sign-in has not signed anyone in and this page is showing; `signedIn` as the hook's. */
export function ProviderSignInNotice({ unfinished, signedIn = false }: Pick<ProviderSignIn, "unfinished"> & { signedIn?: boolean }) {
  return (
    <div role="status">
      {unfinished && (
        <p className="text-sm text-foreground text-center" data-testid="provider-sign-in-unfinished">
          {unfinished.popup
            ? `Finish signing in in the ${PROVIDER_NAME[unfinished.provider]} window. If it's gone, try again.`
            : signedIn ? `If ${PROVIDER_NAME[unfinished.provider]} didn't finish, try again.`
            : `You're not signed in yet. If ${PROVIDER_NAME[unfinished.provider]} didn't finish, try again.`}
        </p>
      )}
    </div>
  );
}
