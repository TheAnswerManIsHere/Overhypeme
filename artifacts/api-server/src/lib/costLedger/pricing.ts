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
 *
 * The seam (`fetch.ts`) does not import this module: every provider client
 * imports the seam, and this module imports the fal client and the engine
 * catalogue, so an import either way would close a cycle. Instead this module
 * registers itself with the seam when it loads, and the server loads it at
 * start (`app.ts`).
 */
import { db } from "@workspace/db";
import { falPricingCacheTable } from "@workspace/db/schema";
import { OPENAI_PRICES, WEB_SEARCH_ALLOWANCE_USD } from "../aiDouble/recorder";
import { CACHED_PRICE_FRESH_MS, falCallPrice } from "../falClient";
import { codeEngineDefinitions } from "../engineInterpreter";
import { DEFAULT_NSFW_ENDPOINT } from "../moderation/nsfwClassifier";
import { CLASSIFIER_CALL_USD } from "../memberPictures/outputCheck";
import { expectedCallUsd, UNPRICED_CALL_BOUND_USD } from "../memberPictures/spend";
import { OPENAI_UNCERTAIN_COST, setCostPricer, type PricedCost } from "./fetch";
import { currentCostContext } from "./context";
import { rateUnits } from "../enlargements/recipe";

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
let catalogue: Map<string, number | null> | null = null;

function catalogueUsd(endpoint: string): number | null {
  catalogue ??= new Map(codeEngineDefinitions().map((d) => [d.endpointId, expectedCallUsd(d as Parameters<typeof expectedCallUsd>[0])]));
  return catalogue.get(endpoint) ?? null;
}

/** One fal submission's recorded cost. Never throws. */
export async function falSubmissionCost(endpoint: string, input: unknown): Promise<PricedCost> {
  const ctx = currentCostContext();
  // A request that names no size but whose caller knows its output (an upscale, M8) is priced at that
  // size, never at fal's text-to-image default (`falCallPrice`'s landscape_4_3).
  const sized = ctx.outputSize && (input as { image_size?: unknown } | null)?.image_size === undefined
    ? { ...(input as Record<string, unknown> | null ?? {}), image_size: ctx.outputSize }
    : input;
  try {
    const cached = (await pricingCache()).get(endpoint);
    if (cached && Date.now() - cached.fetchedAt.getTime() <= CACHED_PRICE_FRESH_MS) {
      const usd = falCallPrice({ prices: [{ endpoint_id: endpoint, unit_price: cached.unitPrice, unit: cached.unit }] }, endpoint, sized);
      // A per-picture rate is billed by the units the output costs (a large Bria upscale, D3).
      if (usd != null) return { usd: usd * rateUnits(endpoint, cached.unit, ctx.outputSize), basis: "rate" };
    }
  } catch {
    // No readable cache: fall through to the estimate.
  }
  if (endpoint === DEFAULT_NSFW_ENDPOINT) return { usd: CLASSIFIER_CALL_USD, basis: "estimate" };
  if (ctx.estimateUsd != null && ctx.estimateUsd > 0) return { usd: ctx.estimateUsd, basis: "estimate" };
  try {
    const usd = catalogueUsd(endpoint);
    if (usd != null) return { usd, basis: "estimate" };
  } catch {
    // The catalogue could not be read: the bound below.
  }
  return { usd: UNPRICED_CALL_BOUND_USD, basis: "estimate" };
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

setCostPricer({ fal: falSubmissionCost, openAiAnswer: openAiAnswerCost });
