/**
 * The AI Image API as the screens read it (launch Phase 7; plans
 * docs/plans/PLAN_PHASE7_AI_PICTURE_FLOW.md and PLAN_PHASE7_OVERHYPES.md). One
 * home for the shapes the server returns (routes/memberPictures.ts,
 * routes/aiImages.ts and the photo check in routes/users.ts) and the query
 * keys the AI Image page, its own page, the builder's picker and My content
 * share, so an AI Image that finishes in one place is re-read in the others.
 */
import { missingOf } from "@/components/MissingItem";
import { makingPath } from "@/lib/makingAddress";
import type { AspectRatio } from "@/components/overhype-builder/types";
import type { AiAccountRefusalCode } from "@workspace/api-zod";
import type { ReactionCounts, ViewerReactions } from "@workspace/api-client-react";
import { toStorageUrl } from "@/components/overhype-builder/integration/sourceKinds";
import type { VisibilityCopy } from "@/components/overhype-builder/copy";
import { FailedRequest, failureOf } from "@/lib/failure-copy";

export interface GagOption {
  gagId: number;
  slot: number;
  /** The reviewed one-line description, tokens unrendered; null while there is none. */
  description: string | null;
  examples: { male: string | null; female: string | null; pet: string | null };
}

export interface PictureOptions {
  gags: GagOption[];
  choice: boolean;
  credits: number;
  nextIsFree: boolean;
  /**
   * Whether Someone Else is offered to this member here and now (plan
   * PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1): the server's decision from
   * its switch and the request's country, never the page's. `message` is set
   * when the reason is the country or the account (increment 4). Absent from an older server: not offered.
   */
  someoneElse?: {
    available: boolean; reason: "off" | "location" | "account" | null; message: string | null;
    /** The tick's words and version (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 5): shown as served, and the version sent back. */
    tick?: { version: string; person: string; pet: string };
  };
  /**
   * Members-only looks (Phase 17 plan 3, L4): the looks this member may not pick now, and whether their free
   * AI Image opens every look. The server's answer; the page never derives a lock from the tier. Absent from
   * an older server: nothing locked.
   */
  looks?: { locked: string[]; freePictureOpensLooks: boolean };
  /** The outfits the star can wear (Issue #2281). None, or absent: the step is not shown. */
  outfits?: OutfitOption[];
  /** Whether this member's next picture may wear one, and whether only their free one can: the server's answer. */
  outfitAccess?: { locked: boolean; freePictureOpensOutfits: boolean };
}

export interface OutfitOption {
  id: string;
  label: string;
  /** The type it is shown under. */
  group: string;
  /** Whose photo it can go on. */
  fits: "person" | "pet";
  imagePath: string;
}

export interface LookStyle {
  id: string;
  label: string;
  description: string;
  previewImagePath: string | null;
}

export interface MemberPictureState {
  attemptId: number;
  factId: number;
  status: "queued" | "drawing" | "done" | "failed";
  reason: string | null;
  creditReturned: boolean;
  aiImageId: number | null;
  imageUrl: string | null;
  /** The shape it was drawn in. Absent only on a state read before the server recorded it. */
  aspectRatio?: AspectRatio;
  /** The name its Overhype caption was meant to carry, and `chosen` when the member chose it; null for a picture made before it was recorded. */
  caption?: { name: string; pronouns: string | null; chosen?: true } | null;
  /** Its own page's slug (`/i/:slug`), once done and live. */
  slug?: string | null;
  /** When it was asked for: the drawing screen's timer counts from here (plan PLAN_OVERHYPE_WHO.md, C6). */
  createdAt: string;
  /** The gag it draws, so the drawing screen shows that gag's example. Absent on a state from an older server. */
  gagId?: number | null;
  /** Who it draws, in full; null on a picture made before it was recorded. */
  subject?: { kind: "me" | "pet" | "someone"; name: string; pronouns: string | null } | null;
  /**
   * The drawing screen's show (plan PLAN_DRAWING_SHOW.md). Absent only on a
   * state from an older server, which the screen treats as unmeasured, the
   * server's time as the device's, an older picture and a human figure.
   */
  /** Its engine's typical time when it was asked for, stored then; null when not yet measured. */
  pacing?: MemberPacing | null;
  /** The server's time at this read: elapsed time is counted on it, never the device's clock. */
  serverNow?: string;
  /** Its zero-based place among the member's pictures since the show began; null for an older picture. */
  showOrdinal?: number | null;
  /** The member's own shuffle of the show's decks. */
  showSeed?: number;
  /** What its animation forms. */
  figure?: "human" | "pet";
}

/** A picture's stored pacing: its engine's median and 90th-percentile wait, in milliseconds. */
export interface MemberPacing { medianMs: number; p90Ms: number }

/** A picture still on its way: queued or drawing. */
export function isInFlight(p: Pick<MemberPictureState, "status">): boolean {
  return p.status === "queued" || p.status === "drawing";
}

export const STATUS_WORDS: Record<MemberPictureState["status"], string> = {
  queued: "Waiting to start drawing…",
  drawing: "Drawing your AI Image…",
  done: "Your AI Image is ready.",
  failed: "This AI Image couldn't be made.",
};

export const pictureKeys = {
  /** Every fact's options at once: the cost, the balance and the members-only looks. */
  everyOptions: ["member-pictures", "options"] as const,
  options: (factId: string) => ["member-pictures", "options", factId] as const,
  looks: ["member-pictures", "looks"] as const,
  list: ["member-pictures", "list"] as const,
  one: (attemptId: number | null) => ["member-pictures", "one", attemptId] as const,
  finished: (factId: string) => ["member-pictures", "finished", factId] as const,
  photoCheck: (uploadKey: string) => ["member-pictures", "photo-check", uploadKey] as const,
  typicalTime: (lookStyleId: string | null) => ["member-pictures", "typical-time", lookStyleId ?? ""] as const,
  aiImage: (slug: string) => ["ai-images", slug] as const,
};

/**
 * A failed picture request, recognised (status, code, the declared member-facing text) for
 * failureCopy; it never carries the server's own error text (Phase 17, increment 1).
 */
export class PictureRequestError extends FailedRequest {
  get status(): number { return this.failure.status ?? 0; }
  get code(): string | null { return this.failure.code; }
}

async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new PictureRequestError(failureOf(res.status, body));
  return body as T;
}

export function fetchPictureOptions(factId: string): Promise<PictureOptions> {
  return fetch(`/api/facts/${encodeURIComponent(factId)}/picture-options`, { credentials: "include" })
    .then((r) => readJson<PictureOptions>(r));
}

/** How long a new AI Image in this look usually takes: its engine's measured time, or null before it is measured (plan PLAN_OVERHYPE_GUIDANCE.md). */
export function fetchTypicalTime(lookStyleId: string | null): Promise<MemberPacing | null> {
  const q = lookStyleId ? `?${new URLSearchParams({ look: lookStyleId })}` : "";
  return fetch(`/api/member-pictures/typical-time${q}`, { credentials: "include" })
    .then((r) => readJson<{ pacing: MemberPacing | null }>(r))
    .then((b) => b.pacing ?? null);
}

export function fetchLookStyles(): Promise<LookStyle[]> {
  return fetch("/api/look-styles", { credentials: "include" })
    .then((r) => readJson<LookStyle[]>(r));
}

export function fetchMemberPictures(): Promise<{ pictures: MemberPictureState[]; credits: number }> {
  return fetch("/api/member-pictures", { credentials: "include" })
    .then((r) => readJson<{ pictures: MemberPictureState[]; credits: number }>(r));
}

export function fetchMemberPicture(attemptId: number): Promise<{ picture: MemberPictureState; credits: number }> {
  return fetch(`/api/member-pictures/${attemptId}`, { credentials: "include" })
    .then((r) => readJson<{ picture: MemberPictureState; credits: number }>(r));
}

/** A photo's stored subject check (plan PLAN_PHASE7_OVERHYPES.md §1): asked when it was uploaded, then only read. */
export type StoredSubjectCheck =
  | { state: "checked"; subject: "person" | "pet" }
  | { state: "checked"; subject: "unusable"; reason: string }
  /** `waitingUntil`: not running; the account's AI work is stopped until then (Issue #2071). */
  | { state: "pending"; waitingUntil?: string }
  | { state: "failed"; lasting?: true }
  | { state: "unchecked" };

/** A photo's stored check, read only: never starts one. */
export function readPhotoCheck(uploadKey: string): Promise<StoredSubjectCheck> {
  return fetch(`/api/users/me/uploads/subject-check?${new URLSearchParams({ path: uploadKey })}`, { credentials: "include" })
    .then((r) => readJson<{ subjectCheck: StoredSubjectCheck }>(r))
    .then((b) => b.subjectCheck);
}

/** Check again: asks for a photo's check once, on the member's press. Answers the photo's state. */
export function requestPhotoCheck(uploadKey: string): Promise<StoredSubjectCheck> {
  return fetch("/api/users/me/uploads/subject-check", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: uploadKey }),
  }).then((r) => readJson<{ subjectCheck: StoredSubjectCheck }>(r))
    .then((b) => b.subjectCheck);
}

/** The words of an AI Image's public/private switch, on its own page. */
export const AI_IMAGE_VISIBILITY_COPY = {
  groupLabel: "Who can see this AI Image",
  privateHelper: "Only you. The link won't open for anyone else.",
  subject: "ai-image",
} satisfies VisibilityCopy;

/** The AI Image page for a fact (`/facts/:id/ai-image`), optionally starting on a gag, or on "Someone else" (`?who=someone`). */
export function aiImagePagePath(factId: string | number, opts: { gagId?: number; who?: "someone" } = {}): string {
  const q = new URLSearchParams();
  if (opts.gagId) q.set("gag", String(opts.gagId));
  if (opts.who) q.set("who", opts.who);
  const qs = q.toString();
  return `${makingPath("ai-image", factId)}${qs ? `?${qs}` : ""}`;
}

/** An AI Image's own page, as `GET /api/ai-images/:slug` answers it. The owner's fields are present only for the owner. */
/** Why an AI Image's fact is off the site (Phase 17 plan 1, Amendment 1): the server's one reading of it. */
export type FactOff = "pulled" | "held" | "removed";

export interface AiImageView {
  /** The reaction row's target id. */
  id: number;
  slug: string;
  factId: number;
  /** The fact, read in the name and pronouns it was drawn with: the share copy's and the image's alt text. Null while a report keeps the fact's words withheld. */
  factText: string | null;
  /** What `factText` was rendered from, for the shared renderer (#1384); null when `factText` is the neutral text. */
  factReading?: { template: string; name: string; pronouns: string } | null;
  /**
   * Why its fact is off the site, when it is (Phase 17 plan 1, Amendment 1): then only its owner gets the
   * page, and nothing on it may put the AI Image in front of anyone else.
   */
  factOff?: FactOff | null;
  imageUrl: string;
  /** "Made with AI" is drawn into the picture; false only for one made before marked copies (#1398). */
  marked?: boolean;
  aspectRatio: AspectRatio;
  isPublic: boolean;
  ownerName: string | null;
  /** The creator page the owner's name links to (launch Phase 6, increment 5). */
  ownerHandle?: string | null;
  /** The owner carries the Legendary mark beside their name (Phase 17, increment 5). */
  ownerLegendary?: boolean;
  createdAt: string;
  reactionCounts: ReactionCounts;
  reactionTotal: number;
  viewerReactions: ViewerReactions;
  /** The viewer owns it: the reaction row shows counts only (Phase 17, increment 3). */
  viewerOwns: boolean;
  isOwner: boolean;
  /** Drawn of someone else: the page tells search engines not to index it (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7). */
  noIndex?: boolean;
  aiImageId?: number;
  drawnAs?: { name: string; pronouns: string | null } | null;
  canMakePrivate?: boolean;
  /** The owner's monthly redo for this picture (Phase 17 plan 2, C7): the server's one rule, read as it stands now. */
  redo?: AiImageRedo;
  /** "Max it" made a larger version (Phase 17 plan 3, M7): the "Maxed" label. */
  maxed?: boolean;
  /** What the full-screen view and a download open: the larger version once maxed, else the same as `imageUrl`. */
  fullImageUrl?: string;
  /** The owner's "Max it" for this picture (M10): the server's one rule, read as it stands now. */
  maxIt?: AiImageMaxIt;
}

/** Why "Max it" cannot start now: the server's reasons (`lib/enlargements/start.ts`). */
export type MaxItReason =
  | "not_found" | "not_entitled" | "not_available" | "over_limit" | "ai_paused" | AiAccountRefusalCode
  | "off" | "location" | "account"
  // The size rule (PLAN_PHASE17_MEME_MAXIT.md D3; Q5: 2, Q101: 1, Q108: 1).
  | "too_small" | "not_needed" | "not_needed_final"
  // An Overhype saved before its watermark choice was recorded (Q2: 1).
  | "before_max_it"
  // An Overhype its source's enlargement could not make larger (Q1: 1, David 2026-12-18).
  | "already_largest";

export interface AiImageMaxIt {
  /** The picture's latest run. */
  run: "none" | "queued" | "running" | "done" | "failed";
  /** Member words for a failed run. */
  failure: string | null;
  available: boolean;
  reason: MaxItReason | null;
  /** "Max it anyway" is offered: the only reason is `not_needed` (D3). */
  canOverride?: boolean;
  entitled: boolean;
  allowance: { per: "day" | "month"; limit: number; used: number; renewsAt: string } | null;
}

/** A refused "Max it", with the server's reason and when the allowance renews. */
export class MaxItRefusedError extends Error {
  constructor(readonly reason: MaxItReason, readonly renewsAt: string | null) {
    super(`max it refused: ${reason}`);
    this.name = "MaxItRefusedError";
  }
}

/**
 * Start "Max it" on this AI Image. The request id is made once per confirmation, so a resend after a lost
 * answer is the same run; the server answers a second press with the run the picture already has.
 */
export async function startMaxIt(slug: string, requestId: string, override = false): Promise<{ id: number; state: string }> {
  const body = await postMaxIt(`/api/ai-images/${encodeURIComponent(slug)}/max`, requestId, override);
  if (!body.run) throw new PictureRequestError(failureOf(500, body));
  return body.run;
}

/**
 * Start "Max it" from an Overhype (PLAN_PHASE17_MEME_MAXIT.md D2): the server maxes the Overhype's source, or, once
 * the source is maxed and the Overhype's larger file failed after its free retries, schedules one more, free.
 */
export async function startOverhypeMaxIt(slug: string, requestId: string, override = false): Promise<void> {
  await postMaxIt(`/api/overhypes/${encodeURIComponent(slug)}/max`, requestId, override);
}

/** One press of "Max it": `override` is "Max it anyway" (D3). Throws `MaxItRefusedError` on a refusal. */
async function postMaxIt(url: string, requestId: string, override: boolean): Promise<{ run?: { id: number; state: string }; redraw?: string }> {
  let r: Response;
  try {
    r = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(override ? { requestId, override: true } : { requestId }),
    });
  } catch {
    throw new PictureRequestError(failureOf(null, null));
  }
  const body = (await r.json().catch(() => null)) as { code?: string; reason?: MaxItReason; renewsAt?: string | null; run?: { id: number; state: string }; redraw?: string } | null;
  if (r.status === 403 && body?.code === "MAX_IT_REFUSED" && body.reason) throw new MaxItRefusedError(body.reason, body.renewsAt ?? null);
  if (!r.ok || !body || (!body.run && !body.redraw)) throw new PictureRequestError(failureOf(r.status, body));
  return body;
}

/** Why a picture cannot be returned now: the server's reasons (`lib/credits/redo.ts`). */
export type RedoReason = "not_legendary" | "suspended" | "used" | "not_found" | "before_month" | "request_reused";

export interface AiImageRedo {
  eligible: boolean;
  reason: RedoReason | null;
  legendary: boolean;
  available: boolean;
  /** When the next redo arrives (the member's next membership month); null when not Legendary. */
  nextAt: string | null;
}

/** A refused return, with the server's reason and when the next redo arrives. */
export class RedoRefusedError extends Error {
  constructor(readonly reason: RedoReason, readonly nextAt: string | null) {
    super(`redo refused: ${reason}`);
    this.name = "RedoRefusedError";
  }
}

/**
 * Return this AI Image for 1 Hy. The request id is made once per confirmation, so a retry after a lost answer
 * is the same return: the server answers it with the original success (`applied: false`).
 */
export async function returnAiImageForRedo(slug: string, requestId: string): Promise<{ applied: boolean; balance: number; nextAt: string | null }> {
  let r: Response;
  try {
    r = await fetch(`/api/ai-images/${encodeURIComponent(slug)}/redo`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId }),
    });
  } catch {
    // The request never completed: whether it was made is not known, and the page says to try again (C3).
    throw new PictureRequestError(failureOf(null, null));
  }
  const body = (await r.json().catch(() => null)) as { code?: string; reason?: RedoReason; nextAt?: string | null; applied?: boolean; balance?: number } | null;
  if (r.status === 409 && body?.code === "REDO_REFUSED" && body.reason) throw new RedoRefusedError(body.reason, body.nextAt ?? null);
  if (!r.ok) throw new PictureRequestError(failureOf(r.status, body));
  return { applied: body?.applied === true, balance: body?.balance ?? 0, nextAt: body?.nextAt ?? null };
}

/** The read of one picture's page, the same wherever it is asked for: a load that failed is tried once more, and an answer saying why it is missing is final. */
export const aiImageQuery = (slug: string) => ({
  queryKey: pictureKeys.aiImage(slug),
  queryFn: () => fetchAiImage(slug),
  retry: (count: number, err: unknown) => count < 1 && missingOf(err).kind === "load_failed",
});

/** One AI Image's page; `private` when it is someone else's private one; null when there is none. */
export async function fetchAiImage(slug: string): Promise<AiImageView | "private" | null> {
  const res = await fetch(`/api/ai-images/${encodeURIComponent(slug)}`, { credentials: "include" });
  // A 404 that says the address is malformed keeps its code for the page (Phase 17, increment 2, round 1).
  if (res.status === 404) {
    const b = (await res.json().catch(() => null)) as { code?: string } | null;
    if (b?.code === "BAD_ADDRESS") throw new PictureRequestError(failureOf(404, b));
    return null;
  }
  if (res.status === 403) {
    const b = (await res.json().catch(() => null)) as { private?: boolean } | null;
    if (b?.private) return "private";
    throw new PictureRequestError(failureOf(403, b));
  }
  return readJson<AiImageView>(res);
}

/** The owner's visibility switch. */
export async function setAiImageVisibility(slug: string, isPublic: boolean): Promise<{ isPublic: boolean }> {
  let r: Response;
  try {
    r = await fetch(`/api/ai-images/${encodeURIComponent(slug)}/visibility`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublic }),
    });
  } catch {
    // The request never completed: nothing changed, and the member is told so (no connection).
    throw new PictureRequestError(failureOf(null, null));
  }
  // A refusal (the Legendary gate, the read-only pause) is recognised by its code and worded by the page.
  const body = (await r.json().catch(() => null)) as { isPublic: boolean } | null;
  if (!r.ok) throw new PictureRequestError(failureOf(r.status, body));
  return body as { isPublic: boolean };
}

/** The owner's delete: today's soft-delete of a member picture, by its id. */
export function deleteAiImage(aiImageId: number): Promise<void> {
  return fetch(`/api/users/me/ai-images/${aiImageId}`, { method: "DELETE", credentials: "include" })
    .then((r) => readJson<unknown>(r)).then(() => undefined);
}

/** One of the member's finished pictures (`GET /users/me/ai-images`). */
export interface FinishedPicture {
  id: number;
  storagePath: string;
  /** Its own page's address (`/i/<slug>`), under the list's own name for it. */
  permalinkSlug: string;
}

/** A page of the member's finished pictures of one fact, newest first. */
export function fetchFinishedPictures(factId: string, cursor: string | null): Promise<{ images: FinishedPicture[]; nextCursor: string | null }> {
  const q = new URLSearchParams({ imageType: "member_picture", factId });
  if (cursor) q.set("cursor", cursor);
  return fetch(`/api/users/me/ai-images?${q}`, { credentials: "include" })
    .then((r) => readJson<{ images: FinishedPicture[]; nextCursor: string | null }>(r));
}

/** The URL a style's sample is shown from, or null when it has none. */
export function lookPreviewUrl(path: string | null): string | null {
  if (!path) return null;
  if (path.startsWith("/objects/")) return toStorageUrl(path);
  return path;
}

/** The server accepts only a simple pair (`she/her`) for a name in the image's or a pet's pronouns. */
export function simplePronouns(p: string | null | undefined): string | null {
  return p && /^\s*[a-z]+\/[a-z]+\s*$/i.test(p) ? p.trim().toLowerCase() : null;
}
