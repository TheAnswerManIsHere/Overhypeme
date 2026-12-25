/**
 * @purpose Whether an Overhype or an AI Image may be shared now, asked of the server each time its Share window opens: the page or tile it was opened from may have been drawn before the item was made private, and its owner can fetch a private picture, so neither proves anything (docs/plans/PLAN_SHARING.md, PI-4).
 * @subsystem studio
 */
import { useCallback, useEffect, useState } from "react";
import { fetchAiImage } from "@/components/ai-picture/pictureApi";
import { readFailure } from "@/lib/failure-copy";
import { fetchOverhype } from "@/lib/fetchOverhype";
import type { PicturedKind } from "@/lib/relistItem";

export interface SharedPicture {
  /** As its page shows it. */
  url: string;
  /** What Download saves: the larger file once there is one. */
  downloadUrl: string;
}

export type Shareable =
  | { state: "checking" | "unknown" | "private" | "gone" }
  | { state: "yes"; picture: SharedPicture };

interface ItemRead { isPublic: boolean; imageUrl: string; fullImageUrl?: string; factOff?: unknown }

async function read(kind: PicturedKind, slug: string): Promise<ItemRead | "private" | null> {
  if (kind === "ai_image") return fetchAiImage(slug);
  const answer = await fetchOverhype(slug);
  return answer.private ? "private" : answer.overhype;
}

export function useShareable(open: boolean, kind: PicturedKind, slug: string): { answer: Shareable; again: () => void } {
  const [answer, setAnswer] = useState<Shareable>({ state: "checking" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setAnswer({ state: "checking" });
    if (!open) return;
    let left = false;
    read(kind, slug).then(
      (item): Shareable =>
        !item ? { state: "gone" }
          : item === "private" || !item.isPublic || item.factOff ? { state: "private" }
            : { state: "yes", picture: { url: item.imageUrl, downloadUrl: item.fullImageUrl ?? item.imageUrl } },
      (err: unknown): Shareable => ({ state: [404, 410].includes(readFailure(err).status ?? 0) ? "gone" : "unknown" }),
    ).then((next) => { if (!left) setAnswer(next); });
    return () => { left = true; };
  }, [open, kind, slug, attempt]);
  const again = useCallback(() => setAttempt((n) => n + 1), []);
  return { answer, again };
}
