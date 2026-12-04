/**
 * @purpose "Include Overhype.me watermark" (decisions.md 2026-11-25; Q41, plan docs/plans/PLAN_OVERHYPE_WHO_2.md): ticked every time a meme or an Overhype is started; a member with `remove_watermark` may untick it; anyone else sees it ticked and locked, with a gold lock and a tooltip. The server decides; this only asks. "Made with AI" is not a choice and has no control.
 * @subsystem meme-studio
 */
import { Lock } from "lucide-react";
import { HelpTip } from "@/components/help/HelpTip";

interface Props {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The server's answer for `remove_watermark`, passed through, never derived. */
  canRemove: boolean;
}

export const LEGENDARY_WATERMARK_TIP = "Removing the Overhype.me watermark is a Legendary feature.";

export function WatermarkCheckbox({ checked, onChange, canRemove }: Props) {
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
    <HelpTip passage="making-memes#what-is-the-watermark" label="the watermark" />
    </div>
  );
}
