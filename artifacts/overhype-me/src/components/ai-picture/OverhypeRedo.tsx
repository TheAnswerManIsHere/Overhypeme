/**
 * @purpose The owner's monthly redo on their Overhype's page (launch Phase 17, plan 2, C7 and D; PLAN_PHASE17_HYPIUM_PRICES.md): "Return for 1 Hy" with a confirmation that the picture stays, or one line why it can't be returned now (used this month, with the date the next arrives; made before this membership month; not Legendary, the button stays greyed and a tap opens the Legendary offer for Return, #1995); and, for every owner, "Something wrong with this picture?" to the contact form. Whether a picture can be returned is the server's one rule (`lib/credits/redo.ts`); this shows what it says.
 * @subsystem membership
 */
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { HelpTip } from "@/components/help/HelpTip";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { RotateCcw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { newRequestId } from "@/lib/requestId";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { LegendaryLockedButton } from "@/components/upgrade/LegendaryLockedButton";
import { useToast } from "@/hooks/use-toast";
import { formatShortDate } from "@/lib/formatDate";
import { HY, hy } from "@/lib/creditWord";
import { RETURN_FOR_HY } from "@/lib/redoWords";
import { MY_CREDITS_QUERY_KEY } from "@/components/account/creditsQuery";
import { pictureKeys, returnOverhypeForRedo, RedoRefusedError, type OverhypeRedo as Redo, type RedoReason } from "./pictureApi";

/** The words of a redo the rule refuses, by its reason. Null: say nothing (the page has its own answer for it). */
export function redoUnavailableLine(reason: RedoReason | null, nextAt: string | null): string | null {
  const next = nextAt ? formatShortDate(nextAt) : null;
  switch (reason) {
    case "used": return next ? `You've used this month's redo. Your next one arrives on ${next}.` : "You've used this month's redo.";
    case "before_month": return `This AI Image was made before your current membership month, so it can't be returned. Your redo works on an AI Image made this month.`;
    case "not_legendary": return `Legendary members can return one AI Image each membership month and get its ${HY} back.`;
    default: return null;
  }
}

/** Whether Return shows locked: the server says only Legendary can return. */
export function redoLocked(redo: Redo | undefined): boolean {
  return !!redo && !redo.eligible && redo.reason === "not_legendary";
}

/** Where "Something wrong with this picture?" goes: the contact form, about a bug, naming this Overhype. */
export function brokenPictureHref(slug: string): string {
  const link = `${typeof window !== "undefined" ? window.location.origin : ""}/o/${slug}`;
  return `/support?${new URLSearchParams({ category: "bug", link })}`;
}

/** A return whose outcome is unknown (no answer, or a failure other than the rule's refusal). */
export const REDO_ALREADY_RECORDED = "Your return was already recorded. Spend it on any picture.";

export const REDO_UNCONFIRMED = {
  title: "We couldn't confirm your return",
  description: "It's safe to try again: the same return can't use a second redo or add a second Hy.",
} as const;


export function OverhypeRedo({ slug, redo, openOnLoad = false }: { slug: string; redo: Redo | undefined; openOnLoad?: boolean }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // One request id per confirmation: a retry after a lost answer is the same return (C3).
  const requestId = useRef<string | null>(null);
  useEffect(() => { if (openOnLoad && redo?.eligible) setConfirming(true); }, [openOnLoad, redo?.eligible]);

  const open = () => { requestId.current = newRequestId(); setConfirming(true); };

  const returnIt = async () => {
    if (!requestId.current) requestId.current = newRequestId();
    setBusy(true);
    try {
      const result = await returnOverhypeForRedo(slug, requestId.current);
      // A retry of a return already recorded says only that: the picture may have been deleted since (C3).
      toast({ title: `${hy(1)} back`, description: result.applied ? "Your AI Image stays in your Library. Spend it on any picture." : REDO_ALREADY_RECORDED });
      setConfirming(false);
      requestId.current = null;
    } catch (err) {
      if (err instanceof RedoRefusedError) {
        toast({ variant: "destructive", title: "This AI Image can't be returned", description: redoUnavailableLine(err.reason, err.nextAt) ?? "Nothing was changed." });
        setConfirming(false);
        requestId.current = null;
      } else {
        // The outcome is unknown: the return may have happened and its answer been lost, so the words never
        // claim either (C3; Codex, PR #1951 round 1). The same request id is kept, so trying again answers
        // the original success and can never return twice.
        toast({ variant: "destructive", title: REDO_UNCONFIRMED.title, description: REDO_UNCONFIRMED.description });
      }
    } finally {
      setBusy(false);
      await Promise.all([pictureKeys.overhype(slug), MY_CREDITS_QUERY_KEY, ["my-member-pictures"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
    }
  };

  const line = redo && !redo.eligible && !redoLocked(redo) ? redoUnavailableLine(redo.reason, redo.nextAt) : null;

  return (
    <div className="space-y-3" data-testid="overhype-redo">
      {redo?.eligible && (
        <div className="flex items-center gap-2">
          <PausedWhenReadOnly className="w-full">
            <Button variant="outline" size="sm" className="w-full gap-2" onClick={open} data-testid="overhype-redo-open">
              <RotateCcw className="h-4 w-4" /> {RETURN_FOR_HY}
            </Button>
          </PausedWhenReadOnly>
          <HelpTip passage="overhypes#can-i-return-an-ai-image-im-not-happy-with" label="returning an AI Image" />
        </div>
      )}
      {redoLocked(redo) && (
        <div className="flex items-center gap-2">
          <LegendaryLockedButton icon={<RotateCcw className="h-4 w-4" aria-hidden="true" />} label={RETURN_FOR_HY} onRequestUpgrade={() => setUpgradeOpen(true)} testId="overhype-redo-locked" />
          <HelpTip passage="overhypes#can-i-return-an-ai-image-im-not-happy-with" label="returning an AI Image" />
        </div>
      )}
      {line && <p className="text-sm text-muted-foreground" data-testid="overhype-redo-unavailable">{line}</p>}
      <p className="text-sm">
        <Link href={brokenPictureHref(slug)} className="underline hover:text-primary" data-testid="overhype-broken-picture">Something wrong with this picture?</Link>
      </p>
      <Dialog open={confirming} onOpenChange={(next) => { if (!busy) setConfirming(next); }}>
        <DialogContent className="sm:max-w-md" data-testid="overhype-redo-confirm">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl uppercase tracking-wide">Return this AI Image for {hy(1)}?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>Your AI Image stays: it's kept in your Library, and its links keep working.</p>
                <p>{hy(1)} goes back to your balance, to spend on any picture. It never expires.</p>
                <p>{redo?.nextAt ? `This uses this month's redo. Your next one arrives on ${formatShortDate(redo.nextAt)}.` : "This uses this month's redo."}</p>
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={busy} data-testid="overhype-redo-cancel">Cancel</Button>
            <PausedWhenReadOnly>
              <Button variant="primary" onClick={() => void returnIt()} disabled={busy} data-testid="overhype-redo-confirm-button">
                {busy ? <BusyLabel>Returning…</BusyLabel> : RETURN_FOR_HY}
              </Button>
            </PausedWhenReadOnly>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="redo-overhype" />
    </div>
  );
}
