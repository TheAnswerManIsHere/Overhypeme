/**
 * @purpose A verified member's "make an AI picture" command (launch Phase 7, increment 2; plan PLAN_PHASE7_IMAGE_OFFERING.md §2): one command makes one picture. Checks the member's own photo, the fact's offered gag and the look, freezes who the picture is of, and commits the attempt, its first job and its one-credit spend together; a resent command returns the picture it already made and spends nothing more.
 * @subsystem visual-pipeline
 *
 * The member supplies ids only: a fact, optionally one of its gags, optionally
 * a look, and one of their own uploads. No text from the member reaches a
 * prompt except the name and pronouns of the subject, which go through the
 * same personalisation and prompt-name reduction every render uses.
 */
import { factPublic } from "../reports/restrictions";
import { isPhotoConfirmed } from "../photoConfirmation";
import { verdictOf } from "../photoSubjectCheck";
import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, factsTable, imagePromptAttemptsTable, usersTable } from "@workspace/db";
import { defaultIdentityPolicyForRenderMode, type GagRenderInput, type SourceImageAnalysis } from "@workspace/api-zod";
import { GagNotAvailableError, gagRenderInput, resolveOfferedGag } from "../gags/resolver";
import { NoUsablePhotoError, resolveRenderReviewInput } from "../imagePrompt/resolveRenderReviewInput";
import { buildAndEnqueueImagePromptAttempt, TooManyPicturesInProgressError } from "../imagePromptAttempts";
import { RenderStyleRefusedError } from "../imagePrompt/styleResolution";
import { analyzeSourceImage } from "../sourceImageAnalysis";
import { userOwnsUpload } from "../uploadOwnership";
import { clampPronouns, PROMPT_IDENTITY_SNAPSHOT_VERSION, reducePromptName, type PromptIdentitySnapshot } from "../imagePrompt/promptIdentity";
import { creditBalance, nextPictureIsFree } from "../credits/ledger";
import { lookIsMembersOnly, styledLookRefused } from "./looks";
import { NoCreditError } from "../credits/pictures";
import { CreditModeUnreadableError } from "../credits/mode";
import { recordCost } from "../memberCosts";
import { uploadMemberReference } from "./reference";
import { freezeOutfit, offeredOutfit } from "./outfits";
import { MembersOnlyRefusedError, mayUseMembersOnly, outfitRefused } from "./membersOnly";
import { admitFriendPhoto, friendPhotoState, friendReferenceUrl, FriendPhotoUnavailableError } from "./friendPhoto";
import { cleanVendorCopyNow, linkVendorCopyToAttempt } from "../vendorCleanup";
import { logger } from "../logger";
import { withCostContext } from "../costLedger/context";
import { aiPauseReasonOf, commandRefusalCode, memberRefusalFor, type AiRefusalReason } from "../costLedger/pause";
import { aiRefusal, assertAiAllowed } from "../costLedger/accountStop";
import { PHOTO_REFUSED, SOMEONE_ELSE_REFUSALS, isRefusedPhoto, someoneElseRefusal } from "./someoneElse";
import { SOMEONE_TICK } from "../photoConfirmationWording";
import { sanitizeAndValidatePersonalName } from "../validators/personalName";
import { CODE_SETTINGS } from "../codeSettings";
import { storedPhotoVerdict } from "../photoSize";
import { type AiAccountRefusalCode, PHOTO_SIZE_UNREADABLE_CODE, PHOTO_SIZE_UNREADABLE_MESSAGE, PHOTO_TOO_SMALL_CODE, PHOTO_TOO_SMALL_MESSAGE } from "@workspace/api-zod";

/**
 * Paid AI work is paused (launch Phase 11, increment 4), or stopped for this
 * account (Issue #2071): refused before any credit is spent, in that reason's
 * words. Carries the refusal as its cause, when there is one, so `isAiPaused`
 * still recognises it further up.
 */
function pausedRefusal(reason: AiRefusalReason, cause?: unknown): MemberPictureError {
  const err = new MemberPictureError(commandRefusalCode(reason), memberRefusalFor(reason).message, 503);
  if (cause !== undefined) (err as { cause?: unknown }).cause = cause;
  return err;
}

/** `err` as the member's refusal when it is the pause's or their account's stop, else as it is. */
function asPausedRefusal(err: unknown): unknown {
  const reason = aiPauseReasonOf(err);
  return reason ? pausedRefusal(reason, err) : err;
}

type MemberPictureErrorCode =
  | "photo_refused"
  | "request_reused"
  | "upload_not_owned"
  | "fact_unavailable"
  | "gag_unavailable"
  | "look_unavailable"
  | "photo_unusable"
  | "photo_confirmation_required"
  | "photo_subject_mismatch"
  | "photo_check_failed"
  | "consent_required"
  | "name_not_allowed"
  | "consent_outdated"
  | "consent_mismatch"
  | "friend_photo_required"
  | "friend_photo_closed"
  | "watermark_required"
  | "no_credit"
  | "too_many_in_progress"
  | "temporarily_unavailable"
  | "ai_paused"
  | AiAccountRefusalCode
  | "look_members_only"
  | "outfit_unavailable"
  | "outfit_members_only"
  | typeof PHOTO_TOO_SMALL_CODE
  | typeof PHOTO_SIZE_UNREADABLE_CODE
  | (typeof SOMEONE_ELSE_REFUSALS)[keyof typeof SOMEONE_ELSE_REFUSALS]["error"];

/** A request refused with a reason a person can act on. `status` is the HTTP status a route sends. */
export class MemberPictureError extends Error {
  constructor(readonly code: MemberPictureErrorCode, message: string, readonly status: number) {
    super(message);
    this.name = "MemberPictureError";
  }
}

/** The shape a member's picture is drawn in: the Overhype builder's three. */
export type MemberPictureShape = "landscape" | "square" | "portrait";

export interface MemberPictureCommand {
  userId: string;
  /** The client's stable id for this command: a resend with it returns the same picture. */
  requestId: string;
  factId: number;
  /** One of the fact's offered gags; null draws the default gag. */
  gagId: number | null;
  /** One of the member's own uploads (`/objects/…`). */
  uploadKey: string;
  /** A look style id; null is photoreal. */
  lookStyleId: string | null;
  /** The outfit the star wears, by id; absent or null is whatever the scene calls for. */
  outfitId?: string | null;
  /**
   * Who the picture stars: the member, their pet (named by the member), or
   * someone else (plan PLAN_OVERHYPE_WHO.md): a person or a pet in a friend's
   * photo, named by the member, with the member's attestation. `consent` is
   * the wording the member confirmed: "person" (their permission, and 18 or
   * older) or "pet" (the owner's permission). It must match what the photo
   * shows.
   */
  subject:
    | { kind: "me" }
    | { kind: "pet"; name: string; pronouns: string | null }
    | {
      kind: "someone"; name: string; pronouns: string | null; consent: "person" | "pet" | null;
      /** The tick's wording version the page showed (`SOMEONE_TICK.version`); absent from an older page, which is refused. */
      consentVersion?: string | null;
    };
  aspectRatio: MemberPictureShape;
  /**
   * The name and pronouns the Overhype's caption is meant to carry (plan
   * PLAN_PHASE7_AI_PICTURE_FLOW.md): recorded on the attempt and read back by
   * the picture's state. Never used to draw: the picture's identity is the
   * subject's. Absent from older clients. `chosen` is present, and true,
   * only when the member chose this name or pronouns themselves rather than
   * leaving them to follow the subject; it is stored and returned and decides
   * nothing here (Codex, PR #1340, round 2).
   */
  caption?: { name: string; pronouns: string | null; chosen?: true } | null;
  /**
   * What a page from before 2026-12-24 asked about who can see the picture.
   * Never obeyed: a new AI Image is its maker's alone until they publish it
   * (plan PLAN_ONE_BUILDER.md, Q6: 1). Kept only so that such a page's request,
   * sent again after a lost answer, is recognised and never charged twice.
   */
  isPublic?: boolean;
  /**
   * Whether the AI Image's marked copy carries "overhype.me" (Q41, plan
   * PLAN_OVERHYPE_WHO_2.md). Omitted means drawn; false needs `remove_watermark`.
   * "Made with AI" is drawn whatever this says.
   */
  watermark?: boolean;
  /** Whether this member may leave "overhype.me" off (`remove_watermark`), as the route resolved it. */
  mayRemoveWatermark?: boolean;
  /**
   * Whether this member holds `styled_looks` (Legendary, admin), as the route resolved it, once, at admission
   * (Phase 17 plan 3, L3). Absent is false: a members-only look is then admitted only on the free Hy.
   */
  mayUseStyledLooks?: boolean;
  /** The same for `virtual_outfits` (Issue #2281). Absent is false: an outfit is then admitted only on the free Hy. */
  mayWearOutfits?: boolean;
  /**
   * The request's country as the edge reported it (`someoneElse.ts`); null or
   * absent when none was supplied. Read only for Someone Else, and never part
   * of what the request asks for: a resend from elsewhere is the same picture.
   */
  country?: string | null;
}

export interface MemberPictureHandle {
  attemptId: number;
  renderJobId: string;
  /** False when the command was already carried out: nothing was spent this time. */
  created: boolean;
}

/** The most pictures one account may have drawing at once (`admin_config`). */
/** The photo check's cost per call, for the member's cost history: a vision call, a fraction of a cent. */
const PHOTO_CHECK_ENDPOINT = { endpointId: "openai/vision-photo-check", estimatedCostUsdPerCall: 0.002 };

/** A hash of everything the command asks for, so a reused request id is recognised as the same picture or refused. */
function fingerprintOf(cmd: MemberPictureCommand): string {
  const { userId: _u, requestId: _r, mayRemoveWatermark: _w, mayUseStyledLooks: _s, mayWearOutfits: _o, country: _c, ...asked } = cmd;
  // The subject carries the tick's wording version when the page sent one
  // (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 5), so it is fingerprinted with it.
  const parts: unknown[] = [asked.factId, asked.gagId, asked.uploadKey, asked.lookStyleId, asked.subject, asked.aspectRatio];
  // Appended only when sent, so a command from a client that predates them
  // keeps the fingerprint it had. Each is tagged, so one cannot stand in for another.
  if (asked.caption) parts.push(asked.caption);
  if (asked.isPublic !== undefined) parts.push({ isPublic: asked.isPublic });
  if (asked.watermark !== undefined) parts.push({ watermark: asked.watermark });
  if (asked.outfitId) parts.push({ outfitId: asked.outfitId });
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

async function existingHandle(cmd: MemberPictureCommand): Promise<MemberPictureHandle | null> {
  const [row] = await db.select({
    id: imagePromptAttemptsTable.id,
    renderJobId: imagePromptAttemptsTable.renderJobId,
    fingerprint: imagePromptAttemptsTable.memberRequestFingerprint,
  }).from(imagePromptAttemptsTable)
    .where(and(eq(imagePromptAttemptsTable.userId, cmd.userId), eq(imagePromptAttemptsTable.memberRequestId, cmd.requestId)))
    .limit(1);
  if (!row) return null;
  if (row.fingerprint !== fingerprintOf(cmd)) {
    throw new MemberPictureError("request_reused", "This request id was already used for a different picture.", 409);
  }
  return { attemptId: row.id, renderJobId: row.renderJobId ?? "", created: false };
}

/** A friend's photo that cannot be used, as the refusal a member reads. */
const friendPhotoRefusal = (reason: FriendPhotoUnavailableError["reason"]) => reason === "closed"
  ? new MemberPictureError("friend_photo_closed", new FriendPhotoUnavailableError("closed").message, 409)
  : new MemberPictureError("friend_photo_required", "Upload a photo of them for this AI Image.", 422);

/** A members-only look (Phase 17 plan 3, L1, L2) or an outfit (Issue #2281) this member may not use now: a coded 403. */
const membersOnlyRefusal = (err: MembersOnlyRefusedError) => new MemberPictureError(err.code, err.message, 403);

const noCredit = (balance: number) => new MemberPictureError("no_credit", new NoCreditError(balance).message, 402);
/** Which credits count could not be read (the stored Stripe mode): refused, never guessed, and nothing spent. Anything else is returned as it is, to be thrown. */
function unreadableModeRefusal(err: unknown): unknown {
  return err instanceof CreditModeUnreadableError ? new MemberPictureError("temporarily_unavailable", err.message, 503) : err;
}

/** Who is drawn, in full (plan PLAN_OVERHYPE_WHO.md, C2): the server's snapshot, frozen on the attempt. */
export interface MemberSubjectSnapshot { kind: "me" | "pet" | "someone"; name: string; pronouns: string | null }

function subjectFor(cmd: MemberPictureCommand, member: { displayName: string | null; pronouns: string | null }): MemberSubjectSnapshot {
  if (cmd.subject.kind === "me") return { kind: "me", name: (member.displayName ?? "").trim(), pronouns: member.pronouns };
  return { kind: cmd.subject.kind, name: cmd.subject.name.trim(), pronouns: cmd.subject.pronouns };
}

/** The drawing identity, reduced from the subject snapshot by the same rule every render uses. */
function identityFor(subject: MemberSubjectSnapshot): PromptIdentitySnapshot {
  return {
    version: PROMPT_IDENTITY_SNAPSHOT_VERSION,
    name: reducePromptName({ displayName: subject.name || "Alex" }),
    pronouns: clampPronouns(subject.pronouns),
    source: "user",
  };
}

export async function requestMemberPicture(cmd: MemberPictureCommand): Promise<MemberPictureHandle> {
  const again = await existingHandle(cmd);
  if (again) return again;
  // Someone Else is admitted only while an administrator has it on, and only
  // from the United States (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 1
  // and 2): refused before any photo is read, copied or checked and before
  // any credit. A replay of a request already admitted answered above.
  if (cmd.subject.kind === "someone") {
    const refusal = await someoneElseRefusal(cmd.country ?? null, cmd.userId);
    if (refusal) throw new MemberPictureError(SOMEONE_ELSE_REFUSALS[refusal].error, SOMEONE_ELSE_REFUSALS[refusal].message, 403);
    // The friend's name passes the same personal-name screen a profile name
    // does, denylist included, before any photo is read or credit spent
    // (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 3).
    const named = await sanitizeAndValidatePersonalName(cmd.subject.name);
    if (!named.ok) throw new MemberPictureError("name_not_allowed", "That name can't be used. Try their first name.", 422);
  }
  // While paid AI work is paused, or this account's is stopped, no new picture
  // is admitted, so no credit is spent on one. A picture admitted just before a pause ends at its draw and
  // returns its credit (imagePromptJobs.ts).
  const refused = await aiRefusal(cmd.userId);
  if (refused) throw pausedRefusal(refused);

  // Someone Else draws from a friend's photo uploaded for it, while it is
  // open (plan PLAN_OVERHYPE_WHO.md, C1, C5), or from one of the member's own
  // stored photos, which stays theirs and never enters the friend's-photo
  // lifecycle (PLAN_OVERHYPE_WHO_2.md, Q37). A friend's photo is never anyone's
  // own, so `userOwnsUpload` never admits one.
  const someone = cmd.subject.kind === "someone" ? cmd.subject : null;
  let friend = false;
  if (someone) {
    if (!someone.consent) throw new MemberPictureError("consent_required", "Confirm you have permission to use this photo.", 422);
    // The tick the page showed must be the current one (plan
    // PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 5): an older page never
    // records today's wording on the member's behalf.
    if (someone.consentVersion !== SOMEONE_TICK.version) {
      throw new MemberPictureError("consent_outdated", "The permission wording changed since this page loaded. Reload and tick it again.", 409);
    }
    const state = await friendPhotoState(cmd.uploadKey, cmd.userId);
    if (state === "closed") throw friendPhotoRefusal("closed");
    if (state === "open") friend = true;
    else if (!(await userOwnsUpload(cmd.uploadKey, cmd.userId))) throw friendPhotoRefusal("not_friend_photo");
    // A photo file refused after an upheld "that's me" report is refused for
    // Someone Else from any account, a new upload or a stored photo alike
    // (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 10), before it is copied,
    // checked or paid for.
    if (await isRefusedPhoto(cmd.uploadKey)) throw new MemberPictureError(PHOTO_REFUSED.error, PHOTO_REFUSED.message, 422);
  } else if (!(await userOwnsUpload(cmd.uploadKey, cmd.userId))) {
    throw new MemberPictureError("upload_not_owned", "Choose one of your own photos.", 403);
  }
  const storedSomeone = !!someone && !friend;
  // No photo is sent to an outside service without the member's recorded
  // confirmation (launch Phase 14, increment 5). Checked here, before the
  // stored-photo engine copy below, as well as at the engine boundary
  // (`analyzeMemberPhoto`), which every later send passes.
  if (!(await isPhotoConfirmed(cmd.userId, cmd.uploadKey))) {
    throw new MemberPictureError("photo_confirmation_required", "Confirm this photo before using it.", 409);
  }
  // A photo too small for the AI is refused here, before the stored-photo
  // engine copy below and before anything is checked or paid for, and again at
  // `analyzeMemberPhoto` (plan PLAN_MIN_PHOTO_SIZE.md). A replay of a request
  // already admitted answered above, unchanged.
  await assertPhotoBigEnoughForAi(cmd.uploadKey);

  // The fact and gag first: only an offered gag can be drawn, never quietly another.
  const [fact] = await db.select({ id: factsTable.id, text: factsTable.text, enrichment: factsTable.enrichment })
    .from(factsTable).where(and(eq(factsTable.id, cmd.factId), factPublic())).limit(1);
  if (!fact) throw new MemberPictureError("fact_unavailable", "This fact is not available for pictures.", 404);
  let gag;
  try {
    gag = await resolveOfferedGag(cmd.factId, cmd.gagId);
  } catch (err) {
    if (err instanceof GagNotAvailableError) {
      throw cmd.gagId == null
        ? new MemberPictureError("fact_unavailable", "This fact has no picture to draw yet.", 409)
        : new MemberPictureError("gag_unavailable", "That gag is no longer available on this fact. Pick another.", 409);
    }
    throw err;
  }

  const outfit = cmd.outfitId ? offeredOutfit(cmd.outfitId) : null;
  if (cmd.outfitId && !outfit) throw new MemberPictureError("outfit_unavailable", "That outfit is not available. Pick another.", 409);

  if (cmd.watermark === false && !cmd.mayRemoveWatermark) {
    throw new MemberPictureError("watermark_required", "Removing the Overhype.me watermark is a Legendary feature.", 403);
  }

  // Cheap refusals before any paid call: no credit, nothing to pay with. The
  // credit may be gone because this same command's first copy just spent it,
  // so its identity is read again before refusing.
  const balance = await creditBalance(cmd.userId).catch((err: unknown) => { throw unreadableModeRefusal(err); });
  if (balance < 1) {
    const first = await existingHandle(cmd);
    if (first) return first;
    throw noCredit(balance);
  }

  // Members-only looks, refused early (Phase 17 plan 3, L2): before the photo check, so a refusal the
  // early check can see makes no AI call. The same predicate as the picker's answer (L4). The spend
  // re-decides on the lot it actually draws (L1). A retry of a free styled picture whose Hy is already
  // spent is that picture, so its identity is read again before refusing.
  // An outfit is refused here by the same rule (Issue #2281).
  const styledLooks = cmd.mayUseStyledLooks === true;
  const virtualOutfits = cmd.mayWearOutfits === true;
  const lockedLook = !styledLooks && await lookIsMembersOnly(cmd.lookStyleId);
  const lockedOutfit = !virtualOutfits && outfit !== null;
  if (lockedLook || lockedOutfit) {
    const nextIsFree = await nextPictureIsFree(cmd.userId).catch((err: unknown) => { throw unreadableModeRefusal(err); });
    if (!mayUseMembersOnly(false, nextIsFree)) {
      const first = await existingHandle(cmd);
      if (first) return first;
      throw membersOnlyRefusal(lockedLook ? styledLookRefused() : outfitRefused());
    }
  }

  const [member] = await db.select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns })
    .from(usersTable).where(eq(usersTable.id, cmd.userId)).limit(1);

  // A stored photo's tracked engine copy is made here, before anything that
  // can refuse, and recorded with the attempt; until then every way out of
  // this request, the photo check included, deletes it (the 3-day expiry
  // backs that up; PR #1377, round 1).
  const trackedCopy = storedSomeone ? await prepareReference(() => uploadMemberReference(cmd.uploadKey, { userId: cmd.userId, kind: "member_photo" }), cmd.userId) : null;
  let referenceRecorded = !trackedCopy;
  try {
    const { referenceImageUrl, analysis, subject: photoSubject } = await checkMemberPhoto(cmd.userId, cmd.uploadKey, { friend, ...(trackedCopy ? { referenceImageUrl: trackedCopy } : {}) });
    if (someone) {
      // The confirmation must be the one for what the photo shows (Q33): a person's
      // permission and age, or a pet owner's permission.
      if (someone.consent !== photoSubject) {
        throw new MemberPictureError("consent_mismatch", photoSubject === "pet"
          ? "This photo looks like a pet. Confirm you have their owner's permission."
          : "This photo looks like a person. Confirm you have their permission and that they're 18 or older.", 422);
      }
    } else if ((cmd.subject.kind === "pet") !== (photoSubject === "pet")) {
      throw new MemberPictureError("photo_subject_mismatch", cmd.subject.kind === "pet"
        ? "This photo looks like a person, not a pet. Choose a photo of your pet."
        : "This photo looks like a pet, not a person. Choose a photo of yourself, or pick \"My pet\".", 422);
    }

    if (outfit && outfit.fits !== photoSubject) {
      throw new MemberPictureError("outfit_unavailable", photoSubject === "pet" ? "That outfit is for a person. Pick one for a pet." : "That outfit is for a pet. Pick one for a person.", 422);
    }

    const subject = subjectFor(cmd, member ?? { displayName: null, pronouns: null });
    const identity = identityFor(subject);
    const enrichment = gagRenderInput(fact.enrichment as never, gag.content) as GagRenderInput;
    let resolved;
    try {
      resolved = await resolveRenderReviewInput(fact.text, enrichment, {
        sourceImageAnalysis: analysis,
        referenceImageUrl,
        lookStyleId: cmd.lookStyleId,
        previewName: identity.name,
        previewPronouns: identity.pronouns ?? undefined,
        renderControls: { aspectRatio: cmd.aspectRatio },
      });
    } catch (err) {
      if (err instanceof NoUsablePhotoError) throw new MemberPictureError("photo_unusable", err.message, 422);
      if (err instanceof RenderStyleRefusedError) throw new MemberPictureError("look_unavailable", "That look is not available. Pick another.", 409);
      throw err;
    }

    const frozenOutfit = outfit
      ? await freezeOutfit(outfit).catch((err: unknown) => {
        logger.warn({ err, outfitId: outfit.id }, "[memberPictures] the outfit's picture could not be prepared for drawing");
        throw new MemberPictureError("temporarily_unavailable", "That outfit could not be prepared right now. Try again shortly.", 503);
      })
      : null;

    const maxInProgress = CODE_SETTINGS.memberPicturesMaxInProgress;
    // Admission: the friend's photo must still be open, and the stamp keeps
    // cleanup from racing this request's attempt (plan PLAN_OVERHYPE_WHO.md, C3).
    if (friend) {
      try {
        await admitFriendPhoto(cmd.uploadKey, cmd.userId);
      } catch (err) {
        if (err instanceof FriendPhotoUnavailableError) throw friendPhotoRefusal(err.reason);
        throw err;
      }
    }
    try {
      const { attemptId, renderJobId } = await buildAndEnqueueImagePromptAttempt({
        factId: fact.id,
        userId: cmd.userId,
        enrichment,
        renderedFactText: resolved.renderedFactText,
        analysis: resolved.analysis,
        subjectRenderMode: resolved.subjectRenderMode,
        identityPolicy: resolved.identityPolicy ?? defaultIdentityPolicyForRenderMode(resolved.subjectRenderMode),
        renderControls: { ...resolved.renderControls, promptIdentity: identity, ...(frozenOutfit ? { outfit: frozenOutfit } : {}) } as never,
        requestId: `member-picture:${cmd.userId}:${cmd.requestId}`,
        gagId: gag.gagId,
        memberPicture: {
          requestId: cmd.requestId, fingerprint: fingerprintOf(cmd), maxInProgress, caption: cmd.caption ?? null, isPublic: false,
          subject,
          consent: someone?.consent ? { wording: someone.consent, at: new Date().toISOString(), version: SOMEONE_TICK.version } : null,
          friendUpload: friend ? cmd.uploadKey : null,
          referenceUrl: storedSomeone ? referenceImageUrl : null,
          watermark: cmd.watermark ?? null,
          styledLooks,
          virtualOutfits,
        },
      });
      referenceRecorded = true;
      // The copy this picture draws from is kept while it is drawn and goes
      // once it is delivered or has failed (lib/vendorCleanup.ts). A friend's
      // photo's one copy follows the photo instead, which a failed picture
      // may use again while it is open.
      if (!friend) {
        await linkVendorCopyToAttempt(referenceImageUrl, attemptId)
          .catch((err) => logger.warn({ err, attemptId }, "[memberPictures] the engine copy could not be linked to its picture; it is deleted when its hold ends"));
      }
      return { attemptId, renderJobId, created: true };
    } catch (err) {
      // The same command sent twice at once: the second is refused for the
      // credit or the place its own first copy just took, or its insert meets
      // the first's unique (account, request id). Either way it re-reads its
      // identity first and answers with the first's picture (Codex review,
      // PR #1300); a different command still gets the refusal.
      const sameCommand = err instanceof NoCreditError || err instanceof TooManyPicturesInProgressError || err instanceof MembersOnlyRefusedError
        || (err as { code?: string }).code === "23505" || /UQ_ipa_member_request/.test(String((err as Error).message));
      if (sameCommand) {
        const first = await existingHandle(cmd);
        if (first) return first;
      }
      if (err instanceof NoCreditError) throw noCredit(err.balance);
      if (err instanceof MembersOnlyRefusedError) throw membersOnlyRefusal(err);
      if (err instanceof TooManyPicturesInProgressError) throw new MemberPictureError("too_many_in_progress", err.message, 429);
      throw unreadableModeRefusal(err);
    }
  } finally {
    if (!referenceRecorded && trackedCopy) {
      await cleanVendorCopyNow(trackedCopy, { kind: "member_photo", userId: cmd.userId, uploadObjectPath: cmd.uploadKey })
        .catch((err) => logger.warn({ err }, "[memberPictures] an unused engine copy could not be deleted yet; the engine cleanup retries it"));
    }
  }
}

/** What a member's photo shows, as the existing person-or-pet check reads it. */
export type MemberPhotoSubject = "person" | "pet";

/**
 * The person-or-pet check on one of the member's own photos, shared by the
 * picture command and the flow's photo preparation (plan
 * PLAN_PHASE7_AI_PICTURE_FLOW.md, *Photo preparation*). Spends no picture
 * credit and queues nothing. The check is paid, so a pause or the
 * account's stop refuses it; every call actually made records its own cost (a per-call reference), and the
 * upload's cached result records none. Requests that overlap on an unchecked
 * photo each pay, so each is counted toward the account's daily stop (Codex review,
 * PR #1300).
 *
 * Refuses with `photo_unusable` when the photo shows neither one clear person
 * nor a pet, and with `photo_check_failed` when the check could not run
 * (`classificationMethod: "not_analyzed"`): that is a reason to try again,
 * never a verdict on the photo.
 */
/**
 * `friend`: a friend's photo, with its one recorded engine copy.
 * `referenceImageUrl`: an engine copy the caller already made and owns the
 * cleanup of (a stored photo drawn as Someone Else, PLAN_OVERHYPE_WHO_2.md);
 * none is made here then.
 */
export interface MemberPhotoOpts { friend?: boolean; referenceImageUrl?: string }

export async function checkMemberPhoto(userId: string, uploadKey: string, opts: MemberPhotoOpts = {}): Promise<{
  subject: MemberPhotoSubject;
  analysis: SourceImageAnalysis;
  referenceImageUrl: string;
}> {
  const { analysis, referenceImageUrl } = await analyzeMemberPhoto(userId, uploadKey, opts);
  const verdict = verdictOf(analysis);
  if (!verdict) {
    // A failure about this photo will not clear on a retry; one about the
    // check itself may (Issue #1204, item 3).
    if (analysis.checkFailure === "lasting") {
      throw new MemberPictureError("photo_check_failed", "We couldn't open this photo to check it. Try a different photo.", 422);
    }
    throw new MemberPictureError("photo_check_failed", "We couldn't check this photo right now. Try again in a few minutes.", 503);
  }
  if (verdict.subject === "unusable") throw new MemberPictureError("photo_unusable", verdict.reason, 422);
  return { subject: verdict.subject, analysis, referenceImageUrl };
}

/**
 * The member's photo prepared for drawing and its analysis: the stored one
 * when it is current (no vision call), else the paid check. Shared by the live check above and the upload-time check job
 * (lib/memberPictures/photoCheckJob.ts).
 */
/** An engine copy of the member's photo, or the refusal a member reads when it cannot be made. */
async function prepareReference(make: () => Promise<string>, userId: string): Promise<string> {
  try {
    return await make();
  } catch (err) {
    if (err instanceof FriendPhotoUnavailableError) throw friendPhotoRefusal(err.reason);
    logger.warn({ err, userId }, "[memberPictures] the photo could not be prepared for drawing");
    throw new MemberPictureError("temporarily_unavailable", "Your photo could not be prepared right now. Try again shortly.", 503);
  }
}

/**
 * Refuse a stored photo under the minimum the AI can work with, or one whose
 * size cannot be read (retryable, never worded as too small). A size measured
 * here, for a photo recorded as 0 × 0, is recorded: this is a member's own
 * request to use the photo (plan PLAN_MIN_PHOTO_SIZE.md, C9).
 */
export async function assertPhotoBigEnoughForAi(uploadKey: string): Promise<void> {
  const verdict = await storedPhotoVerdict(uploadKey);
  if (verdict.state === "too_small") throw new MemberPictureError(PHOTO_TOO_SMALL_CODE, PHOTO_TOO_SMALL_MESSAGE, 422);
  if (verdict.state === "unreadable") throw new MemberPictureError(PHOTO_SIZE_UNREADABLE_CODE, PHOTO_SIZE_UNREADABLE_MESSAGE, 503);
}

export async function analyzeMemberPhoto(userId: string, uploadKey: string, opts: MemberPhotoOpts = {}): Promise<{
  analysis: SourceImageAnalysis;
  referenceImageUrl: string;
}> {
  // Every send of a stored photo to an outside service passes here, and none
  // goes without the member's recorded confirmation for that photo (launch
  // Phase 14, increment 5): an AI Image, its photo check, the background
  // subject check. A friend's photo is confirmed at its upload like any other.
  if (!(await isPhotoConfirmed(userId, uploadKey))) {
    throw new MemberPictureError("photo_confirmation_required", "Confirm this photo before using it.", 409);
  }
  // Nor does any photo under the minimum the AI can work with (plan PLAN_MIN_PHOTO_SIZE.md).
  await assertPhotoBigEnoughForAi(uploadKey);
  // Paused: refused before the photo is copied to the engine's storage, so a
  // check waiting for the resume uploads nothing (launch Phase 11, increment 4).
  if (!opts.referenceImageUrl) {
    try { await assertAiAllowed(userId); } catch (err) { throw asPausedRefusal(err); }
  }
  // The member's photo, at the size the engines are priced for, where the
  // photo check and the engine can fetch it. A friend's photo has one tracked
  // copy on its own short lifetime, and none once it closes (plan PLAN_OVERHYPE_WHO.md, C3).
  const referenceImageUrl = opts.referenceImageUrl
    ?? await prepareReference(() => (opts.friend ? friendReferenceUrl(uploadKey, userId) : uploadMemberReference(uploadKey, { userId, kind: "member_photo" })), userId);
  let analysis: SourceImageAnalysis;
  try {
    analysis = await withCostContext({ kind: "photo_check", accountId: userId }, () => analyzeSourceImage({ uploadedObjectPath: uploadKey, imageUrl: referenceImageUrl }, {
      onPaidCheck: () => recordCost({
        userId, jobType: "image", endpointId: PHOTO_CHECK_ENDPOINT.endpointId,
        unitPriceAtCreation: PHOTO_CHECK_ENDPOINT.estimatedCostUsdPerCall, billingUnits: 1,
        computedCostUsd: PHOTO_CHECK_ENDPOINT.estimatedCostUsdPerCall, pricingFetchedAt: new Date(),
        jobReferenceId: `check:photo:${createHash("sha256").update(uploadKey).digest("hex")}:${randomUUID()}`, isEstimated: true,
      }),
    }));
  } catch (err) {
    throw asPausedRefusal(err);
  }
  return { analysis, referenceImageUrl };
}
