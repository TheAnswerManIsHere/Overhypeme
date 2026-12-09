/**
 * @purpose What the Facts page shows in the list's place on a phone held sideways (Issue #1738; plan docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md, Q6: 1): "Turn your phone upright to see the facts", with a small rotate icon, and "Show them anyway" beneath it — the way past it, which WCAG 2.1 SC 1.3.4 (Orientation) asks for. A button, since it changes the page rather than going anywhere. No animation.
 * @subsystem public-site
 */
import { Smartphone } from "lucide-react";

export function RotateMessage({ onShowAnyway }: { onShowAnyway: () => void }) {
  return (
    <div className="flex flex-col items-center text-center gap-3 py-10 px-4" data-testid="rotate-message">
      <Smartphone aria-hidden className="w-8 h-8 text-primary rotate-90" />
      <p className="font-display font-bold uppercase tracking-tight text-foreground text-xl leading-tight">
        Turn your phone upright to see the facts
      </p>
      <button
        type="button"
        onClick={onShowAnyway}
        className="text-sm font-semibold text-muted-foreground underline underline-offset-4 hover:text-foreground"
        data-testid="rotate-show-anyway"
      >
        Show them anyway
      </button>
    </div>
  );
}
