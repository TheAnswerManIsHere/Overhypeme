/**
 * @purpose Which stored file a meme is (plan PLAN_SCREEN_SIZE_COPIES.md, *Backfill* and *Serving*; Issue #2017): a baked meme's one key, or, for a meme stored as a file before recipes existed, whichever of its older keys holds it. The one answer the sized image route, the link preview and the copy conversion share, so none of them can leave the older memes out.
 * @subsystem media
 */
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { memeObjectPaths } from "../storageKeys";

let existsOverride: ((path: string) => Promise<boolean>) | null = null;
/** Test seam: answer whether an object exists without storage. */
export function __setObjectExistsForTest(fn: typeof existsOverride): void {
  existsOverride = fn;
}

/** Whether storage holds an object. A confirmed absence is false; any other storage error throws. */
export async function objectExists(path: string): Promise<boolean> {
  if (existsOverride) return existsOverride(path);
  try {
    await new ObjectStorageService().getObjectEntityFile(path);
    return true;
  } catch (err) {
    if (err instanceof ObjectNotFoundError) return false;
    throw err;
  }
}

/**
 * Marks a picture address that must be drawn without a size: `sizedPictureUrl` in the client leaves an address
 * ending in it as it is. A fragment, because a browser never sends one: the request, its access decision and its
 * cache key stay the canonical address's. The client's copy is `UNSIZED_MARK` in `overhype-me/src/lib/pictureSize.ts`.
 */
export const UNSIZED_MARK = "#unsized";

/** Whether a meme is a recipe with no file yet: only the live render draws it, so a size of it is a 404. */
export function memeAwaitsBake(meme: { bakedAt: Date | null; imageSource: unknown }): boolean {
  return !meme.bakedAt && Boolean(meme.imageSource);
}

/**
 * A meme's picture address as every response hands it to a browser: its own, marked `UNSIZED_MARK` while the
 * meme awaits its bake, so its page and tiles keep the live render until there is a file to make copies of.
 */
export function memeDisplayUrl(meme: { imageUrl: string; bakedAt: Date | null; imageSource: unknown }): string {
  return memeAwaitsBake(meme) ? `${meme.imageUrl}${UNSIZED_MARK}` : meme.imageUrl;
}

/**
 * The path of a meme's own stored file, or null when it has none (a recipe not baked yet, or an older meme whose
 * file is gone or lives outside our storage). A baked meme costs no storage read; an older one is looked for
 * among `memeObjectPaths`, in the order the image route has always tried them. Throws when storage cannot answer.
 */
export async function storedMemePath(meme: { slug: string; bakedAt: Date | null; imageSource: unknown }): Promise<string | null> {
  const paths = memeObjectPaths(meme.slug);
  if (meme.bakedAt) return paths[0]!;
  if (memeAwaitsBake(meme)) return null;
  for (const path of paths) if (await objectExists(path)) return path;
  return null;
}
