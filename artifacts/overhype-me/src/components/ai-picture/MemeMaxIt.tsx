/**
 * @purpose "Max it" on a meme's page (PLAN_PHASE17_MEME_MAXIT.md D8, D9): for its owner, a button that, after a confirmation saying what changes for whom (every eligible meme from this source, the source itself for a meme of an Overhype, one of the month's places, no way back), maxes the meme's source; then the source's progress and the meme's own larger file being prepared, read from the server so it survives leaving and returning; "Maxed" once the larger file is published; a failure in member words with a way to try again (a failed redraw tries again free); "not needed" with "Max it anyway" where the size rule allows it. Everyone else (signed out, another member, a member without Legendary) sees the button greyed with the page's one offer, which says members can max only their own memes. Whether anything can start is the server's one rule (`lib/enlargements/memeMaxIt.ts`); this shows what it says.
 * @subsystem studio
 */
import { useRef, useState } from "react";
import { Expand } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { newRequestId } from "@/lib/requestId";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { LegendaryLockedButton } from "@/components/upgrade/LegendaryLockedButton";
import { UpgradeOfferButton } from "@/components/upgrade/UpgradeOfferButton";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { HelpTip } from "@/components/help/HelpTip";
import { useToast } from "@/hooks/use-toast";
import { MaxItRefusedError, startMemeMaxIt, type MaxItReason, type OverhypeMaxIt } from "./pictureApi";
import { allowanceLeftLine, maxItUnavailableLine } from "./OverhypeMaxIt";

/** The server's answer about Max it on a meme (`memeMaxItView`). */
export interface MemeMaxIt {
  /** The meme's larger file is published. */
  maxed: boolean;
  /** The viewer owns the meme; only then does the rest say anything. */
  mine: boolean;
  state: "idle" | "working" | "preparing" | "done" | "source_failed" | "redraw_failed" | "source_gone" | null;
  sourceKind: "overhype" | "photo" | null;
  failure: string | null;
  available: boolean;
  reason: MaxItReason | null;
  canOverride: boolean;
  entitled: boolean;
  allowance: OverhypeMaxIt["allowance"];
}

/** Whether the page reads the meme again soon: while something is under way. */
export function memeMaxItBusy(maxIt: MemeMaxIt | undefined): boolean {
  return maxIt?.state === "working" || maxIt?.state === "preparing";
}

/**
 * Whether Max it shows greyed with the offer: anyone but the meme's owner, or an owner without Legendary,
 * a run under way included (D9). A maxed meme shows "Maxed" instead.
 */
export function memeMaxItLocked(maxIt: MemeMaxIt | undefined): boolean {
  if (!maxIt || maxIt.maxed) return false;
  if (!maxIt.mine) return true;
  return !maxIt.entitled;
}

/** The one Legendary offer on a meme's page (PR #1996's pattern): it says only a meme's own maker can max it. */
export function MemeLegendaryOffer({ legendary }: { legendary: boolean }) {
  return (
    <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-3 text-sm text-muted-foreground" data-testid="meme-legendary-offer">
      <p>Max it comes with Legendary.</p>
      <p>Max it makes a sharper, larger version of your own memes for their full-screen view and download. Members can max only their own memes.</p>
      {/* A Legendary member on someone else's meme already has it: nothing to offer them. */}
      {!legendary && <UpgradeOfferButton context="max-it-meme" testId="meme-legendary-upgrade" />}
    </div>
  );
}

const SOURCE_NOUN = { overhype: "Overhype", photo: "photo" } as const;

export function MemeMaxItControl({ slug, maxIt, viewerLegendary, onDownloadCurrent }: { slug: string; maxIt: MemeMaxIt | undefined; viewerLegendary: boolean; onDownloadCurrent?: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [override, setOverride] = useState(false);
  const [busy, setBusy] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // One request id per confirmation: a resend after a lost answer is the same run.
  const requestId = useRef<string | null>(null);
  if (!maxIt) return null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["meme-page", slug] });
  const open = (anyway = false) => { requestId.current = newRequestId(); setOverride(anyway); setConfirming(true); };
  const press = async (anyway: boolean, after?: () => void) => {
    if (!requestId.current) requestId.current = newRequestId();
    setBusy(true);
    try {
      await startMemeMaxIt(slug, requestId.current, anyway);
      after?.();
      requestId.current = null;
    } catch (err) {
      if (err instanceof MaxItRefusedError) {
        toast({ variant: "destructive", title: "This meme can't be maxed now", description: maxItUnavailableLine(err.reason, err.renewsAt, maxIt.allowance, "meme") ?? "Nothing was changed." });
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
      <p className="text-sm text-muted-foreground" data-testid="meme-max-it-done">
        Maxed: its full-screen view and download are the sharper, larger version.
      </p>
    );
  }
  if (memeMaxItLocked(maxIt)) {
    return (
      <div className="space-y-2" data-testid="meme-max-it">
        <div className="flex items-center gap-2">
          {/* A tap opens the offer (#2037's pattern); a Legendary member on someone else's meme has nothing to buy. */}
          <LegendaryLockedButton icon={<Expand className="h-4 w-4" aria-hidden="true" />} label="Max it" onRequestUpgrade={() => { if (!viewerLegendary) setUpgradeOpen(true); }} testId="meme-max-it-locked" />
          <HelpTip passage="overhypes#what-is-max-it" label="Max it" />
        </div>
        <MemeLegendaryOffer legendary={viewerLegendary} />
        <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="max-it-meme" />
      </div>
    );
  }

  const noun = SOURCE_NOUN[maxIt.sourceKind ?? "photo"];
  const line = !maxIt.available && (maxIt.state === "idle" || maxIt.state === "source_failed")
    ? maxItUnavailableLine(maxIt.reason, maxIt.allowance?.renewsAt ?? null, maxIt.allowance, "meme")
    : null;
  const allowanceLine = allowanceLeftLine(maxIt.allowance);
  // The reason the page names when the button is not offered: greyed with its words (Q2: 1, Q5: 2, D3).
  const greyed = !maxIt.available && (maxIt.reason === "before_max_it" || maxIt.reason === "too_small" || maxIt.reason === "not_needed_final" || maxIt.reason === "not_needed" || maxIt.reason === "already_largest");

  return (
    <div className="space-y-2" data-testid="meme-max-it">
      {maxIt.state === "working" ? (
        <p className="text-sm" role="status" aria-live="polite" data-testid="meme-max-it-working">
          <BusyLabel>Maxing its {noun}… this usually takes under a minute. You can leave this page; it carries on.</BusyLabel>
        </p>
      ) : maxIt.state === "preparing" ? (
        <p className="text-sm" role="status" aria-live="polite" data-testid="meme-max-it-preparing">
          <BusyLabel>Maxed — preparing your larger meme. You can leave this page; it carries on.</BusyLabel>
        </p>
      ) : maxIt.state === "source_gone" ? (
        <p className="text-sm text-muted-foreground" data-testid="meme-max-it-source-gone">
          Its {noun} was deleted or hidden before your larger meme was ready, so it wasn't made. If the {noun} comes back, it carries on, free.
        </p>
      ) : maxIt.state === "redraw_failed" ? (
        <>
          <p className="text-sm text-destructive" data-testid="meme-max-it-redraw-failed">Its {noun} is maxed, but we couldn't make your larger meme. Trying again is free.</p>
          <PausedWhenReadOnly className="w-full">
            <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => void press(false)} disabled={busy} data-testid="meme-max-it-redraw-retry">
              {busy ? <BusyLabel>Trying again…</BusyLabel> : <><Expand className="h-4 w-4" aria-hidden="true" /> Try again</>}
            </Button>
          </PausedWhenReadOnly>
        </>
      ) : (
        <>
          {maxIt.state === "source_failed" && maxIt.failure && (
            <p className="text-sm text-destructive" data-testid="meme-max-it-failed">{maxIt.failure} Nothing was changed{maxIt.available || maxIt.canOverride ? "; you can try again" : ""}.</p>
          )}
          {(maxIt.available || greyed) && (
            <div className="flex items-center gap-2">
              <PausedWhenReadOnly className="w-full">
                <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => open()} disabled={!maxIt.available} data-testid="meme-max-it-open">
                  <Expand className="h-4 w-4" aria-hidden="true" /> {maxIt.state === "source_failed" && maxIt.available ? "Try Max it again" : "Max it"}
                </Button>
              </PausedWhenReadOnly>
              <HelpTip passage="overhypes#what-is-max-it" label="Max it" />
            </div>
          )}
          {line && <p className="text-sm text-muted-foreground" data-testid="meme-max-it-unavailable">{line}</p>}
          {maxIt.canOverride && (
            <PausedWhenReadOnly className="w-full">
              <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => open(true)} data-testid="meme-max-it-anyway">
                <Expand className="h-4 w-4" aria-hidden="true" /> {maxIt.state === "source_failed" ? "Try maxing it anyway again" : "Max it anyway"}
              </Button>
            </PausedWhenReadOnly>
          )}
          {(maxIt.available || maxIt.canOverride) && allowanceLine && <p className="font-mono text-xs text-muted-foreground" data-testid="meme-max-it-allowance">{allowanceLine}</p>}
        </>
      )}
      <Dialog open={confirming} onOpenChange={(next) => { if (!busy) setConfirming(next); }}>
        <DialogContent className="sm:max-w-lg" data-testid="meme-max-it-confirm">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl uppercase tracking-wide">Max this meme?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {maxIt.sourceKind === "overhype"
                    ? "We make a sharper version of the Overhype this meme was made from, which maxes that Overhype itself."
                    : "We make a sharper version of the photo this meme was made from. Your photo itself is kept as it is."}
                  {override ? " It's already large, so it gets only as large as Max it makes any picture." : ""}
                </p>
                <p>Then this meme, and your other memes from that {noun}, get a larger full-screen view and download, for everyone who can see them. The pages themselves look the same.</p>
                <p>There's no way back afterwards.</p>
                {maxIt.allowance && <p>This uses 1 of your {maxIt.allowance.limit} this {maxIt.allowance.per}.</p>}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            {onDownloadCurrent && <Button variant="outline" className="whitespace-nowrap px-4" onClick={onDownloadCurrent} disabled={busy} data-testid="meme-max-it-download-current">Download the current one</Button>}
            <Button variant="outline" className="whitespace-nowrap px-4" onClick={() => setConfirming(false)} disabled={busy} data-testid="meme-max-it-cancel">Cancel</Button>
            <PausedWhenReadOnly>
              <Button variant="primary" className="whitespace-nowrap px-6" onClick={() => void press(override, () => setConfirming(false))} disabled={busy} data-testid="meme-max-it-confirm-button">
                {busy ? <BusyLabel>Starting…</BusyLabel> : "Max it"}
              </Button>
            </PausedWhenReadOnly>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
