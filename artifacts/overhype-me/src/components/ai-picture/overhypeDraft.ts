/**
 * @purpose An unfinished Overhype as it is kept (docs/plans/PLAN_UPGRADE_RETURN.md): only what the member chose, never a default the page filled in, so opening the page and leaving it keeps nothing; the permission tick with exactly what it confirmed; and a request whose answer never came, whole, so it can only ever be sent again as itself.
 * @subsystem visual-pipeline
 */
import type { AspectRatio, MyImageSource } from "@/components/meme-builder/types";
import { amendDraft, draftIds, finishDraft, readDraft } from "@/lib/makingDrafts";
import { FRIEND_PRONOUNS_DEFAULT } from "@/lib/pronouns";
import type { FriendPhoto } from "./FriendPhotoUpload";

/** What a permission tick was given for. It holds only while all of it is still so. */
export interface ConsentFor { photo: string; name: string; kind: string; version: string }

/**
 * One request per confirmation, its id and its body together. `sent`: the
 * choices it was sent with, so that later ones can be told apart; `from`: the
 * other tab's draft it was made from, which it finishes too.
 */
export interface OverhypeRequest { requestId: string; body: Record<string, unknown>; sent?: string; from?: string }

export interface OverhypeDraft {
  who: "me" | "someone";
  /** The photo on screen, and whether the member chose it. The picker's own first pick is kept with other work, and is not work by itself. */
  photo: MyImageSource | null;
  /** With no photo: the one they chose has gone, and only they may choose another. */
  photoPicked: boolean;
  photoTab: "library" | "upload";
  friendPhoto: FriendPhoto | null;
  someoneStored: MyImageSource | null;
  friendName: string;
  friendPronouns: string;
  petName: string;
  petPronouns: string;
  gagId: number | null;
  lookStyleId: string | null;
  /** PROTOTYPE (#2281). Left out when none is chosen, so work kept before outfits existed still reads as the same choices. */
  outfitId?: string;
  shape: AspectRatio;
  isPublic: boolean;
  watermark: boolean;
  consent: ConsentFor | null;
  request: OverhypeRequest | null;
}

export const NOTHING_CHOSEN: OverhypeDraft = {
  who: "me", photo: null, photoPicked: false, photoTab: "library", friendPhoto: null, someoneStored: null, friendName: "", friendPronouns: FRIEND_PRONOUNS_DEFAULT,
  petName: "", petPronouns: FRIEND_PRONOUNS_DEFAULT, gagId: null, lookStyleId: null, shape: "portrait", isPublic: true, watermark: true, consent: null, request: null,
};

/** Whether there is anything to keep. */
export const isWork = (d: OverhypeDraft): boolean => JSON.stringify({ ...d, photo: d.photoPicked ? d.photo : null }) !== JSON.stringify(NOTHING_CHOSEN);

/** What the member chose, apart from what the page picks or clears by itself: whether two drafts are the same Overhype. */
export const choicesOf = (d: OverhypeDraft): string => JSON.stringify({ ...d, photo: d.photoPicked ? d.photo : null, consent: null, request: null });

/**
 * A request was answered with an Overhype. Every draft that carries it is
 * finished; one changed since it was sent keeps the changes, without the
 * request or its tick. The other tab's draft it was made from goes too, unless
 * that has changed. The page that sent it may be long gone.
 */
export function finishRequest(userId: string, factId: string, request: OverhypeRequest): void {
  const unchanged = (d: OverhypeDraft) => request.sent === undefined || choicesOf(d) === request.sent;
  for (const id of draftIds("overhype", userId, factId)) {
    const d = readDraft<OverhypeDraft>("overhype", userId, factId, id);
    if (d?.request?.requestId !== request.requestId && !(id === request.from && d && !d.request)) continue;
    if (unchanged(d)) finishDraft("overhype", userId, factId, id, unchanged);
    else if (d.request) amendDraft<OverhypeDraft>("overhype", userId, factId, id, (was) => ({ ...was, request: null, consent: null }));
  }
}

/** The draft a page opens with: what was kept, under what the address names, which wins (a gag, or Someone Else). */
export function openingOf(kept: OverhypeDraft | null, link: { gagId: number | null; who: "me" | "someone" }): OverhypeDraft {
  const d = { ...NOTHING_CHOSEN, ...kept };
  if (link.gagId !== null) d.gagId = link.gagId;
  // Changing who clears the photo, its tab and the tick, as choosing it on the page does.
  if (link.who === "someone" && d.who !== "someone") return { ...d, who: "someone", photo: null, photoPicked: false, photoTab: "library", consent: null };
  return d;
}

// ── A request answered after its page was left ───────────────────────
// The page that sent it may be gone and another be showing the same work.

type Answered = (attemptId: number) => void;
const waiting = new Map<string, Set<Answered>>();

/** Told when this request is admitted, wherever it was sent from. */
export function onAdmitted(requestId: string, told: Answered): () => void {
  const set = waiting.get(requestId) ?? new Set<Answered>();
  set.add(told);
  waiting.set(requestId, set);
  return () => { set.delete(told); };
}

export function admitted(requestId: string, attemptId: number): void {
  for (const told of waiting.get(requestId) ?? []) told(attemptId);
  waiting.delete(requestId);
}
