/**
 * @purpose The one source of the words a member reads when something fails (Phase 17, increment 1: no raw error reaches a member). A failure is recognised by what a machine can tell apart — no connection, the HTTP status class, the read-only pause, and a `code` the server sends — and the words come from this file's table or the calling surface's own plain line, never from a response body's `error`/`message` or an exception's message. The one way server text reaches a member is the error envelope's `memberMessage`, which the API specification declares member-facing and only handlers whose text is product copy by design fill in. `scripts/check-member-error-text.mjs` fails the build when member code reads `.error`/`.message` off a response or exception anywhere but here.
 * @subsystem frontend-shell
 */
import { READ_ONLY_REFUSED_FULL, isReadOnlyAnswer } from "@/lib/readOnlyCopy";
import { HYPIUM } from "@/lib/creditWord";
import { AI_ACCOUNT_REFUSALS } from "@workspace/api-zod";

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
  /**
   * Lines for the form fields this surface has, keyed by the answer's `field` data: a refusal that names
   * the field to correct says which one, in the form's own words. Never the field's key or validator text.
   */
  fields?: Readonly<Record<string, string>>;
}

export const NO_CONNECTION = "You're offline, or the connection dropped. Check your connection and try again.";
export const SIGNED_OUT = "You're signed out. Sign in and try again.";
export const TOO_MANY_TRIES = "Too many tries in a short time. Wait a minute and try again.";
export const TOO_LARGE = "That file is too large. Choose a smaller one and try again.";

/** The plain line a surface uses when it has nothing more specific to say: what happened, then the next step. */
export const TRY_AGAIN: FailureSurface = { fallback: "That didn't work. Try again." };

/** The day's photo uploads are used up: one line wherever a photo is uploaded. */
export const UPLOAD_LIMIT_REACHED = "You've reached today's photo upload limit. Try again tomorrow.";

/** Paid AI work is paused (the stop or the tripwire): one line wherever a paid action is refused. */
export const AI_PAUSED_LINE = `AI pictures are paused for a moment. Nothing was taken from your ${HYPIUM}. Try again later.`;
const AGREE_TO_TERMS = "Agree to the Terms and acknowledge the Privacy Policy to continue.";

/**
 * Codes any member surface may meet, with one plain line each: what happened, then the next step. A
 * surface's own `codes`, and a declared member-facing server sentence, win over these. Codes keep the
 * casing they have on the server today (plan: no rename sweep).
 */
const SHARED_CODES: Readonly<Record<string, string>> = {
  // The server's own failures and limits.
  INTERNAL: "Something went wrong on our side. Try again in a moment.",
  RATE_LIMITED: TOO_MANY_TRIES,
  CAPTCHA_FAILED: "The check that you're a person didn't pass. Try it again.",
  // Who may act (the verified-actor gate).
  ACCOUNT_SUSPENDED: "This account is suspended.",
  UNDER_AGE: "Overhype.me is for adults. You can sign out or delete this account.",
  DELETION_PENDING: "This account is scheduled for deletion. Keep it from your account page to continue.",
  DELETION_IN_PROGRESS: "This account is already being deleted and can no longer be kept.",
  EMAIL_VERIFICATION_REQUIRED: "Verify your email address to continue. The link is in the email we sent you.",
  ONBOARDING_REQUIRED: "Finish setting up your account to continue.",
  ONBOARDING_RELOAD: "This page has been updated. Reload it to finish setting up. Your answers are saved.",
  TERMS_ACCEPTANCE_REQUIRED: AGREE_TO_TERMS,
  LEGAL_ACCEPTANCE_MISSING: AGREE_TO_TERMS,
  LEGAL_VERSION_OUTDATED: "The Terms or the Privacy Policy changed since this page loaded. Reload to read the current version.",
  LEGAL_ACCEPTANCE_UNAVAILABLE: "This account can't accept the Terms right now. Contact support if this keeps happening.",
  INVITE_REQUIRED: "Overhype.me is invite-only for now. You can still look around, and ask us on the support page.",
  ADULT_REQUIRED: "Photo uploads are for members 18 and over.",
  SUPPORT_VIEWING_NOT_ALLOWED: "That isn't available while viewing as a member.",
  // Proving it's you.
  REAUTH_FAILED: "That password is not right. Try again.",
  REAUTH_REQUIRED: "Confirm it's you first: enter your password, or sign in again.",
  PASSWORD_REQUIRED: "Enter your password to connect it.",
  SIGN_IN_REQUIRED: "Sign in to connect it.",
  NO_PASSWORD: "This account has no password. Sign in again to connect it.",
  PENDING_EXPIRED: "That sign-in expired. Try again.",
  EMAIL_TAKEN: "An account already uses this email. Sign in to it and connect this one.",
  CONNECTED_ELSEWHERE: "That account is connected to a different Overhype.me account.",
  LAST_WAY_IN: "Set a password or connect another sign-in method before you disconnect your only one.",
  IDENTITY_REQUIRED: "Choose which account to disconnect.",
  last_admin: "This would remove the last account that can reach the admin console.",
  self_demotion: "You can't remove your own admin access.",
  // Pictures, photos and Overhypes.
  AI_PAUSED: AI_PAUSED_LINE,
  ai_paused: AI_PAUSED_LINE,
  // This account's own daily stop, or its AI work turned off (Issue #2071).
  ...AI_ACCOUNT_REFUSALS,
  photo_confirmation_required: "Confirm this photo before using it.",
  photo_confirmation_outdated: "The photo confirmation changed since this page loaded. Reload and confirm it again.",
  photo_unusable: "We can't use this photo. Try a photo with one clear face or pet.",
  someone_else_off: "Overhyping someone else isn't available right now.",
  someone_else_location: "Overhyping someone else is available in the United States only for now.",
  someone_else_account: "Overhyping someone else is turned off on your account. If you think this is a mistake, write to support@overhype.me.",
  upload_not_owned: "Choose one of your own photos.",
  friend_photo_closed: "That photo of them has been deleted, as every new photo of a friend is. Upload it again to make this Overhype.",
  ai_picture_not_owned: "Choose one of your own AI Images.",
  profile_photo_hidden: "Your profile photo is hidden while we review a report about it.",
  source_hidden: "This picture is hidden while we review a report about it.",
  profile_photo_required: "Add a profile photo to make an Overhype of yourself.",
  conversion_busy: "Photo conversion is busy. Try again in a moment.",
  upload_limit_reached: UPLOAD_LIMIT_REACHED,
  render_failed: "This picture couldn't be made into an Overhype. Try another photo or AI Image.",
  storage_unavailable: "The Overhype couldn't be saved. Try again.",
  daily_cap_reached: "You've saved the most Overhypes allowed today. Try again tomorrow.",
  private_not_allowed: "Keeping it private is a Legendary feature.",
  watermark_required: "Removing the Overhype.me watermark is a Legendary feature.",
  no_credit: `You have no ${HYPIUM} left for a picture.`,
  // Money.
  membership_already_active: "You already have a membership.",
  offer_updating: "This offer is being updated. Refresh the page to see what's on sale. No charge was made.",
  test_purchases_not_allowed: "Buying is open to testers only right now.",
  target_changed: "Your subscription changed since this page loaded. Refresh and try again. Nothing was changed.",
  missing_at_provider: "We couldn't find this subscription at our payment provider. Contact support and we'll sort it out.",
  stripe_account_unverified: "Payments are unavailable for a moment while we check our payment provider. No charge was made. Try again shortly.",
  // Taking part.
  already_reported: "You've already reported this.",
  PENDING_CAP_REACHED: "You have 10 facts waiting for review, the most allowed. Wait for some to be reviewed, then submit more.",
};

/** The plain line for a photo upload that failed for a reason the table does not name. */
export const PHOTO_UPLOAD_FAILED = "Your photo didn't upload. Try again, or choose a different photo.";

/** Per-code lines for a delete a member asked for (Library tiles, item pages). */
export const DELETE_REFUSALS: Readonly<Record<string, string>> = {
  profile_photo: "This is your profile photo. Choose a different profile photo before deleting it.",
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
  if (isReadOnlyAnswer(status, body)) return "read_only";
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
 * Recognises anything a member-code `catch` can hold: a Failure already read, a FailedRequest, the generated client's ApiError
 * (`status` + `data`), a dropped connection (fetch's TypeError), or anything else (unknown).
 */
export function readFailure(err: unknown): Failure {
  if (isFailure(err)) return err;
  if (err instanceof FailedRequest) return err.failure;
  const rec = asRecord(err);
  if (rec && typeof rec["status"] === "number") return failureOf(rec["status"] as number, rec["data"]);
  if (err instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false)) return failureOf(null, null);
  return { kind: "unknown", status: null, code: null, memberMessage: null, data: null };
}

/**
 * The words for a failure on a surface. Order: the surface's line for the field the answer names; its line for this code or status; the declared
 * member-facing server text; the shared line for this code; the line for the failure's class; the
 * surface's fallback.
 */
export function failureCopy(failureOrError: unknown, surface: FailureSurface): string {
  const f = readFailure(failureOrError);
  const field = failureData(f, "field");
  if (field && surface.fields?.[field]) return surface.fields[field];
  const own = surface.codes;
  if (own) {
    if (f.code && own[f.code]) return own[f.code];
    if (f.status !== null && own[`status:${f.status}`]) return own[`status:${f.status}`];
  }
  if (f.memberMessage) return f.memberMessage;
  if (f.code && SHARED_CODES[f.code]) return SHARED_CODES[f.code];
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

function isFailure(v: unknown): v is Failure {
  const r = asRecord(v);
  return !!r && typeof r["kind"] === "string" && "memberMessage" in r && "code" in r && !(v instanceof Error);
}
