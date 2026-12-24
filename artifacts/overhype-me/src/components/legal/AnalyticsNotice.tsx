/**
 * @purpose Tells every visitor, once per browser, what analytics and error monitoring run and links to the Privacy page (launch Phase 14, increment 2, oracle item 5); a notice, not a consent manager (David, Q14 on Issue #1030): analytics run whether or not it is dismissed. Reworded for PostHog and the end of session replay in launch Phase 16, increment 3.
 * @subsystem public-site
 */
import { useState } from "react";
import { Link } from "wouter";
import { useHeightVar } from "@/hooks/use-height-var";

/** Bump the suffix when the notice's wording changes in substance, so every browser sees it again. */
export const ANALYTICS_NOTICE_KEY = "overhype.analyticsNotice.v2";

function alreadySeen(): boolean {
  try {
    return window.localStorage.getItem(ANALYTICS_NOTICE_KEY) === "seen";
  } catch {
    return false;
  }
}

/**
 * Always a slim strip (Issue #1731, version 2: David found the card "too
 * obtrusive in every instance"): two lines at most on a phone, one tap opens
 * the rest, clear of the help button. `bare`: a screen with no bottom bar (the
 * welcome screen), so the strip sits at the very foot; otherwise on a phone it
 * sits just above the bottom bar, never over it.
 */
export function AnalyticsNotice({ bare = false }: { bare?: boolean } = {}) {
  const [open, setOpen] = useState(() => !alreadySeen());
  const [expanded, setExpanded] = useState(false);
  // A making page keeps its controls clear of it (index.css, "The making pages").
  const height = useHeightVar("--analytics-notice-h");
  if (!open) return null;
  const dismiss = () => {
    try {
      window.localStorage.setItem(ANALYTICS_NOTICE_KEY, "seen");
    } catch {
      // Storage refused (private mode): the notice closes for this visit only.
    }
    setOpen(false);
  };
  return (
    <div
      ref={height}
      role="region"
      aria-label="How this site measures visits"
      data-testid="analytics-notice"
      className={`fixed z-30 inset-x-0 ${bare ? "bottom-0" : "bottom-[calc(56px+env(safe-area-inset-bottom,0px))] md:bottom-0"} flex items-center gap-3 border-t border-border bg-card/95 py-1.5 pl-4 pr-16 md:pr-20 text-[11px] leading-snug text-muted-foreground backdrop-blur`}
    >
      <p
        className={`flex-1 ${expanded ? "" : "line-clamp-2 md:line-clamp-1"}`}
        onClick={() => setExpanded(true)}
      >
        We count visits and the steps people take through the site with Google Analytics and PostHog,
        without sending them the names you type or what you search for. We use Sentry to find problems.
        Read our{" "}
        <Link href="/privacy" className="underline text-foreground hover:text-primary">Privacy Policy</Link>.
      </p>
      <button
        type="button"
        onClick={dismiss}
        className="shrink-0 min-h-[32px] min-w-[44px] px-3 py-1 bg-primary text-primary-foreground font-semibold uppercase tracking-wide text-[11px]"
      >
        Got it
      </button>
    </div>
  );
}
