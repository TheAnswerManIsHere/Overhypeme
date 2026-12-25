/**
 * @purpose The quiet way from the drawing form to a finished Overhype without AI (docs/plans/PLAN_ONE_BUILDER.md, PI-27 and PI-28): a new one on the photo they chose, free, for a member AI cannot draw for now; and the photo Overhype of this fact they left unfinished, for anyone who has one.
 * @subsystem visual-pipeline
 */
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { BusyLabel } from "@/components/ui/BusyLabel";

const QUIET = "min-h-9 text-left text-sm underline underline-offset-4 hover:text-primary disabled:opacity-50";

/** `uploading`: the photo they chose is still on its way, and starting waits for it rather than asking for it again. */
export function OwnPhotoWay({ uploading, onStart, onContinue }: { uploading: boolean; onStart: (() => void) | null; onContinue: (() => void) | null }) {
  if (!onStart && !onContinue) return null;
  return (
    <PausedWhenReadOnly>
      <div className="flex flex-col items-start gap-1" data-testid="own-photo-way">
        {onStart && <button type="button" onClick={onStart} disabled={uploading} className={QUIET} data-testid="own-photo-start">Make an Overhype on your own photo, free</button>}
        {onStart && uploading && <p role="status" className="text-xs text-muted-foreground"><BusyLabel>Ready as soon as the photo has uploaded…</BusyLabel></p>}
        {onContinue && <button type="button" onClick={onContinue} className={QUIET} data-testid="own-photo-continue">Continue your unfinished photo Overhype</button>}
      </div>
    </PausedWhenReadOnly>
  );
}
