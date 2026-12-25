/**
 * @purpose "Max it" on an Overhype's page (PLAN_PHASE17_MEME_MAXIT.md D8, D9): for its owner, a button that, after a confirmation saying what changes for whom (every eligible Overhype from this source, the source itself for an Overhype of an AI Image, one of the month's places, no way back), maxes the Overhype's source; then the source's progress and the Overhype's own larger file being prepared, read from the server so it survives leaving and returning; "Maxed" once the larger file is published; a failure in member words with a way to try again (a failed redraw tries again free); "not needed" with "Max it anyway" where the size rule allows it. Everyone else (signed out, another member, a member without Legendary) sees the button greyed, as on the AI Image page (#2037's pattern; W12, Issue #1566): a tap opens the Legendary offer, the "?" beside it says what it is, and a Legendary member looking at someone else's Overhype, with nothing to buy, reads one line saying why. Whether anything can start is the server's one rule (`lib/enlargements/overhypeMaxIt.ts`); this shows what it says.
 * @subsystem studio
 */
import { ITEM_NOUN } from "@/lib/itemNoun";
import { useRef, useState } from "react";
import { Expand } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { newRequestId } from "@/lib/requestId";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { LegendaryLockedButton } from "@/components/upgrade/LegendaryLockedButton";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { HelpTip } from "@/components/help/HelpTip";
import { useToast } from "@/hooks/use-toast";
import { MaxItRefusedError, startOverhypeMaxIt, type MaxItReason, type AiImageMaxIt } from "./pictureApi";
import { allowanceLeftLine, maxItUnavailableLine } from "./AiImageMaxIt";

/** The server's answer about Max it on an Overhype (`overhypeMaxItView`). */
export interface OverhypeMaxIt {
  /** The Overhype's larger file is published. */
  maxed: boolean;
  /** The viewer owns the Overhype; only then does the rest say anything. */
  mine: boolean;
  state: "idle" | "working" | "preparing" | "done" | "source_failed" | "redraw_failed" | "source_gone" | null;
  sourceKind: "ai_image" | "photo" | null;
  failure: string | null;
  available: boolean;
  reason: MaxItReason | null;
  canOverride: boolean;
  entitled: boolean;
  allowance: AiImageMaxIt["allowance"];
}

/** Whether the page reads the Overhype again soon: while something is under way. */
export function overhypeMaxItBusy(maxIt: OverhypeMaxIt | undefined): boolean {
  return maxIt?.state === "working" || maxIt?.state === "preparing";
}

/**
 * Whether Max it shows greyed with the offer: anyone but the Overhype's owner, or an owner without Legendary,
 * a run under way included (D9). A maxed Overhype shows "Maxed" instead.
 */
export function overhypeMaxItLocked(maxIt: OverhypeMaxIt | undefined): boolean {
  if (!maxIt || maxIt.maxed) return false;
  if (!maxIt.mine) return true;
  return !maxIt.entitled;
}

const SOURCE_NOUN = { ai_image: ITEM_NOUN.ai_image, photo: "photo" } as const;

export function OverhypeMaxItControl({ slug, maxIt, viewerLegendary, onDownloadCurrent }: { slug: string; maxIt: OverhypeMaxIt | undefined; viewerLegendary: boolean; onDownloadCurrent?: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [override, setOverride] = useState(false);
  const [busy, setBusy] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // One request id per confirmation: a resend after a lost answer is the same run.
  const requestId = useRef<string | null>(null);
  if (!maxIt) return null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["overhype-page", slug] });
  const open = (anyway = false) => { requestId.current = newRequestId(); setOverride(anyway); setConfirming(true); };
  const press = async (anyway: boolean, after?: () => void) => {
    if (!requestId.current) requestId.current = newRequestId();
    setBusy(true);
    try {
      await startOverhypeMaxIt(slug, requestId.current, anyway);
      after?.();
      requestId.current = null;
    } catch (err) {
      if (err instanceof MaxItRefusedError) {
        toast({ variant: "destructive", title: "This Overhype can't be maxed now", description: maxItUnavailableLine(err.reason, err.renewsAt, maxIt.allowance, "overhype") ?? "Nothing was changed." });
        after?.();
        requestId.current = null;
      } else {
        // The outcome is unknown: the same request id is kept, so trying again answers the same run.
        toast({ variant: "destructive", title: "We couldn't confirm that Max it started", description: "It's safe to try again: the same press can't start a second one." });
      }
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  if (maxIt.maxed) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="overhype-max-it-done">
        Maxed: its full-screen view and download are the sharper, larger version.
      </p>
    );
  }
  if (overhypeMaxItLocked(maxIt)) {
    return (
      <div className="space-y-2" data-testid="overhype-max-it">
        <div className="flex items-center gap-2">
          {/* A tap opens the offer (#2037's pattern); a Legendary member on someone else's Overhype has nothing to buy. */}
          <LegendaryLockedButton icon={<Expand className="h-4 w-4" aria-hidden="true" />} label="Max it" onRequestUpgrade={() => { if (!viewerLegendary) setUpgradeOpen(true); }} testId="overhype-max-it-locked" />
          <HelpTip passage="ai-images#what-is-max-it" label="Max it" />
        </div>
        {viewerLegendary && <p className="text-sm text-muted-foreground" data-testid="overhype-max-it-not-yours">You can max only your own Overhypes.</p>}
        <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="max-it-overhype" />
      </div>
    );
  }

  const noun = SOURCE_NOUN[maxIt.sourceKind ?? "photo"];
  const line = !maxIt.available && (maxIt.state === "idle" || maxIt.state === "source_failed")
    ? maxItUnavailableLine(maxIt.reason, maxIt.allowance?.renewsAt ?? null, maxIt.allowance, "overhype")
    : null;
  const allowanceLine = allowanceLeftLine(maxIt.allowance);
  // The reason the page names when the button is not offered: greyed with its words (Q2: 1, Q5: 2, D3).
  const greyed = !maxIt.available && (maxIt.reason === "before_max_it" || maxIt.reason === "too_small" || maxIt.reason === "not_needed_final" || maxIt.reason === "not_needed" || maxIt.reason === "already_largest");

  return (
    <div className="space-y-2" data-testid="overhype-max-it">
      {maxIt.state === "working" ? (
        <p className="text-sm" role="status" aria-live="polite" data-testid="overhype-max-it-working">
          <BusyLabel>Maxing its {noun}… this usually takes under a minute. You can leave this page; it carries on.</BusyLabel>
        </p>
      ) : maxIt.state === "preparing" ? (
        <p className="text-sm" role="status" aria-live="polite" data-testid="overhype-max-it-preparing">
          <BusyLabel>Maxed — preparing your larger Overhype. You can leave this page; it carries on.</BusyLabel>
        </p>
      ) : maxIt.state === "source_gone" ? (
        <p className="text-sm text-muted-foreground" data-testid="overhype-max-it-source-gone">
          Its {noun} was deleted or hidden before your larger Overhype was ready, so it wasn't made. If the {noun} comes back, it carries on, free.
        </p>
      ) : maxIt.state === "redraw_failed" ? (
        <>
          <p className="text-sm text-destructive" data-testid="overhype-max-it-redraw-failed">Its {noun} is maxed, but we couldn't make your larger Overhype. Trying again is free.</p>
          <PausedWhenReadOnly className="w-full">
            <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => void press(false)} disabled={busy} data-testid="overhype-max-it-redraw-retry">
              {busy ? <BusyLabel>Trying again…</BusyLabel> : <><Expand className="h-4 w-4" aria-hidden="true" /> Try again</>}
            </Button>
          </PausedWhenReadOnly>
        </>
      ) : (
        <>
          {maxIt.state === "source_failed" && maxIt.failure && (
            <p className="text-sm text-destructive" data-testid="overhype-max-it-failed">{maxIt.failure} Nothing was changed{maxIt.available || maxIt.canOverride ? "; you can try again" : ""}.</p>
          )}
          {(maxIt.available || greyed) && (
            <div className="flex items-center gap-2">
              <PausedWhenReadOnly className="w-full">
                <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => open()} disabled={!maxIt.available} data-testid="overhype-max-it-open">
                  <Expand className="h-4 w-4" aria-hidden="true" /> {maxIt.state === "source_failed" && maxIt.available ? "Try Max it again" : "Max it"}
                </Button>
              </PausedWhenReadOnly>
              <HelpTip passage="ai-images#what-is-max-it" label="Max it" />
            </div>
          )}
          {line && <p className="text-sm text-muted-foreground" data-testid="overhype-max-it-unavailable">{line}</p>}
          {maxIt.canOverride && (
            <PausedWhenReadOnly className="w-full">
              <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => open(true)} data-testid="overhype-max-it-anyway">
                <Expand className="h-4 w-4" aria-hidden="true" /> {maxIt.state === "source_failed" ? "Try maxing it anyway again" : "Max it anyway"}
              </Button>
            </PausedWhenReadOnly>
          )}
          {(maxIt.available || maxIt.canOverride) && allowanceLine && <p className="font-mono text-xs text-muted-foreground" data-testid="overhype-max-it-allowance">{allowanceLine}</p>}
        </>
      )}
      <Dialog open={confirming} onOpenChange={(next) => { if (!busy) setConfirming(next); }}>
        <DialogContent className="sm:max-w-lg" data-testid="overhype-max-it-confirm">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl uppercase tracking-wide">Max this Overhype?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {maxIt.sourceKind === "ai_image"
                    ? "We make a sharper version of the AI Image this Overhype was made from, which maxes that AI Image itself."
                    : "We make a sharper version of the photo this Overhype was made from. Your photo itself is kept as it is."}
                  {override ? " It's already large, so it gets only as large as Max it makes any picture." : ""}
                </p>
                <p>Then this Overhype, and your other Overhypes from that {noun}, get a larger full-screen view and download, for everyone who can see them. The pages themselves look the same.</p>
                <p>There's no way back afterwards.</p>
                {maxIt.allowance && <p>This uses 1 of your {maxIt.allowance.limit} this {maxIt.allowance.per}.</p>}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            {onDownloadCurrent && <Button variant="outline" className="whitespace-nowrap px-4" onClick={onDownloadCurrent} disabled={busy} data-testid="overhype-max-it-download-current">Download the current one</Button>}
            <Button variant="outline" className="whitespace-nowrap px-4" onClick={() => setConfirming(false)} disabled={busy} data-testid="overhype-max-it-cancel">Cancel</Button>
            <PausedWhenReadOnly>
              <Button variant="primary" className="whitespace-nowrap px-6" onClick={() => void press(override, () => setConfirming(false))} disabled={busy} data-testid="overhype-max-it-confirm-button">
                {busy ? <BusyLabel>Starting…</BusyLabel> : "Max it"}
              </Button>
            </PausedWhenReadOnly>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
