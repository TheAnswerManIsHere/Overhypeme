/**
 * @purpose The skip link (Issue #1596, launch accessibility pass, WCAG 2.4.1): the first thing Tab reaches on every page, hidden until it has focus, it moves focus past the header and navigation to the page's own content.
 * @subsystem frontend-shell
 */
import { focusReadingPosition } from "@/lib/dialogFocus";
import { mainHeading } from "@/lib/routeFocus";

export function SkipLink() {
  return (
    <a
      href="#main-content"
      data-testid="skip-link"
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[200] focus:rounded-sm focus:border-2 focus:border-primary focus:bg-background focus:px-4 focus:py-2 focus:font-semibold focus:text-foreground"
      onClick={(e) => {
        // Focus, not a fragment: the address stays as it is, so no route reads a changed hash.
        e.preventDefault();
        const target = document.querySelector<HTMLElement>("main") ?? mainHeading();
        if (target) {
          focusReadingPosition(target);
          target.scrollIntoView({ block: "start" });
        }
      }}
    >
      Skip to main content
    </a>
  );
}
