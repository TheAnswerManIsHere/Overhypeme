/**
 * @purpose Google sign-in's picture as the member's first photo (plan docs/plans/PLAN_PHOTO_IS_YOUR_PICTURE.md, David's Q13; launch Phase 14, increment 5, Q28 → 1): a member signing in with Google who holds an adult date of birth, has no profile photo and has never removed one or had one taken down (plan PLAN_AVATAR_TAKEDOWN_AND_REMOVE.md) is offered the picture once after sign-in; only when they confirm it is it fetched from Google's image host at a larger size, put through the same upload pipeline every photo meets (type and size, the confirmation, the moderation scans, rate limit), stored as a first-party object and made their profile photo. The raw provider URL is never stored on the account or served. Any failure leaves the member photo-less and never affects the sign-in.
 * @subsystem accounts-auth
 */
import type { Request, Response } from "express";
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

import { logger } from "./logger";
import { processAndStoreUserUpload } from "./userImageUpload";
import { makeProfilePhoto } from "./profilePhoto";
import { profilePictureUrl } from "./profilePicture";
import { ageInYears, MINIMUM_AGE, eligibilityOf } from "./eligibility";
import { legalAcceptedExpr } from "./legalAcceptance";
import { invitedExpr } from "./seedParticipation";
import { userLeaving } from "./contentVisibility";
import { effectiveTierForRow } from "./membershipState";
import { AI_PAUSED_CODE } from "./costLedger/pause";
import { AI_ACCOUNT_OFF_CODE, AI_ACCOUNT_STOPPED_CODE, isAiAccountRefusal } from "@workspace/api-zod";
import { PHOTO_TOO_SMALL_CODE } from "@workspace/api-zod";

/** The most a provider picture may weigh: the photo upload route's own cap. */
export const PROVIDER_PICTURE_MAX_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 5_000;
/** Google serves a 96px picture by default; this asks for a usable size. */
const GOOGLE_SIZE = "s1024-c";

export type CopyOutcome =
  | "copied"
  | "has_photo"
  | "declined"
  | "not_eligible"
  | "not_adult"
  | "not_confirmed"
  | "no_picture"
  | "refused_url"
  | "fetch_failed"
  | "rejected"
  | "too_small"
  | "paused"
  /** This account's own AI work is stopped for the day, or turned off (Issue #2071). */
  | typeof AI_ACCOUNT_STOPPED_CODE
  | typeof AI_ACCOUNT_OFF_CODE
  | "failed";

/**
 * Only Google's own image host, over https, is ever fetched: the URL comes
 * from the provider's claims, and the server fetching it must not become a
 * way to reach anywhere else.
 */
export function googlePictureUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || !raw) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (host !== "googleusercontent.com" && !host.endsWith(".googleusercontent.com")) return null;
  url.pathname = url.pathname.replace(/=s\d+(-c)?$/, `=${GOOGLE_SIZE}`);
  return url;
}

export type PictureFetcher = (url: URL) => Promise<{ bytes: Buffer; contentType: string } | null>;

/** Fetches the picture with no redirects, a timeout and a size cap; null on any failure. */
export const fetchPicture: PictureFetcher = async (url) => {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) return null;
  const contentType = (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!contentType.startsWith("image/")) return null;
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > PROVIDER_PICTURE_MAX_BYTES) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > PROVIDER_PICTURE_MAX_BYTES) return null;
  return { bytes, contentType };
};

/** The fetch the offer's route uses; tests point it at a double. */
let offerFetcher: PictureFetcher = fetchPicture;
export function offerPictureFetcher(): PictureFetcher { return offerFetcher; }
/** Points the offer's fetch at `fake`; returns the restore. */
export function __setOfferPictureFetcherForTests(fake: PictureFetcher): () => void {
  const prior = offerFetcher;
  offerFetcher = fake;
  return () => { offerFetcher = prior; };
}

/**
 * The upload pipeline answers a person over HTTP; here nobody is waiting, so
 * its request is the member's and its response only records whether it
 * refused.
 */
function pipelineContext(user: typeof usersTable.$inferSelect): { req: Request; res: Response; refused: () => { status: number | null; code: unknown } } {
  let status: number | null = null;
  let code: unknown = null;
  const child = logger.child({ route: "provider-picture", userId: user.id });
  const req = {
    isAuthenticated: () => true,
    user: { id: user.id, membershipTier: effectiveTierForRow(user), isRealAdmin: !!user.isAdmin },
    ip: null,
    headers: {},
    originalUrl: "/auth/provider-picture",
    log: child,
  } as unknown as Request;
  const res = {
    status(code: number) { status = code; return res; },
    json(body: unknown) { code = (body as { code?: unknown } | null)?.code ?? null; return res; },
    setHeader() { return res; },
  } as unknown as Response;
  return { req, res, refused: () => ({ status, code }) };
}

/**
 * Reasons an offer waits rather than ends: the account is still being set up
 * (onboarding, the Terms), the check itself failed, or paid AI work is paused
 * (the stop or the tripwire), which the upload's safety check needs (#1928).
 * Every other reason means the picture can no longer become the member's photo.
 */
const OFFER_WAITS: ReadonlySet<CopyOutcome> = new Set(["not_eligible", "failed", "paused", AI_ACCOUNT_STOPPED_CODE, AI_ACCOUNT_OFF_CODE]);
export function offerWaits(outcome: CopyOutcome): boolean { return OFFER_WAITS.has(outcome); }

type Blocked = { blocked: CopyOutcome };
type Clear = { blocked: null; user: typeof usersTable.$inferSelect; url: URL };

/**
 * Whether Google's picture could become this member's photo right now, read
 * without fetching anything: the offer after sign-in asks only when it could
 * (routes/users.ts), and the copy checks it again.
 */
export async function providerPictureCheck(userId: string, rawPicture: unknown): Promise<Blocked | Clear> {
  const [row] = await db
    .select({ user: usersTable, deletionPending: userLeaving(), legalAccepted: legalAcceptedExpr(), invited: invitedExpr() })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!row) return { blocked: "failed" };
  const { user } = row;
  if (profilePictureUrl(user.profileImageUrl)) return { blocked: "has_photo" };
  // The member removed their picture, or an admin took it down (Q16, Q17):
  // no automatic picture ever again. Checked again under the lock when the
  // copy is set, which is what makes it hold against a copy in flight.
  if (user.noAutoPicture) return { blocked: "declined" };
  // Signing in does not make an account able to add media: one suspended,
  // under age, awaiting deletion, unverified, not yet onboarded, behind on
  // the Terms or in without an invite gets nothing, by the same rule the verified-actor gate enforces.
  const eligibility = eligibilityOf({ ...user, deletionPending: row.deletionPending, legalAccepted: row.legalAccepted, invited: row.invited });
  if (eligibility !== "eligible") return { blocked: "not_eligible" };
  // Photo uploads are for members 18 and over (plan S12); this is one.
  const age = ageInYears(user.dateOfBirth);
  if (age == null || age < MINIMUM_AGE) return { blocked: "not_adult" };
  if (rawPicture == null || rawPicture === "") return { blocked: "no_picture" };
  const url = googlePictureUrl(rawPicture);
  if (!url) return { blocked: "refused_url" };
  return { blocked: null, user, url };
}

export async function copyProviderPictureIn(
  userId: string,
  rawPicture: unknown,
  fetcher: PictureFetcher = fetchPicture,
  /** The photo-confirmation version the member gave for this picture; without it nothing is fetched or sent. */
  opts: { confirmation?: string } = {},
): Promise<CopyOutcome> {
  try {
    const check = await providerPictureCheck(userId, rawPicture);
    if (check.blocked) return check.blocked;
    const { user, url } = check;
    // No photo reaches an outside service without the member's recorded
    // confirmation (launch Phase 14, increment 5), and the moderation scans a
    // copy-in goes through are outside services. The member gives it by
    // accepting the offer after sign-in (Q28 → 1).
    if (!opts.confirmation) return "not_confirmed";

    const picture = await fetcher(url).catch(() => null);
    if (!picture) return "fetch_failed";

    const { req, res, refused } = pipelineContext(user);
    const stored = await processAndStoreUserUpload(req, res, picture.bytes, picture.contentType, { variant: "avatar", confirmation: opts.confirmation });
    if (!stored) {
      const refusal = refused();
      logger.info({ userId, status: refusal.status, code: refusal.code }, "[provider-picture] the upload pipeline refused the provider picture");
      // The pause's refusal is not the picture's fault and passes (#1928):
      // the member is told AI is paused, and the offer waits for the resume.
      // Under the minimum photo size (plan PLAN_MIN_PHOTO_SIZE.md): the member
      // is told why in words, and starts without a photo.
      if (refusal.code === PHOTO_TOO_SMALL_CODE) return "too_small";
      if (isAiAccountRefusal(refusal.code)) return refusal.code;
      return refusal.code === AI_PAUSED_CODE ? "paused" : "rejected";
    }
    // Set only if the member still has no photo and has not turned the
    // default off: a choice made while this was being fetched wins (plan Q13:
    // the default lasts until they choose).
    const set = await makeProfilePhoto(userId, stored.objectPath, { onlyIfNone: true });
    return set ? "copied" : "has_photo";
  } catch (err) {
    logger.warn({ err, userId }, "[provider-picture] copying the provider picture in failed");
    return "failed";
  }
}
