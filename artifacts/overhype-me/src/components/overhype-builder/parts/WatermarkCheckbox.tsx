/**
 * @purpose "Include Overhype.me watermark" (decisions.md 2026-11-25; Q41, plan docs/plans/PLAN_OVERHYPE_WHO_2.md): ticked every time an Overhype or an AI Image is started; a member with `remove_watermark` may untick it; anyone else sees it ticked and locked, with a LEGENDARY button beside it that opens the offer for the thing being made (Phase 17, increment 5; F11, F47). The server decides; this only asks. "Made with AI" is not a choice and has no control.
 * @subsystem overhype-studio
 */
import { Lock } from "lucide-react";
import { HelpTip } from "@/components/help/HelpTip";
import { VISIBILITY_COPY } from "../copy";

interface Props {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The server's answer for `remove_watermark`, passed through, never derived. */
  canRemove: boolean;
  /** Opens the Legendary offer for the thing being made; called by the LEGENDARY button on a locked box. */
  onRequestUpgrade: () => void;
}

export const LEGENDARY_WATERMARK_TIP = "Removing the Overhype.me watermark is a Legendary feature.";

export function WatermarkCheckbox({ checked, onChange, canRemove, onRequestUpgrade }: Props) {
  const locked = !canRemove;
  return (
    <div className="flex items-center gap-1.5">
    <label
      className={`flex items-center gap-2 text-sm ${locked ? "text-muted-foreground" : ""}`}
      title={locked ? LEGENDARY_WATERMARK_TIP : undefined}
      data-testid="watermark-checkbox"
    >
      <input
        type="checkbox"
        checked={locked ? true : checked}
        disabled={locked}
        onChange={(e) => onChange(e.target.checked)}
        aria-describedby={locked ? "watermark-lock-tip" : undefined}
        data-testid="watermark-checkbox-input"
      />
      Include Overhype.me watermark
      {locked && (
        <>
          <Lock className="h-3.5 w-3.5 text-amber-400" aria-hidden data-testid="watermark-lock" />
          <span id="watermark-lock-tip" className="sr-only">{LEGENDARY_WATERMARK_TIP}</span>
        </>
      )}
    </label>
    {locked && (
      // The way to act on the lock (F11): a phone never shows the tooltip.
      <button
        type="button"
        onClick={onRequestUpgrade}
        aria-label="Go Legendary to remove the watermark"
        className="rounded-sm border border-primary/70 px-1 py-0.5 font-mono text-[9px] tracking-wider text-primary hover:bg-primary/10"
        data-testid="watermark-upgrade"
      >
        {VISIBILITY_COPY.lockBadge}
      </button>
    )}
    <HelpTip passage="making-overhypes#what-is-the-watermark" label="the watermark" />
    </div>
  );
}
