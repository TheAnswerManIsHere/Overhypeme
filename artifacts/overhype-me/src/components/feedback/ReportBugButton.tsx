/**
 * @purpose Sentry's "Report a Bug" form opened from a button inside a bar, in place of Sentry's floating button: the Facts page's slim row (Issue #1738) and the full-screen flows' top bars, the meme builder and the Overhype page (launch Phase 17, increment 7; David's F49, the floating button over "Make it" on a phone). While any such button is on screen the floating one is hidden the way Sentry hides it while its own form is open, so it never sits over a flow's main action.
 * @subsystem public-site
 */
import { useEffect, useState } from "react";
import * as Sentry from "@sentry/react";
import { Megaphone } from "lucide-react";
import { cn } from "@/components/ui/Button";

/** How many in-bar buttons are mounted: the floating button shows again only when the last one goes. */
let attached = 0;

function floatingActor(): HTMLElement | null {
  return document.getElementById("sentry-feedback")?.shadowRoot?.querySelector<HTMLElement>(".widget__actor") ?? null;
}

/** Sentry's report form, opened from `el` instead of its floating button, while `el` is shown. True once attached. */
function useSentryOnButton(el: HTMLButtonElement | null): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const feedback = Sentry.getFeedback();
    if (!el || !feedback) { setReady(false); return; }
    const off = feedback.attachTo(el);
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
      data-testid={testId}
    >
      <Megaphone className="w-4 h-4" aria-hidden="true" />
    </button>
  );
}
