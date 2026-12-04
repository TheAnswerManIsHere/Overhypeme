import type { ReactNode } from "react";
import { Link } from "wouter";
import { AlertTriangle } from "lucide-react";
import type { MemberPictureState } from "@/components/ai-picture/pictureApi";
import { BusyLabel } from "@/components/ui/BusyLabel";

/**
 * The Library's My Overhypes tab (launch Phase 7; plan PLAN_PHASE7_OVERHYPES.md
 * §9): the Overhypes still drawing, the ones that failed recently, and the
 * finished list, each linking to its own page. Those come from two requests,
 * so the tab shows its lists when either has something to say, its empty
 * state only when neither does, and the finished list's own failure is said
 * here rather than read past.
 */
export function MemberPicturesSection({ drawing, recentlyFailed, list, empty, children }: {
  drawing: MemberPictureState[];
  recentlyFailed: MemberPictureState[];
  list: { items?: unknown[]; isLoading: boolean; isError: boolean };
  /** Shown when there is nothing drawing, nothing failed and nothing made. */
  empty?: ReactNode;
  /** The finished pictures' grid, shown once the list has loaded. */
  children: ReactNode;
}) {
  const hasItems = !!list.items && list.items.length > 0;
  if (drawing.length === 0 && recentlyFailed.length === 0 && !list.isLoading && !list.isError && !hasItems) return <>{empty ?? null}</>;
  return (
    <div data-testid="my-ai-pictures">
      <p className="text-sm text-muted-foreground mb-6">You or your pet, drawn into a fact. Open one to share it or turn it into a meme.</p>
      {(drawing.length > 0 || recentlyFailed.length > 0) && (
        <ul className="mb-6 space-y-2" aria-live="polite">
          {drawing.map((p) => (
            <li key={p.attemptId} className="rounded-sm border-2 border-border bg-card px-3 py-2 text-sm">
              {p.status === "queued" ? <BusyLabel>Waiting to start drawing…</BusyLabel> : <BusyLabel>Drawing…</BusyLabel>}{" "}
              <Link href={`/facts/${p.factId}`} className="underline text-muted-foreground">this fact</Link>
            </li>
          ))}
          {recentlyFailed.map((p) => (
            <li key={p.attemptId} className="rounded-sm border-2 border-border bg-card px-3 py-2 text-sm">
              {p.reason} {p.creditReturned ? "Your credit was returned." : "Your credit will be returned shortly."}
            </li>
          ))}
        </ul>
      )}
      {list.isError ? (
        <div className="text-center py-8 bg-card border-2 border-destructive/30 rounded-sm" data-testid="my-ai-pictures-error">
          <AlertTriangle className="w-8 h-8 text-destructive/60 mx-auto mb-2" />
          <p className="text-muted-foreground font-medium">Could not load your Overhypes. Please try again later.</p>
        </div>
      ) : list.isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-[3/4] bg-card border-2 border-border rounded-sm animate-pulse" />
          ))}
        </div>
      ) : (
        children
      )}
    </div>
  );
}
