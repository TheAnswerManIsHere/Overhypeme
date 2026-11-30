/**
 * @purpose A member's photo confirmation (launch Phase 14, increment 5; plan PLAN_PHASE14_COMPLIANCE.md, *Proposed Design* 5): the two versioned wordings — a photo of the member or their own pet, and a photo of someone else with permission — the check of what a client names against them, the one write (into legal_acceptances, against the upload, before the photo reaches any third party), and the one read every new use of a photo asks.
 * @subsystem accounts-auth
 */
import { createHash } from "crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { legalAcceptancesTable, type PhotoConfirmationDocument } from "@workspace/db/schema";

/**
 * The wordings a member confirms. **Changing a text means changing its
 * `version`**: a confirmation stores only the version, so a version must name
 * exactly one text, and `photoConfirmation.test.ts` pins each text's hash to
 * its version so CI fails a text change that keeps the old one (the legal
 * pages' rule, docs/legal/README.md). The texts follow the Terms, *Photos of
 * you, and of someone else with their permission*.
 */
export const PHOTO_CONFIRMATION_WORDING = {
  photo_self: {
    version: "2026-11-30",
    text: "This photo shows me, or my own pet. I'm 18 or older and I have the right to use it. I agree that Overhype.me may process it as the Privacy Policy describes: checking it for safety, checking whether it shows a person or a pet, and sending it to the image engines that make the pictures I ask for. Overhype.me does not build face templates from it or use it to train AI models.",
  },
  photo_friend: {
    version: "2026-11-30",
    text: "I have permission to use this photo: the person in it agreed and is 18 or older, or, for a pet, its owner agreed. I agree that Overhype.me may process it as the Privacy Policy describes, for this one Overhype: checking it for safety, checking whether it shows a person or a pet, and sending it to the image engine that makes the picture. It is deleted soon after.",
  },
} as const satisfies Record<PhotoConfirmationDocument, { version: string; text: string }>;

/** The sha256 of a wording's text, which the test pins to its version. */
export function wordingHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * The header an upload names its confirmation in, as `<version>`: the photo's
 * bytes are the request body, so the confirmation cannot be a JSON field.
 */
export const PHOTO_CONFIRMATION_HEADER = "x-photo-confirmation";

export type PhotoConfirmationCheck =
  | { ok: true; version: string }
  | { ok: false; status: 428 | 409; code: "PHOTO_CONFIRMATION_REQUIRED" | "PHOTO_CONFIRMATION_OUTDATED"; error: string };

/**
 * Checks the version a client names for `kind` against the current wording,
 * server-side, so an old or invented version is never recorded. Missing means
 * the box was not ticked (428); a different version means the wording the
 * member read is no longer current (409).
 */
export function checkPhotoConfirmation(given: unknown, kind: PhotoConfirmationDocument): PhotoConfirmationCheck {
  const v = typeof given === "string" ? given.trim() : "";
  if (!v) {
    return {
      ok: false, status: 428, code: "PHOTO_CONFIRMATION_REQUIRED",
      error: kind === "photo_friend"
        ? "Confirm you have permission to use this photo before uploading it."
        : "Confirm this photo is of you, or your own pet, before using it.",
    };
  }
  if (v !== PHOTO_CONFIRMATION_WORDING[kind].version) {
    return { ok: false, status: 409, code: "PHOTO_CONFIRMATION_OUTDATED", error: "The photo confirmation changed since this page loaded. Reload to read the current wording." };
  }
  return { ok: true, version: v };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]; // as legalAcceptance.ts

/**
 * Records `userId`'s confirmation for `uploadPath` at `kind`'s current
 * version. Insert-only; confirming the same photo at the same version twice
 * adds nothing (the upload index absorbs it).
 */
export async function recordPhotoConfirmation(
  userId: string,
  uploadPath: string,
  kind: PhotoConfirmationDocument,
  tx: Tx | typeof db = db,
  now: Date = new Date(),
): Promise<void> {
  await tx
    .insert(legalAcceptancesTable)
    .values({ userId, document: kind, version: PHOTO_CONFIRMATION_WORDING[kind].version, uploadPath, acceptedAt: now })
    .onConflictDoNothing();
}

/**
 * Whether `userId` confirmed `uploadPath` as one of `kinds`, at any version: a
 * confirmation describes the photo it was given for, so a later change of
 * wording does not ask about a photo already confirmed. A photo stored before
 * increment 5 has no row, which is what makes its first new use ask.
 */
export async function photoConfirmed(
  userId: string,
  uploadPath: string,
  kinds: readonly PhotoConfirmationDocument[] = ["photo_self"],
): Promise<boolean> {
  const [row] = await db
    .select({ id: legalAcceptancesTable.id })
    .from(legalAcceptancesTable)
    .where(and(
      eq(legalAcceptancesTable.userId, userId),
      eq(legalAcceptancesTable.uploadPath, uploadPath),
      inArray(legalAcceptancesTable.document, [...kinds]),
    ))
    .limit(1);
  return !!row;
}

/** The status and message a new use of an unconfirmed photo gets: the page asks, records it, and tries again. */
export const UNCONFIRMED_PHOTO_STATUS = 428;
export const UNCONFIRMED_PHOTO_MESSAGE = "Confirm this photo is of you, or your own pet, before using it.";

/** The one body every new-use refusal sends, naming the photo the page should ask about. */
export function unconfirmedPhotoBody(path: string) {
  return { error: UNCONFIRMED_PHOTO_MESSAGE, code: "PHOTO_CONFIRMATION_REQUIRED" as const, path };
}
