/**
 * @purpose Which stored file an Overhype is (plan PLAN_SCREEN_SIZE_COPIES.md, *Backfill* and *Serving*; Issue #2017): a baked Overhype's recorded path, or, for an Overhype stored as a file before recipes existed, whichever of its older keys holds it. The one answer the sized image route, the link preview and the copy conversion share, so none of them can leave the older Overhypes out.
 * @subsystem media
 */
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { legacyOverhypePaths } from "../storageKeys";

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

/** The first of `paths` that storage holds, or null when it holds none. */
export async function firstStored(paths: readonly string[]): Promise<string | null> {
  for (const path of paths) if (await objectExists(path)) return path;
  return null;
}

/**
 * Marks a picture address that must be drawn without a size: `sizedPictureUrl` in the client leaves an address
 * ending in it as it is. A fragment, because a browser never sends one: the request, its access decision and its
 * cache key stay the canonical address's. The client's copy is `UNSIZED_MARK` in `overhype-me/src/lib/pictureSize.ts`.
 */
export const UNSIZED_MARK = "#unsized";

/** Whether an Overhype is a recipe with no file yet: only the live render draws it, so a size of it is a 404. */
export function overhypeAwaitsBake(overhype: { bakedAt: Date | null; imageSource: unknown }): boolean {
  return !overhype.bakedAt && Boolean(overhype.imageSource);
}

/**
 * An Overhype's picture address as every response hands it to a browser: its own, marked `UNSIZED_MARK` while the
 * Overhype awaits its bake, so its page and tiles keep the live render until there is a file to make copies of.
 */
export function overhypeDisplayUrl(overhype: { imageUrl: string; bakedAt: Date | null; imageSource: unknown }): string {
  return overhypeAwaitsBake(overhype) ? `${overhype.imageUrl}${UNSIZED_MARK}` : overhype.imageUrl;
}

/**
 * The path of an Overhype's own stored file, or null when it has none (a recipe not baked yet, or an older Overhype whose
 * file is gone or lives outside our storage). A baked Overhype costs no storage read; an older one is looked for
 * among `legacyOverhypePaths`, in the order the image route has always tried them. Throws when storage cannot answer.
 */
export async function storedOverhypePath(overhype: { slug: string; bakedAt: Date | null; filePath: string | null; imageSource: unknown }): Promise<string | null> {
  if (overhype.bakedAt) return overhype.filePath;
  if (overhypeAwaitsBake(overhype)) return null;
  return firstStored(legacyOverhypePaths(overhype.slug));
}
