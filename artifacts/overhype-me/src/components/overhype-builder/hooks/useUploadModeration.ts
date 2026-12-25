/**
 * @purpose Overhype-builder upload hook: accepts JPEG, PNG, WebP or HEIC up to 15 MB client-side, re-encodes anything but a JPEG to JPEG in the browser where it can (a JPEG goes up unchanged), and sends a PNG or HEIC the browser cannot convert as it is, for /api/storage/upload-overhype to convert (plan PLAN_PHASE7_IMAGE_OFFERING.md §7); refuses a file still over 15 MB, previews the bytes it sends (a HEIC from the stored JPEG), POSTs them, and maps 413, 415, 422, the daily upload limit (429 upload_limit_reached), a busy server converter (503 conversion_busy), paid AI work paused (503 AI_PAUSED), any other refusal (the rest of the 4xx, such as an account without an invite), a failed conversion and other failures to the too-large, invalid-format, rejected, limit, busy, ai-paused, refused and network states.
 * @subsystem studio
 */
import { useCallback, useRef, useState } from "react";
import { preProcessImageFile } from "@/lib/image-upload";
import { isReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { failureFromResponse, type Failure } from "@/lib/failure-copy";
import { OVERHYPE_PICKER_TYPES, browserShows, convertOrSendAsIs, imageTypeOf } from "@/lib/image-types";
import { PHOTO_SIZE_UNREADABLE_CODE, PHOTO_TOO_SMALL_CODE, isAiAccountRefusal, type AiAccountRefusalCode } from "@workspace/api-zod";
import { isUnderMinimum, readPhotoSize } from "@/lib/photo-size";
import { toStorageUrl } from "../integration/sourceKinds";

export type UploadStatus = "idle" | "previewing" | "uploading" | "moderating" | "ready" | "error";

export type UploadError = "too-large" | "invalid-format" | "rejected" | "too-small" | "size-unreadable" | "unconfirmed" | "paused" | "ai-paused" | "busy" | "limit" | "refused" | "network" | AiAccountRefusalCode;

export interface UploadedImage {
  objectPath: string;
  width: number;
  height: number;
  isLowRes: boolean;
  fileSizeBytes: number;
  /** Local blob URL for instant preview, or the stored JPEG's address for a HEIC the browser cannot show. */
  previewBlobUrl: string;
}

export interface UploadState {
  status: UploadStatus;
  error: UploadError | null;
  image: UploadedImage | null;
  progress: number;
  /** The refused answer: for the daily limit's Legendary offer (Phase 17, increment 5), and the words of a `refused` upload; null otherwise. */
  failure: Failure | null;
}

const INITIAL: UploadState = { status: "idle", error: null, image: null, progress: 0, failure: null };

const MAX_BYTES = 15 * 1024 * 1024;

/**
 * Wraps the existing `POST /api/storage/upload-overhype` route. Maps server
 * statuses (200 / 413 / 415 / 422 / 503) to the four user-facing error
 * classes so the surrounding UI can show the right copy.
 *
 * The route runs the Phase-1 moderation pipeline (Arachnid + fal.ai NSFW
 * classifier) before returning. We treat the round-trip as one "uploading"
 * phase from the user's POV — moderation is server-side and synchronous.
 */
export function useUploadModeration() {
  const [state, setState] = useState<UploadState>(INITIAL);
  // Which call owns the state (#718). Every upload and reset takes a new
  // generation; an upload that has been superseded by the time one of its
  // awaits returns writes nothing, revokes its own preview and resolves null,
  // so two photos dropped in quick succession can never end on the older one.
  // The same idea as the `cancelled` flag in useMyImages and LivePreview.
  const generationRef = useRef(0);
  // How the newest upload ended, readable after its page has gone.
  const ended = useRef<UploadState>(INITIAL);

  const reset = useCallback(() => {
    generationRef.current += 1;
    setState(INITIAL);
  }, []);

  const upload = useCallback(async (file: File): Promise<UploadedImage | null> => {
    const generation = ++generationRef.current;
    const superseded = () => generationRef.current !== generation;
    let previewBlobUrl: string | null = null;
    /** Write `next` only while this upload is still the newest; otherwise drop its preview. */
    const settle = (next: UploadState, image: UploadedImage | null): UploadedImage | null => {
      if (superseded()) {
        if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
        return null;
      }
      if (!image && previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
      ended.current = next;
      setState(next);
      return image;
    };
    const fail = (error: UploadError, failure: Failure | null = null) => settle({ status: "error", error, image: null, progress: 0, failure }, null);

    const type = imageTypeOf(file);
    if (!OVERHYPE_PICKER_TYPES.has(type)) return fail("invalid-format");
    if (file.size > MAX_BYTES) return fail("too-large");

    setState({ status: "uploading", error: null, image: null, progress: 0, failure: null });

    // Under the minimum photo size, or a size that cannot be read: refused
    // before any conversion or request (plan PLAN_MIN_PHOTO_SIZE.md).
    const size = await readPhotoSize(file);
    if (superseded()) return null;
    if (!size) return fail("size-unreadable");
    if (isUnderMinimum(size)) return fail("too-small");

    // Anything but a JPEG is re-encoded to JPEG here when the browser can, which
    // sends fewer bytes; a JPEG is sent unchanged, keeping every pixel. The
    // server converts a PNG or HEIC itself (userImageUpload.ts), so one the
    // browser cannot read (Chrome cannot read a HEIC) goes up as it is.
    let body: Blob = file;
    let contentType = "image/jpeg";
    if (type !== "image/jpeg") {
      try {
        ({ body, contentType } = await convertOrSendAsIs(file, preProcessImageFile));
      } catch {
        return fail("invalid-format");
      }
      if (superseded()) return null;
      // The converter stops after a fixed number of attempts, so its output can
      // still be over the limit; refuse it here rather than upload into a 413.
      if (body.size > MAX_BYTES) return fail("too-large");
    }

    // The thumbnail shows what is stored: the converted JPEG, not the original.
    // A HEIC sent as it is can't be shown here, so it is shown from the stored JPEG.
    if (browserShows(contentType)) previewBlobUrl = URL.createObjectURL(body);

    try {
      const buffer = await body.arrayBuffer();
      // Superseded before the request: don't send it at all.
      if (superseded()) {
        if (previewBlobUrl) URL.revokeObjectURL(previewBlobUrl);
        return null;
      }
      const res = await fetch("/api/storage/upload-overhype", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": contentType },
        body: buffer,
      });

      if (res.status === 413) return fail("too-large");
      if (res.status === 415) return fail("invalid-format");
      // The member cancelled the photo confirmation (launch Phase 14, increment 5): nothing was sent.
      if (res.status === 409) return fail("unconfirmed");
      // The server's minimum photo size refusal is told apart from moderation (plan PLAN_MIN_PHOTO_SIZE.md).
      if (res.status === 422) {
        const refused = await failureFromResponse(res.clone());
        if (refused.code === PHOTO_TOO_SMALL_CODE) return fail("too-small", refused);
        if (refused.code === PHOTO_SIZE_UNREADABLE_CODE) return fail("size-unreadable", refused);
        // Moderation rejection — never reveal classifier details.
        return fail("rejected");
      }
      // Today's photo allowance is used up: said as a limit, never as a dropped connection (Phase 17, increment 5).
      if (res.status === 429) {
        const limited = await failureFromResponse(res.clone());
        if (limited.code === "upload_limit_reached") return fail("limit", limited);
      }
      // The server answered and said no, most often to the account (no invite, suspended, under 18): said in
      // that refusal's own words, never as a dropped connection (Issue #2318).
      if (res.status >= 400 && res.status < 500) return fail("refused", await failureFromResponse(res));
      if (!res.ok) {
        // A read-only refusal says the site is paused, not that the connection failed (#1109 D8).
        const body = res.status === 503 ? await res.clone().json().catch(() => null) : null;
        const code = (body as { code?: unknown } | null)?.code;
        // Both server photo-converter slots were in use: the photo is fine, so try again (PR #1452).
        if (code === "conversion_busy") return fail("busy");
        // Paid AI work is paused, so the photo's safety check cannot run: said as the pause, never as a dropped connection (#1888).
        if (code === "AI_PAUSED" || code === "ai_paused") return fail("ai-paused");
        if (isAiAccountRefusal(code)) return fail(code);
        return fail(isReadOnlyRefusal(res, body) ? "paused" : "network");
      }

      const data = (await res.json()) as {
        objectPath: string;
        width: number;
        height: number;
        isLowRes: boolean;
        fileSizeBytes: number;
      };
      const image: UploadedImage = { ...data, previewBlobUrl: previewBlobUrl ?? toStorageUrl(data.objectPath) };
      return settle({ status: "ready", error: null, image, progress: 100, failure: null }, image);
    } catch {
      return fail("network");
    }
  }, []);

  /** Shows an upload another box began, whose page was left, as this one's (`lib/uploadsUnderWay.ts`). */
  const adopt = useCallback(async (run: Promise<UploadState>) => {
    const generation = ++generationRef.current;
    setState({ ...INITIAL, status: "uploading" });
    const end = await run;
    if (generationRef.current === generation) setState(end);
  }, []);
  const howItEnded = useCallback(() => ended.current, []);

  return { ...state, upload, reset, adopt, howItEnded };
}
