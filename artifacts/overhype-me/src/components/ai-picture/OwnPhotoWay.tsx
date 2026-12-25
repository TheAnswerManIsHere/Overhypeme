/**
 * @purpose The quiet way from the drawing form to a finished Overhype without AI (docs/plans/PLAN_ONE_BUILDER.md, PI-27 and PI-28): a new one on the photo they chose, free, for a member AI cannot draw for now; and the photo Overhype of this fact they left unfinished, for anyone who has one.
 * @subsystem visual-pipeline
 */
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";

const QUIET = "min-h-9 text-left text-sm underline underline-offset-4 hover:text-primary";

export function OwnPhotoWay({ onStart, onContinue }: { onStart: (() => void) | null; onContinue: (() => void) | null }) {
  if (!onStart && !onContinue) return null;
  return (
    <PausedWhenReadOnly>
      <div className="flex flex-col items-start gap-1" data-testid="own-photo-way">
        {onStart && <button type="button" onClick={onStart} className={QUIET} data-testid="own-photo-start">Make an Overhype on your own photo, free</button>}
        {onContinue && <button type="button" onClick={onContinue} className={QUIET} data-testid="own-photo-continue">Continue your unfinished photo Overhype</button>}
      </div>
    </PausedWhenReadOnly>
  );
}
