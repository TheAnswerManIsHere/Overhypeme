/**
 * @purpose The picture as a file ready to hand to the device's share sheet, fetched while the Share window is open: a browser opens its sheet only during the tap (#854), so nothing may be fetched then.
 * @subsystem studio
 */
import { useCallback, useEffect, useState } from "react";
import { fileNameFor } from "@/lib/download";

export type PictureFile =
  | { state: "fetching" | "failed" }
  /** This browser's sheet takes no such file: Download stands in. */
  | { state: "unsupported" }
  | { state: "ready"; file: File };

const takes = (file: File): boolean => {
  try { return navigator.canShare({ files: [file] }); } catch { return false; }
};

/** Fetches `url` while it is given; null stops, and drops what was fetched. */
export function usePictureFile(url: string | null, name: string): PictureFile & { retry: () => void } {
  const [picture, setPicture] = useState<PictureFile>({ state: "fetching" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!url) { setPicture({ state: "fetching" }); return; }
    if (typeof navigator.canShare !== "function") { setPicture({ state: "unsupported" }); return; }
    setPicture({ state: "fetching" });
    const gone = new AbortController();
    void (async () => {
      let next: PictureFile;
      try {
        const res = await fetch(url, { credentials: "include", signal: gone.signal });
        if (!res.ok) throw new Error(`picture ${res.status}`);
        const blob = await res.blob();
        const file = new File([blob], fileNameFor(name, blob.type), { type: blob.type });
        next = takes(file) ? { state: "ready", file } : { state: "unsupported" };
      } catch {
        next = { state: "failed" };
      }
      if (!gone.signal.aborted) setPicture(next);
    })();
    return () => gone.abort();
  }, [url, name, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...picture, retry };
}
