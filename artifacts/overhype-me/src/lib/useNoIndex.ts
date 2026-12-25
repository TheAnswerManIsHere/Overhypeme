/**
 * @purpose Sets `<meta name="robots" content="noindex, noimageindex">` while a page shows a Someone Else AI Image or an Overhype embedding one (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, product intent 7; Q48: 1), and removes it when the page leaves. The server decides (`noIndex` on the item); the page only mirrors it, beside the server's own X-Robots-Tag.
 * @subsystem public-site
 */
import { useEffect } from "react";

export const NO_INDEX_CONTENT = "noindex, noimageindex";

export function useNoIndex(noIndex: boolean | undefined): void {
  useEffect(() => {
    if (!noIndex) return;
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = NO_INDEX_CONTENT;
    meta.setAttribute("data-no-index", "someone-else");
    document.head.appendChild(meta);
    return () => { meta.remove(); };
  }, [noIndex]);
}
