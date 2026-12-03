/**
 * @purpose The sign-in link for a caller that doesn't know whether you have an account — react, comment, a sign-in gate, buying credits (Issue #1541, Q7: 1): Create account when this tab's visit began on something shared, otherwise Sign in on a device that has signed in before and Create account on one that never has. Kept apart from the pure link builders in `safe-return-to.ts` because it reads this browser's storage.
 * @subsystem accounts-auth
 */
import { here, loginHrefFrom, signupHrefFrom, SIGN_UP_PATH } from "@/lib/safe-return-to";
import { isSharedArrival } from "@/lib/shared-arrival";
import { lastSignInMethod } from "@/lib/lastSignIn";

/** What decides the side for a caller that doesn't know (Issue #1541, Q7: 1). */
export interface AccountSideSignals {
  /** This tab's visit began on something shared. */
  sharedArrival: boolean;
  /** This device has signed in before. */
  signedInBefore: boolean;
}

function currentSignals(): AccountSideSignals {
  return { sharedArrival: isSharedArrival(), signedInBefore: lastSignInMethod() !== null };
}

/**
 * For a caller that just needs an account (react, comment, a sign-in gate):
 * Create account when the visit began on something shared, otherwise Sign in
 * when this device has signed in before, and Create account when it has not.
 */
export function accountHrefFrom(location: string, signals: AccountSideSignals = currentSignals()): string {
  const signUp = signals.sharedArrival || !signals.signedInBefore;
  return signUp ? signupHrefFrom(location) : loginHrefFrom(location);
}

/** The same, returning to the page you are on now. */
export function accountHrefHere(signals?: AccountSideSignals): string {
  const loc = here();
  if (loc === null) return SIGN_UP_PATH;
  return accountHrefFrom(loc, signals);
}
