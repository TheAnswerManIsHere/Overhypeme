/**
 * @purpose Sentry's "Report a Bug" form opened from a button inside a bar, in place of Sentry's floating button: the Facts page's slim row (Issue #1738) and the full-screen flows' top bars, the Overhype builder and the AI Image page (launch Phase 17, increment 7; David's F49, the floating button over "Make it" on a phone). While any such button is on screen the floating one is hidden the way Sentry hides it while its own form is open, so it never sits over a flow's main action.
 * @subsystem public-site
 */
import { useEffect, useState } from "react";
import * as Sentry from "@sentry/react";
import { Megaphone } from "lucide-react";
import { cn } from "@/components/ui/Button";
import { guardFeedbackKeys } from "@/lib/feedbackKeys";

/** How many in-bar buttons are mounted: the floating button shows again only when the last one goes. */
let attached = 0;

function floatingActor(): HTMLElement | null {
  return document.getElementById("sentry-feedback")?.shadowRoot?.querySelector<HTMLElement>(".widget__actor") ?? null;
}

/** The report form's first field, inside Sentry's shadow root. */
function formField(): HTMLElement | null {
  return document.getElementById("sentry-feedback")?.shadowRoot?.querySelector<HTMLElement>("dialog textarea, dialog input:not([type=hidden])") ?? null;
}

/** Sentry's report form, opened from `el` instead of its floating button, while `el` is shown. True once attached. */
function useSentryOnButton(el: HTMLButtonElement | null): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const feedback = Sentry.getFeedback();
    if (!el || !feedback) { setReady(false); return; }
    // From a bar button, focus goes into the form when it opens and back to
    // the button when it closes, and keys typed in it stay in it
    // (lib/feedbackKeys.ts), so a keyboard can fill it in and send it from
    // inside a full-screen flow (PR #1907 round 1).
    guardFeedbackKeys();
    const off = feedback.attachTo(el, {
      onFormOpen: () => requestAnimationFrame(() => formField()?.focus()),
      onFormClose: () => el.focus(),
      onFormSubmitted: () => el.focus(),
    });
    // The floating button stays in place, hidden the way Sentry hides it while
    // its own form is open. (Sentry's remove() would leave it on the page: it
    // looks for the shadow root's parent element, which a shadow root has none of.)
    attached += 1;
    floatingActor()?.setAttribute("aria-hidden", "true");
    setReady(true);
    return () => {
      off();
      attached -= 1;
      if (attached === 0) floatingActor()?.setAttribute("aria-hidden", "false");
    };
  }, [el]);
  return ready;
}

/**
 * The bar's "Report a Bug" button. It renders hidden until Sentry's widget is
 * there to attach to (no monitoring, no button), so a bar never shows a
 * button that does nothing.
 */
export function ReportBugButton({ className, testId }: { className?: string; testId: string }) {
  const [el, setEl] = useState<HTMLButtonElement | null>(null);
  const ready = useSentryOnButton(el);
  return (
    <button
      type="button"
      ref={setEl}
      aria-label="Report a Bug"
      title="Report a Bug"
      className={cn(className, !ready && "hidden")}
      // index.css reads this: while a bar button is ready, the first-visit
      // notice no longer hides Sentry's host, which holds the form it opens.
      data-report-bug-inbar={ready ? "" : undefined}
      data-testid={testId}
    >
      <Megaphone className="w-4 h-4" aria-hidden="true" />
    </button>
  );
}
