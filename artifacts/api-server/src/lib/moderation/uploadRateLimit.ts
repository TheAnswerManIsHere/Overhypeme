/**
 * Daily upload cap, per account. The address an upload comes from is not part
 * of the count, so changing networks does not start a fresh allowance (#710).
 *
 *   Free tier (registered/unregistered):  CODE_SETTINGS.uploadDailyLimitFree    (20)
 *   Legendary tier:                       CODE_SETTINGS.uploadDailyLimitPaying  (200)
 *   Admins:                               not rate-limited
 *
 * Runs *before* the moderation pipeline so we do not burn Arachnid /
 * NSFW classifier calls on rate-limited users. Counter is shared with
 * the rest of the rate-limit infrastructure via `checkSharedRateLimit`.
 *
 * @purpose Daily image-upload cap on the shared rate limiter, counted per account whatever address it uploads from; separate limits in code apply for Legendary and for everyone else, admins are effectively uncapped, and it returns the counter result, leaving the 429 to the caller.
 * @subsystem legal-safety
 */

import { checkSharedRateLimit, type RateLimitResult } from "../sharedRateLimiter";
import { CODE_SETTINGS } from "../codeSettings";

const ENDPOINT = "upload-photo-daily";
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export async function getDailyUploadLimit(membershipTier: string | null | undefined, isAdmin: boolean): Promise<number> {
  if (isAdmin) return Number.MAX_SAFE_INTEGER;
  return membershipTier === "legendary" ? CODE_SETTINGS.uploadDailyLimitPaying : CODE_SETTINGS.uploadDailyLimitFree;
}

export interface UploadRateLimitResult extends RateLimitResult {
  limit: number;
}

export interface CheckUploadRateLimitArgs {
  userId: string;
  membershipTier: string | null | undefined;
  isAdmin: boolean;
}

/**
 * Returns the result of a single counter increment. Caller is responsible
 * for translating `!allowed` into a 429 response with `Retry-After`.
 */
export async function checkUploadRateLimit(args: CheckUploadRateLimitArgs): Promise<UploadRateLimitResult> {
  const limit = await getDailyUploadLimit(args.membershipTier, args.isAdmin);
  const result = await checkSharedRateLimit(
    { endpoint: ENDPOINT, userId: args.userId },
    { limit, windowMs: ONE_DAY_MS },
  );
  return { ...result, limit };
}

/**
 * One HEIC made ready for the framing window (Issue #2189): its own small
 * daily count, 5 free and 10 Legendary, so nobody ties up the converter. It is
 * not an upload and never touches the upload count.
 */
export async function checkHeicPrepareLimit(args: CheckUploadRateLimitArgs): Promise<UploadRateLimitResult> {
  const limit = args.isAdmin ? Number.MAX_SAFE_INTEGER
    : args.membershipTier === "legendary" ? CODE_SETTINGS.heicPrepareDailyLimitPaying : CODE_SETTINGS.heicPrepareDailyLimitFree;
  const result = await checkSharedRateLimit({ endpoint: "heic-prepare-daily", userId: args.userId }, { limit, windowMs: ONE_DAY_MS });
  return { ...result, limit };
}
