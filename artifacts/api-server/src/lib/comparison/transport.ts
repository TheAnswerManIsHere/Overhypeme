/**
 * The engine comparison's fal transport (launch Phase 8, increment 2b; plan
 * `docs/plans/PLAN_PHASE8_ENGINE_EVALUATION.md`, *Settled Decisions*, "Spend
 * is bounded before dispatch, by reservation").
 *
 * One permitted attempt is one priced call, so a comparison cell submits
 * exactly once. The installed `@fal-ai/client` retries queue submission
 * regardless of its configuration (the plan cites `src/queue.js:34` and
 * `src/request.js:59` in 1.9.5), so submission is a single POST of our own to
 * fal's queue; status and result keep the SDK's calls, which are reads and
 * cost nothing to repeat.
 */

import { falQueueSubmitHeaders } from "../falRetention";
import { fal, getFalApiKey } from "../falClient";
import { ledgeredFetch } from "../costLedger/fetch";



export interface ComparisonFal {
  /** Submit once; resolves to fal's request id. Never retried. */
  submit(endpointId: string, input: Record<string, unknown>): Promise<string>;
  /** fal's queue status for a submitted request. */
  status(endpointId: string, requestId: string): Promise<string>;
  /** The completed request's output. */
  result(endpointId: string, requestId: string): Promise<unknown>;
}

const FAL_QUEUE_BASE = "https://queue.fal.run";

/** Why the live transport would refuse a submission before sending anything, or null. */
function liveRefusal(): string | null {
  if (process.env["CI"]) return "paid comparison calls never run in CI";
  if (!getFalApiKey()) return "FAL_AI_API_KEY (or FAL_KEY) is not set, so no comparison call can be submitted";
  return null;
}

const liveFal: ComparisonFal = {
  async submit(endpointId, input) {
    // The one place a comparison can spend: refused here whatever called it.
    const refused = liveRefusal();
    if (refused) throw new Error(refused);
    const key = getFalApiKey()!;
    const res = await ledgeredFetch(`${FAL_QUEUE_BASE}/${endpointId}`, {
      method: "POST",
      headers: falQueueSubmitHeaders(key),
      body: JSON.stringify(input),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`fal submit to ${endpointId} returned ${res.status}: ${text.slice(0, 300)}`);
    const body = JSON.parse(text) as { request_id?: unknown };
    if (typeof body.request_id !== "string" || !body.request_id) throw new Error(`fal submit to ${endpointId} returned no request_id`);
    return body.request_id;
  },
  async status(endpointId, requestId) {
    const s = (await fal.queue.status(endpointId, { requestId, logs: false })) as { status?: unknown };
    return typeof s.status === "string" ? s.status : "UNKNOWN";
  },
  async result(endpointId, requestId) {
    const r = (await fal.queue.result(endpointId, { requestId })) as { data?: unknown };
    return r.data ?? r;
  },
};

let override: ComparisonFal | null = null;

/** Test seam: replace the transport so no test reaches fal. */
export function __setComparisonFalForTest(impl: ComparisonFal | null): void {
  override = impl;
}

export function comparisonFal(): ComparisonFal {
  return override ?? liveFal;
}

/**
 * Why a submission would be refused before anything is sent (CI, no fal key),
 * or null: asked before a cell writes its request row, so a refusal leaves no
 * row for the cost record's receipt repair to read as a possible submission
 * (launch Phase 11; PR #1436 round 2, finding 4765156101). A test transport
 * refuses nothing here.
 */
export function comparisonSubmitRefusal(): string | null {
  return override ? null : liveRefusal();
}

/** fal's queue statuses that mean "not finished yet". */
const PENDING = new Set(["IN_QUEUE", "IN_PROGRESS"]);

interface PollOptions {
  intervalMs: number;
  timeoutMs: number;
  sleep?: (ms: number) => Promise<void>;
}

const sleepFor = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Poll a submitted request to completion and return its output. A status
 * that is neither pending nor COMPLETED, or the timeout, throws: the caller
 * treats the call as made and billed until shown otherwise.
 */
export async function awaitResult(endpointId: string, requestId: string, opts: PollOptions): Promise<unknown> {
  const transport = comparisonFal();
  const sleep = opts.sleep ?? sleepFor;
  const deadline = Date.now() + opts.timeoutMs;
  for (;;) {
    const status = await transport.status(endpointId, requestId);
    if (status === "COMPLETED") return transport.result(endpointId, requestId);
    if (!PENDING.has(status)) throw new Error(`fal request ${requestId} on ${endpointId} ended ${status}`);
    if (Date.now() >= deadline) throw new Error(`fal request ${requestId} on ${endpointId} did not complete within ${opts.timeoutMs} ms`);
    await sleep(opts.intervalMs);
  }
}
