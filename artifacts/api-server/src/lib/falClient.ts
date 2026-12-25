/**
 * Single source of truth for fal.ai client configuration.
 *
 * Before this module existed, eight separate call sites (videoPipelineRunner,
 * falAutoSubtitle, legacyAiImagePipeline, userImageUpload, createOverhypeRecord,
 * the old engine bench, routes/videos.ts, falPricing.ts) each repeated the same
 * three-step dance:
 *
 *   1. read `process.env["FAL_AI_API_KEY"] ?? process.env["FAL_KEY"]`
 *   2. throw / warn when missing
 *   3. `fal.config({ credentials: apiKey })`
 *
 * Forgetting step 3 in a new route produced a misleading
 * `ApiError: Unauthorized ("Authorization header is required")` from fal's
 * SDK — which the frontend surfaced verbatim, leading users to think their
 * own auth had failed. Two call sites also read only FAL_AI_API_KEY (not
 * the FAL_KEY fallback), so half the codebase silently worked under one
 * env var name and half under the other.
 *
 * This module centralizes both concerns. Call `ensureFalConfigured()`
 * either once at server boot (preferred) or defensively at any call site
 * — it's idempotent, so cost is a single Map lookup after the first hit.
 * Re-export `fal` from here for convenience but the underlying SDK module
 * state is shared regardless of import path.
 */

import { fal as vendorFal } from "@fal-ai/client";
import { logger } from "./logger";
import { aiBackend, recorder } from "./aiClients";
import { falDouble, falPricingReplay, type FalLike } from "./aiDouble/doubles";
import { recordingFal, recordFalPricing } from "./aiDouble/recorder";
import { imageSizePresetPx } from "./aiDouble/falPresetSizes";
import { ledgeredFetch } from "./costLedger/fetch";

let configured = false;
let configuredKey: string | null = null;

/**
 * Reads the fal API key from env. Returns null when neither variable is
 * set; callers that need a hard fail should use `ensureFalConfigured()`
 * (which throws), not this. Exported separately so callsites can detect
 * "fal is not available in this environment" and skip cleanly (e.g. the
 * NSFW classifier short-circuit in overhypes.ts).
 */
export function getFalApiKey(): string | null {
  // Under the recorded double there is no key and none is needed. A non-secret
  // sentinel lets the gates in front of fal (the NSFW classifier on upload and
  // Overhype save) run against the double rather than silently skip.
  if (aiBackend() === "recorded-double") return FAL_DOUBLE_SENTINEL;
  const k = process.env["FAL_AI_API_KEY"] ?? process.env["FAL_KEY"];
  return k && k.trim() ? k : null;
}

/**
 * Configures the fal SDK from the env. Idempotent — safe to call from
 * anywhere, repeatedly. Throws when neither env var is set so callers get
 * an unambiguous failure mode instead of an opaque 401 from fal.ai.
 */
export function ensureFalConfigured(): void {
  if (aiBackend() === "recorded-double") return;
  const apiKey = getFalApiKey();
  if (!apiKey) {
    throw new Error(
      "FAL_AI_API_KEY (or FAL_KEY) environment variable is not set — fal.ai integration unavailable",
    );
  }
  if (configured && configuredKey === apiKey) return;
  // Every fal request goes through the cost ledger's fetch (launch Phase 11);
  // it records the paid submissions and passes everything else untouched.
  vendorFal.config({ credentials: apiKey, fetch: ledgeredFetch });
  configured = true;
  configuredKey = apiKey;
  if (!configured) {
    // First-time wire-up — log once so deploy logs make the credential
    // hookup visible without leaking the key itself.
    logger.info("[falClient] fal.ai client configured");
  }
}

/** Reset module state. Test-only — production never resets the client. */
export function __resetFalClientForTests(): void {
  configured = false;
  configuredKey = null;
}

/** What `getFalApiKey()` returns under `AI_BACKEND=recorded-double`. Not a credential. */
export const FAL_DOUBLE_SENTINEL = "recorded-double";

let recordingClient: FalLike | null = null;

/** The fal client this call should use, resolved per call (design D2). */
function backendFal(): FalLike {
  switch (aiBackend()) {
    case "recorded-double":
      return falDouble;
    case "recorder": {
      if (!recordingClient) {
        const { allowance, ctx } = recorder();
        recordingClient = recordingFal(vendorFal as unknown as FalLike, allowance, ctx, falCachedCallPrice);
      }
      return recordingClient;
    }
    default:
      return vendorFal as unknown as FalLike;
  }
}

const FAL_PRICING_API = "https://api.fal.ai/v1/models/pricing";

/**
 * The fal pricing API's answer for one endpoint, through the selected
 * backend: replayed from its recording under the double (never fetched),
 * fetched otherwise, and recorded as it is read under the recorder. Null
 * when it is unavailable; the caller parses the envelope.
 */
export async function fetchFalPricing(endpointId: string): Promise<unknown | null> {
  const backend = aiBackend();
  if (backend === "recorded-double") {
    try {
      return falPricingReplay(endpointId);
    } catch (err) {
      logger.warn({ endpointId, err: (err as Error).message }, "[falPricing] no recorded pricing under the AI double");
      return null;
    }
  }
  const apiKey = getFalApiKey();
  if (!apiKey) {
    logger.warn("[falPricing] No FAL API key found — skipping pricing fetch");
    return null;
  }
  const res = await fetch(`${FAL_PRICING_API}?endpoint_id=${encodeURIComponent(endpointId)}`, {
    headers: { Authorization: `Key ${apiKey}`, "Content-Type": "application/json" },
  });
  if (!res.ok) {
    logger.warn({ status: res.status, endpointId }, "[falPricing] Pricing API returned non-OK");
    return null;
  }
  const body = (await res.json()) as unknown;
  if (backend === "recorder") recordFalPricing(endpointId, body, recorder().ctx);
  return body;
}

/**
 * The recorder's price for one call of `endpoint`, from the pricing API.
 * Null when it cannot be bounded, and the recorder then refuses the call.
 */
export async function falUnitPrice(endpoint: string, input?: unknown): Promise<number | null> {
  return falCallPrice(await fetchFalPricing(endpoint), endpoint, input) ?? (await catalogueCallBound(endpoint));
}

/**
 * The worst case of one call, from the engine catalogue's own price model, for
 * an endpoint fal's pricing feed cannot price per call: a token-priced engine
 * such as GPT Image 2.6 reports no per-image or per-megapixel unit (the
 * compiler review, Phase 1, found the recorder refusing it). Null for an
 * endpoint the catalogue does not hold. Loaded lazily, so importing this
 * client stays light.
 */
export async function catalogueCallBound(endpoint: string): Promise<number | null> {
  const [{ codeEngineDefinitions }, { perCallBoundUsd }] = await Promise.all([import("./engineInterpreter"), import("./engines")]);
  const def = codeEngineDefinitions().find((d) => d.endpointId === endpoint && d.priceModel);
  return def?.priceModel ? perCallBoundUsd(def.priceModel) : null;
}

/**
 * The in-server recorder's price for one call. It reads the product's own
 * price cache first (the `fal_pricing_cache` table `falPricing.ts` fills),
 * which the product has usually just stored for this endpoint, and only
 * without a fresh row does it ask the pricing API. A second live read is what
 * fal rate-limits: on the 2026-10-16 capture run the recorder's own fetch for
 * `fal-ai/flux-pulid` got 429 seconds after the cache had stored that price,
 * and the render was refused. The database module loads lazily, so importing
 * this client still needs no database.
 */
export async function falCachedCallPrice(endpoint: string, input?: unknown): Promise<number | null> {
  try {
    const [{ db }, { falPricingCacheTable }, { eq }] = await Promise.all([import("@workspace/db"), import("@workspace/db/schema"), import("drizzle-orm")]);
    const [row] = await db.select().from(falPricingCacheTable).where(eq(falPricingCacheTable.endpointId, endpoint)).limit(1);
    if (row && Date.now() - row.fetchedAt.getTime() <= CACHED_PRICE_FRESH_MS) {
      return falCallPrice({ prices: [{ endpoint_id: endpoint, unit_price: Number(row.unitPrice), unit: row.unit }] }, endpoint, input)
        ?? (await catalogueCallBound(endpoint));
    }
  } catch {
    // No readable cache: price it live, as before.
  }
  // falUnitPrice falls back to the catalogue's bound for a token-priced engine.
  return falUnitPrice(endpoint, input);
}

/** The age past which `falPricing.ts` refreshes a cached price (its CACHE_STALE_MS). */
export const CACHED_PRICE_FRESH_MS = 60 * 60 * 1000;

/**
 * One call's price from a pricing answer. A per-image or per-request unit is
 * the price as it stands. A per-megapixel unit (`fal-ai/flux-pulid`) is
 * bounded from the request: the output size from `image_size` (a fal preset,
 * an explicit `{ width, height }`, or fal's `landscape_4_3` default when the
 * request names none), rounded UP to whole megapixels, times `num_images`.
 * A size or count the request states but this cannot read is null, so the
 * call is refused rather than under-reserved.
 */
export function falCallPrice(body: unknown, endpoint: string, input?: unknown): number | null {
  const prices = (body as { prices?: Array<{ endpoint_id: string; unit_price: number; unit?: string }> } | null)?.prices;
  const entry = prices?.find((p) => p.endpoint_id === endpoint);
  if (!entry || !Number.isFinite(Number(entry.unit_price))) return null;
  const unit = Number(entry.unit_price);
  if (/^(image|images|request|requests)$/i.test(entry.unit ?? "")) return unit;
  if (!/^(megapixel|megapixels)$/i.test(entry.unit ?? "")) return null;
  const req = (input ?? {}) as { image_size?: unknown; num_images?: unknown };
  const size =
    req.image_size === undefined
      ? imageSizePresetPx("landscape_4_3")
      : typeof req.image_size === "string"
        ? imageSizePresetPx(req.image_size)
        : explicitSize(req.image_size);
  if (!size) return null;
  const count = req.num_images === undefined ? 1 : req.num_images;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1) return null;
  return unit * Math.ceil((size.width * size.height) / 1_000_000) * count;
}

function explicitSize(v: unknown): { width: number; height: number } | null {
  const { width, height } = (v ?? {}) as { width?: unknown; height?: unknown };
  return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 ? { width, height } : null;
}

/**
 * The shared fal client. A forwarding facade: each supported method resolves
 * the backend when it is invoked, so the selection is made per call, not when
 * this module loads. Typed as the SDK client so callers are unchanged.
 */
export const fal = {
  subscribe: (endpoint: string, opts: Parameters<FalLike["subscribe"]>[1]) => backendFal().subscribe(endpoint, opts),
  storage: { upload: (file: Blob, opts?: unknown) => backendFal().storage.upload(file, opts) },
  queue: {
    submit: (endpoint: string, opts: Parameters<FalLike["queue"]["submit"]>[1]) => backendFal().queue.submit(endpoint, opts),
    status: (endpoint: string, opts: Parameters<FalLike["queue"]["status"]>[1]) => backendFal().queue.status(endpoint, opts),
    result: (endpoint: string, opts: Parameters<FalLike["queue"]["result"]>[1]) => backendFal().queue.result(endpoint, opts),
  },
  config: (opts: unknown) => backendFal().config(opts),
} as unknown as typeof vendorFal;

/**
 * fal's reason when a model refused a request under its content policy (a
 * 422 whose `detail` carries `type: "content_policy_violation"`), else null.
 *
 * Read structurally rather than with `instanceof`, so it holds for an error
 * the recorded double raises in the same shape (Issue #985).
 */
export function falContentRefusal(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const { status, body } = err as { status?: unknown; body?: unknown };
  if (status !== 422 || !body || typeof body !== "object") return null;
  const detail = (body as { detail?: unknown }).detail;
  if (!Array.isArray(detail)) return null;
  for (const d of detail) {
    if (d && typeof d === "object" && (d as { type?: unknown }).type === "content_policy_violation") {
      const msg = (d as { msg?: unknown }).msg;
      return typeof msg === "string" && msg.trim() ? msg.trim() : "content_policy_violation";
    }
  }
  return null;
}

/**
 * HTTP statuses with which fal rejects a request as it stands: malformed or
 * invalid input (400, 422), an endpoint or file that is not there (404, 410),
 * an input too large or of the wrong type (413, 415). The same request draws
 * the same answer on every retry. Absent on purpose: 401/402/403 (our key or
 * account, which an operator can fix while the render waits), 408 and 429
 * (timing), and every 5xx.
 */
const FAL_PERMANENT_REJECTION_STATUSES = new Set([400, 404, 410, 413, 415, 422]);

/**
 * fal's reason when it rejected a request for a cause a retry cannot change,
 * other than a content refusal (`falContentRefusal` owns that one), else
 * null. An expired reference-photo link lands here: fal cannot fetch it and
 * answers with a 4xx (Issue #1020). Call it only on an error that was fal's
 * answer to the request itself, never on a failed status read, whose 4xx
 * means our request is unknown or gone and a new submission can succeed.
 */
export function falPermanentRejection(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const { status, body } = err as { status?: unknown; body?: unknown };
  if (typeof status !== "number" || !FAL_PERMANENT_REJECTION_STATUSES.has(status)) return null;
  if (falContentRefusal(err)) return null;
  const detail = (body as { detail?: unknown } | null | undefined)?.detail;
  const reasons = (Array.isArray(detail) ? detail : [detail])
    .map((d) => (typeof d === "string" ? d : d && typeof d === "object" ? (d as { msg?: unknown }).msg : null))
    .filter((m): m is string => typeof m === "string" && m.trim() !== "")
    .map((m) => m.trim());
  return reasons.length ? `HTTP ${status}: ${reasons.join("; ")}` : `HTTP ${status}`;
}

/**
 * The attempt error recorded when a render's fal submission fails. A content
 * refusal names the engine and fal's reason instead of the bare HTTP status
 * ("Unprocessable Entity"), so a moderator can tell the model declined the
 * picture (Issue #985). Every form reads as a sentence a moderator can act on,
 * with fal's own detail in brackets for diagnosis (Issue #1020); the old
 * "fal submit failed: " prefix is gone, and nothing parses this text.
 */
export function falSubmitErrorMessage(err: unknown, engineLabel: string): string {
  const refusal = falContentRefusal(err);
  if (refusal) {
    return `${engineLabel} refused this picture under its content policy (${refusal})`;
  }
  return `the image service could not draw this picture (${err instanceof Error ? err.message : String(err)})`;
}

/**
 * Delete one file from fal's CDN (fal, *fal CDN — Deleting Files*: POST
 * rest.fal.ai/storage/files/delete; the key needs the `assets:write`
 * permission). A file already gone counts as deleted.
 */
export async function deleteFalFile(fileUrl: string): Promise<void> {
  const key = getFalApiKey();
  if (!key) throw new Error("no fal key to delete the file with");
  const res = await fetch("https://rest.fal.ai/storage/files/delete", {
    method: "POST",
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ file_url: fileUrl }),
  });
  if (!res.ok && res.status !== 404) throw new Error(`fal refused the delete: ${res.status}`);
}

/**
 * The first step of fal's two-step upload (`@fal-ai/client` 1.9.5,
 * storage.js: initiateUpload, then a PUT): fal names the file's address before
 * any byte is sent, so a caller can record it in between (vendorCleanup.ts).
 */
export async function initiateFalUpload(contentType: string, lifecycleSeconds: number): Promise<{ uploadUrl: string; fileUrl: string }> {
  const key = getFalApiKey();
  if (!key) throw new Error("FAL_AI_API_KEY (or FAL_KEY) is not set, so no photo can be prepared");
  const ext = (contentType.split("/")[1] ?? "bin").split(/[-;]/)[0] || "bin";
  const res = await fetch("https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3", {
    method: "POST",
    headers: {
      Authorization: `Key ${key}`,
      "Content-Type": "application/json",
      "X-Fal-Object-Lifecycle": JSON.stringify({ expiration_duration_seconds: lifecycleSeconds, allow_io_storage: true }),
    },
    body: JSON.stringify({ content_type: contentType, file_name: `${Date.now()}.${ext}` }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`fal refused the upload: ${res.status} ${text.slice(0, 200)}`);
  const body = JSON.parse(text) as { upload_url?: unknown; file_url?: unknown };
  if (typeof body.upload_url !== "string" || typeof body.file_url !== "string") throw new Error("fal's upload answer named no address");
  return { uploadUrl: body.upload_url, fileUrl: body.file_url };
}

/** The second step: send the bytes to the address `initiateFalUpload` was given. */
export async function putFalUpload(uploadUrl: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const res = await fetch(uploadUrl, { method: "PUT", body: bytes, headers: { "Content-Type": contentType } });
  if (!res.ok) throw new Error(`fal refused the photo's bytes: ${res.status}`);
}

/**
 * Delete a request's payload and generated files (fal, *Delete request
 * payloads*: DELETE api.fal.ai/v1/models/requests/{id}/payloads). `gone` when
 * fal has no such request; `deleted` when it confirmed every file; else
 * throws. The key needs the permission to delete requests (a key on the `API`
 * preset is refused with a 403: probe, Issue #1637), so `FAL_CLEANUP_KEY` is
 * read first when it is set.
 */
export async function deleteFalRequestPayloads(requestId: string): Promise<"deleted" | "gone"> {
  const key = process.env["FAL_CLEANUP_KEY"] || getFalApiKey();
  if (!key) throw new Error("no fal key to delete the request with");
  const res = await fetch(`https://api.fal.ai/v1/models/requests/${encodeURIComponent(requestId)}/payloads`, {
    method: "DELETE",
    headers: { Authorization: `Key ${key}`, "Idempotency-Key": `overhype-cleanup-${requestId}` },
  });
  const text = await res.text();
  if (res.status === 404) return "gone";
  if (!res.ok) throw new Error(`fal refused the request delete: ${res.status} ${text.slice(0, 200)}`);
  let body: { cdn_delete_results?: Array<{ exception?: string | null }> } = {};
  try { body = JSON.parse(text); } catch { /* no body: nothing reported as failed */ }
  const failed = (body.cdn_delete_results ?? []).filter((r) => r.exception);
  if (failed.length > 0) {
    throw new Error(`fal could not delete ${failed.length} generated file(s): ${failed.map((r) => r.exception).join("; ").slice(0, 300)}`);
  }
  return "deleted";
}
