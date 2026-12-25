/**
 * @purpose What a fact's Overhype gallery says when the open tab lists nothing: it says there are no Overhypes only once every list has answered with none. Until then it says it is loading, a list that failed says so with a way to try again, and a Community tab empty only because every Overhype is the viewer's own says that instead (walk item W2, Issue #1566).
 * @subsystem public-site
 */
import { VoiceLine } from "@/components/VoiceLine";
import { BusyLabel } from "@/components/ui/BusyLabel";

/** One of the page's Overhype lists, as far as an empty tab needs it. */
export interface GalleryList {
  /** Undefined until it answers. */
  count: number | undefined;
  failed: boolean;
}

export type GalleryEmptyState = "loading" | "failed" | "only-yours" | "none";

/**
 * Why the Community tab is empty. `mine` is the viewer's own lists (none when
 * signed out): Community leaves out the viewer's Overhypes, so only they can say
 * whether the fact has any at all.
 */
export function communityEmptyState(community: GalleryList, mine: readonly GalleryList[]): GalleryEmptyState {
  if (community.failed) return "failed";
  if (community.count === undefined) return "loading";
  if (mine.some((l) => (l.count ?? 0) > 0)) return "only-yours";
  // An own list that can't be read leaves "none" unknown, so nothing claims it.
  if (mine.some((l) => l.failed)) return "failed";
  return mine.some((l) => l.count === undefined) ? "loading" : "none";
}

export function CommunityGalleryEmpty({ state, onRetry }: { state: GalleryEmptyState; onRetry: () => void }) {
  return (
    <div className="py-12 px-4 text-center border-2 border-dashed border-border rounded-2xl mb-6" data-testid="fact-gallery-empty" data-state={state}>
      <p className="text-muted-foreground">
        {state === "loading" ? <BusyLabel>Loading Overhypes…</BusyLabel>
          : state === "failed" ? <>The Overhypes didn't load. <button type="button" className="font-semibold underline underline-offset-2" onClick={onRetry} data-testid="fact-gallery-retry">Try again</button></>
          : state === "only-yours" ? "No Overhypes from anyone else yet. What you made is under Mine."
          : <VoiceLine k="factNoOverhypesAtAll" />}
      </p>
    </div>
  );
}
