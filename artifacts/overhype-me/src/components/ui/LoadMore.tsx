/**
 * @purpose The foot of a paged list: "Load more" while there is more, "Loading…" while a page comes, a plain end line once everything is shown, and — when a page failed to load — a line saying so above the button, which tries again (launch Phase 6, increments 5 and 6: the creator page, Home and Search).
 * @subsystem public-site
 */
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";

export function LoadMore({ hasMore, loading, failed = false, onMore, endText = "That's everything." }: {
  hasMore: boolean;
  loading: boolean;
  /** The last request for more failed; what is on screen stays. */
  failed?: boolean;
  onMore: () => void;
  endText?: string;
}) {
  return (
    <div className="mt-6 text-center">
      {failed && !loading && (
        <p className="mb-2 text-sm text-destructive" role="alert" data-testid="load-more-failed">
          More didn't load. Check your connection and try again.
        </p>
      )}
      {hasMore || failed ? (
        <Button variant="outline" onClick={onMore} disabled={loading} data-testid="load-more">
          {loading ? <BusyLabel>Loading…</BusyLabel> : failed ? "Try again" : "Load more"}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground" data-testid="list-end">{endText}</p>
      )}
    </div>
  );
}
