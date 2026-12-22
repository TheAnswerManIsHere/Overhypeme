/**
 * @purpose What a member's AI picture costs Overhype.me in engine dollars (launch Phase 7, increment 2; plan PLAN_PHASE7_IMAGE_OFFERING.md §2): what one call is expected to cost, and the cost of each engine request recorded once in the member's cost history however often it is collected.
 * @subsystem visual-pipeline
 *
 * Credits are what the member pays (one per picture, `lib/credits/pictures.ts`);
 * these dollars are what the engines charged us. Neither is computed from the
 * other, and nothing here refuses a member (Issue #2071).
 */
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { falPricingCacheTable } from "@workspace/db/schema";
import { recordCost } from "../memberCosts";
import { falCallPrice } from "../falClient";
import { perCallBoundUsd, perImagePrice, type PriceModel } from "../engines";
import { logger } from "../logger";
import { rateUnits } from "../enlargements/recipe";

/** The fields of an engine this needs. */
interface PricedEngine {
  endpointId: string;
  priceModel?: unknown;
  estimatedCostUsdPerCall?: string | number | null;
}

/**
 * What one call is expected to cost: the price model's typical figure, else
 * the configured estimate, else the model's worst case: Nano Banana 2.1's token ceiling is $0.33
 * (measured from the catalogue, 2026-11-25) against a typical $0.045. Null
 * when nothing prices it.
 */
export function expectedCallUsd(engine: PricedEngine): number | null {
  const typical = engine.priceModel ? perImagePrice(engine.priceModel as PriceModel)?.usd ?? null : null;
  if (typical != null) return typical;
  const est = engine.estimatedCostUsdPerCall != null ? Number(engine.estimatedCostUsdPerCall) : NaN;
  if (Number.isFinite(est)) return est;
  return engine.priceModel ? perCallBoundUsd(engine.priceModel as PriceModel) : null;
}

/** What a call is recorded as costing when nothing prices its endpoint at all. */
export const UNPRICED_CALL_BOUND_USD = 0.25;

/** The ledger reference for one engine request: unique, so a request is recorded once. */
const generationRequestCostRef = (generationRequestId: number): string => `genreq:${generationRequestId}`;

const PRICE_FRESH_MS = 60 * 60_000;

/**
 * Record what one engine request cost, once. The price is fal's published
 * rate from the pricing cache the `pricing_refresh` task keeps when it holds a
 * fresh row for the endpoint (`isEstimated: false`), else the engine
 * catalogue's figure (`isEstimated: true`). Never throws (`recordCost`), and
 * never calls the pricing API from inside a render.
 */
/** The output size a request names (`image_size` as width and height), if it names one. */
function sizeOf(input: Record<string, unknown>): { width: number; height: number } | null {
  const s = input["image_size"] as { width?: unknown; height?: unknown } | undefined;
  return s && typeof s.width === "number" && typeof s.height === "number" ? { width: s.width, height: s.height } : null;
}

export async function recordEngineRequestCost(args: {
  userId: string;
  engine: PricedEngine;
  input: Record<string, unknown>;
  generationRequestId: number;
  megapixels: number;
}): Promise<void> {
  const ref = generationRequestCostRef(args.generationRequestId);
  let cached: { unitPrice: string; unit: string; fetchedAt: Date } | undefined;
  try {
    [cached] = await db.select({ unitPrice: falPricingCacheTable.unitPrice, unit: falPricingCacheTable.unit, fetchedAt: falPricingCacheTable.fetchedAt })
      .from(falPricingCacheTable).where(eq(falPricingCacheTable.endpointId, args.engine.endpointId)).limit(1);
  } catch (err) {
    logger.warn({ err, endpointId: args.engine.endpointId }, "[memberPictures] pricing cache unreadable; recording the catalogue figure");
  }
  const published = cached && Date.now() - cached.fetchedAt.getTime() <= PRICE_FRESH_MS
    ? falCallPrice({ prices: [{ endpoint_id: args.engine.endpointId, unit_price: Number(cached.unitPrice), unit: cached.unit }] }, args.engine.endpointId, args.input)
    : null;
  // A per-picture rate is billed by the units the request's output costs (a large Bria upscale, D3).
  const units = cached ? rateUnits(args.engine.endpointId, cached.unit, sizeOf(args.input)) : 1;
  const priced = published != null && cached
    ? { unitPriceAtCreation: Number(cached.unitPrice), billingUnits: /megapixel/i.test(cached.unit) ? Math.ceil(args.megapixels) : units, computedCostUsd: published * units, pricingFetchedAt: cached.fetchedAt, isEstimated: false }
    : (() => {
        const usd = expectedCallUsd(args.engine) ?? UNPRICED_CALL_BOUND_USD;
        return { unitPriceAtCreation: usd, billingUnits: 1, computedCostUsd: usd, pricingFetchedAt: new Date(), isEstimated: true };
      })();
  await recordCost({ userId: args.userId, jobType: "image", endpointId: args.engine.endpointId, jobReferenceId: ref, ...priced });
}
