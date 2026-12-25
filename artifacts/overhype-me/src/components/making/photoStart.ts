/**
 * @purpose The way from the drawing form to the photo builder (docs/plans/PLAN_ONE_BUILDER.md, PI-28): what was chosen on the form, taken along once by the navigation itself, so it needs nothing kept by the browser and reaches no other page, fact or account; and the unfinished photo Overhype the form can offer to continue instead.
 * @subsystem studio
 */
import { FRIEND_PRONOUNS_DEFAULT } from "@/lib/pronouns";
import { draftToOpen } from "@/lib/makingDrafts";
import type { MyImageSource } from "@/components/overhype-builder/types";
import type { OverhypeDraft } from "@/components/overhype-builder/wizard/state/wizardStorage";

/** The choices a photo Overhype starts with. */
export type PhotoStart = Pick<OverhypeDraft, "source" | "sourceGone" | "photoTab" | "aspectRatio" | "captionWho" | "friendName" | "friendPronouns">;

/** `photoGone`: with no photo to take along, none is picked for them. A new photo that is not listed with theirs shows under Upload new. */
export function photoStart(o: { photo: MyImageSource | null; photoGone: boolean; about: { name: string; pronouns: string } | null; shape: PhotoStart["aspectRatio"] }): PhotoStart {
  return {
    ...(o.photo ? { source: { kind: "self-upload", image: o.photo }, ...(o.photo.kind === "fresh" ? { photoTab: "upload" } : {}) } : o.photoGone ? { sourceGone: true } : {}),
    aspectRatio: o.shape,
    ...(o.about ? { captionWho: "someone", friendName: o.about.name, friendPronouns: o.about.pronouns } : { captionWho: "me" }),
  };
}

const onPhoto = (d: OverhypeDraft): boolean => d.source?.kind !== "ai-picture";

/** The unfinished photo Overhype the photo builder would open on this fact. */
export function unfinishedPhotoOverhype(userId: string | null | undefined, factId: string): OverhypeDraft | null {
  return userId ? draftToOpen<OverhypeDraft>("overhype", userId, factId, onPhoto)?.data ?? null : null;
}

/** Whether starting with these choices would open the same photo, person and layout as that one. */
export function sameStart(a: PhotoStart, b: OverhypeDraft): boolean {
  const of = (d: OverhypeDraft) => JSON.stringify([
    d.source?.kind === "self-upload" ? d.source.image.objectPath : null, d.aspectRatio ?? "landscape",
    d.captionWho === "someone" ? [d.friendName ?? "", d.friendPronouns ?? FRIEND_PRONOUNS_DEFAULT] : null,
  ]);
  return of(a) === of(b);
}

interface Carried { photoStart?: { userId: string; factId: string; choices: PhotoStart } }

/** The navigation's state that takes them along. */
export const takingAlong = (userId: string, factId: string, choices: PhotoStart): Carried => ({ photoStart: { userId, factId, choices } });

/** What this visit brought, if it is this account's and this fact's. Read as the builder opens, which may be more than once; `spendPhotoStart` ends it. */
export function broughtAlong(userId: string | null | undefined, factId: string): PhotoStart | null {
  const c = (window.history.state as Carried | null)?.photoStart;
  return c && userId && c.userId === userId && c.factId === factId ? c.choices : null;
}

/** A reload, or coming back to this page, opens the work as it was left and not these choices again. */
export function spendPhotoStart(): void {
  const state = window.history.state as (Carried & Record<string, unknown>) | null;
  if (!state?.photoStart) return;
  const { photoStart: spent, ...rest } = state;
  void spent;
  window.history.replaceState(rest, "");
}
