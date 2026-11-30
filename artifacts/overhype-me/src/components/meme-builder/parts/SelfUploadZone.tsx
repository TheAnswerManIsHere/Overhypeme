import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { useUploadModeration } from "../hooks/useUploadModeration";
import { UPLOAD_ERROR_COPY } from "../copy";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useReadOnly } from "@/hooks/use-read-only";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { PhotoConfirmationCheckbox } from "@/components/photo-confirmation/PhotoConfirmationCheckbox";

interface Props {
  onUploaded: (objectPath: string) => void;
  /** Allow uploading a replacement when an image is already selected. */
  allowReplace?: boolean;
}

export function SelfUploadZone({ onUploaded, allowReplace = true }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const { status, error, image, upload, reset } = useUploadModeration();
  // Nothing is chosen, dropped or sent until the member ticks that the photo
  // is of them and agrees to how it is processed (launch Phase 14, increment 5).
  const [confirmation, setConfirmation] = useState<string | null>(null);

  const handleFile = useCallback(
    async (file: File) => {
      if (!confirmation) return;
      const result = await upload(file, confirmation);
      // Each photo is confirmed for itself: a replacement asks again.
      setConfirmation(null);
      if (result) onUploaded(result.objectPath);
    },
    [upload, onUploaded, confirmation],
  );

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // A picker opened before the pause would otherwise upload once a file is chosen (#1109).
    if (file && isReadOnlyNow()) { e.target.value = ""; noteReadOnlyRefusal(); return; }
    if (file) void handleFile(file);
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const showReplace = image && allowReplace;
  const readOnly = useReadOnly();

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        // While the site is read-only a dropped file is not uploaded (#1109 D3),
        // nor before the photo confirmation is ticked.
        if (readOnly || !confirmation) { e.preventDefault(); setIsDragging(false); return; }
        onDrop(e);
      }}
      className={cn(
        "rounded-md border-2 border-dashed p-6 text-center transition",
        isDragging ? "border-primary bg-primary/5" : "border-border",
      )}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={onChange}
      />

      {status === "idle" && !image && (
        <div className="space-y-3">
          <p className="font-display text-lg uppercase">Drop a photo of yourself</p>
          <p className="text-sm text-muted-foreground">We need to see a face. JPEG, PNG, or WebP. Up to 15 MB.</p>
          <PausedWhenReadOnly><Button type="button" disabled={!confirmation} onClick={() => inputRef.current?.click()}>Choose file</Button></PausedWhenReadOnly>
        </div>
      )}

      {status === "uploading" && (
        <div className="space-y-2">
          <p className="font-display text-lg uppercase">Uploading…</p>
          <p className="text-sm text-muted-foreground">Running moderation checks.</p>
        </div>
      )}

      {status === "error" && error && (
        <div className="space-y-3">
          <p className="text-sm text-destructive">{UPLOAD_ERROR_COPY[error]}</p>
          <PausedWhenReadOnly>
          <Button type="button" variant="secondary" disabled={!confirmation} onClick={() => { reset(); inputRef.current?.click(); }}>
            Try another
          </Button>
          </PausedWhenReadOnly>
        </div>
      )}

      {status !== "uploading" && (status !== "ready" || showReplace) && (
        <div className="mt-3 text-left">
          <PhotoConfirmationCheckbox kind="self" value={confirmation} onChange={setConfirmation} testId="self-upload-confirmation" />
        </div>
      )}

      {status === "ready" && image && (
        <div className="flex flex-col items-center gap-3">
          <img src={image.previewBlobUrl} alt="" className="max-h-48 rounded-md border border-border" />
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            {image.width} × {image.height}
            {image.isLowRes ? " · low-res" : ""}
          </p>
          {showReplace && (
            <PausedWhenReadOnly>
            <Button type="button" variant="secondary" disabled={!confirmation} onClick={() => { reset(); inputRef.current?.click(); }}>
              Replace
            </Button>
            </PausedWhenReadOnly>
          )}
        </div>
      )}
    </div>
  );
}
