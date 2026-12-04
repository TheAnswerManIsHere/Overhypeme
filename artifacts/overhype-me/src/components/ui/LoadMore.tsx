/**
 * @purpose The foot of a paged list: "Load more" while there is more, "Loading…" while a page comes, and a plain end line once everything is shown (launch Phase 6, increments 5 and 6: the creator page, Home and Search).
 * @subsystem public-site
 */
import { Button } from "@/components/ui/Button";

export function LoadMore({ hasMore, loading, onMore, endText = "That's everything." }: {
  hasMore: boolean;
  loading: boolean;
  onMore: () => void;
  endText?: string;
}) {
  return (
    <div className="mt-6 text-center">
      {hasMore ? (
        <Button variant="outline" onClick={onMore} disabled={loading} data-testid="load-more">
          {loading ? "Loading…" : "Load more"}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="list-end">{endText}</p>
      )}
    </div>
  );
}
