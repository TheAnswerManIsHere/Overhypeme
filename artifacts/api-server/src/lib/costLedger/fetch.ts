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
 * (Astra C2: "Existing retry counts are preserved"). A later pause (increment
 * 4) refuses here, before anything is sent, so no retry starts after it.
 *
 * What counts as a submission:
 *  - OpenAI: a POST to `/chat/completions`, `/responses` or `/embeddings`.
 *  - fal: a POST to `queue.fal.run/<endpoint>` that is not a `/requests/…`
 *    call (status, result and cancel are reads or free), or to
 *    `fal.run/<endpoint>`.
 * Everything else (pricing, history, billing, storage) passes untouched.
 */
import type { AiCostProvider } from "@workspace/db/schema";
import { currentCostContext } from "./context";
import { falSubmissionCost, openAiAnswerCost, openAiUncertainCost, type PricedCost } from "./pricing";
import { recordSubmission, track } from "./record";

type Fetch = typeof globalThis.fetch;

export interface PaidRequest {
  provider: AiCostProvider;
  /** The fal endpoint, or the OpenAI model. */
  endpoint: string;
  openAiPath?: "chat" | "responses" | "embeddings";
  /** The request body, parsed. */
  body: Record<string, unknown> | null;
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
    return { provider: "fal", endpoint: path, body: parseBody(init?.body) };
  }
  const openAiPath = /(^|\/)chat\/completions$/.test(path) ? "chat" : /(^|\/)responses$/.test(path) ? "responses" : /(^|\/)embeddings$/.test(path) ? "embeddings" : null;
  if (openAiPath && (host === "api.openai.com" || host.endsWith(".openai.com") || isConfiguredOpenAiHost(host))) {
    const body = parseBody(init?.body);
    const model = typeof body?.model === "string" ? body.model : "unknown";
    return { provider: "openai", endpoint: model, openAiPath, body };
  }
  return null;
}

function isConfiguredOpenAiHost(host: string): boolean {
  const base = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!base) return false;
  try {
    return new URL(base).hostname === host;
  } catch {
    return false;
  }
}

/** The answer's own request id: fal's queue id, read from the body. OpenAI's are not kept (nothing matches them). */
async function falRequestId(res: Response): Promise<string | null> {
  try {
    const v = (await res.json()) as { request_id?: unknown } | null;
    return typeof v?.request_id === "string" && v.request_id ? v.request_id : null;
  } catch {
    return null;
  }
}

async function answeredCost(req: PaidRequest, res: Response): Promise<{ cost: PricedCost; requestId: string | null }> {
  if (req.provider === "fal") {
    const [cost, requestId] = await Promise.all([falSubmissionCost(req.endpoint, req.body), falRequestId(res)]);
    return { cost, requestId };
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // An unreadable answer: still answered, priced as uncertain.
    return { cost: openAiUncertainCost(), requestId: null };
  }
  const tools = Array.isArray(req.body?.tools) && (req.body!.tools as unknown[]).length > 0;
  return { cost: openAiAnswerCost(req.openAiPath!, req.endpoint, body, tools), requestId: null };
}

/**
 * Wrap `base` so every paid submission through it is recorded. The record is
 * made after the provider answers (or fails), detached; the caller's response
 * is untouched (the recorder reads a clone).
 */
export function ledgerFetch(base: Fetch = globalThis.fetch.bind(globalThis)): Fetch {
  const wrapped = async (input: Parameters<Fetch>[0], init?: RequestInit): Promise<Response> => {
    const paid = classifyPaidRequest(input, init);
    if (!paid) return base(input, init);
    const ctx = currentCostContext();
    const at = new Date();
    let res: Response;
    try {
      res = await base(input, init);
    } catch (err) {
      // Sent or not, we cannot tell: uncertain, at the estimate.
      track((async () => {
        const cost = paid.provider === "fal" ? await falSubmissionCost(paid.endpoint, paid.body) : openAiUncertainCost();
        recordSubmission({ provider: paid.provider, endpoint: paid.endpoint, outcome: "uncertain", usd: cost.usd, basis: cost.basis, at }, ctx);
      })());
      throw err;
    }
    if (!res.ok) {
      // A refusal with a status: OpenAI does not bill one; fal may have run
      // the model first, so it is kept at the estimate for the bill to settle.
      track((async () => {
        const cost = paid.provider === "fal" ? await falSubmissionCost(paid.endpoint, paid.body) : { usd: 0, basis: "estimate" as const };
        recordSubmission({ provider: paid.provider, endpoint: paid.endpoint, outcome: "failed", usd: cost.usd, basis: cost.basis, at }, ctx);
      })());
      return res;
    }
    const copy = res.clone();
    track((async () => {
      const { cost, requestId } = await answeredCost(paid, copy);
      recordSubmission({ provider: paid.provider, endpoint: paid.endpoint, outcome: "answered", usd: cost.usd, basis: cost.basis, providerRequestId: requestId, at }, ctx);
    })());
    return res;
  };
  return wrapped as Fetch;
}

/**
 * The recorded AI double's stand-in for a transmission: it never reaches
 * fetch, so it records here, the same way, so acceptance journeys exercise the
 * record exactly as production does. Never throws, never waits.
 */
export function recordDoubleSubmission(
  req: PaidRequest,
  outcome: "answered" | "failed",
  response?: unknown,
): void {
  const ctx = currentCostContext();
  const at = new Date();
  track((async () => {
    let cost: PricedCost;
    if (req.provider === "fal") cost = await falSubmissionCost(req.endpoint, req.body);
    else if (outcome === "failed") cost = { usd: 0, basis: "estimate" };
    else cost = openAiAnswerCost(req.openAiPath!, req.endpoint, response, Array.isArray(req.body?.tools) && (req.body!.tools as unknown[]).length > 0);
    const requestId = req.provider === "fal" ? ((response as { requestId?: unknown } | undefined)?.requestId as string | undefined) ?? null : null;
    recordSubmission({ provider: req.provider, endpoint: req.endpoint, outcome, usd: cost.usd, basis: cost.basis, providerRequestId: typeof requestId === "string" ? requestId : null, at }, ctx);
  })());
}
