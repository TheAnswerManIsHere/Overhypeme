/**
 * @purpose Meme-builder upload hook: accepts JPEG, PNG or WebP up to 15 MB client-side, re-encodes a PNG or WebP to JPEG in the browser (a JPEG goes up unchanged) because /api/storage/upload-meme takes JPEG only (#702), refuses a converted file still over 15 MB, previews the bytes it sends, POSTs them, and maps 413, 415, 422, a failed conversion and other failures to the too-large, invalid-format, rejected and network states.
 * @subsystem studio
 */
import { useCallback, useRef, useState } from "react";
import { preProcessImageFile } from "@/lib/image-upload";
import { isReadOnlyRefusal } from "@/lib/readOnlyNotice";

export type UploadStatus = "idle" | "previewing" | "uploading" | "moderating" | "ready" | "error";

export type UploadError = "too-large" | "invalid-format" | "rejected" | "unconfirmed" | "paused" | "network";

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
  // Which call owns the state (#718). Every upload and reset takes a new
  // generation; an upload that has been superseded by the time one of its
  // awaits returns writes nothing, revokes its own preview and resolves null,
  // so two photos dropped in quick succession can never end on the older one.
  // The same idea as the `cancelled` flag in useMyImages and LivePreview.
  const generationRef = useRef(0);

  const reset = useCallback(() => {
    generationRef.current += 1;
    setState(INITIAL);
  }, []);

  const upload = useCallback(async (file: File): Promise<UploadedImage | null> => {
    const generation = ++generationRef.current;
    const superseded = () => generationRef.current !== generation;
    let previewBlobUrl: string | null = null;
    /** Write `next` only while this upload is still the newest; otherwise drop its preview. */
    const settle = (next: State, image: UploadedImage | null): UploadedImage | null => {
      if (superseded()) {
        if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
        return null;
      }
      if (!image && previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
      setState(next);
      return image;
    };
    const fail = (error: UploadError) => settle({ status: "error", error, image: null, progress: 0 }, null);

    if (!ACCEPTED.has(file.type)) return fail("invalid-format");
    if (file.size > MAX_BYTES) return fail("too-large");

    setState({ status: "uploading", error: null, image: null, progress: 0 });

    // upload-meme accepts JPEG only (userImageUpload.ts), so a PNG or WebP is
    // re-encoded to JPEG here. A JPEG is sent unchanged, keeping every pixel.
    let body: Blob = file;
    if (file.type !== "image/jpeg") {
      try {
        body = (await preProcessImageFile(file)).blob;
      } catch {
        return fail("invalid-format");
      }
      if (superseded()) return null;
      // The converter stops after a fixed number of attempts, so its output can
      // still be over the limit; refuse it here rather than upload into a 413.
      if (body.size > MAX_BYTES) return fail("too-large");
    }

    // The thumbnail shows what is stored: the converted JPEG, not the original.
    previewBlobUrl = URL.createObjectURL(body);

    try {
      const buffer = await body.arrayBuffer();
      // Superseded before the request: don't send it at all.
      if (superseded()) {
        URL.revokeObjectURL(previewBlobUrl);
        return null;
      }
      const res = await fetch("/api/storage/upload-meme", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "image/jpeg" },
        body: buffer,
      });

      if (res.status === 413) return fail("too-large");
      if (res.status === 415) return fail("invalid-format");
      // The member cancelled the photo confirmation (launch Phase 14, increment 5): nothing was sent.
      if (res.status === 409) return fail("unconfirmed");
      // Moderation rejection — never reveal classifier details.
      if (res.status === 422) return fail("rejected");
      if (!res.ok) {
        // A read-only refusal says the site is paused, not that the connection failed (#1109 D8).
        const body = res.status === 503 ? await res.clone().json().catch(() => null) : null;
        return fail(isReadOnlyRefusal(res, body) ? "paused" : "network");
      }

      const data = (await res.json()) as {
        objectPath: string;
        width: number;
        height: number;
        isLowRes: boolean;
        fileSizeBytes: number;
      };
      const image: UploadedImage = { ...data, previewBlobUrl };
      return settle({ status: "ready", error: null, image, progress: 100 }, image);
    } catch {
      return fail("network");
    }
  }, []);

  return { ...state, upload, reset };
}
