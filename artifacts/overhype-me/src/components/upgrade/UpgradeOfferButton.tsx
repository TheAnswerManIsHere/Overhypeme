/**
 * @purpose A "Go Legendary" button that opens the one Legendary offer for its context (Phase 17, increment 5): used where an offer stands on its own beside a line of text — a limit met, the fact page's private-overhype hint — so the button's look and the offer's open state live in one place.
 * @subsystem membership
 */
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { UnifiedUpgradeModal, type UpgradeModalContext } from "./UnifiedUpgradeModal";

export function UpgradeOfferButton({ context, testId }: { context: UpgradeModalContext; testId?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outlinePrimary" size="sm" onClick={() => setOpen(true)} data-testid={testId}>
        Go Legendary
      </Button>
      {open && <UnifiedUpgradeModal open onClose={() => setOpen(false)} context={context} />}
    </>
  );
}
