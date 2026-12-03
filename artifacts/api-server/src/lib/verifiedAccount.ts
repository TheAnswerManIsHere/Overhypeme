/**
 * @purpose The check for a route an account that has not finished set-up may still use (onboarding, and the handle check and suggestion its screen calls): signed in, email verified, and not suspended, leaving or under age. The verified-actor gate admits such an account to these routes, so each asks this.
 * @subsystem accounts-auth
 */
import type { Request, Response } from "express";
import { REFUSAL_CODE } from "../middlewares/requireEligibleActor";

/** Answers the refusal itself and returns false, else true. `refusal` is the words for a suspended, leaving or under-age account. */
export function requireVerifiedAccount(req: Request, res: Response, refusal: string): req is Request & { user: NonNullable<Request["user"]> } {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated" });
    return false;
  }
  if (!req.user.emailVerified) {
    res.status(403).json({ error: "Verify your email address to continue.", code: "EMAIL_VERIFICATION_REQUIRED" });
    return false;
  }
  if (req.user.eligibility === "suspended" || req.user.eligibility === "deletion_pending" || req.user.eligibility === "underage") {
    res.status(403).json({ error: refusal, code: REFUSAL_CODE[req.user.eligibility] });
    return false;
  }
  return true;
}
