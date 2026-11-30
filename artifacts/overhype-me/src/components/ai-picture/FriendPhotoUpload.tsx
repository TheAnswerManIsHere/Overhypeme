/**
 * @purpose Someone Else's photo (plan docs/plans/PLAN_OVERHYPE_WHO.md): a new upload only, never the member's library, sent as a friend's photo so the server keeps it out of their photos and deletes it once its Overhype is made.
 * @subsystem visual-pipeline
 */
import { useEffect, useRef, useState } from "react";
import { uploadUserImage } from "@/lib/image-upload";
import { PhotoConfirmationCheckbox } from "@/components/photo-confirmation/PhotoConfirmationCheckbox";

export interface FriendPhoto {
  objectPath: string;
  previewUrl: string;
}

interface Props {
  photo: FriendPhoto | null;
  onUploaded: (photo: FriendPhoto | null) => void;
}

export function FriendPhotoUpload({ photo, onUploaded }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Nothing is sent until the member ticks that they have permission (launch Phase 14, increment 5).
  const [confirmation, setConfirmation] = useState<string | null>(null);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.previewUrl); }, [photo]);

  const choose = async (file: File | undefined) => {
    if (!file || !confirmation) return;
    setBusy(true);
    setError(null);
    try {
      const res = await uploadUserImage(file, { kind: "meme", purpose: "friend", confirmationVersion: confirmation });
      onUploaded({ objectPath: res.objectPath, previewUrl: URL.createObjectURL(file) });
    } catch (err) {
      onUploaded(null);
      setError((err as Error).message || "That photo didn't upload. Try another.");
    } finally {
      setBusy(false);
      // Each photo is confirmed for itself: a different one asks again.
      setConfirmation(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="space-y-2" data-testid="ai-picture-friend-photo">
      {photo && <img src={photo.previewUrl} alt="Their photo" className="max-h-48 rounded object-contain" data-testid="ai-picture-friend-preview" />}
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        onChange={(e) => void choose(e.target.files?.[0])}
        aria-label="Upload a photo of them"
        data-testid="ai-picture-friend-input"
      />
      <PhotoConfirmationCheckbox kind="friend" value={confirmation} onChange={setConfirmation} disabled={busy} testId="ai-picture-friend-confirmation" />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={busy || !confirmation}
        className="rounded-md border border-white/20 px-4 py-2 text-sm disabled:opacity-50"
        data-testid="ai-picture-friend-upload"
      >
        {busy ? "Uploading…" : photo ? "Use a different photo" : "Upload a photo of them"}
      </button>
      <p className="text-xs text-muted-foreground">Used for this Overhype only. It's never kept with your photos, and it's deleted soon after.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
