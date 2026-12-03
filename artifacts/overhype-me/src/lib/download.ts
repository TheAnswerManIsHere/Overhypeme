/**
 * @purpose Saves a picture as it is served, under the given file name: the item pages' Download (plan docs/plans/PLAN_ITEM_PAGES.md).
 * @subsystem public-site
 */
export function downloadPicture(url: string, filename: string): void {
  fetch(url)
    .then((r) => r.blob())
    .then((blob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href));
    })
    .catch(() => {
      // Nothing useful to surface on a network blip; the browser shows none either.
    });
}
