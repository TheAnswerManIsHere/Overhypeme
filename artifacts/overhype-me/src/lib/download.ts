/**
 * @purpose Saves a picture as it is served, under the given file name: the item pages' Download (plan docs/plans/PLAN_ITEM_PAGES.md). A download that fails is said, not swallowed (Phase 17, increment 1: silent failures closed): the caller is told and shows DOWNLOAD_FAILED.
 * @subsystem public-site
 */
export const DOWNLOAD_FAILED = "That picture didn't download. Check your connection and try again.";

/** The name with the ending its type calls for: what is served decides. */
export function fileNameFor(name: string, type: string): string {
  const ending = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type.split(";")[0]!.trim()];
  return ending ? `${name}.${ending}` : name;
}

/** Fetches the picture and saves it; resolves false (and saves nothing) when it could not be fetched. */
export async function downloadPicture(url: string, filename: string): Promise<boolean> {
  try {
    const r = await fetch(url);
    if (!r.ok) return false;
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = fileNameFor(filename, blob.type);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href));
    return true;
  } catch {
    return false;
  }
}
