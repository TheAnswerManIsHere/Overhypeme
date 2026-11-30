/**
 * @purpose Was: Google sign-in's picture becomes the member's first photo. Since launch Phase 14, increment 5 the copy stops before the fetch, answering needs_confirmation, because no photo may reach the safety scans without the member's own confirmation (Issue #1030, Q28); the eligibility and URL checks still run. The original design (plan docs/plans/PLAN_PHOTO_IS_YOUR_PICTURE.md, David's Q13): when a member signing in with Google holds an adult date of birth, has no profile photo and has never removed one or had one taken down (plan PLAN_AVATAR_TAKEDOWN_AND_REMOVE.md), the picture is fetched from Google's image host at a larger size, put through the same upload pipeline every photo meets (type and size, the moderation scans, rate limit), stored as a first-party object and made their profile photo. The raw provider URL is never stored or served. Any failure leaves the member photo-less and never affects the sign-in.
 * @subsystem accounts-auth
 */
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

import { logger } from "./logger";
import { profilePictureUrl } from "./profilePicture";
import { ageInYears, MINIMUM_AGE, eligibilityOf } from "./eligibility";
import { legalAcceptedExpr } from "./legalAcceptance";
import { userLeaving } from "./contentVisibility";

/** The most a provider picture may weigh: the photo upload route's own cap. */
export const PROVIDER_PICTURE_MAX_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 5_000;
/** Google serves a 96px picture by default; this asks for a usable size. */
const GOOGLE_SIZE = "s1024-c";

export type CopyOutcome =
  | "copied"
  /** Every eligible member now: their confirmation is needed first (launch Phase 14, increment 5). */
  | "needs_confirmation"
  | "has_photo"
  | "declined"
  | "not_eligible"
  | "not_adult"
  | "no_picture"
  | "refused_url"
  | "fetch_failed"
  | "rejected"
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

export async function copyProviderPictureIn(
  userId: string,
  rawPicture: unknown,
  fetcher: PictureFetcher = fetchPicture,
): Promise<CopyOutcome> {
  try {
    const [row] = await db
      .select({ user: usersTable, deletionPending: userLeaving(), legalAccepted: legalAcceptedExpr() })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    if (!row) return "failed";
    const { user } = row;
    if (profilePictureUrl(user.profileImageUrl)) return "has_photo";
    // The member removed their picture, or an admin took it down (Q16, Q17):
    // no automatic picture ever again.
    if (user.noAutoPicture) return "declined";
    // Signing in does not make an account able to add media: one suspended,
    // under age, awaiting deletion, unverified, not yet onboarded or behind on
    // the Terms gets nothing, by the same rule the verified-actor gate enforces.
    const eligibility = eligibilityOf({ ...user, deletionPending: row.deletionPending, legalAccepted: row.legalAccepted });
    if (eligibility !== "eligible") return "not_eligible";
    // Photo uploads are for members 18 and over (plan S12); this is one.
    const age = ageInYears(user.dateOfBirth);
    if (age == null || age < MINIMUM_AGE) return "not_adult";
    if (rawPicture == null || rawPicture === "") return "no_picture";
    const url = googlePictureUrl(rawPicture);
    if (!url) return "refused_url";

    // Launch Phase 14, increment 5: no photo reaches the safety scans (Arachnid,
    // fal) or becomes a member's photo without the member's own confirmation
    // that it shows them, and a sign-in has no one to ask. So the Google
    // picture is no longer fetched or copied in; the member adds their photo
    // themselves, confirming it as they do (Issue #1030, Q28).
    void fetcher;
    return "needs_confirmation";
  } catch (err) {
    logger.warn({ err, userId }, "[provider-picture] copying the provider picture in failed");
    return "failed";
  }
}
