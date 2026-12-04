/**
 * @purpose The foot of a paged fact list (launch Phase 6, increment 6): "Load more" while there is more, "Loading…" while a page comes, and a plain end line once every fact in the list is shown.
 * @subsystem public-site
 */
import { Button } from "@/components/ui/Button";
import type { FactPages } from "@/hooks/use-fact-pages";

export function LoadMoreFacts({ pages }: { pages: FactPages }) {
  if (pages.facts.length === 0) return null;
  return (
    <div className="mt-8 text-center">
      {pages.hasMore ? (
        <Button variant="outline" onClick={pages.loadMore} disabled={pages.isLoadingMore} data-testid="facts-load-more">
          {pages.isLoadingMore ? "Loading…" : "Load more"}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="facts-list-end">That's every fact here.</p>
      )}
    </div>
  );
}
