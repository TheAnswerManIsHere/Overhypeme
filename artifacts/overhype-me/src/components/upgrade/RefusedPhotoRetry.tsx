/**
 * @purpose Beside an upload whose photo today's limit refused: the photo is still here, and one press tries it again, after an upgrade or tomorrow (docs/plans/PLAN_UPGRADE_RETURN.md, increment 3). Never tried by itself.
 * @subsystem studio
 */
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { Button } from "@/components/ui/Button";
import type { RefusedPhoto } from "@/lib/refusedPhotos";

export function RefusedPhotoRetry({ photo, onRetry, className = "" }: { photo: RefusedPhoto | null; onRetry: (photo: RefusedPhoto) => void; className?: string }) {
  if (!photo) return null;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 text-sm ${className}`} data-testid="refused-photo">
      <span className="text-muted-foreground">Your photo is still here.</span>
      <PausedWhenReadOnly>
        <Button type="button" variant="secondary" size="sm" onClick={() => onRetry(photo)}>Upload it now</Button>
      </PausedWhenReadOnly>
    </div>
  );
}
