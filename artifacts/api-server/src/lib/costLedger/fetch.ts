/**
 * @purpose The one place a paid AI submission leaves the server: a fetch wrapper that records every transmission to fal or OpenAI, retries included
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 1 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *The unit is one provider submission*; Issue #1435). Each new submission is
 * admitted and accounted for once, including retries; collecting the result
 * of a request already submitted creates no new spend.
 *
 * Both SDKs take a custom fetch (openai 6.33 `fetch` / `withOptions`, fal
 * 1.9.5 `config({ fetch })`, which `request.js` uses for every request), and
 * the two queue transports post through it too. So the SDKs' own retries pass
 * through here and are each recorded, without changing how often they retry
 * (Astra C2: "Existing retry counts are preserved"). The pause (increment 4,
 * `pause.ts`) refuses here, before anything is sent, so no submission and no
 * retry starts while AI is paused. A refused render's request row is marked
 * REFUSED first, so the receipt repair records nothing for it.
 *
 * What counts as a submission:
 *  - OpenAI: a POST to `/chat/completions`, `/responses` or `/embeddings`.
 *  - fal: a POST to `queue.fal.run/<endpoint>` that is not a `/requests/…`
 *    call (status, result and cancel are reads or free), or to
 *    `fal.run/<endpoint>`.
 * Everything else (pricing, history, billing, storage) passes untouched.
 */
import type { AiCostBasis, AiCostOutcome, AiCostProvider } from "@workspace/db/schema";
import { currentCostContext } from "./context";
import { markRequestRefused, recordSubmission, track } from "./record";
import { assertAiAllowed } from "./accountStop";
import { logger } from "../logger";

export interface PricedCost {
  usd: number;
  basis: AiCostBasis;
}

/** An OpenAI refusal with a status: OpenAI bills none. */
export const OPENAI_FAILED_COST: PricedCost = { usd: 0, basis: "estimate" };
/** An OpenAI submission that may have been charged but reported no usage. */
export const OPENAI_UNCERTAIN_COST: PricedCost = { usd: 0.05, basis: "estimate" };
/** A fal submission when no pricer is registered: the member gate's unpriced bound. */
const FAL_UNPRICED_COST: PricedCost = { usd: 0.25, basis: "estimate" };

/** How a submission's cost is worked out: `pricing.ts`, registered when it loads (see its header). */
export interface CostPricer {
  fal(endpoint: string, input: unknown): Promise<PricedCost>;
  openAiAnswer(path: "chat" | "responses" | "embeddings", model: string, answer: unknown, usedTools: boolean): PricedCost;
}

let pricer: CostPricer | null = null;

/** Register the pricer. Until one is, a submission is still recorded, at the estimates above. */
export function setCostPricer(p: CostPricer): void {
  pricer = p;
}

type Fetch = typeof globalThis.fetch;

export interface PaidRequest {
  provider: AiCostProvider;
  /** The fal endpoint, or the OpenAI model. */
  endpoint: string;
  openAiPath?: "chat" | "responses" | "embeddings";
  /** The request body, parsed. */
  body: Record<string, unknown> | null;
  /** The request asked for tools (web search is paid per call beyond its tokens). */
  usedTools: boolean;
}

function urlOf(input: Parameters<Fetch>[0]): URL | null {
  try {
    if (typeof input === "string") return new URL(input);
    if (input instanceof URL) return input;
    return new URL((input as Request).url);
  } catch {
    return null;
  }
}

function parseBody(body: unknown): Record<string, unknown> | null {
  if (typeof body !== "string") return null;
  try {
    const v = JSON.parse(body) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

let configuredHost: { from: string | undefined; host: string | null } | null = null;

/** Whether `host` is the configured OpenAI base URL's (resolved once per configured value). */
function isConfiguredOpenAiHost(host: string): boolean {
  const base = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!configuredHost || configuredHost.from !== base) {
    let h: string | null = null;
    try {
      h = base ? new URL(base).hostname : null;
    } catch {
      h = null;
    }
    configuredHost = { from: base, host: h };
  }
  return configuredHost.host === host;
}

/** A paid request from its parts. */
export function paidRequest(provider: AiCostProvider, endpoint: string, body: Record<string, unknown> | null, openAiPath?: PaidRequest["openAiPath"]): PaidRequest {
  return { provider, endpoint, openAiPath, body, usedTools: Array.isArray(body?.tools) && (body.tools as unknown[]).length > 0 };
}

/** Whether this request is a paid submission, and what it is. Exported for tests and the seam check. */
export function classifyPaidRequest(input: Parameters<Fetch>[0], init?: RequestInit): PaidRequest | null {
  const method = (init?.method ?? (typeof input === "object" && !(input instanceof URL) ? (input as Request).method : "GET")).toUpperCase();
  if (method !== "POST") return null;
  const url = urlOf(input);
  if (!url) return null;
  const host = url.hostname;
  const path = url.pathname.replace(/^\/+|\/+$/g, "");
  if (host === "queue.fal.run" || host === "fal.run") {
    if (!path || /(^|\/)requests(\/|$)/.test(path)) return null;
    return paidRequest("fal", path, parseBody(init?.body));
  }
  const openAiPath = /(^|\/)chat\/completions$/.test(path) ? "chat" : /(^|\/)responses$/.test(path) ? "responses" : /(^|\/)embeddings$/.test(path) ? "embeddings" : null;
  if (openAiPath && (host === "api.openai.com" || host.endsWith(".openai.com") || isConfiguredOpenAiHost(host))) {
    const body = parseBody(init?.body);
    return paidRequest("openai", typeof body?.model === "string" ? body.model : "unknown", body, openAiPath);
  }
  return null;
}

/**
 * What one submission is recorded as costing. The one pricing rule, shared
 * by the live seam and the recorded double so the two cannot drift: fal is
 * priced at its rate or estimate whatever happened (it may have run the model
 * before failing); OpenAI bills nothing for a refusal with a status, the
 * unpriced bound when we cannot tell or cannot read its answer, and the
 * reported usage for an answer.
 */
async function priceOutcome(req: PaidRequest, outcome: AiCostOutcome, answer: unknown, unreadable: boolean): Promise<PricedCost> {
  if (req.provider === "fal") return pricer ? pricer.fal(req.endpoint, req.body) : FAL_UNPRICED_COST;
  if (outcome === "failed") return OPENAI_FAILED_COST;
  if (outcome === "uncertain" || unreadable || !pricer) return OPENAI_UNCERTAIN_COST;
  return pricer.openAiAnswer(req.openAiPath!, req.endpoint, answer, req.usedTools);
}

/** fal's queue id from its answer (or the double's `requestId`); OpenAI's are not kept: nothing matches them. */
function falRequestId(answer: unknown): string | null {
  const a = answer as { request_id?: unknown; requestId?: unknown } | null;
  const id = a?.request_id ?? a?.requestId;
  return typeof id === "string" && id ? id : null;
}

/**
 * Price and record one submission, detached: never throws, never waits. `at`
 * is the instant the submission was SENT, which is the instant both bills date
 * a request by: fal's billing events carry the request's timestamp, and
 * OpenAI's Costs API buckets by UTC day of usage. So a call in flight at
 * midnight UTC lands on the day it was sent, the day its bill names (launch
 * Phase 11, increment 2; PR #1436 finding 4765156091).
 */
function recordLater(req: PaidRequest, outcome: AiCostOutcome, readAnswer: () => unknown, at: Date): void {
  const ctx = currentCostContext();
  track((async () => {
    let answer: unknown = null;
    let unreadable = false;
    try {
      answer = await readAnswer();
    } catch {
      unreadable = true;
    }
    const cost = await priceOutcome(req, outcome, answer, unreadable);
    const providerRequestId = req.provider === "fal" ? falRequestId(answer) : null;
    recordSubmission({ provider: req.provider, endpoint: req.endpoint, outcome, usd: cost.usd, basis: cost.basis, providerRequestId, at }, ctx);
  })());
}

/**
 * Wrap `base` so every paid submission through it is recorded. The record is
 * made after the provider answers (or fails), detached, and dated when the
 * submission was sent; the caller's response is untouched (the recorder reads
 * a clone).
 */
export function ledgerFetch(base: Fetch = globalThis.fetch.bind(globalThis)): Fetch {
  const wrapped = async (input: Parameters<Fetch>[0], init?: RequestInit): Promise<Response> => {
    const paid = classifyPaidRequest(input, init);
    if (!paid) return base(input, init);
    await refuseIfPaused();
    const sentAt = new Date();
    let res: Response;
    try {
      res = await base(input, init);
    } catch (err) {
      recordLater(paid, "uncertain", () => null, sentAt); // sent or not, we cannot tell
      throw err;
    }
    if (!res.ok) {
      recordLater(paid, "failed", () => null, sentAt);
      return res;
    }
    const copy = res.clone();
    recordLater(paid, "answered", () => copy.json(), sentAt);
    return res;
  };
  return wrapped as Fetch;
}

/**
 * Refuse a new paid submission while AI is paused (plan, *The pause*), or while
 * the account it is for is stopped for the day (Issue #2071). A
 * render's request row, written before it is sent, is marked refused before
 * the refusal is thrown; a mark that cannot be written leaves the row for the
 * repair to record as uncertain, which errs towards the tripwire.
 */
export async function refuseIfPaused(): Promise<void> {
  try {
    await assertAiAllowed();
  } catch (err) {
    const requestId = currentCostContext().generationRequestId;
    if (requestId != null) {
      await markRequestRefused(requestId).catch((markErr: unknown) => {
        logger.warn({ err: markErr, generationRequestId: requestId }, "[costLedger] a refused request could not be marked refused");
      });
    }
    throw err;
  }
}

let shared: Fetch | null = null;

/**
 * The one ledgered fetch every provider client and transport posts through,
 * made on first use: this module sits in an import cycle with the fal client,
 * so nothing here may be built at load time.
 */
export const ledgeredFetch = ((input: Parameters<Fetch>[0], init?: RequestInit) => (shared ??= ledgerFetch())(input, init)) as Fetch;

/**
 * The recorded AI double's stand-in for a transmission: it never reaches
 * fetch, so it records here, by the same rule, so acceptance journeys exercise
 * the record exactly as production does.
 */
export function recordDoubleSubmission(req: PaidRequest, outcome: "answered" | "failed", response?: unknown): void {
  recordLater(req, outcome, () => response ?? null, new Date());
}
