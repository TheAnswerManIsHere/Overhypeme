/**
 * @purpose "Max it" on its owner's AI Image page (launch Phase 17, plan 3, increment 3, M10; PLAN_PHASE17_LOOKS_MAXIT.md): a button beside Download that, after a confirmation saying the full-screen view and the download change for everyone who can see the picture with no way back (and that the current one can be downloaded first, Q85: 1), starts the server's run; then "Maxing…" read from the server, so it survives leaving and returning; done; failed, in member words, with a way to try again; over the limit or paused, one plain line. For a member without it, the button stays, greyed and not clickable; the page's one Legendary offer (`AiImageLegendaryOffer`) names it (#1995). Whether a picture can be maxed is the server's one rule (`lib/enlargements`); this shows what it says.
 * @subsystem studio
 */
import { ITEM_NOUN } from "@/lib/itemNoun";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { HelpTip } from "@/components/help/HelpTip";
import { useRef, useState } from "react";
import { Expand } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { newRequestId } from "@/lib/requestId";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { LegendaryLockedButton } from "@/components/upgrade/LegendaryLockedButton";
import { useToast } from "@/hooks/use-toast";
import { formatShortDate } from "@/lib/formatDate";
import { AI_ACCOUNT_REFUSALS, AI_ACCOUNT_OFF_CODE, AI_ACCOUNT_STOPPED_CODE, maxItFactorWords } from "@workspace/api-zod";
import { MaxItRefusedError, pictureKeys, startMaxIt, type MaxItReason, type AiImageMaxIt as MaxIt } from "./pictureApi";

/** The words for a "Max it" the rule refuses, by its reason, on an AI Image's page or an Overhype's. Null: say nothing. */
export function maxItUnavailableLine(reason: MaxItReason | null, renewsAt: string | null, allowance: MaxIt["allowance"], on: "ai_image" | "overhype" = "ai_image"): string | null {
  const when = renewsAt ? formatShortDate(renewsAt) : null;
  const item = ITEM_NOUN[on];
  switch (reason) {
    case "over_limit":
      return `You've maxed ${allowance?.limit ?? "your"} ${on === "overhype" ? "pictures" : "AI Images"} this ${allowance?.per ?? "month"}.${when ? ` You can max more on ${when}.` : ""}`;
    case "ai_paused": return "Max it is paused for a moment. Please try again later.";
    case AI_ACCOUNT_STOPPED_CODE:
    case AI_ACCOUNT_OFF_CODE: return AI_ACCOUNT_REFUSALS[reason];
    case "not_available": return on === "overhype"
      ? "This Overhype's picture can't be maxed: it's no longer available to use."
      : "This AI Image can't be maxed while its fact is off the site.";
    case "off":
    case "location":
    case "account": return `This ${item} is of someone else, and pictures of someone else can't be maxed here right now.`;
    // The size rule (D3): the words David chose for a small picture (Q5: 2), "not needed" for a large one.
    case "too_small": return "This picture is too small to max.";
    case "not_needed": return "This picture is already large, so maxing it isn't needed. You can still max it if you like.";
    case "not_needed_final": return "This picture is already large, so maxing it isn't needed.";
    case "before_max_it": return "This Overhype was made before Max it, so it can't be maxed.";
    // A picture far wider than the Overhype's frame cannot make the Overhype larger (Q1: 1): said before any Max it is spent.
    case "already_largest": return "This Overhype is already as large as its picture allows.";
    default: return null;
  }
}

/** What is left of the allowance, beside the button: one line on an AI Image's page and an Overhype's. */
export function allowanceLeftLine(allowance: MaxIt["allowance"]): string | null {
  return allowance ? `${Math.max(0, allowance.limit - allowance.used)} of ${allowance.limit} left this ${allowance.per}.` : null;
}

/** Whether Max it shows locked: a member without Legendary, with no run done or under way. The page reads it to place the one offer. */
export function maxItLocked(maxIt: MaxIt | undefined): boolean {
  return !!maxIt && !maxIt.entitled && maxIt.run !== "done" && maxIt.run !== "queued" && maxIt.run !== "running";
}

const MAX_IT_UNCONFIRMED = {
  title: "We couldn't confirm that Max it started",
  description: "It's safe to try again: the same press can't start a second one.",
} as const;


export function AiImageMaxIt({ slug, maxIt, onDownloadCurrent }: { slug: string; maxIt: MaxIt | undefined; onDownloadCurrent: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // "Max it anyway": the confirmation was opened past a "not needed" answer (D3).
  const [override, setOverride] = useState(false);
  // One request id per confirmation: a resend after a lost answer is the same run.
  const requestId = useRef<string | null>(null);
  if (!maxIt) return null;

  const open = (anyway = false) => { requestId.current = newRequestId(); setOverride(anyway); setConfirming(true); };
  const refresh = () => queryClient.invalidateQueries({ queryKey: pictureKeys.aiImage(slug) });

  const start = async () => {
    if (!requestId.current) requestId.current = newRequestId();
    setBusy(true);
    try {
      await startMaxIt(slug, requestId.current, override);
      setConfirming(false);
      requestId.current = null;
    } catch (err) {
      if (err instanceof MaxItRefusedError) {
        toast({ variant: "destructive", title: "This AI Image can't be maxed now", description: maxItUnavailableLine(err.reason, err.renewsAt, maxIt.allowance) ?? "Nothing was changed." });
        setConfirming(false);
        requestId.current = null;
      } else {
        // The outcome is unknown: the same request id is kept, so trying again answers the same run.
        toast({ variant: "destructive", title: MAX_IT_UNCONFIRMED.title, description: MAX_IT_UNCONFIRMED.description });
      }
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const inProgress = maxIt.run === "queued" || maxIt.run === "running";
  const line = !maxIt.available && !inProgress && maxIt.run !== "done" ? maxItUnavailableLine(maxIt.reason, maxIt.allowance?.renewsAt ?? null, maxIt.allowance) : null;
  const allowanceLine = allowanceLeftLine(maxIt.allowance);

  return (
    <div className="space-y-2" data-testid="ai-image-max-it">
      {maxIt.run === "done" ? (
        <p className="text-sm text-muted-foreground" data-testid="ai-image-max-it-done">
          Maxed: its full-screen view and download are the sharper, larger version.
        </p>
      ) : inProgress ? (
        <p className="text-sm" role="status" aria-live="polite" data-testid="ai-image-max-it-running">
          <BusyLabel>Maxing… this usually takes under a minute. You can leave this page; it carries on.</BusyLabel>
        </p>
      ) : maxItLocked(maxIt) ? (
        <div className="flex items-center gap-2">
          <LegendaryLockedButton icon={<Expand className="h-4 w-4" aria-hidden="true" />} label="Max it" onRequestUpgrade={() => setUpgradeOpen(true)} testId="ai-image-max-it-locked" />
          <HelpTip passage="ai-images#what-is-max-it" label="Max it" />
        </div>
      ) : (
        <>
          {maxIt.run === "failed" && maxIt.failure && (
            <p className="text-sm text-destructive" data-testid="ai-image-max-it-failed">{maxIt.failure} Nothing was changed{maxIt.available || maxIt.canOverride ? "; you can try again" : ""}.</p>
          )}
          {maxIt.available && (
            <div className="flex items-center gap-2">
              <PausedWhenReadOnly className="w-full">
                <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => open()} data-testid="ai-image-max-it-open">
                  <Expand className="h-4 w-4" aria-hidden="true" /> {maxIt.run === "failed" ? "Try Max it again" : "Max it"}
                </Button>
              </PausedWhenReadOnly>
              <HelpTip passage="ai-images#what-is-max-it" label="Max it" />
            </div>
          )}
          {line && <p className="text-sm text-muted-foreground" data-testid="ai-image-max-it-unavailable">{line}</p>}
          {maxIt.canOverride && (
            <PausedWhenReadOnly className="w-full">
              <Button variant="outline" size="sm" className="w-full gap-2" onClick={() => open(true)} data-testid="ai-image-max-it-anyway">
                <Expand className="h-4 w-4" aria-hidden="true" /> {maxIt.run === "failed" ? "Try maxing it anyway again" : "Max it anyway"}
              </Button>
            </PausedWhenReadOnly>
          )}
          {(maxIt.available || maxIt.canOverride) && allowanceLine && <p className="font-mono text-xs text-muted-foreground" data-testid="ai-image-max-it-allowance">{allowanceLine}</p>}
        </>
      )}
      <Dialog open={confirming} onOpenChange={(next) => { if (!busy) setConfirming(next); }}>
        <DialogContent className="sm:max-w-lg" data-testid="ai-image-max-it-confirm">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl uppercase tracking-wide">Max this AI Image?</DialogTitle>
            <DialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>{override
                  ? "This picture is already large. We make a sharper version anyway, as large as Max it makes any picture."
                  : `We make a sharper version, ${maxItFactorWords()} as wide and tall.`} Its full-screen view and its download become that version, for everyone who can see it. The page itself looks the same.</p>
                <p>There's no way back to the current version afterwards. If you want to keep it, download it first.</p>
                {maxIt.allowance && <p>This uses 1 of your {maxIt.allowance.limit} this {maxIt.allowance.per}.</p>}
              </div>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button variant="outline" className="whitespace-nowrap px-4" onClick={onDownloadCurrent} disabled={busy} data-testid="ai-image-max-it-download-current">Download the current one</Button>
            <Button variant="outline" className="whitespace-nowrap px-4" onClick={() => setConfirming(false)} disabled={busy} data-testid="ai-image-max-it-cancel">Cancel</Button>
            <PausedWhenReadOnly>
              <Button variant="primary" className="whitespace-nowrap px-6" onClick={() => void start()} disabled={busy} data-testid="ai-image-max-it-confirm-button">
                {busy ? <BusyLabel>Starting…</BusyLabel> : "Max it"}
              </Button>
            </PausedWhenReadOnly>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="max-it-ai-image" />
    </div>
  );
}
