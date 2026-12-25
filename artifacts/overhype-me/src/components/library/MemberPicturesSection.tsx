import { makingPath } from "@/lib/makingAddress";
import type { ReactNode } from "react";
import { Link } from "wouter";
import { AlertTriangle } from "lucide-react";
import type { MemberPictureState } from "@/components/ai-picture/pictureApi";
import { BusyLabel } from "@/components/ui/BusyLabel";

/** An AI Image's progress page: the fact's AI Image page, following this one (Phase 17, increment 4). */
export function progressHref(p: Pick<MemberPictureState, "factId" | "attemptId">): string {
  return `${makingPath("ai-image", p.factId)}?attempt=${p.attemptId}`;
}

/**
 * The Library's My AI Images tab (launch Phase 7; plan PLAN_PHASE7_OVERHYPES.md
 * §9): the AI Images still drawing, the ones that failed recently, and the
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
      <p className="text-sm text-muted-foreground mb-6">You, a friend or your pet, drawn into a fact by AI. Open one to turn it into an Overhype, or share it from its tile.</p>
      {(drawing.length > 0 || recentlyFailed.length > 0) && (
        // Each one still drawing, or failed, is a tile that opens its progress page (F12; Phase 17, increment 4).
        <ul className="mb-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4" aria-live="polite" data-testid="my-ai-pictures-in-progress">
          {[...drawing, ...recentlyFailed].map((p) => (
            <li key={p.attemptId}>
              <Link
                href={progressHref(p)}
                className="flex aspect-square flex-col items-center justify-center gap-2 rounded-sm border-2 border-border bg-black p-3 text-center text-sm hover:border-primary/60"
                data-testid={p.status === "failed" ? "my-ai-picture-failed" : "my-ai-picture-drawing"}
              >
                {p.status === "failed" ? (
                  <>
                    <AlertTriangle className="h-6 w-6 text-destructive/70" aria-hidden="true" />
                    <span>{p.reason ?? "This AI Image didn't finish."}</span>
                    <span className="text-xs text-muted-foreground">{p.creditReturned ? "Your Hypium was returned." : "Your Hypium will be returned shortly."}</span>
                  </>
                ) : (
                  <span role="status">{p.status === "queued" ? <BusyLabel>Waiting to start drawing…</BusyLabel> : <BusyLabel>Drawing…</BusyLabel>}</span>
                )}
                <span className="text-xs underline text-muted-foreground">See its progress</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {list.isError ? (
        <div className="text-center py-8 bg-card border-2 border-destructive/30 rounded-sm" data-testid="my-ai-pictures-error">
          <AlertTriangle className="w-8 h-8 text-destructive/60 mx-auto mb-2" />
          <p className="text-muted-foreground font-medium">Could not load your AI Images. Please try again later.</p>
        </div>
      ) : list.isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-square bg-card border-2 border-border rounded-sm animate-pulse" />
          ))}
        </div>
      ) : (
        children
      )}
    </div>
  );
}
