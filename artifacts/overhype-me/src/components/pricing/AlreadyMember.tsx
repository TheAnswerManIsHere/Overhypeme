/**
 * @purpose What a buyer sees when the membership checkout refuses them because a subscription of theirs can still bill (launch Phase 10, section D): "You already have a membership", and Manage billing, which opens the Stripe billing portal.
 * @subsystem membership
 */
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { failureCopy, failureOf } from "@/lib/failure-copy";

/**
 * Manage billing goes to the portal in this tab: the tab is not opened after
 * the network request, so no browser treats it as a pop-up.
 */
export function AlreadyMember() {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function manageBilling() {
    setOpening(true);
    setError(null);
    try {
      const resp = await fetch("/api/stripe/portal", { method: "POST", credentials: "include" });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (data.url) { window.location.href = data.url; return; }
      setError(failureCopy(failureOf(resp.status, data), { fallback: "The billing page could not be opened. Try again." }));
    } catch (err) {
      setError(failureCopy(err, { fallback: "That didn't work. Try again." }));
    }
    setOpening(false);
  }

  return (
    <div className="rounded-[12px] border border-primary/50 bg-primary/10 p-3 text-sm" role="status" data-testid="pricing-already-member">
      <p className="font-semibold text-foreground">You already have a membership.</p>
      <Button size="sm" className="mt-2" onClick={() => void manageBilling()} disabled={opening} data-testid="pricing-already-member-manage">
        {opening ? <BusyLabel>Opening…</BusyLabel> : "Manage billing"}
      </Button>
      {error && <p className="mt-2 text-destructive" role="alert">{error}</p>}
    </div>
  );
}
