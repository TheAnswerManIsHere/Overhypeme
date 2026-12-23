/**
 * @purpose A photo brought back with unfinished work may since have gone: a friend's new photo is held for a day, and a stored one can be deleted (docs/plans/PLAN_UPGRADE_RETURN.md). Looks once, and says when it has, so it can be asked for again with everything else kept.
 * @subsystem studio
 */
import { useEffect, useRef } from "react";

/** `url`: the picture as this member is served it; null when none was brought back. Only an answer that it is gone counts, never a failure to ask. */
export function useStillThere(url: string | null, onGone: () => void): void {
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => {
    if (!url) return;
    let live = true;
    void fetch(url, { method: "HEAD", credentials: "include" }).then((res) => {
      if (live && (res.status === 403 || res.status === 404 || res.status === 410)) gone.current();
    }).catch(() => undefined);
    return () => { live = false; };
  }, [url]);
}
