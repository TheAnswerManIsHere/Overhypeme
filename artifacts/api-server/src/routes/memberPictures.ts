/**
 * @purpose A verified member's AI pictures (launch Phase 7, increment 2; plan PLAN_PHASE7_IMAGE_OFFERING.md §2): what a fact offers to draw (its gags with their examples, and the member's credits), the command that makes one picture, and each picture's progress, its failure in words with its credit returned, and its image to its owner alone.
 * @subsystem visual-pipeline
 *
 *   GET  /api/facts/:factId/picture-options              the gags offered, their examples, the balance
 *   GET  /api/member-pictures/examples/:attemptId/image  an offered gag's approved example
 *   GET  /api/member-pictures/examples/:attemptId/cutout its saved copy with the face cut-out baked in (#1910)
 *   POST /api/facts/:factId/member-pictures              make one picture (one credit)
 *   POST /api/member-pictures/photo-check                whether an owned photo shows a person or a pet (no credit)
 *   GET  /api/member-pictures                            the member's pictures not yet finished, and recent ones
 *   GET  /api/member-pictures/typical-time?look=         how long a new one in that look usually takes
 *   GET  /api/member-pictures/:attemptId                 one picture's state
 *
 * A finished picture is served through `GET /api/overhypes/ai-user/image`, which
 * checks the caller's live `user_ai_images` row. Signed-in, verified members
 * only: `requireEligibleActor` refuses a state-changing request from anyone
 * else, and every route here checks the session itself.
 */
import { rowRestricted } from "../lib/reports/restrictions";
import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { creditLedgerTable, db, imagePromptAttemptsTable, imageGenerationRequestsTable, userAiImagesTable } from "@workspace/db";
import { availableGags, exampleCutoutPath, exampleImagePath } from "../lib/gags/resolver";
import { sendOfferedCutout, sendOfferedExample, validFaceMasks } from "../lib/gags/exampleImage";
import { creditBalance, nextPictureIsFree } from "../lib/credits/ledger";
import { readCreditMode } from "../lib/credits/mode";
import { returnedPictures } from "../lib/credits/pictures";
import { MEMBER_PICTURE_IN_PROGRESS } from "../lib/imagePromptAttempts";
import { checkMemberPhoto, MemberPictureError, requestMemberPicture, type MemberPictureShape } from "../lib/memberPictures/command";
import { userOwnsUpload } from "../lib/uploadOwnership";
import { memberFailureWords } from "../lib/memberPictures/failures";
import type { MemberPacing } from "../lib/memberPictures/pacing";
import { typicalTimeForLook } from "../lib/memberPictures/typicalTime";
import { showOrdinals, showSeed } from "../lib/memberPictures/show";
import { liveContent } from "../lib/contentVisibility";
import { setNoStore } from "../lib/cacheHeaders";
import { can, principalFromRequest } from "../lib/featureAccess";
import { countryOf, someoneElseAvailability } from "../lib/memberPictures/someoneElse";
import { offeredOutfits, outfitAccessFor } from "../lib/memberPictures/outfits";
import { activeMembersOnlyLooks, lookAccessFor } from "../lib/memberPictures/looks";

const router: IRouter = Router();

/**
 * A picture refusal's body. Every MemberPictureError sentence is written for the member (some name a
 * count or the photo's problem), so it is the declared member-facing text; request_reused is a
 * caller's bug and never shown (Phase 17, increment 1). An unconfirmed photo is named, so the page can
 * ask and try again (launch Phase 14, increment 5).
 */
function pictureRefusal(err: MemberPictureError, uploadKey: unknown): Record<string, unknown> {
  return {
    error: err.code, message: err.message,
    ...(err.code === "request_reused" ? {} : { memberMessage: err.message }),
    ...(err.code === "photo_confirmation_required" ? { uploadKey } : {}),
  };
}

const idParam = z.coerce.number().int().positive();

/** The simple pronoun pair the server accepts for a pet's, a caption's or someone else's pronouns (`she/her`). */
const simplePronounPair = z.string().regex(/^\s*[a-z]+\/[a-z]+\s*$/i);

const commandBody = z.object({
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  gagId: z.number().int().positive().nullable().optional(),
  uploadKey: z.string().regex(/^\/objects\//).max(500),
  lookStyleId: z.string().max(64).nullable().optional(),
  // An outfit's id, never a picture or words.
  outfitId: z.string().max(64).nullable().optional(),
  subject: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("me") }),
    z.object({
      kind: z.literal("pet"),
      name: z.string().trim().min(1).max(40),
      pronouns: simplePronounPair.nullable().optional(),
    }),
    // Someone Else (plan PLAN_OVERHYPE_WHO.md): a friend's photo, their name and
    // pronouns, and the confirmation the member ticked for this request.
    z.object({
      kind: z.literal("someone"),
      name: z.string().trim().min(1).max(40),
      pronouns: simplePronounPair.nullable().optional(),
      consent: z.enum(["person", "pet"]).nullable().optional(),
      // The tick's wording version the page showed (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 5).
      consentVersion: z.string().trim().min(1).max(40).optional(),
    }),
  ]),
  aspectRatio: z.enum(["landscape", "square", "portrait"]).optional(),
  // The name the Overhype's caption carries; never used to draw (plan PLAN_PHASE7_AI_PICTURE_FLOW.md).
  caption: z.object({
    name: z.string().trim().min(1).max(40),
    pronouns: simplePronounPair.nullable().optional(),
    // The member chose this caption, rather than leaving it to follow the subject.
    chosen: z.literal(true).optional(),
  }).nullable().optional(),
  // Sent by a page from before 2026-12-24 and never obeyed: a new AI Image starts private (plan PLAN_ONE_BUILDER.md, Q6: 1).
  isPublic: z.boolean().optional(),
  // Whether the AI Image's marked copy carries "overhype.me" (Q41); false needs `remove_watermark`.
  watermark: z.boolean().optional(),
});

const photoCheckBody = z.object({ uploadKey: z.string().regex(/^\/objects\//).max(500) });

type Shape = MemberPictureShape;

/** A picture's state as the member sees it (`docs/ai-context/async-ui-status.md`). */
export interface MemberPictureState {
  attemptId: number;
  factId: number;
  status: "queued" | "drawing" | "done" | "failed";
  /** In words, when failed. */
  reason: string | null;
  /** True once a failed picture's credit is back on the balance. */
  creditReturned: boolean;
  /** The finished picture, when done. */
  aiImageId: number | null;
  imageUrl: string | null;
  /**
   * Hidden while a report is reviewed (launch Phase 9, increment 2; Q8: 1):
   * still listed, marked, with no picture, page or reuse.
   */
  hiddenForReview?: true;
  /** The shape it was drawn in (its stored render controls). */
  aspectRatio: Shape;
  /**
   * The name and pronouns its Overhype caption was meant to carry, and `chosen`
   * when the member chose them; null for a picture made before it was recorded.
   */
  caption: { name: string; pronouns: string | null; chosen?: true } | null;
  /** The finished AI Image's own page slug (`/i/:slug`), when done and live. */
  slug: string | null;
  /** When it was asked for: the drawing screen's timer counts from here (plan PLAN_OVERHYPE_WHO.md, C6). */
  createdAt: string;
  /** The gag it draws, so the drawing screen shows that gag's example and never the form's current one (C6). */
  gagId: number | null;
  /** Who it draws, in full, when recorded (C2); null on older pictures. */
  subject: { kind: "me" | "pet" | "someone"; name: string; pronouns: string | null } | null;
  /**
   * The drawing screen's show (plan PLAN_DRAWING_SHOW.md). `pacing` is the
   * typical time its engine had when it was asked for, stored then and never
   * changed; null when the engine was not yet measured. `serverNow` lets the
   * screen count elapsed time without trusting the device clock. `showOrdinal`
   * is its zero-based place among the member's pictures since the show began,
   * which deals its animation and phrase set from the member's own shuffle,
   * `showSeed`; null for an older picture.
   * `figure` is what its animation forms: a pet for any picture of an animal,
   * a friend's pet included.
   */
  pacing: MemberPacing | null;
  serverNow: string;
  showOrdinal: number | null;
  showSeed: number;
  figure: "human" | "pet";
}

function shapeOf(renderControls: unknown): Shape {
  const a = (renderControls as { aspectRatio?: unknown } | null)?.aspectRatio;
  return a === "landscape" || a === "square" || a === "portrait" ? a : "portrait";
}

async function statesFor(userId: string, attemptIds: number[] | null, limit = 20): Promise<MemberPictureState[]> {
  const columns = {
    id: imagePromptAttemptsTable.id,
    factId: imagePromptAttemptsTable.factId,
    error: imagePromptAttemptsTable.error,
    errorCode: imagePromptAttemptsTable.errorCode,
    compiledPrompt: imagePromptAttemptsTable.compiledPrompt,
    generatedImageObjectPath: imagePromptAttemptsTable.generatedImageObjectPath,
    renderControls: imagePromptAttemptsTable.renderControls,
    memberCaption: imagePromptAttemptsTable.memberCaption,
    memberSubject: imagePromptAttemptsTable.memberSubject,
    gagId: imagePromptAttemptsTable.gagId,
    createdAt: imagePromptAttemptsTable.createdAt,
    memberPacing: imagePromptAttemptsTable.memberPacing,
    subjectRenderMode: imagePromptAttemptsTable.subjectRenderMode,
  };
  const mine = and(eq(imagePromptAttemptsTable.userId, userId), isNotNull(imagePromptAttemptsTable.memberRequestId));
  let rows;
  if (attemptIds) {
    rows = await db.select(columns).from(imagePromptAttemptsTable)
      .where(and(mine, inArray(imagePromptAttemptsTable.id, attemptIds)));
  } else {
    // The list: every picture still in progress (at most the in-progress cap),
    // however many newer ones there are, plus the most recently changed ones,
    // so a picture that finished or failed late is shown on the member's next
    // visit (Issue #1299, the recorded gap from PR #1300's review).
    const [inProgress, recent] = await Promise.all([
      db.select(columns).from(imagePromptAttemptsTable).where(and(mine, MEMBER_PICTURE_IN_PROGRESS)),
      db.select(columns).from(imagePromptAttemptsTable).where(mine)
        .orderBy(desc(imagePromptAttemptsTable.updatedAt), desc(imagePromptAttemptsTable.id)).limit(limit),
    ]);
    const byId = new Map([...inProgress, ...recent].map((r) => [r.id, r]));
    rows = [...byId.values()];
  }
  rows.sort((a, b) => b.id - a.id);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [delivered, submitted, returned, ordinals] = await Promise.all([
    db.select({ id: userAiImagesTable.id, attemptId: userAiImagesTable.attemptId, storagePath: userAiImagesTable.storagePath, slug: userAiImagesTable.permalinkSlug, isLive: liveContent(userAiImagesTable), restricted: rowRestricted("ai_image") })
      .from(userAiImagesTable).where(inArray(userAiImagesTable.attemptId, ids)),
    db.select({ attemptId: imageGenerationRequestsTable.attemptId })
      .from(imageGenerationRequestsTable).where(inArray(imageGenerationRequestsTable.attemptId, ids)),
    returnedPictures(ids, db),
    showOrdinals(userId, ids),
  ]);
  const serverNow = new Date().toISOString();
  const seed = showSeed(userId);
  const deliveredBy = new Map(delivered.map((d) => [d.attemptId, d]));
  const drawing = new Set(submitted.map((s) => s.attemptId));
  const out: MemberPictureState[] = [];
  for (const r of rows) {
    const d = deliveredBy.get(r.id);
    const base = {
      attemptId: r.id, factId: r.factId, createdAt: r.createdAt.toISOString(), aiImageId: null, imageUrl: null, reason: null, creditReturned: false,
      aspectRatio: shapeOf(r.renderControls), caption: r.memberCaption ?? null, slug: null,
      gagId: r.gagId ?? null, subject: r.memberSubject ?? null,
      pacing: r.memberPacing ?? null, serverNow, showOrdinal: ordinals.get(r.id) ?? null, showSeed: seed,
      figure: r.subjectRenderMode === "nonhuman_subject_i2i" ? "pet" as const : "human" as const,
    };
    if (d && d.restricted) {
      out.push({ ...base, status: "done", aiImageId: d.id, hiddenForReview: true });
    } else if (d) {
      out.push({ ...base, status: "done", aiImageId: d.id, imageUrl: d.isLive ? `/api/overhypes/ai-user/image?storagePath=${encodeURIComponent(d.storagePath)}` : null, slug: d.isLive ? d.slug : null });
    } else if (r.generatedImageObjectPath) {
      // Delivered, and the member's copy since removed (deleted and purged):
      // still finished, with nothing to show. Delivery is the attempt's record,
      // never the presence of the member's copy (Codex review, PR #1300).
      out.push({ ...base, status: "done" });
    } else if (r.error || returned.has(r.id)) {
      // A returned picture reads failed whatever its error column holds.
      out.push({ ...base, status: "failed", reason: memberFailureWords(r.errorCode), creditReturned: returned.has(r.id) });
    } else {
      out.push({ ...base, status: r.compiledPrompt && drawing.has(r.id) ? "drawing" : "queued" });
    }
  }
  return out;
}

router.get("/facts/:factId/picture-options", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const factId = idParam.safeParse(req.params["factId"]);
  if (!factId.success) { res.status(400).json({ error: "Invalid fact" }); return; }
  const live = await readCreditMode(db); // one read for both credit readers
  const [gags, credits, nextIsFree, someoneElse, styledLooks, membersOnly, virtualOutfits] = await Promise.all([
    availableGags(factId.data), creditBalance(req.user.id, db, live), nextPictureIsFree(req.user.id, db, live), someoneElseAvailability(req),
    can(principalFromRequest(req), "styled_looks"), activeMembersOnlyLooks(), can(principalFromRequest(req), "virtual_outfits"),
  ]);
  // An example with a placed oval is shown as its saved copy with the oval baked in (#1910).
  const placed = await validFaceMasks(gags.flatMap((g) => Object.values(g.examples)).filter((id): id is number => id != null));
  const exampleUrl = (id: number | null) => (id == null ? null : placed.has(id) ? exampleCutoutPath(id) : exampleImagePath(id));
  res.json({
    gags: gags.map((g) => ({
      gagId: g.gagId,
      slot: g.slot,
      // The reviewed one-line description, tokens unrendered: the flow renders
      // it with the picture subject's name and pronouns.
      description: g.description,
      examples: {
        male: exampleUrl(g.examples.male),
        female: exampleUrl(g.examples.female),
        pet: exampleUrl(g.examples.pet),
      },
    })),
    // The picker offers a choice only where there is one (plan §2).
    choice: gags.length > 1,
    credits,
    // The next picture draws the oldest lot: "your free picture" when that is the free credit.
    nextIsFree,
    // Whether the page offers Someone Else, decided here and never by the page
    // (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1): the switch and the
    // request's country. The reason is shown only when it is the country.
    someoneElse,
    // Which looks this member may not pick now, and whether their free picture opens them (Phase 17 plan 3,
    // L4): the same predicate the command's early check uses. The page never derives a lock from the tier.
    looks: lookAccessFor(membersOnly.map((l) => l.id), { styledLooks, nextIsFree }),
    // The outfits, for every member to look at, and whether this one may wear them on their next picture (Issue
    // #2281): the same rule the command and the spend decide by.
    outfits: offeredOutfits(),
    outfitAccess: outfitAccessFor({ virtualOutfits, nextIsFree }),
  });
});

// Public and cacheable (Launch Phase 7, increment 3, "Examples in public"): a
// signed-out visitor sees each fact's examples on its page. It serves an
// attempt only while it is an offered gag's approved example, so a draft
// example, a removed gag's and an inactive fact's are never reachable here;
// the short cache bounds how long a just-withdrawn one lingers in a browser.
router.get("/member-pictures/examples/:attemptId/cutout", async (req: Request, res: Response) => {
  const attemptId = idParam.safeParse(req.params["attemptId"]);
  if (!attemptId.success) { setNoStore(res); res.status(400).json({ error: "Invalid example" }); return; }
  await sendOfferedCutout(req, res, attemptId.data);
});

router.get("/member-pictures/examples/:attemptId/image", async (req: Request, res: Response) => {
  const attemptId = idParam.safeParse(req.params["attemptId"]);
  if (!attemptId.success) { setNoStore(res); res.status(400).json({ error: "Invalid example" }); return; }
  await sendOfferedExample(req, res, attemptId.data);
});

router.post("/facts/:factId/member-pictures", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const factId = idParam.safeParse(req.params["factId"]);
  const body = commandBody.safeParse(req.body);
  if (!factId.success || !body.success) {
    res.status(400).json({ error: "invalid_input", details: body.success ? undefined : body.error.flatten() });
    return;
  }
  try {
    const handle = await requestMemberPicture({
      userId: req.user.id,
      requestId: body.data.requestId,
      factId: factId.data,
      gagId: body.data.gagId ?? null,
      uploadKey: body.data.uploadKey,
      lookStyleId: body.data.lookStyleId ?? null,
      ...(body.data.outfitId ? { outfitId: body.data.outfitId } : {}),
      subject: body.data.subject.kind === "pet"
        ? { kind: "pet", name: body.data.subject.name, pronouns: body.data.subject.pronouns?.trim().toLowerCase() ?? null }
        : body.data.subject.kind === "someone"
          ? {
            kind: "someone", name: body.data.subject.name, pronouns: body.data.subject.pronouns?.trim().toLowerCase() ?? null, consent: body.data.subject.consent ?? null,
            ...(body.data.subject.consentVersion ? { consentVersion: body.data.subject.consentVersion } : {}),
          }
          : { kind: "me" },
      aspectRatio: body.data.aspectRatio ?? "portrait",
      caption: body.data.caption
        ? {
          name: body.data.caption.name,
          pronouns: body.data.caption.pronouns?.trim().toLowerCase() ?? null,
          // Recorded only when true, so a caption without it fingerprints and stores as before.
          ...(body.data.caption.chosen ? { chosen: true as const } : {}),
        }
        : null,
      ...(body.data.isPublic !== undefined ? { isPublic: body.data.isPublic } : {}),
      ...(body.data.watermark !== undefined ? { watermark: body.data.watermark } : {}),
      mayRemoveWatermark: body.data.watermark === false ? await can(principalFromRequest(req), "remove_watermark") : false,
      // Read once, here, at admission (Phase 17 plan 3, L3).
      mayUseStyledLooks: await can(principalFromRequest(req), "styled_looks"),
      mayWearOutfits: body.data.outfitId ? await can(principalFromRequest(req), "virtual_outfits") : false,
      country: countryOf(req),
    });
    const [state] = await statesFor(req.user.id, [handle.attemptId]);
    res.status(handle.created ? 202 : 200).json({ picture: state, credits: await creditBalance(req.user.id) });
  } catch (err) {
    if (err instanceof MemberPictureError) {
      res.status(err.status).json(pictureRefusal(err, body.data.uploadKey));
      return;
    }
    throw err;
  }
});

/**
 * The flow's photo preparation (plan PLAN_PHASE7_AI_PICTURE_FLOW.md): whether
 * one of the member's own photos shows a person or a pet, before anything is
 * asked about the subject. Spends no credit and queues no picture; the paid
 * check stops with a pause or the account's daily stop and records its cost, and a photo already checked
 * answers from its cache. 422 when the photo cannot be used, 503
 * `photo_check_failed` when the check could not run (try again).
 */
router.post("/member-pictures/photo-check", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const body = photoCheckBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "invalid_input" }); return; }
  if (!(await userOwnsUpload(body.data.uploadKey, req.user.id))) {
    res.status(403).json({ error: "upload_not_owned", message: "Choose one of your own photos." });
    return;
  }
  try {
    const { subject } = await checkMemberPhoto(req.user.id, body.data.uploadKey);
    res.json({ uploadKey: body.data.uploadKey, subject });
  } catch (err) {
    if (err instanceof MemberPictureError) {
      res.status(err.status).json(pictureRefusal(err, body.data.uploadKey));
      return;
    }
    throw err;
  }
});

router.get("/member-pictures", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const [pictures, credits] = await Promise.all([statesFor(req.user.id, null), creditBalance(req.user.id)]);
  res.json({ pictures, credits });
});

// The AI Image page's "How it works" card (plan PLAN_OVERHYPE_GUIDANCE.md):
// the measured typical time of the engine a new picture in this look would be
// routed to, or null. Registered before `/:attemptId`, which would read the
// path as an id.
const typicalTimeQuery = z.object({ look: z.string().trim().min(1).max(64).optional() });
router.get("/member-pictures/typical-time", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const q = typicalTimeQuery.safeParse(req.query);
  if (!q.success) { res.status(400).json({ error: "Invalid look" }); return; }
  const pacing: MemberPacing | null = await typicalTimeForLook(q.data.look ?? null);
  res.json({ pacing });
});

router.get("/member-pictures/:attemptId", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const attemptId = idParam.safeParse(req.params["attemptId"]);
  if (!attemptId.success) { res.status(400).json({ error: "Invalid picture" }); return; }
  const [[state], credits] = await Promise.all([statesFor(req.user.id, [attemptId.data]), creditBalance(req.user.id)]);
  if (!state) { res.status(404).json({ error: "Picture not found" }); return; }
  res.json({ picture: state, credits });
});

export default router;
