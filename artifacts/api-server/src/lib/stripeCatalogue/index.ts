/**
 * @purpose The catalogue's targets (Phase 17, Plan 2, B2) — which Stripe accounts this environment may compare, named in words — and one comparison of a named target, read-only.
 * @subsystem payments
 *
 * There are three accounts in all: the development sandbox, the production
 * sandbox and live. The development app reaches its own sandbox; the
 * published app reaches its sandbox and live. Which sandbox a test key opens
 * is the environment's declaration, verified before any call
 * (`getCatalogueStripeClient`).
 */
import { getCatalogueStripeClient } from "../stripeClient";
import { stripeDriver } from "../stripeDriver";
import { isPublishedDeployment } from "../env";
import { expectedAccountIdFor } from "../stripeAccountGuard";
import { readStripeLiveModeStrict } from "../stripeModeRead";
import { logger } from "../logger";
import { compareCatalogue, readCatalogue, readMirror, type CatalogueComparison } from "./compare";

export type CatalogueTarget = "test" | "live";

export interface CatalogueTargetInfo {
  target: CatalogueTarget;
  /** The account in words, as the admin screen and its confirmation name it. */
  label: string;
  /** "test" or "live": the Stripe mode the target's key works in. */
  mode: "test" | "live";
  /** True when the app is selling from this account now. */
  active: boolean;
  /** The account id this environment declares for the target, or null when none is. */
  accountId: string | null;
}

export function catalogueTargetLabel(target: CatalogueTarget): string {
  if (stripeDriver().kind === "fake") return target === "live" ? "Fake live account" : "Fake Stripe account (tests)";
  if (target === "live") return "Live account";
  return isPublishedDeployment() ? "Production sandbox" : "Development sandbox";
}

/** The targets this environment may reach: live only from the published app (B2; `stripeClient.ts`). */
export async function catalogueTargets(): Promise<CatalogueTargetInfo[]> {
  const activeLive = await readStripeLiveModeStrict().catch(() => null);
  const targets: CatalogueTarget[] = stripeDriver().kind === "real" && isPublishedDeployment() ? ["test", "live"] : ["test"];
  return targets.map((target) => ({
    target,
    label: catalogueTargetLabel(target),
    mode: target,
    active: activeLive === (target === "live"),
    accountId: expectedAccountIdFor(target === "live") ?? null,
  }));
}

/**
 * Compare one target with the definition. For the account the app sells from
 * it also reads the mirror. Never throws: a failure to read is the outcome
 * `readable: false`, said as such.
 */
export async function compareTarget(target: CatalogueTarget, now: () => Date = () => new Date()): Promise<CatalogueComparison> {
  const live = target === "live";
  const startedAt = now();
  try {
    const stripe = await getCatalogueStripeClient(live);
    const read = await readCatalogue(stripe);
    const activeLive = await readStripeLiveModeStrict().catch(() => null);
    const accountId = expectedAccountIdFor(live);
    let mirror: Awaited<ReturnType<typeof readMirror>> | null | undefined;
    if (activeLive === live && accountId) {
      mirror = await readMirror(accountId, live).catch((err: unknown) => {
        logger.warn({ err, target }, "[catalogue] the mirror could not be read");
        return null;
      });
    }
    return compareCatalogue({ ...read, mirror, readAt: startedAt });
  } catch (err) {
    logger.warn({ err, target }, "[catalogue] Stripe's catalogue could not be read");
    return { readable: false, readAt: startedAt.toISOString(), reason: err instanceof Error ? err.message : String(err) };
  }
}

export { compareCatalogue, readCatalogue, readMirror } from "./compare";
export type { CatalogueComparison } from "./compare";
