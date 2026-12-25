import { useInfiniteQuery } from "@tanstack/react-query";
import { fetchFinishedPictures, pictureKeys } from "@/components/ai-picture/pictureApi";
import { sizedPictureUrl } from "@/lib/pictureSize";

/**
 * The AI Images a member already has of this fact (plans
 * docs/plans/PLAN_PHASE7_OVERHYPES.md §8 and PLAN_ONE_BUILDER.md), free to
 * put words on by tapping one: on the drawing page, and on the photo builder
 * of a fact with nothing to draw. Shows nothing when there are none.
 */

interface Props {
  factId: string;
  onPicture: (picture: { aiImageId: number; imageUrl: string; slug: string }) => void;
}

export function AiPictureSelector({ factId, onPicture }: Props) {
  const finishedQuery = useInfiniteQuery({
    queryKey: pictureKeys.finished(factId),
    queryFn: ({ pageParam }) => fetchFinishedPictures(factId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const finished = finishedQuery.data?.pages.flatMap((p) => p.images) ?? [];

  // Nothing to reuse, or not known yet: no list. A failed read still says so, with its retry.
  if (finished.length === 0 && !finishedQuery.isError) return null;
  return (
    <div className="space-y-3" data-testid="overhypes-tab">
      {finishedQuery.isError && (
        <p role="alert" className="text-sm text-destructive">
          We couldn't load your AI Images.{" "}
          <button type="button" className="underline" onClick={() => void finishedQuery.refetch()}>Try again</button>
        </p>
      )}

      {finished.length > 0 && (
        <div className="space-y-2" data-testid="ai-picture-finished">
          <p className="text-sm font-medium">Or use one you already have, free</p>
          <div className="flex flex-wrap gap-2">
            {finished.map((f) => {
              const url = `/api/memes/ai-user/image?storagePath=${encodeURIComponent(f.storagePath)}`;
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-label="Use this AI Image"
                  onClick={() => onPicture({ aiImageId: f.id, imageUrl: url, slug: f.permalinkSlug })}
                  className="relative rounded border-2 border-transparent"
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
