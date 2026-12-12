/**
 * @purpose The one source of the words a member reads when something fails (Phase 17, increment 1: no raw error reaches a member). A failure is recognised by what a machine can tell apart — no connection, the HTTP status class, the read-only pause, and a `code` the server sends — and the words come from this file's table or the calling surface's own plain line, never from a response body's `error`/`message` or an exception's message. The one way server text reaches a member is the error envelope's `memberMessage`, which the API specification declares member-facing and only handlers whose text is product copy by design fill in. `scripts/check-member-error-text.mjs` fails the build when member code reads `.error`/`.message` off a response or exception anywhere but here.
 * @subsystem frontend-shell
 */
import { isReadOnlyRefusal, READ_ONLY_REFUSED_FULL } from "@/lib/readOnlyNotice";

/** What can be told apart about a failure. Never carries server prose except `memberMessage`. */
export interface Failure {
  /** Recognised class of the failure. */
  kind: "offline" | "read_only" | "signed_out" | "rate_limited" | "too_large" | "server" | "refused" | "unknown";
  /** HTTP status, or null when no answer arrived (or the failure was not a request). */
  status: number | null;
  /** The server's machine code, when it sent one. */
  code: string | null;
  /** Server text the API specification declares member-facing (product copy by design), or null. */
  memberMessage: string | null;
  /** The body's other fields, for facts the copy needs as data (a limit, a date). Never read for prose. */
  data: Record<string, unknown> | null;
}

/** The surface's own words: a plain fallback that says what happened and the next step, and per-code lines. */
export interface FailureSurface {
  /** Plain line for anything this surface does not recognise. Says what happened, then the next step. */
  fallback: string;
  /** Lines for the codes (or statuses, as "status:409") this surface tells apart. Checked before the shared table. */
  codes?: Readonly<Record<string, string>>;
}

export const NO_CONNECTION = "You're offline, or the connection dropped. Check your connection and try again.";
export const SIGNED_OUT = "You're signed out. Sign in and try again.";
export const TOO_MANY_TRIES = "Too many tries in a short time. Wait a minute and try again.";
export const TOO_LARGE = "That file is too large. Choose a smaller one and try again.";

/**
 * Codes any member surface may meet, with one plain line each. A surface's own `codes` win over these.
 * Codes keep the casing they have on the server today (plan: no rename sweep).
 */
const SHARED_CODES: Readonly<Record<string, string>> = {
  RATE_LIMITED: TOO_MANY_TRIES,
  CAPTCHA_FAILED: "The check that you're a person didn't pass. Try it again.",
  REAUTH_FAILED: "That password is not right. Try again.",
  INTERNAL: "Something went wrong on our side. Try again in a moment.",
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** A legacy machine token sent in `error` ("ai_paused", "photo_confirmation_required") — not a sentence. */
const TOKEN = /^[A-Za-z][A-Za-z0-9_]*$/;

function kindOf(status: number | null, body: Record<string, unknown> | null): Failure["kind"] {
  if (status === null) return "offline";
  if (isReadOnlyRefusal({ status }, body)) return "read_only";
  if (status === 401) return "signed_out";
  if (status === 429) return "rate_limited";
  if (status === 413) return "too_large";
  if (status >= 500) return "server";
  if (status >= 400) return "refused";
  return "unknown";
}

/** Builds a Failure from an HTTP status and a parsed body (either may be absent). */
export function failureOf(status: number | null, rawBody: unknown): Failure {
  const body = asRecord(rawBody);
  const legacy = str(body?.["error"]);
  const code = str(body?.["code"]) ?? (legacy && TOKEN.test(legacy) ? legacy : null);
  return { kind: kindOf(status, body), status, code, memberMessage: str(body?.["memberMessage"]), data: body };
}

/** Reads a failed fetch Response's body once and recognises it. Never throws. */
export async function failureFromResponse(res: Response): Promise<Failure> {
  const body = await res.json().catch(() => null);
  return failureOf(res.status, body);
}

/**
 * Thrown by member-code request helpers in place of an Error carrying server text. Its `message` is a
 * developer label that is never shown; the failure is read through `readFailure`.
 */
export class FailedRequest extends Error {
  readonly name = "FailedRequest";
  constructor(readonly failure: Failure) {
    super(`request failed (${failure.status ?? "no connection"}${failure.code ? `, ${failure.code}` : ""})`);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Throws a FailedRequest for a non-ok Response. */
export async function throwFailure(res: Response): Promise<never> {
  throw new FailedRequest(await failureFromResponse(res));
}

/**
 * Recognises anything a member-code `catch` can hold: a FailedRequest, the generated client's ApiError
 * (`status` + `data`), a dropped connection (fetch's TypeError), or anything else (unknown).
 */
export function readFailure(err: unknown): Failure {
  if (err instanceof FailedRequest) return err.failure;
  const rec = asRecord(err);
  if (rec && typeof rec["status"] === "number") return failureOf(rec["status"] as number, rec["data"]);
  if (err instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false)) return failureOf(null, null);
  return { kind: "unknown", status: null, code: null, memberMessage: null, data: null };
}

/**
 * The words for a failure on a surface. Order: the surface's line for this code or status; the shared
 * line for this code; the declared member-facing server text; the line for the failure's class; the
 * surface's fallback.
 */
export function failureCopy(failureOrError: Failure | unknown, surface: FailureSurface): string {
  const f = isFailure(failureOrError) ? failureOrError : readFailure(failureOrError);
  const own = surface.codes;
  if (own) {
    if (f.code && own[f.code]) return own[f.code];
    if (f.status !== null && own[`status:${f.status}`]) return own[`status:${f.status}`];
  }
  if (f.code && SHARED_CODES[f.code]) return SHARED_CODES[f.code];
  if (f.memberMessage) return f.memberMessage;
  switch (f.kind) {
    case "offline": return NO_CONNECTION;
    case "read_only": return READ_ONLY_REFUSED_FULL;
    case "signed_out": return SIGNED_OUT;
    case "rate_limited": return TOO_MANY_TRIES;
    case "too_large": return TOO_LARGE;
    default: return surface.fallback;
  }
}

/** The data field `key` as a string, for a fact the copy needs (a date, a handle). */
export function failureData(f: Failure, key: string): string | null {
  return str(f.data?.[key]);
}

/** The data field `key` as a number. */
export function failureNumber(f: Failure, key: string): number | null {
  const v = f.data?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function isFailure(v: unknown): v is Failure {
  const r = asRecord(v);
  return !!r && typeof r["kind"] === "string" && "memberMessage" in r && "code" in r && !(v instanceof Error);
}

/** Per-code lines for a delete a member asked for (Library tiles, item pages). Filled as the server's refusals gain codes. */
export const DELETE_REFUSALS: Readonly<Record<string, string>> = {};
