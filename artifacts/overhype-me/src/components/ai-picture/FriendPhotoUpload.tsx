/**
 * @purpose Someone Else's new photo (plan docs/plans/PLAN_OVERHYPE_WHO.md): the picker's upload tab under Someone Else, sent as a friend's photo so the server keeps it out of the member's photos and deletes it once its Overhype is made. A stored photo chosen from the library instead stays the member's (PLAN_OVERHYPE_WHO_2.md, Q37).
 * @subsystem visual-pipeline
 */
import { useEffect, useRef, useState } from "react";
import { uploadUserImage } from "@/lib/image-upload";
import { MEME_PICKER_ACCEPT, browserShows, imageTypeOf } from "@/lib/image-types";
import { toStorageUrl } from "@/components/meme-builder/integration/sourceKinds";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { failureCopy } from "@/lib/failure-copy";
import { LimitOffer } from "@/components/upgrade/LimitOffer";

export interface FriendPhoto {
  objectPath: string;
  previewUrl: string;
}

interface Props {
  photo: FriendPhoto | null;
  onUploaded: (photo: FriendPhoto | null) => void;
  /** A new photo was chosen and its upload starts: the previous photo, and its check, are no longer the ones shown (#1393). */
  onUploadStart?: () => void;
}

export function FriendPhotoUpload({ photo, onUploaded, onUploadStart }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The refused upload, for the daily limit's Legendary offer (Phase 17, increment 5).
  const [failure, setFailure] = useState<unknown>(null);
  useEffect(() => () => { if (photo?.previewUrl.startsWith("blob:")) URL.revokeObjectURL(photo.previewUrl); }, [photo]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    setFailure(null);
    onUploadStart?.();
    try {
      const res = await uploadUserImage(file, { kind: "meme", purpose: "friend" });
      // A HEIC can't be shown from the file in most browsers, so it is shown from the stored JPEG.
      const previewUrl = browserShows(imageTypeOf(file)) ? URL.createObjectURL(file) : toStorageUrl(res.objectPath);
      onUploaded({ objectPath: res.objectPath, previewUrl });
    } catch (err) {
      onUploaded(null);
      setError(failureCopy(err, { fallback: "That photo didn't upload. Try another." }));
      setFailure(err);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="space-y-2" data-testid="ai-picture-friend-photo">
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
    </div>
  );
}
