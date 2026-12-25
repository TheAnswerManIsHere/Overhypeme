import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { useUploadModeration, type UploadState } from "../hooks/useUploadModeration";
import { useUploadUnderWay } from "@/lib/uploadsUnderWay";
import { uploadErrorCopy } from "../copy";
import { LimitOffer } from "@/components/upgrade/LimitOffer";
import { RefusedPhotoRetry } from "@/components/upgrade/RefusedPhotoRetry";
import { useRefusedPhoto } from "@/hooks/use-refused-photo";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useReadOnly } from "@/hooks/use-read-only";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { OVERHYPE_PICKER_ACCEPT } from "@/lib/image-types";
import { BusyLabel } from "@/components/ui/BusyLabel";

interface Props {
  /** What the photo is for: one today's limit refuses waits for it. */
  photoFor: string;
  onUploaded: (objectPath: string) => void;
  /** A new file was chosen and its upload starts: anything said about the previous photo is now stale (#1393). */
  onUploadStart?: () => void;
  /** Allow uploading a replacement when an image is already selected. */
  allowReplace?: boolean;
  /** The new photo already in use, when this was opened again since it was uploaded: shown until another is sent. */
  storedUrl?: string | null;
}

interface Ended { file: File; sent: boolean; state: UploadState }

export function SelfUploadZone({ photoFor, onUploaded, onUploadStart, allowReplace = true, storedUrl = null }: Props) {
  const { waiting, refused, forget } = useRefusedPhoto(photoFor);
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const { status, error, image, upload, reset, failure, adopt, howItEnded } = useUploadModeration();
  const follow = useUploadUnderWay<Ended>(photoFor, {
    onEnd: ({ file, sent, state }) => {
      if (sent && state.image) { forget(); onUploaded(state.image.objectPath); }
      else if (state.failure) refused(state.failure, file);
    },
    onTakenOver: (run) => void adopt(run.then((end) => end.state)),
  });

  const handleFile = useCallback(
    async (file: File) => {
      onUploadStart?.();
      if (file !== waiting?.file) forget();
      await follow(upload(file).then((sent): Ended => ({ file, sent: sent !== null, state: howItEnded() })));
    },
    [upload, howItEnded, follow, onUploadStart, waiting, forget],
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
      data-spot="photo"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        // While the site is read-only a dropped file is not uploaded (#1109 D3).
        if (readOnly) { e.preventDefault(); setIsDragging(false); return; }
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
        accept={OVERHYPE_PICKER_ACCEPT}
        className="hidden"
        onChange={onChange}
      />

      {(status === "idle" || status === "error") && (
        <RefusedPhotoRetry photo={waiting} onRetry={(p) => void handleFile(p.file)} className="mb-3 justify-center" />
      )}

      {status === "idle" && !image && storedUrl && (
        <div className="flex flex-col items-center gap-3">
          <img src={storedUrl} alt="Your new photo" className="max-h-48 rounded-md border border-border" data-testid="upload-zone-photo" />
          {allowReplace && (
            <PausedWhenReadOnly><Button type="button" variant="secondary" onClick={() => inputRef.current?.click()}>Replace</Button></PausedWhenReadOnly>
          )}
        </div>
      )}

      {status === "idle" && !image && !storedUrl && (
        <div className="space-y-3">
          <p className="font-display text-lg uppercase">Drop a photo of yourself</p>
          <p className="text-sm text-muted-foreground">We need to see a face. JPEG, PNG, WebP, or HEIC. Up to 15 MB.</p>
          <PausedWhenReadOnly><Button type="button" onClick={() => inputRef.current?.click()}>Choose file</Button></PausedWhenReadOnly>
        </div>
      )}

      {status === "uploading" && (
        <div className="space-y-2">
          <p className="font-display text-lg uppercase"><BusyLabel>Uploading…</BusyLabel></p>
          <p className="text-sm text-muted-foreground">Sending your photo, then checking it meets our photo rules before it goes on your Overhype.</p>
        </div>
      )}

      {status === "error" && error && (
        <div className="space-y-3">
          <p className="text-sm text-destructive">{uploadErrorCopy(error, failure)}</p>
          <LimitOffer failure={failure} className="justify-center" />
          {/* The account was refused, not the photo: another would get the same answer (Issue #2318). */}
          {failure?.status !== 403 && (
            <PausedWhenReadOnly>
            <Button type="button" variant="secondary" onClick={() => { reset(); inputRef.current?.click(); }}>
              Try another
            </Button>
            </PausedWhenReadOnly>
          )}
        </div>
      )}

      {status === "ready" && image && (
        <div className="flex flex-col items-center gap-3">
          <img src={image.previewBlobUrl} alt="" className="max-h-48 rounded-md border border-border" />
          <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
            {image.width} × {image.height}
            {image.isLowRes ? " · a small photo, so your Overhype may look soft" : ""}
          </p>
          {showReplace && (
            <PausedWhenReadOnly>
            <Button type="button" variant="secondary" onClick={() => { reset(); inputRef.current?.click(); }}>
              Replace
            </Button>
            </PausedWhenReadOnly>
          )}
        </div>
      )}
    </div>
  );
}
