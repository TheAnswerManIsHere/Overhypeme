/**
 * @purpose My Photos' "Add a photo" tile (Phase 17, increment 4; Issue #875): the first tile of the grid, which uploads a photo through the builder's own upload and its checks (`useUploadModeration`: type, size, the photo confirmation, the server's moderation), says what happened in the tile, and refreshes the list when the photo is in.
 * @subsystem studio
 */
import { useRef } from "react";
import { ImagePlus } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useUploadModeration } from "@/components/meme-builder/hooks/useUploadModeration";
import { UPLOAD_ERROR_COPY } from "@/components/meme-builder/copy";
import { LimitOffer } from "@/components/upgrade/LimitOffer";
import { MEME_PICKER_ACCEPT } from "@/lib/image-types";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { useToast } from "@/hooks/use-toast";

export function AddPhotoTile() {
  const inputRef = useRef<HTMLInputElement>(null);
  const { status, error, upload, reset, failure } = useUploadModeration();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const busy = status === "uploading" || status === "moderating" || status === "previewing";

  const onChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    // A picker opened before the pause would otherwise upload once a file is chosen (#1109).
    if (isReadOnlyNow()) { noteReadOnlyRefusal(); return; }
    const result = await upload(file);
    if (!result) return;
    toast({ title: "Photo added", description: "It's in My Photos, ready to use." });
    reset();
    await queryClient.invalidateQueries({ queryKey: ["my-uploads"] });
  };

  return (
    <div className="flex aspect-square flex-col items-center justify-center gap-2 rounded-sm border-2 border-dashed border-border bg-card p-3 text-center" data-testid="library-add-photo">
      <input ref={inputRef} type="file" accept={MEME_PICKER_ACCEPT} className="hidden" onChange={(e) => void onChange(e)} data-testid="library-add-photo-input" />
      {busy ? (
        <p className="text-sm text-muted-foreground" role="status"><BusyLabel>Uploading…</BusyLabel></p>
      ) : (
        <PausedWhenReadOnly>
          <button type="button" onClick={() => inputRef.current?.click()} className="flex flex-col items-center gap-2 rounded-sm p-2 text-sm font-medium hover:text-primary">
            <ImagePlus className="h-8 w-8" aria-hidden="true" />
            Add a photo
          </button>
        </PausedWhenReadOnly>
      )}
      {status === "error" && error && (
        <p className="text-xs text-destructive" role="alert" data-testid="library-add-photo-error">{UPLOAD_ERROR_COPY[error]}</p>
      )}
      {status === "error" && <LimitOffer failure={failure} className="justify-center text-xs" />}
    </div>
  );
}
