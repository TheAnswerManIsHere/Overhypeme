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
 * The path of a meme's own stored file, or null when it has none (a recipe not baked yet, or an older meme whose
 * file is gone or lives outside our storage). A baked meme costs no storage read; an older one is looked for
 * among `memeObjectPaths`, in the order the image route has always tried them. Throws when storage cannot answer.
 */
export async function storedMemePath(meme: { slug: string; bakedAt: Date | null; imageSource: unknown }): Promise<string | null> {
  const paths = memeObjectPaths(meme.slug);
  if (meme.bakedAt) return paths[0]!;
  if (meme.imageSource) return null;
  for (const path of paths) if (await objectExists(path)) return path;
  return null;
}
