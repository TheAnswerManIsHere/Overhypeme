/**
 * @purpose The help control on every member page (launch Phase 13, increment 5): one button, mounted once in the app shell so no page can lack it, that opens the help for the page on screen. Admin screens have their own, and the help pages are help already.
 * @subsystem public-site
 */
import { useLocation } from "wouter";
import { HelpCircle } from "lucide-react";
import { hasMemberHelpControl, memberHelpPageFor } from "./memberHelpMap";
import { useMemberHelp } from "./MemberHelpContext";

export function MemberHelpControl() {
  const [location] = useLocation();
  const { openMemberHelp } = useMemberHelp();
  if (!hasMemberHelpControl(location)) return null;
  return (
    <button
      type="button"
      onClick={() => openMemberHelp(memberHelpPageFor(location))}
      aria-label="Help for this page"
      title="Help for this page"
      data-testid="member-help-control"
      data-help-page={memberHelpPageFor(location)}
      className="fixed right-4 bottom-24 md:bottom-6 z-40 flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-muted-foreground shadow-lg transition-colors hover:text-primary hover:border-primary/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <HelpCircle className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}
