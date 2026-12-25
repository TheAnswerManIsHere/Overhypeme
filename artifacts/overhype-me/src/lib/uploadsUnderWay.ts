/**
 * @purpose A photo still uploading when its making page is left is not lost (docs/plans/PLAN_MAKING_PAGES.md, PI-4 and MNC-1): the upload goes on, and whichever upload box for the same piece of work is on screen when it ends takes its answer, the one that began it if no other has come since. One the member has replaced since, with another upload or another choice, answers nobody.
 * @subsystem studio
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

interface UnderWay { answer: Promise<unknown>; heldBy: symbol }

/** What a photo is for (`photoFor`), where one place uploads it and another can choose something else. */
export const overhypePhotoFor = (factId: string): string => `overhype.${factId}`;
export const aiImagePhotoFor = (factId: string): string => `aiImage.${factId}`;
export const friendPhotoFor = (factId: string): string => `friend.${factId}`;

/** By what the photo is for. */
const underWay = new Map<string, UnderWay>();
const watching = new Set<() => void>();
const tell = () => watching.forEach((w) => w());
const watch = (w: () => void) => { watching.add(w); return () => { watching.delete(w); }; };

/** Whether a photo for this work is still uploading, whichever box began it. */
export const useIsUploading = (photoFor: string): boolean => useSyncExternalStore(watch, () => underWay.has(photoFor));

/** An upload has begun: a later one for the same work takes its place. Answers whether `holder` still holds it once it ends. */
async function followUpload<T>(photoFor: string, holder: symbol, answer: Promise<T>): Promise<{ answer: T; mine: boolean }> {
  const entry: UnderWay = { answer, heldBy: holder };
  underWay.set(photoFor, entry);
  tell();
  return settled(photoFor, entry, holder, answer);
}

/** Take over the upload under way for this work, if there is one: the box that began it has gone. */
function takeOverUpload<T>(photoFor: string, holder: symbol): Promise<{ answer: T; mine: boolean }> | null {
  const entry = underWay.get(photoFor);
  if (!entry) return null;
  entry.heldBy = holder;
  return settled(photoFor, entry, holder, entry.answer as Promise<T>);
}

/** The member has chosen something else for this work: an upload still under way no longer decides it. */
export function letUploadGo(photoFor: string): void {
  if (underWay.delete(photoFor)) tell();
}

async function settled<T>(photoFor: string, entry: UnderWay, holder: symbol, answer: Promise<T>): Promise<{ answer: T; mine: boolean }> {
  const said = await answer;
  const mine = entry.heldBy === holder && underWay.get(photoFor) === entry;
  if (mine) letUploadGo(photoFor);
  return { answer: said, mine };
}

/**
 * One upload box. `follow` is given each upload it begins; `onEnd` hears how
 * one that is this box's to answer ended, whether it began it or took it over,
 * and even once its page has gone. `onTakenOver` hears of one still under way
 * as the box appears: the member left, and came back.
 */
export function useUploadUnderWay<T>(photoFor: string, on: { onEnd: (answer: T) => void; onTakenOver: (answer: Promise<T>) => void }): (run: Promise<T>) => Promise<void> {
  const box = useRef(Symbol(photoFor));
  const latest = useRef(on);
  latest.current = on;
  useEffect(() => {
    const run = takeOverUpload<T>(photoFor, box.current);
    if (!run) return;
    latest.current.onTakenOver(run.then((end) => end.answer));
    void run.then(({ answer, mine }) => { if (mine) latest.current.onEnd(answer); });
  }, [photoFor]);
  return useCallback(async (run) => {
    const { answer, mine } = await followUpload(photoFor, box.current, run);
    if (mine) latest.current.onEnd(answer);
  }, [photoFor]);
}
