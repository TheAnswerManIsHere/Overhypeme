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
 *  - `estimate`: the member gate's own expectation for an engine, the output
 *    classifier's fixed figure, or the unpriced bound. Never zero for a fal
 *    call that may have been charged.
 */
import { db } from "@workspace/db";
import { falPricingCacheTable, type AiCostBasis } from "@workspace/db/schema";
import { OPENAI_PRICES, WEB_SEARCH_ALLOWANCE_USD } from "../aiDouble/recorder";
import { CACHED_PRICE_FRESH_MS, falCallPrice } from "../falClient";
// The engine catalogue and the member picture's own figures are loaded on
// first use: importing them here at load would close an import cycle through
// the member-picture modules, which import this seam's callers.

/** The member gate's unpriced bound (`UNPRICED_CALL_BOUND_USD`), for when even that module cannot load. */
const UNPRICED_FAL_CALL_USD = 0.25;

export interface PricedCost {
  usd: number;
  basis: AiCostBasis;
}

/** An OpenAI refusal with a status: OpenAI bills none. */
export const OPENAI_FAILED_COST: PricedCost = { usd: 0, basis: "estimate" };
/** An OpenAI submission that may have been charged but reported no usage. */
export const OPENAI_UNCERTAIN_COST: PricedCost = { usd: 0.05, basis: "estimate" };

/** Pricing cache rows, read at most once a minute per process rather than once per submission. */
const CACHE_READ_MS = 60_000;
let cacheRows: { at: number; rows: Map<string, { unitPrice: number; unit: string; fetchedAt: Date }> } | null = null;

async function pricingCache(): Promise<Map<string, { unitPrice: number; unit: string; fetchedAt: Date }>> {
  if (cacheRows && Date.now() - cacheRows.at < CACHE_READ_MS) return cacheRows.rows;
  const rows = await db.select().from(falPricingCacheTable);
  cacheRows = { at: Date.now(), rows: new Map(rows.map((r) => [r.endpointId, { unitPrice: Number(r.unitPrice), unit: r.unit, fetchedAt: r.fetchedAt }])) };
  return cacheRows.rows;
}

/** The engine catalogue's expectation per endpoint, built once: the catalogue is code. */
let figures: { catalogue: Map<string, number | null>; nsfwEndpoint: string; classifierUsd: number; unpricedUsd: number } | null = null;

async function falFigures(): Promise<NonNullable<typeof figures>> {
  if (figures) return figures;
  const [{ codeEngineDefinitions }, { DEFAULT_NSFW_ENDPOINT }, { CLASSIFIER_CALL_USD }, { expectedCallUsd, UNPRICED_CALL_BOUND_USD }] = await Promise.all([
    import("../engineInterpreter"),
    import("../moderation/nsfwClassifier"),
    import("../memberPictures/outputCheck"),
    import("../memberPictures/spend"),
  ]);
  figures = {
    catalogue: new Map(codeEngineDefinitions().map((d) => [d.endpointId, expectedCallUsd(d as Parameters<typeof expectedCallUsd>[0])])),
    nsfwEndpoint: DEFAULT_NSFW_ENDPOINT,
    classifierUsd: CLASSIFIER_CALL_USD,
    unpricedUsd: UNPRICED_CALL_BOUND_USD,
  };
  return figures;
}

/** One fal submission's recorded cost. Never throws. */
export async function falSubmissionCost(endpoint: string, input: unknown): Promise<PricedCost> {
  try {
    const cached = (await pricingCache()).get(endpoint);
    if (cached && Date.now() - cached.fetchedAt.getTime() <= CACHED_PRICE_FRESH_MS) {
      const usd = falCallPrice({ prices: [{ endpoint_id: endpoint, unit_price: cached.unitPrice, unit: cached.unit }] }, endpoint, input);
      if (usd != null) return { usd, basis: "rate" };
    }
  } catch {
    // No readable cache: fall through to the estimate.
  }
  try {
    const f = await falFigures();
    if (endpoint === f.nsfwEndpoint) return { usd: f.classifierUsd, basis: "estimate" };
    return { usd: f.catalogue.get(endpoint) ?? f.unpricedUsd, basis: "estimate" };
  } catch {
    // The figures could not be loaded: the member gate's own bound.
    return { usd: UNPRICED_FAL_CALL_USD, basis: "estimate" };
  }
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
  return OPENAI_UNCERTAIN_COST;
}

/** Test-only: forget the cached pricing rows. */
export function __resetPricingCacheForTests(): void {
  cacheRows = null;
}
