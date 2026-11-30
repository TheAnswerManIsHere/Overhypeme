/**
 * @purpose Meme-builder upload hook: accepts JPEG, PNG or WebP up to 15 MB client-side, re-encodes a PNG or WebP to JPEG in the browser (a JPEG goes up unchanged) because /api/storage/upload-meme takes JPEG only (#702), refuses a converted file still over 15 MB, previews the bytes it sends, POSTs them with the member's photo confirmation, and maps 413, 415, 422, a failed conversion and other failures to the too-large, invalid-format, rejected and network states.
 * @subsystem studio
 */
import { PHOTO_CONFIRMATION_HEADER } from "@/components/photo-confirmation/photoConfirmationApi";
import { useCallback, useState } from "react";
import { preProcessImageFile } from "@/lib/image-upload";
import { isReadOnlyRefusal } from "@/lib/readOnlyNotice";

export type UploadStatus = "idle" | "previewing" | "uploading" | "moderating" | "ready" | "error";

export type UploadError = "too-large" | "invalid-format" | "rejected" | "paused" | "network" | "unconfirmed";

export interface UploadedImage {
  objectPath: string;
  width: number;
  height: number;
  isLowRes: boolean;
  fileSizeBytes: number;
  /** Local blob URL for instant preview before/after upload. */
  previewBlobUrl: string;
}

interface State {
  status: UploadStatus;
  error: UploadError | null;
  image: UploadedImage | null;
  progress: number;
}

const INITIAL: State = { status: "idle", error: null, image: null, progress: 0 };

const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 15 * 1024 * 1024;

/**
 * Wraps the existing `POST /api/storage/upload-meme` route. Maps server
 * statuses (200 / 413 / 415 / 422 / 503) to the four user-facing error
 * classes so the surrounding UI can show the right copy.
 *
 * The route runs the Phase-1 moderation pipeline (Arachnid + fal.ai NSFW
 * classifier) before returning. We treat the round-trip as one "uploading"
 * phase from the user's POV — moderation is server-side and synchronous.
 */
export function useUploadModeration() {
  const [state, setState] = useState<State>(INITIAL);

  const reset = useCallback(() => setState(INITIAL), []);

  /** `confirmationVersion`: the photo confirmation the member ticked (launch Phase 14, increment 5). */
  const upload = useCallback(async (file: File, confirmationVersion: string): Promise<UploadedImage | null> => {
    if (!ACCEPTED.has(file.type)) {
      setState({ status: "error", error: "invalid-format", image: null, progress: 0 });
      return null;
    }
    if (file.size > MAX_BYTES) {
      setState({ status: "error", error: "too-large", image: null, progress: 0 });
      return null;
    }

    setState({ status: "uploading", error: null, image: null, progress: 0 });

    // upload-meme accepts JPEG only (userImageUpload.ts), so a PNG or WebP is
    // re-encoded to JPEG here. A JPEG is sent unchanged, keeping every pixel.
    let body: Blob = file;
    if (file.type !== "image/jpeg") {
      try {
        body = (await preProcessImageFile(file)).blob;
      } catch {
        setState({ status: "error", error: "invalid-format", image: null, progress: 0 });
        return null;
      }
      // The converter stops after a fixed number of attempts, so its output can
      // still be over the limit; refuse it here rather than upload into a 413.
      if (body.size > MAX_BYTES) {
        setState({ status: "error", error: "too-large", image: null, progress: 0 });
        return null;
      }
    }

    // The thumbnail shows what is stored: the converted JPEG, not the original.
    const previewBlobUrl = URL.createObjectURL(body);

    try {
      const buffer = await body.arrayBuffer();
      const res = await fetch("/api/storage/upload-meme", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "image/jpeg", [PHOTO_CONFIRMATION_HEADER]: confirmationVersion },
        body: buffer,
      });

      if (res.status === 428 || res.status === 409) {
        // No current confirmation: nothing was sent on. The wording changed since the page loaded.
        setState({ status: "error", error: "unconfirmed", image: null, progress: 0 });
        URL.revokeObjectURL(previewBlobUrl);
        return null;
      }

      if (res.status === 413) {
        setState({ status: "error", error: "too-large", image: null, progress: 0 });
        URL.revokeObjectURL(previewBlobUrl);
        return null;
      }
      if (res.status === 415) {
        setState({ status: "error", error: "invalid-format", image: null, progress: 0 });
        URL.revokeObjectURL(previewBlobUrl);
        return null;
      }
      if (res.status === 422) {
        // Moderation rejection — never reveal classifier details.
        setState({ status: "error", error: "rejected", image: null, progress: 0 });
        URL.revokeObjectURL(previewBlobUrl);
        return null;
      }
      if (!res.ok) {
        // A read-only refusal says the site is paused, not that the connection failed (#1109 D8).
        const body = res.status === 503 ? await res.clone().json().catch(() => null) : null;
        const error: UploadError = isReadOnlyRefusal(res, body) ? "paused" : "network";
        setState({ status: "error", error, image: null, progress: 0 });
        URL.revokeObjectURL(previewBlobUrl);
        return null;
      }

      const data = (await res.json()) as {
        objectPath: string;
        width: number;
        height: number;
        isLowRes: boolean;
        fileSizeBytes: number;
      };
      const image: UploadedImage = { ...data, previewBlobUrl };
      setState({ status: "ready", error: null, image, progress: 100 });
      return image;
    } catch {
      URL.revokeObjectURL(previewBlobUrl);
      setState({ status: "error", error: "network", image: null, progress: 0 });
      return null;
    }
  }, []);

  return { ...state, upload, reset };
}
