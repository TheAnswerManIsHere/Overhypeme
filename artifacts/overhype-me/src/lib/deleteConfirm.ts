/**
 * @purpose The words of the one delete confirmation (Phase 17, increment 4; Issue #875, F17 and F44): for every reversible delete of a picture, on every surface, it names the thing, says it can be restored from Recently deleted for the server's window, and adds only what is true of that kind. "Delete now" in Recently deleted is permanent and keeps its own confirmation, never this one.
 * @subsystem public-site
 */
import { CONTENT_RESTORE_WINDOW_DAYS } from "@workspace/api-zod";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";

/** What is being deleted: an Overhype, an AI Image, or an uploaded photo. */
export type DeleteKind = "overhype" | "ai_image" | "photo";

/** What each kind is called, in every tile, menu and confirmation. */
export const KIND_NOUN: Record<DeleteKind, string> = { overhype: "Overhype", ai_image: "AI Image", photo: "photo" };

/** Only what is true of each kind, beyond the restore promise. */
const EXTRA: Record<DeleteKind, string[]> = {
  overhype: ["It leaves Overhype.me now.", CACHED_COPY_NOTICE],
  ai_image: ["It leaves Overhype.me now.", CACHED_COPY_NOTICE, "Its Hypium is not returned."],
  photo: ["Overhypes and AI Images you made with it stay as they are."],
};

export interface DeleteConfirmCopy {
  title: string;
  restore: string;
  extra: string[];
}

export function deleteConfirmCopy(kind: DeleteKind, { windowDays = CONTENT_RESTORE_WINDOW_DAYS, noun = KIND_NOUN[kind] }: { windowDays?: number; noun?: string } = {}): DeleteConfirmCopy {
  return {
    title: `Delete this ${noun}?`,
    restore: `You can restore it from Recently deleted in your Library for ${windowDays} days.`,
    extra: EXTRA[kind],
  };
}
