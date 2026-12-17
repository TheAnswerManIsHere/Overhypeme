/**
 * @purpose The words of the one delete confirmation (Phase 17, increment 4; Issue #875, F17 and F44): for every reversible delete of a picture, on every surface, it names the thing, says it can be restored from Recently deleted for the server's window, and adds only what is true of that kind. "Delete now" in Recently deleted is permanent and keeps its own confirmation, never this one.
 * @subsystem public-site
 */
import { CONTENT_RESTORE_WINDOW_DAYS } from "@workspace/api-zod";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";

/** What is being deleted: a meme, an Overhype, an uploaded photo, or an older AI reference background. */
export type DeleteKind = "meme" | "overhype" | "photo" | "background";

/** What each kind is called, in every tile, menu and confirmation. */
export const KIND_NOUN: Record<DeleteKind, string> = { meme: "meme", overhype: "Overhype", photo: "photo", background: "background" };

/** Only what is true of each kind, beyond the restore promise. */
const EXTRA: Record<DeleteKind, string[]> = {
  meme: ["It leaves Overhype.me now.", CACHED_COPY_NOTICE],
  overhype: ["It leaves Overhype.me now.", CACHED_COPY_NOTICE, "Its Hypium is not returned."],
  photo: ["Memes and Overhypes you made with it stay as they are."],
  background: [],
};

export interface DeleteConfirmCopy {
  title: string;
  restore: string;
  extra: string[];
}

export function deleteConfirmCopy(kind: DeleteKind, windowDays: number = CONTENT_RESTORE_WINDOW_DAYS): DeleteConfirmCopy {
  return {
    title: `Delete this ${KIND_NOUN[kind]}?`,
    restore: `You can restore it from Recently deleted in your Library for ${windowDays} days.`,
    extra: EXTRA[kind],
  };
}
