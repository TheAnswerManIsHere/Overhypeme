/**
 * @purpose A photo still uploading when its making page is left is not lost (docs/plans/PLAN_MAKING_PAGES.md, PI-4 and MNC-1): the upload goes on, and whichever upload box for the same piece of work is on screen when it ends takes its answer, the one that began it if no other has come since.
 * @subsystem studio
 */
interface UnderWay { answer: Promise<unknown>; heldBy: symbol }

/** By what the photo is for (`photoFor`). */
const underWay = new Map<string, UnderWay>();

/** An upload has begun: a later one for the same work takes its place. Answers whether `holder` still holds it once it ends. */
export async function followUpload<T>(photoFor: string, holder: symbol, answer: Promise<T>): Promise<{ answer: T; mine: boolean }> {
  const entry: UnderWay = { answer, heldBy: holder };
  underWay.set(photoFor, entry);
  return settled(photoFor, entry, holder, answer);
}

/** Take over the upload under way for this work, if there is one: the box that began it has gone. */
export function takeOverUpload<T>(photoFor: string, holder: symbol): Promise<{ answer: T; mine: boolean }> | null {
  const entry = underWay.get(photoFor);
  if (!entry) return null;
  entry.heldBy = holder;
  return settled(photoFor, entry, holder, entry.answer as Promise<T>);
}

async function settled<T>(photoFor: string, entry: UnderWay, holder: symbol, answer: Promise<T>): Promise<{ answer: T; mine: boolean }> {
  const said = await answer;
  const mine = entry.heldBy === holder;
  if (mine && underWay.get(photoFor) === entry) underWay.delete(photoFor);
  return { answer: said, mine };
}

/** Test seam. */
export function forgetUploadsForTest(): void {
  underWay.clear();
}
