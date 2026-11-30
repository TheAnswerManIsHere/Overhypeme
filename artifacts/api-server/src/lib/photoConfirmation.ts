/**
 * @purpose A member's confirmation for a photo (launch Phase 14, increment 5; plan PLAN_PHASE14_COMPLIANCE.md, Proposed Design 5): the versioned wording the member confirms, the upload header that carries it, the one write (a `legal_acceptances` row against the upload, recorded before the photo is sent to any outside service), and the one read every new use of a stored photo checks.
 * @subsystem accounts-auth
 */
import type { Request, Response } from "express";
import { db } from "@workspace/db";
import { legalAcceptancesTable, PHOTO_CONFIRMATION_DOCUMENTS, type PhotoConfirmationDocument } from "@workspace/db/schema";
import { and, eq, inArray } from "drizzle-orm";

/**
 * The words a member confirms, by kind of photo. **Changing either text means
 * changing `version`**: a confirmation stores only the version, so a version
 * must name exactly one text (`photoConfirmation.wording.test.ts` holds the
 * digest of each version's text and fails a text change that keeps it).
 */
export const PHOTO_CONFIRMATION = {
  version: "2026-11-30",
  photo:
    "This photo shows me, or a pet of mine, and I agree to Overhype.me using it as the Privacy Policy describes: checking it for safety, and making the pictures and memes I ask for from it.",
  friend_photo:
    "I have permission from the person in this photo (or from the pet's owner) to upload it, and to Overhype.me using it as the Privacy Policy describes, for this one Overhype.",
} as const;

/** The request header an upload carries its confirmation in: the wording version the member confirmed. */
export const PHOTO_CONFIRMATION_HEADER = "x-photo-confirmation";

export type PhotoConfirmationRefusal = {
  status: 409;
  body: { error: "photo_confirmation_required" | "photo_confirmation_outdated"; message: string; uploadKey?: string };
};

/** What GET /photo-confirmation answers: the current version and its two texts. */
export function photoConfirmationWording(): { version: string; photo: string; friendPhoto: string } {
  return { version: PHOTO_CONFIRMATION.version, photo: PHOTO_CONFIRMATION.photo, friendPhoto: PHOTO_CONFIRMATION.friend_photo };
}

/**
 * Checks a version a client names against the current one, server-side, so an
 * old or invented version is never recorded. Null when it is the current one.
 */
export function checkConfirmationVersion(given: unknown): PhotoConfirmationRefusal | null {
  if (typeof given !== "string" || given.trim() === "") {
    return { status: 409, body: { error: "photo_confirmation_required", message: "Confirm the photo before uploading it." } };
  }
  if (given.trim() !== PHOTO_CONFIRMATION.version) {
    return {
      status: 409,
      body: { error: "photo_confirmation_outdated", message: "The photo confirmation changed since this page loaded. Reload and confirm again." },
    };
  }
  return null;
}

/** The confirmation version an upload request carries, as sent. */
export function confirmationFromRequest(req: Request): string | undefined {
  const raw = req.headers[PHOTO_CONFIRMATION_HEADER];
  return Array.isArray(raw) ? raw[0] : raw;
}

/**
 * Records the member's confirmation for one photo at the current wording
 * version. Insert-only: a repeated confirmation of the same photo at the same
 * version is skipped by the unique index, and nothing updates or deletes a row
 * (only the account's own deletion, by cascade).
 */
export async function recordPhotoConfirmation(
  userId: string,
  objectPath: string,
  document: PhotoConfirmationDocument,
  now: Date = new Date(),
): Promise<void> {
  await db
    .insert(legalAcceptancesTable)
    .values({ userId, document, version: PHOTO_CONFIRMATION.version, acceptedAt: now, uploadObjectPath: objectPath })
    .onConflictDoNothing();
}

/**
 * True when `userId` has confirmed the photo at `objectPath`, at any wording
 * version: a confirmation is an act about that photo, recorded with the words
 * it was given under, and a later wording does not undo it.
 */
export async function isPhotoConfirmed(userId: string, objectPath: string): Promise<boolean> {
  const [row] = await db
    .select({ id: legalAcceptancesTable.id })
    .from(legalAcceptancesTable)
    .where(and(
      eq(legalAcceptancesTable.userId, userId),
      eq(legalAcceptancesTable.uploadObjectPath, objectPath),
      inArray(legalAcceptancesTable.document, [...PHOTO_CONFIRMATION_DOCUMENTS]),
    ))
    .limit(1);
  return !!row;
}

/** Which of `objectPaths` `userId` has confirmed: the photo pickers mark the rest for confirming before use. */
export async function confirmedPhotoPaths(userId: string, objectPaths: readonly string[]): Promise<Set<string>> {
  if (objectPaths.length === 0) return new Set();
  const rows = await db
    .select({ path: legalAcceptancesTable.uploadObjectPath })
    .from(legalAcceptancesTable)
    .where(and(
      eq(legalAcceptancesTable.userId, userId),
      inArray(legalAcceptancesTable.uploadObjectPath, [...objectPaths]),
      inArray(legalAcceptancesTable.document, [...PHOTO_CONFIRMATION_DOCUMENTS]),
    ));
  return new Set(rows.flatMap((r) => (r.path ? [r.path] : [])));
}

/** The refusal a new use of an unconfirmed stored photo gets, naming the photo so the page can ask and retry. */
export function unconfirmedPhotoRefusal(uploadKey: string): PhotoConfirmationRefusal {
  return {
    status: 409,
    body: { error: "photo_confirmation_required", message: "Confirm this photo before using it.", uploadKey },
  };
}

/** The refusal for `objectPath` when `userId` has not confirmed it, else null: the one check every new use makes. */
export async function unconfirmedRefusalFor(userId: string, objectPath: string): Promise<PhotoConfirmationRefusal | null> {
  return (await isPhotoConfirmed(userId, objectPath)) ? null : unconfirmedPhotoRefusal(objectPath);
}

export function sendRefusal(res: Response, refusal: PhotoConfirmationRefusal): void {
  res.status(refusal.status).json(refusal.body);
}
