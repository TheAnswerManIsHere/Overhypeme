/**
 * @purpose One short date in the reader's locale ("23 Nov 2026"), for the Library and the item pages' bylines.
 * @subsystem public-site
 */
export function formatShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
