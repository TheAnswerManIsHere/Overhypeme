/**
 * @purpose The one shape every delivery-check reason takes: a plain sentence naming the environment and what is wrong, then where to look or what to do, then any identifiers — so the Operations line and the push read the same way for every outcome.
 * @subsystem operations
 *
 * Issue #1997 (from T2 of PR #1985's UAT): a reason that led with a raw
 * `we_…` id and no next step failed "says plainly why, and where to look".
 * `deliveryChecks.test.ts` holds every reason the checks write to this shape:
 * the first sentence names the environment and carries no identifier, and a
 * failing reason goes on to say what to do.
 */
import type { DeliveryEnvironment } from "./table";

/** "Production" or "Development", as a sentence starts. */
export function envName(env: DeliveryEnvironment): string {
  return env === "production" ? "Production" : "Development";
}

/** The Stripe test account an environment's check runs on, as David's Stripe Dashboard names it. */
export function sandboxName(env: DeliveryEnvironment): string {
  return `the ${envName(env)} Stripe sandbox`;
}

/**
 * A reason: what is wrong (one plain sentence), then what to do, then the
 * identifiers or the upstream message, if any, last. Each part is a sentence
 * or sentences of its own; the details are appended as "Details: …".
 */
export function plainReason(what: string, next?: string, details?: string): string {
  const parts = [what, next].filter((p): p is string => !!p);
  const tail = details?.trim().replace(/[.\s]+$/, "");
  return tail ? `${parts.join(" ")} Details: ${tail}.` : parts.join(" ");
}
