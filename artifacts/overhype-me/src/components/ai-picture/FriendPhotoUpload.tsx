/**
 * @purpose Someone Else's new photo (plan docs/plans/PLAN_OVERHYPE_WHO.md): the picker's upload tab under Someone Else, sent as a friend's photo so the server keeps it out of the member's photos and deletes it once its Overhype is made. A stored photo chosen from the library instead stays the member's (PLAN_OVERHYPE_WHO_2.md, Q37).
 * @subsystem visual-pipeline
 */
import { useEffect, useRef, useState } from "react";
import { uploadUserImage } from "@/lib/image-upload";
import { MEME_PICKER_ACCEPT } from "@/lib/image-types";
import { toStorageUrl } from "@/components/meme-builder/integration/sourceKinds";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { failureCopy } from "@/lib/failure-copy";
import { LimitOffer } from "@/components/upgrade/LimitOffer";
import { RefusedPhotoRetry } from "@/components/upgrade/RefusedPhotoRetry";
import { useRefusedPhoto } from "@/hooks/use-refused-photo";
import { followUpload, takeOverUpload } from "@/lib/uploadsUnderWay";

export interface FriendPhoto {
  objectPath: string;
  previewUrl: string;
}

interface Props {
  /** The Overhype it is for: a photo today's limit refuses waits for this one. */
  factId: string;
  photo: FriendPhoto | null;
  onUploaded: (photo: FriendPhoto | null) => void;
  /** A new photo was chosen and its upload starts: the previous photo, and its check, are no longer the ones shown (#1393). */
  onUploadStart?: () => void;
}

type Ended = { file: File; objectPath: string; failed?: undefined } | { file: File; objectPath?: undefined; failed: unknown };

export function FriendPhotoUpload({ factId, photo, onUploaded, onUploadStart }: Props) {
  const photoFor = `friend.${factId}`;
  const held = useRefusedPhoto(photoFor);
  const box = useRef(Symbol(photoFor));
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The refused upload, for the daily limit's Legendary offer (Phase 17, increment 5).
  const [failure, setFailure] = useState<unknown>(null);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setFailure(null);
    if (file !== held.waiting?.file) held.forget();
    onUploadStart?.();
    const run = uploadUserImage(file, { kind: "meme", purpose: "friend" }).then(
      ({ objectPath }): Ended => ({ file, objectPath }),
      (failed: unknown): Ended => ({ file, failed }),
    );
    finish.current(await followUpload(photoFor, box.current, run));
  };
  // The upload's answer, whether this box began it or took it over, and even once its page has gone.
  const finish = useRef<(end: { answer: Ended; mine: boolean }) => void>(() => {});
  finish.current = ({ answer, mine }) => {
    if (!mine) return;
    if (answer.objectPath !== undefined) {
      // The thumbnail shows what was stored, never the original file: a transparent
      // PNG is stored with black where it was clear, and the member sees that black
      // here before the picture is made (Issue #717). A HEIC shows this way too.
      held.forget();
      onUploaded({ objectPath: answer.objectPath, previewUrl: toStorageUrl(answer.objectPath) });
    } else {
      onUploaded(null);
      setError(failureCopy(answer.failed, { fallback: "That photo didn't upload. Try another." }));
      setFailure(answer.failed);
      held.refused(answer.failed, answer.file);
    }
    setBusy(false);
    if (input.current) input.current.value = "";
  };
  // One still under way when the member left, and came back.
  useEffect(() => {
    const run = takeOverUpload<Ended>(photoFor, box.current);
    if (!run) return;
    setBusy(true);
    void run.then((end) => finish.current(end));
  }, [photoFor]);

  return (
    <div className="space-y-2" data-spot="photo" data-testid="ai-picture-friend-photo">
      {photo && <img src={photo.previewUrl} alt="Their photo" className="max-h-48 rounded object-contain" data-testid="ai-picture-friend-preview" />}
      <input
        ref={input}
        type="file"
        accept={MEME_PICKER_ACCEPT}
        className="sr-only"
        onChange={(e) => void choose(e.target.files?.[0])}
        aria-label="Upload a photo of them"
        data-testid="ai-picture-friend-input"
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={busy}
        className="rounded-md border border-white/20 px-4 py-2 text-sm disabled:opacity-50"
        data-testid="ai-picture-friend-upload"
      >
        {busy ? <BusyLabel>Uploading…</BusyLabel> : photo ? "Use a different photo" : "Upload a photo of them"}
      </button>
      <p className="text-xs text-muted-foreground">Used for this Overhype only. It's never kept with your photos, and it's deleted soon after.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {error && <LimitOffer failure={failure} />}
      {!busy && <RefusedPhotoRetry photo={held.waiting} onRetry={(p) => void choose(p.file)} />}
    </div>
  );
}
