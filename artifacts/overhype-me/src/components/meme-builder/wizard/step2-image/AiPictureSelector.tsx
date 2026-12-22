import { useEffect, useRef } from "react";
import { VoiceLine } from "@/components/VoiceLine";
import { progressHref } from "@/components/library/MemberPicturesSection";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  fetchFinishedPictures,
  fetchMemberPictures,
  isInFlight,
  overhypePagePath,
  pictureKeys,
  STATUS_WORDS,
} from "@/components/ai-picture/pictureApi";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { sizedPictureUrl } from "@/lib/pictureSize";

/**
 * The builder's Overhypes tab (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §8):
 * the member's finished Overhypes of this fact, offered as backgrounds by tap
 * and never applied on their own; ones still drawing show their state with a
 * link to the Overhype page. With none, it says so and links there. Picking
 * one changes the background only, never the caption. Making an Overhype is
 * the fact page's "Overhype me", never a button here.
 */

interface Props {
  factId: string;
  /** The Overhype currently used as the background, if any. */
  selectedAiImageId: number | null;
  onPicture: (picture: { aiImageId: number; imageUrl: string }) => void;
}

export function AiPictureSelector({ factId, selectedAiImageId, onPicture }: Props) {
  const finishedQuery = useInfiniteQuery({
    queryKey: pictureKeys.finished(factId),
    queryFn: ({ pageParam }) => fetchFinishedPictures(factId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const finished = finishedQuery.data?.pages.flatMap((p) => p.images) ?? [];

  // Overhypes of this fact still drawing, re-read while any is; when one
  // finishes, the finished list is read again so it can be picked.
  const drawingOf = (pictures: Awaited<ReturnType<typeof fetchMemberPictures>>["pictures"] | undefined) =>
    (pictures ?? []).filter((p) => String(p.factId) === factId && isInFlight(p));
  const { data } = useQuery({
    queryKey: pictureKeys.list,
    queryFn: fetchMemberPictures,
    refetchInterval: (q) => (drawingOf(q.state.data?.pictures).length > 0 ? 3000 : false),
  });
  const drawing = drawingOf(data?.pictures);
  const drawingCount = drawing.length;
  const lastDrawingCount = useRef(0);
  const refetchFinished = finishedQuery.refetch;
  useEffect(() => {
    if (drawingCount < lastDrawingCount.current) void refetchFinished();
    lastDrawingCount.current = drawingCount;
  }, [drawingCount, refetchFinished]);

  const empty = !finishedQuery.isPending && !finishedQuery.isError && finished.length === 0 && drawing.length === 0;

  return (
    <div className="space-y-3" data-testid="overhypes-tab">
      {finishedQuery.isPending && <p className="text-sm text-muted-foreground"><BusyLabel>Loading your Overhypes…</BusyLabel></p>}
      {finishedQuery.isError && (
        <p role="alert" className="text-sm text-destructive">
          We couldn't load your Overhypes.{" "}
          <button type="button" className="underline" onClick={() => void finishedQuery.refetch()}>Try again</button>
        </p>
      )}

      {empty && (
        <p className="text-sm text-muted-foreground" data-testid="overhypes-empty">
          <VoiceLine k="builderNoOverhype" />{" "}
          <Link href={overhypePagePath(factId)} className="underline text-foreground" data-testid="overhypes-empty-link">Overhype me</Link>
        </p>
      )}

      {drawing.length > 0 && (
        <ul className="space-y-1" data-testid="ai-picture-drawing" aria-live="polite">
          {drawing.map((p) => (
            <li key={p.attemptId} className="flex items-center justify-between gap-2 rounded-md border border-white/10 px-3 py-2 text-sm">
              <span role="status"><BusyLabel>{STATUS_WORDS[p.status]}</BusyLabel></span>
              <Link href={progressHref(p)} className="shrink-0 text-xs underline">Follow it</Link>
            </li>
          ))}
        </ul>
      )}

      {finished.length > 0 && (
        <div className="space-y-2" data-testid="ai-picture-finished">
          <p className="text-sm font-medium">Your Overhypes of this fact</p>
          {/* One note for every thumbnail below, in place of a pill on each, which covered the picture at this size (Issue #1424). */}
          <p className="text-xs text-muted-foreground">All Overhypes are made with AI.</p>
          <div className="flex flex-wrap gap-2">
            {finished.map((f) => {
              const url = `/api/memes/ai-user/image?storagePath=${encodeURIComponent(f.storagePath)}`;
              const used = f.id === selectedAiImageId;
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={used}
                  aria-label={used ? "Used as your background" : "Use this Overhype"}
                  onClick={() => onPicture({ aiImageId: f.id, imageUrl: url })}
                  className={`relative rounded border-2 ${used ? "border-primary" : "border-transparent"}`}
                >
                  {/* The whole picture, never cropped (Phase 17, increment 4). */}
                  {/* Drawn at about 112 CSS px: the thumbnail copy; the builder is handed the canonical URL. */}
                  <img src={sizedPictureUrl(url, "thumb")} alt="" className="h-28 w-24 rounded bg-black object-contain" loading="lazy" />
                </button>
              );
            })}
          </div>
          {finishedQuery.hasNextPage && (
            <button type="button" className="text-xs underline text-muted-foreground" onClick={() => void finishedQuery.fetchNextPage()}>
              Show more
            </button>
          )}
        </div>
      )}
    </div>
  );
}
