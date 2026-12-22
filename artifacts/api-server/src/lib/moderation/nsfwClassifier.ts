/**
 * Layer 3 — pixel-level NSFW classifier on every generated/composited image.
 *
 * Calls the fal.ai endpoint named in `admin_config.nsfw_classifier_endpoint`
 * (default `fal-ai/imageutils/nsfw`). Stored as a string so we can swap to
 * `x-ailab/nsfw` or any future model with a single config row update.
 *
 * Decision matrix is owned by the caller:
 *   - score < threshold                                 → accept
 *   - score >= threshold && !nsfwModeEnabled            → reject + quarantine
 *   - score >= threshold &&  nsfwModeEnabled            → accept and tag is_nsfw
 *
 * Every caller passes nsfwModeEnabled: false while the NSFW opt-in is withdrawn
 * (launch Phase 5, S13); the accept-and-tag branch is kept for when adult
 * content ships behind adult verification.
 *
 * On classifier error the call site checks `isNsfwClassifierFailOpen()`:
 *   - false (default) → 503 fail-closed
 *   - true            → log warn + allow through (upload proceeds without NSFW tag)
 *
 * Set `admin_config` key `nsfw_classifier_fail_open = "true"` to enable.
 *
 * @purpose fal.ai NSFW classifier client: scores an image URL against the admin_config endpoint and threshold, and classifyAndDecide returns accept (tagged NSFW when the user's NSFW mode is on), reject or error for the caller to act on.
 * @subsystem legal-safety
 */

// Through the shared facade, so the AI double and the recorder reach this call too.
import { fal } from "../falClient";
import { logger } from "../logger";
import { aiPauseReasonOf, type AiRefusalReason } from "../costLedger/pause";
import { aiRefusal } from "../costLedger/accountStop";
import { CODE_SETTINGS } from "../codeSettings";

export const DEFAULT_NSFW_ENDPOINT = "fal-ai/imageutils/nsfw";
export const DEFAULT_NSFW_THRESHOLD = CODE_SETTINGS.nsfwClassifierThreshold;

/**
 * How long fal keeps the member's photo it is given to classify (launch
 * Phase 14, increment 6b: vendor expiry). The classifier reads it within
 * seconds of the upload; an hour covers the SDK's own retries. fal's
 * documentation: uploaded files are "subject to the same retention controls"
 * as generated media, set per upload by `X-Fal-Object-Lifecycle-Preference`,
 * which the client sends from this `lifecycle` option.
 */
export const CLASSIFIER_UPLOAD_LIFECYCLE = { expiresIn: "1h" } as const;

/**
 * Keeps the classification request (the photo's address and the score) out
 * of fal's request history, which otherwise holds inputs and outputs "for
 * 90 days by default". Nothing reads this request back from fal.
 */
export const NO_REQUEST_HISTORY_HEADERS = { "X-Fal-Store-IO": "0" } as const;

/**
 * Uploads a member's photo to fal storage for the classifier, set to expire
 * after `CLASSIFIER_UPLOAD_LIFECYCLE`. Returns the URL fal serves it from.
 */
export async function uploadForClassifier(
  blob: Blob,
  upload: (file: Blob, opts: { lifecycle: typeof CLASSIFIER_UPLOAD_LIFECYCLE }) => Promise<string> = classifierUploadForTest ?? ((file, opts) => fal.storage.upload(file, opts)),
): Promise<string> {
  return upload(blob, { lifecycle: CLASSIFIER_UPLOAD_LIFECYCLE });
}

let classifierUploadForTest: ((file: Blob, opts: { lifecycle: typeof CLASSIFIER_UPLOAD_LIFECYCLE }) => Promise<string>) | null = null;
/** Test hook: stand in for the copy to fal storage the upload route makes before classifying. */
export function __setClassifierUploadForTest(fn: typeof classifierUploadForTest): void { classifierUploadForTest = fn; }

export interface NsfwClassifierResult {
  score: number;
  model: string;
  raw: unknown;
}

export interface NsfwClassifierOverrides {
  /** Test hook: stub the fal client. */
  falImpl?: { subscribe: (model: string, opts: { input: Record<string, unknown>; logs?: boolean; headers?: Record<string, string> }) => Promise<unknown> };
  endpoint?: string;
  timeoutMs?: number;
}

/** Extracts the score field from the various shapes fal.ai NSFW endpoints can return. */
export function extractNsfwScore(raw: unknown): number | null {
  if (raw == null || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const data = (r["data"] as Record<string, unknown> | undefined) ?? r;
  const candidates: unknown[] = [
    data["nsfw_score"],
    data["score"],
    data["nsfw_probability"],
    data["nsfw"],
  ];
  for (const c of candidates) {
    if (typeof c === "number" && Number.isFinite(c)) return c;
    if (typeof c === "boolean") return c ? 1 : 0;
  }
  return null;
}

/**
 * Run the configured fal.ai NSFW classifier against a publicly reachable
 * image URL (typically the fal storage URL we just uploaded to, or a signed
 * download URL from our object storage).
 */
export async function classifyNsfwByUrl(
  imageUrl: string,
  overrides: NsfwClassifierOverrides = {},
): Promise<NsfwClassifierResult> {
  // The endpoint is set in code (decisions.md 2026-11-14); the retired
  // `nsfw_classifier_endpoint` row is not read.
  const endpoint = overrides.endpoint ?? DEFAULT_NSFW_ENDPOINT;
  const timeoutMs = overrides.timeoutMs ?? CODE_SETTINGS.nsfwClassifierTimeoutMs;
  const fallback: typeof fal = fal;
  const client = overrides.falImpl ?? fallback;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    // fal.subscribe doesn't expose abort directly; we wrap in Promise.race
    // so callers honour the configured timeout regardless of SDK behaviour.
    const raw = await Promise.race([
      client.subscribe(endpoint, { input: { image_url: imageUrl }, logs: false, headers: { ...NO_REQUEST_HISTORY_HEADERS } }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`NSFW classifier timed out after ${timeoutMs}ms`)), timeoutMs),
      ),
    ]);
    const score = extractNsfwScore(raw) ?? 0;
    return { score, model: endpoint, raw };
  } finally {
    clearTimeout(timer);
    if (!ac.signal.aborted) ac.abort();
  }
}

/**
 * When true, classifier timeouts / errors let the upload through instead of
 * returning 503. Mirrors the `isArachnidFailOpen()` pattern in arachnid.ts.
 * Controlled via `admin_config` key `nsfw_classifier_fail_open`.
 */
let _failOpenForTest: boolean | null = null;

/** Test seam: force fail-open on or off; null restores the value in code. */
export function __setNsfwFailOpenForTest(value: boolean | null): void {
  _failOpenForTest = value;
}

export async function isNsfwClassifierFailOpen(): Promise<boolean> {
  return _failOpenForTest ?? CODE_SETTINGS.nsfwClassifierFailOpen;
}

export async function getNsfwThreshold(): Promise<number> {
  return CODE_SETTINGS.nsfwClassifierThreshold;
}

export type NsfwDecision =
  | { outcome: "accept"; score: number; model: string; raw: unknown; isNsfwTag: boolean }
  | { outcome: "reject"; score: number; model: string; raw: unknown }
  | { outcome: "error"; message: string }
  /**
   * Paid AI work is paused, for the site or for this account: the check could not
   * run. Never an "error": fail-open may let an error through, and a pause
   * must never let anything through unchecked. Every caller refuses its subject.
   */
  | { outcome: "paused"; reason: AiRefusalReason };

/**
 * Run classifier and apply the decision matrix. Callers pass
 * `nsfwModeEnabled: false` until adult content ships (S13).
 */
export async function classifyAndDecide(
  imageUrl: string,
  opts: { nsfwModeEnabled: boolean; overrides?: NsfwClassifierOverrides },
): Promise<NsfwDecision> {
  let result: NsfwClassifierResult;
  try {
    result = await classifyNsfwByUrl(imageUrl, opts.overrides ?? {});
  } catch (err) {
    // Asked again before an error is declared (PR #1486 round 2): the
    // classifier's timeout races the whole submission, the seam's pause read
    // included, so a slow read can lose to the timer. An error is what
    // fail-open lets through; a pause — or a state this server cannot
    // confirm — never is. Not bounded by a deadline: a slow read only delays.
    const reason = aiPauseReasonOf(err) ?? (await aiRefusal());
    if (reason) return { outcome: "paused", reason };
    const message = err instanceof Error ? err.message : String(err);
    return { outcome: "error", message };
  }
  const threshold = opts.overrides?.endpoint ? DEFAULT_NSFW_THRESHOLD : await getNsfwThreshold();
  if (result.score >= threshold) {
    if (opts.nsfwModeEnabled) {
      return { outcome: "accept", score: result.score, model: result.model, raw: result.raw, isNsfwTag: true };
    }
    return { outcome: "reject", score: result.score, model: result.model, raw: result.raw };
  }
  return { outcome: "accept", score: result.score, model: result.model, raw: result.raw, isNsfwTag: false };
}
