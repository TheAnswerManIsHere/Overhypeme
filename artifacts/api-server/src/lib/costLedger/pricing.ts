/**
 * @purpose What one provider submission is recorded as costing, and on what basis
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 1 (plan, *Two layers*: "the recorded cost with
 * its basis"). A recorded figure is never a charge: the bill is read later and
 * kept beside it (increment 2). Basis:
 *  - `usage`: the token usage OpenAI's answer reported, times the dated price
 *    table the recorder already keeps (`OPENAI_PRICES`);
 *  - `rate`: fal's published rate from the pricing cache the `pricing_refresh`
 *    task keeps, when fresh;
 *  - `estimate`: the engine catalogue's figure, a known fixed price, or the
 *    unpriced bound. Never zero for a call that may have been charged.
 */
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { falPricingCacheTable, type AiCostBasis } from "@workspace/db/schema";
import { OPENAI_PRICES, WEB_SEARCH_ALLOWANCE_USD } from "../aiDouble/recorder";
import { falCallPrice } from "../falClient";
import { codeEngineDefinitions } from "../engineInterpreter";
import { perCallBoundUsd, perImagePrice, type PriceModel } from "../engines/types";

export interface PricedCost {
  usd: number;
  basis: AiCostBasis;
}

/** When nothing prices a fal endpoint, it is recorded at this (the member gate's own bound). */
export const UNPRICED_FAL_CALL_USD = 0.25;
/** When nothing prices an OpenAI model or its usage is unreadable. */
export const UNPRICED_OPENAI_CALL_USD = 0.05;

/** Fixed prices of fal utility endpoints the catalogue does not hold. */
const FAL_FIXED_USD: Record<string, number> = {
  // The output safety check's own figure (memberPictures/outputCheck.ts).
  "fal-ai/imageutils/nsfw": 0.001,
};

const PRICE_FRESH_MS = 60 * 60_000;

/** The catalogue's typical figure for an endpoint, else its estimate, else its worst case. */
function catalogueUsd(endpoint: string): number | null {
  const def = codeEngineDefinitions().find((d) => d.endpointId === endpoint);
  if (!def) return null;
  const model = def.priceModel as PriceModel | undefined;
  const typical = model ? perImagePrice(model)?.usd ?? null : null;
  if (typical != null) return typical;
  const est = (def as { estimatedCostUsdPerCall?: unknown }).estimatedCostUsdPerCall;
  if (est != null && Number.isFinite(Number(est))) return Number(est);
  return model ? perCallBoundUsd(model) : null;
}

/** One fal submission's recorded cost. Never throws. */
export async function falSubmissionCost(endpoint: string, input: unknown): Promise<PricedCost> {
  try {
    const [cached] = await db.select().from(falPricingCacheTable).where(eq(falPricingCacheTable.endpointId, endpoint)).limit(1);
    if (cached && Date.now() - cached.fetchedAt.getTime() <= PRICE_FRESH_MS) {
      const usd = falCallPrice({ prices: [{ endpoint_id: endpoint, unit_price: Number(cached.unitPrice), unit: cached.unit }] }, endpoint, input);
      if (usd != null) return { usd, basis: "rate" };
    }
  } catch {
    // No readable cache: fall through to the estimate.
  }
  const fixed = FAL_FIXED_USD[endpoint];
  if (fixed != null) return { usd: fixed, basis: "estimate" };
  try {
    const usd = catalogueUsd(endpoint);
    if (usd != null) return { usd, basis: "estimate" };
  } catch {
    // The catalogue could not be read: the bound below.
  }
  return { usd: UNPRICED_FAL_CALL_USD, basis: "estimate" };
}

type OpenAiPath = "chat" | "responses" | "embeddings";

/** One OpenAI answer's recorded cost, from the usage it reports. Never throws. */
export function openAiAnswerCost(path: OpenAiPath, model: string, body: unknown, usedTools: boolean): PricedCost {
  const price = OPENAI_PRICES[model];
  const u = (body as { usage?: Record<string, unknown> } | null)?.usage;
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if (price && u) {
    if (path === "chat") {
      const i = num(u.prompt_tokens);
      const o = num(u.completion_tokens);
      if (i != null && o != null) return { usd: (i * price.input + o * price.output) / 1e6, basis: "usage" };
    } else if (path === "responses") {
      const i = num(u.input_tokens);
      const o = num(u.output_tokens);
      if (i != null && o != null) {
        return { usd: (i * price.input + o * price.output) / 1e6 + (usedTools ? WEB_SEARCH_ALLOWANCE_USD : 0), basis: "usage" };
      }
    } else {
      const i = num(u.prompt_tokens) ?? num(u.total_tokens);
      if (i != null) return { usd: (i * price.input) / 1e6, basis: "usage" };
    }
  }
  return { usd: UNPRICED_OPENAI_CALL_USD, basis: "estimate" };
}

/** A submission that may have been charged but returned no usage (cut off, or an unreadable answer). */
export function openAiUncertainCost(): PricedCost {
  return { usd: UNPRICED_OPENAI_CALL_USD, basis: "estimate" };
}
