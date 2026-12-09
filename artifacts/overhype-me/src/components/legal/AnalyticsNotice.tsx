/**
 * @purpose Tells every visitor, once per browser, what analytics and error monitoring run and links to the Privacy page (launch Phase 14, increment 2, oracle item 5); a notice, not a consent manager (David, Q14 on Issue #1030): analytics run whether or not it is dismissed. Reworded for PostHog and the end of session replay in launch Phase 16, increment 3.
 * @subsystem public-site
 */
import { useState } from "react";
import { Link } from "wouter";

/** Bump the suffix when the notice's wording changes in substance, so every browser sees it again. */
export const ANALYTICS_NOTICE_KEY = "overhype.analyticsNotice.v2";

function alreadySeen(): boolean {
  try {
    return window.localStorage.getItem(ANALYTICS_NOTICE_KEY) === "seen";
  } catch {
    return false;
  }
}

/** `strip`: a thin strip at the foot of the screen, never over a form (the welcome screen, Issue #1731). */
export function AnalyticsNotice({ strip = false }: { strip?: boolean } = {}) {
  const [open, setOpen] = useState(() => !alreadySeen());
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
      role="region"
      aria-label="How this site measures visits"
      data-testid="analytics-notice"
      className={strip
        ? "fixed z-30 inset-x-0 bottom-0 flex items-center gap-3 border-t border-border bg-card/95 pl-4 pr-4 md:pr-20 py-2 text-[11px] leading-snug text-muted-foreground backdrop-blur"
        : "fixed z-30 left-3 right-3 bottom-20 md:bottom-4 md:left-auto md:right-4 md:max-w-sm bg-card border border-border shadow-lg p-4 text-sm text-muted-foreground"}
    >
      <p className={strip ? "flex-1" : undefined}>
        We count visits and the steps people take through the site with Google Analytics and PostHog,
        without sending them the names you type or what you search for. We use Sentry to find problems.
        Read our{" "}
        <Link href="/privacy" className="underline text-foreground hover:text-primary">Privacy Policy</Link>.
      </p>
      <button
        type="button"
        onClick={dismiss}
        className={strip
          ? "shrink-0 min-h-[32px] min-w-[44px] px-3 py-1.5 bg-primary text-primary-foreground font-semibold uppercase tracking-wide text-[11px]"
          : "mt-3 px-4 py-2 bg-primary text-primary-foreground font-semibold uppercase tracking-wide text-xs"}
      >
        Got it
      </button>
    </div>
  );
}
