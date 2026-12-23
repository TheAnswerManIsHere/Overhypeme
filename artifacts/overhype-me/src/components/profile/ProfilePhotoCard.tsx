/**
 * @purpose Profile's picture, in the You group (plan PLAN_PROFILE_REDESIGN.md): upload a photo (framed in the crop editor first, a GIF sent as it is), pick one of your uploads, or remove it. A photo saves the moment its crop is confirmed, never waiting for a Save, and leaves every typed draft on the page as it was.
 * @subsystem accounts-auth
 */
import { assertPhotoMeetsMinimum } from "@/lib/photo-size";
import { useReadOn } from "@/hooks/use-read-on";
import { USABLE_PHOTOS_LINE, isKnownUnusable, type StoredPhoto } from "@/lib/usablePhotos";
import { useEffect, useRef, useState, type ReactElement } from "react";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey } from "@workspace/api-client-react";
import { Camera, Eraser, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useCelebrating } from "@/components/checkout/celebration/showing";
import { PhotoCropEditor } from "@/components/PhotoCropEditor";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CLIENT_MAX_UPLOAD_BYTES, CLIENT_MAX_UPLOAD_MB, uploadUserImage } from "@/lib/image-upload";
import { PROFILE_PICKER_ACCEPT, imageTypeOf, isProfilePhotoType } from "@/lib/image-types";
import { LimitOffer } from "@/components/upgrade/LimitOffer";
import { RefusedPhotoRetry } from "@/components/upgrade/RefusedPhotoRetry";
import { useRefusedPhoto } from "@/hooks/use-refused-photo";
import { takeSpot } from "@/lib/leavingWork";
import type { CropView } from "@/lib/photo-crop";
import type { RefusedPhoto } from "@/lib/refusedPhotos";
import { CHECKING_PHOTO_LABEL, ProfilePhotoRefusedError, canSendUnframed, chooseProfilePhoto, uploadUnframed } from "@/lib/profilePhotoChoice";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { ProfileCard } from "@/components/profile/ProfileGroup";
import { PHOTO_UPLOAD_FAILED, failureCopy, throwFailure } from "@/lib/failure-copy";
import { sizedPictureUrl } from "@/lib/pictureSize";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

/** A GIF is sent as it is, and the profile-photo route takes at most this much; any other photo is framed down first. */
const MAX_GIF_MB = 5;

/** The upload of a file already in its final form: the framed square, or a GIF. */
const uploadReady = async (file: File) => (await uploadUserImage(file, { kind: "avatar", preprocess: "none" })).objectPath;

/** Worded by the failure-copy table, a refusal's reason by its member-facing text; never the server's own error (Phase 17, increment 1). */
const messageOf = (err: unknown, fallback: string) => failureCopy(err, { fallback });

/**
 * The member's picture on Profile: their uploaded photo, or their initial
 * (plan PLAN_PHOTO_IS_YOUR_PICTURE.md). The server decides which photo.
 */
export function ProfilePicture({ url, name, className }: { url: string | null | undefined; name: string | null | undefined; className: string }) {
  if (url) return <img src={sizedPictureUrl(url, "avatar")} alt={name ?? "Your picture"} className={className} data-testid="profile-picture" />;
  const initial = (name?.trim()[0] ?? "?").toUpperCase();
  return (
    <span role="img" aria-label={name ?? "Your picture"} data-testid="profile-picture-initial"
      className={`${className} inline-flex items-center justify-center font-display font-bold text-foreground`}>
      {initial}
    </span>
  );
}

/**
 * Task #507 — thumbnail picker.
 * Lists the user's raw library uploads (transform=raw) and lets them re-tag
 * any of them as their profile photo. Only photos that can be one are listed
 * (walk item W13; lib/usablePhotos.ts), the current one always; one line says
 * what a photo needs. Hidden when there is nothing to switch to.
 */
function ProfilePhotoThumbnailPicker({
  currentProfileImageUrl,
  refused,
  busy,
  onPick,
}: {
  currentProfileImageUrl: string | null;
  /** Refused as the profile photo while this page was open: left out even if the list has not been read again. */
  refused: ReadonlySet<string>;
  busy: boolean;
  onPick: (objectPath: string) => void | Promise<void>;
}) {
  interface UploadRow extends StoredPhoto {
    objectPath: string;
    isProfile: boolean;
  }
  interface UploadsResponse {
    uploads: UploadRow[];
    uploadCount: number;
    nextCursor?: string | null;
  }
  // Paged like Library, so every upload can be picked, not only the first page (#875, R6).
  const query = useInfiniteQuery({
    queryKey: ["my-uploads-for-profile-picker"],
    queryFn: async ({ pageParam }) => {
      const cursor = pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : "";
      const res = await fetch(`${BASE_URL}api/users/me/uploads?transform=raw${cursor}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to load uploads");
      return (await res.json()) as UploadsResponse;
    },
    initialPageParam: "" as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const uploads = query.data ? query.data.pages.flatMap((p) => p.uploads) : [];
  const isCurrentPhoto = (u: UploadRow) => u.isProfile || (currentProfileImageUrl !== null && currentProfileImageUrl.endsWith(u.objectPath));
  const shown = uploads.filter((u) => isCurrentPhoto(u) || !(isKnownUnusable(u) || refused.has(u.objectPath)));
  const choices = shown.filter((u) => !isCurrentPhoto(u)).length;
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = query;
  const { readingOn, showMore } = useReadOn({ listed: choices, hasMore: hasNextPage, loadingMore: isFetchingNextPage, moreFailed: isFetchNextPageError, loadMore: fetchNextPage });
  const needs = <p className="mt-2 text-xs text-muted-foreground" data-testid="usable-photos-line">{USABLE_PHOTOS_LINE}</p>;
  // Nothing to switch to: no row. One photo is enough when there is no picture:
  // a member who removed theirs can choose it again (plan PLAN_AVATAR_TAKEDOWN_AND_REMOVE.md).
  if (choices === 0 && (readingOn || !hasNextPage)) return shown.length < uploads.length ? <div className="mt-4">{needs}</div> : null;
  return (
    <div className="mt-4">
      <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2">
        Pick from your uploads
      </p>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {shown.map((u) => {
          const url = `${BASE_URL}api/storage/objects${u.objectPath.replace(/^\/objects/, "")}`;
          const isCurrent = isCurrentPhoto(u);
          return (
            <button
              key={u.objectPath}
              type="button"
              disabled={busy || isCurrent}
              onClick={() => onPick(u.objectPath)}
              className={`relative shrink-0 h-16 w-16 overflow-hidden rounded-sm border-2 transition ${
                isCurrent
                  ? "border-primary ring-1 ring-primary/40"
                  : "border-border hover:border-primary/70"
              } ${busy ? "opacity-60" : ""}`}
              title={isCurrent ? "Current profile photo" : "Use as profile photo"}
            >
              <img src={sizedPictureUrl(url, "thumb")} alt="" loading="lazy" className="h-full w-full bg-black object-contain" />
              {isCurrent && (
                <span className="absolute inset-x-0 bottom-0 bg-primary/90 py-0.5 text-center text-[8px] font-bold uppercase tracking-wider text-primary-foreground">
                  Profile
                </span>
              )}
            </button>
          );
        })}
        {hasNextPage && (
          <button
            type="button"
            data-testid="profile-picker-load-more"
            onClick={showMore}
            disabled={isFetchingNextPage}
            className="shrink-0 h-16 w-16 rounded-sm border-2 border-dashed border-border text-[9px] font-bold uppercase tracking-wider text-muted-foreground hover:border-primary/70 disabled:opacity-50"
          >
            {isFetchingNextPage ? <Loader2 aria-label="Loading" className="mx-auto h-4 w-4 animate-spin" /> : isFetchNextPageError ? "Try again" : "More"}
          </button>
        )}
      </div>
      {needs}
    </div>
  );
}

export interface ProfilePhoto {
  /** Opens the file picker; the identity card's Add Photo uses it too. */
  choose(): void;
  uploading: boolean;
  /** What a busy control says: uploading, then checking the photo. */
  busyLabel: string;
  error: string;
  /** The photos refused as the profile photo while this page was open. */
  refused: ReadonlySet<string>;
  /** The refused upload behind `error`, for the daily limit's Legendary offer (Phase 17, increment 5). */
  uploadFailure: unknown;
  /** The file input and the crop dialog; rendered once, wherever the page likes. */
  inputs: ReactElement;
  /** Re-tags one of the member's uploads as their picture. */
  pick(objectPath: string): Promise<void>;
  remove(): Promise<void>;
  /** A photo today's limit refused, waiting to be tried again, and the way back to it. */
  waiting: RefusedPhoto | null;
  reopen(photo: RefusedPhoto): void;
}

/** The picture's state and operations, shared by the photo card and the identity card's Add Photo. */
export function useProfilePhoto(): ProfilePhoto {
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);
  // Set while the photo is being checked before it becomes the profile photo (plan PLAN_PROFILE_PHOTO_CHECK.md).
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  // A picked (non-GIF) photo being framed in the crop dialog; nothing uploads until it is confirmed.
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropError, setCropError] = useState("");
  // The framed photo was refused by the photo check: the editor offers a different photo instead (#1836).
  const [cropRefused, setCropRefused] = useState(false);
  // The last refused upload, for the daily limit's Legendary offer (Phase 17, increment 5); cleared on the next try.
  const [uploadFailure, setUploadFailure] = useState<unknown>(null);
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  // A photo today's limit refused, waiting with its framing (PLAN_UPGRADE_RETURN.md): back from its offer
  // the editor opens on it as it was; otherwise the card offers it.
  const held = useRefusedPhoto("profile");
  const [framing, setFraming] = useState<CropView | null>(null);
  const framed = useRef<CropView | null>(null);
  const [cameBack, setCameBack] = useState(false);
  // In an effect: a first render React discards would spend it.
  useEffect(() => { if (takeSpot() === "photo") setCameBack(true); }, []);
  const reopened = useRef(false);
  /** A purchase's celebration is over the page: the editor opens after it. */
  const celebrating = useCelebrating();
  /** The photo whose editor the page opened, not they: if it cannot be shown, it waits for them again. */
  const byItself = useRef<File | null>(null);
  useEffect(() => {
    if (!cameBack || !held.waiting || reopened.current) return;
    reopened.current = true;
    if (imageTypeOf(held.waiting.file) !== "image/gif") { reopen(held.waiting); byItself.current = held.waiting.file; }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it has been read
  }, [cameBack, held.waiting]);
  /** Its editor again, framed as it was; an animated one has no framing, so it is sent as it is. */
  function reopen(photo: RefusedPhoto): void {
    reopened.current = true;
    byItself.current = null;
    if (imageTypeOf(photo.file) === "image/gif") { void sendGif(photo.file); return; }
    setError("");
    setCropError("");
    setCropRefused(false);
    setFraming(photo.framing);
    setCropFile(photo.file);
  }

  // Each photo action takes a number; a size check that finishes after a newer
  // action (another file, a stored photo, Remove) is dropped (PR #2025, round 1).
  const latestAction = useRef(0);

  /** The picture changed: the profile, the picker and the Library all re-read it, so a Profile badge never lingers. */
  async function refreshPicture(): Promise<void> {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() }),
      queryClient.invalidateQueries({ queryKey: ["my-uploads-for-profile-picker"] }),
      queryClient.invalidateQueries({ queryKey: ["my-uploads"] }),
    ]);
  }

  /**
   * Task #507: re-tag an existing library upload as the user's profile photo,
   * once the Overhype photo check has passed it. The endpoint clears the prior
   * tag, sets the new one, updates users.profileImageUrl atomically, and
   * re-asserts the public ACL.
   */
  async function setProfileImageFromUpload(objectPath: string, justUploaded = false): Promise<void> {
    setChecking(true);
    try {
      await chooseProfilePhoto(objectPath, { justUploaded });
    } catch (err: unknown) {
      if (err instanceof ProfilePhotoRefusedError) setRefused((prev) => new Set(prev).add(objectPath));
      throw err;
    } finally {
      setChecking(false);
    }
  }

  /**
   * Upload a ready file (the crop editor's square JPEG, or a GIF verbatim) as the
   * member's profile photo. Throws on failure, leaving the current photo in place.
   */
  async function uploadAndSetPhoto(file: File, upload: (f: File) => Promise<string> = uploadReady): Promise<void> {
    setUploading(true);
    try {
      const objectPath = await upload(file);
      // It is in their photos now, whatever the check says of it.
      held.forget();
      try {
        await setProfileImageFromUpload(objectPath, true);
      } finally {
        // Refused or not, the upload is in the Library now: the picker and the
        // Library read it without a reload (the picker leaves a refused one out).
        await refreshPicture();
      }
    } finally {
      setUploading(false);
    }
  }

  async function handlePhotoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const mine = ++latestAction.current;
    // A picker opened before the pause would otherwise upload once a file is chosen (#1109).
    if (isReadOnlyNow()) { noteReadOnlyRefusal(); return; }

    const type = imageTypeOf(file);
    if (!isProfilePhotoType(type)) {
      setError("Use a JPEG, PNG, WebP, HEIC or GIF image.");
      return;
    }
    if (type === "image/gif" ? file.size > MAX_GIF_MB * 1024 * 1024 : file.size > CLIENT_MAX_UPLOAD_BYTES) {
      setError(type === "image/gif" ? `A GIF can be up to ${MAX_GIF_MB} MB.` : `Your photo can be up to ${CLIENT_MAX_UPLOAD_MB} MB.`);
      return;
    }

    setError("");
    setUploadFailure(null);
    // Under the minimum photo size, or a size that cannot be read: refused
    // before the crop editor opens, a GIF included (plan PLAN_MIN_PHOTO_SIZE.md).
    try {
      await assertPhotoMeetsMinimum(file);
    } catch (err: unknown) {
      if (latestAction.current === mine) setError(messageOf(err, PHOTO_UPLOAD_FAILED));
      return;
    }
    if (latestAction.current !== mine) return;
    // A GIF is sent verbatim so its animation is preserved; any other photo is
    // framed by the member in the crop editor first.
    held.forget();
    reopened.current = true;
    if (type === "image/gif") { await sendGif(file); return; }
    setFraming(null);
    setCropError("");
    setCropRefused(false);
    setCropFile(file);
  }

  async function sendGif(file: File): Promise<void> {
    setError("");
    setUploadFailure(null);
    try {
      await uploadAndSetPhoto(file);
    } catch (err: unknown) {
      setError(messageOf(err, PHOTO_UPLOAD_FAILED));
      setUploadFailure(err);
      held.refused(err, file);
    }
  }

  /** The framed square from the crop editor (which has already refused it if a pause began while framing), saved. */
  async function handleCropConfirm(cropped: File) {
    setCropError("");
    setCropRefused(false);
    setUploadFailure(null);
    try {
      await uploadAndSetPhoto(cropped);
      setCropFile(null);
    } catch (err: unknown) {
      setCropError(messageOf(err, PHOTO_UPLOAD_FAILED));
      setCropRefused(err instanceof ProfilePhotoRefusedError);
      setUploadFailure(err);
      if (cropFile) held.refused(err, cropFile, framed.current);
    }
  }

  /** The crop editor could not open the photo. A HEIC is sent whole for the server to convert (W3, Issue #1566); anything else is refused. */
  async function handleUndecodable(file: File) {
    if (byItself.current === file) { byItself.current = null; setCropFile(null); return; }
    if (!canSendUnframed(file)) {
      setCropFile(null);
      setError("Could not process that image. Try another one.");
      return;
    }
    if (isReadOnlyNow()) { setCropFile(null); noteReadOnlyRefusal(); return; }
    try {
      await uploadAndSetPhoto(file, uploadUnframed);
    } catch (err: unknown) {
      setError(messageOf(err, PHOTO_UPLOAD_FAILED));
      setUploadFailure(err);
      held.refused(err, file);
    } finally {
      setCropFile(null);
    }
  }

  /**
   * "Upload a different photo" after a refusal (#1836): back to choosing a file. The
   * refusal stays on the card, so a member who closes the file chooser still sees why.
   */
  function chooseAnotherAfterRefusal() {
    setError(cropError);
    setCropFile(null);
    setCropRefused(false);
    fileInputRef.current?.click();
  }

  async function pick(objectPath: string): Promise<void> {
    if (uploading) return;
    latestAction.current++;
    setError("");
    setUploadFailure(null);
    setUploading(true);
    try {
      await setProfileImageFromUpload(objectPath);
      await refreshPicture();
    } catch (err: unknown) {
      setError(messageOf(err, "Your photo didn't save. Try again."));
      // A refusal may carry a verdict the picker had not read yet: re-read it.
      await refreshPicture().catch(() => undefined);
    } finally {
      setUploading(false);
    }
  }

  /**
   * "Remove my picture" (plan PLAN_AVATAR_TAKEDOWN_AND_REMOVE.md, Q17): back
   * to their initial; their photos stay in their library, and Google's
   * picture is not copied in again. Throws on failure.
   */
  async function remove(): Promise<void> {
    if (uploading) return;
    latestAction.current++;
    setError("");
    setUploadFailure(null);
    setUploading(true);
    try {
      const res = await fetch(`${BASE_URL}api/users/me/profile-image`, { method: "DELETE", credentials: "include" });
      if (!res.ok) await throwFailure(res);
      await refreshPicture();
    } catch (err: unknown) {
      setError(messageOf(err, "Your picture wasn't removed. Try again."));
      throw err;
    } finally {
      setUploading(false);
    }
  }

  const inputs = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept={PROFILE_PICKER_ACCEPT}
        data-testid="profile-photo-input"
        className="hidden"
        onChange={handlePhotoChange}
      />
      <Dialog open={cropFile !== null && !celebrating} onOpenChange={(open) => { if (!open && !uploading) setCropFile(null); }}>
        <DialogContent className="max-w-sm" data-testid="profile-photo-crop-dialog">
          <DialogTitle className="font-display uppercase tracking-tight">Frame your photo</DialogTitle>
          <DialogDescription className="text-xs">
            Put your face in the circle.
          </DialogDescription>
          {cropFile && (
            <PhotoCropEditor
              file={cropFile}
              onConfirm={handleCropConfirm}
              startAt={framing}
              onFramed={(v) => { framed.current = v; }}
              onCancel={() => setCropFile(null)}
              onDecodeError={() => void handleUndecodable(cropFile)}
              busy={uploading}
              busyLabel={checking ? CHECKING_PHOTO_LABEL : undefined}
              error={cropError}
              refused={cropRefused}
              onChooseAnother={chooseAnotherAfterRefusal}
              cancelLabel="Cancel"
            />
          )}
          {cropFile && cropError && <LimitOffer failure={uploadFailure} />}
        </DialogContent>
      </Dialog>
    </>
  );

  const busyLabel = checking ? CHECKING_PHOTO_LABEL : "Saving…";
  return { choose: () => fileInputRef.current?.click(), uploading, busyLabel, error, refused, uploadFailure, inputs, pick, remove, waiting: cropFile || uploading ? null : held.waiting, reopen };
}

/** The You group's picture card: the picture itself, change or remove it, and the uploads to pick from. */
export function ProfilePhotoCard({ photo, imageUrl, name }: { photo: ProfilePhoto; imageUrl: string | null; name: string | null }) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  return (
    <ProfileCard title="Your picture" icon={<Camera className="w-5 h-5 text-primary" />} testId="profile-photo-card">
      {photo.inputs}
      <div className="flex flex-col sm:flex-row sm:items-center gap-5">
        <div className="relative group shrink-0 self-center sm:self-auto">
          {/* The photo is inside the paused wrapper so it sizes it and grays with it. */}
          <PausedWhenReadOnly className="rounded-full">
            <ProfilePicture
              url={imageUrl}
              name={name}
              className="w-24 h-24 md:w-[120px] md:h-[120px] rounded-full border-2 border-primary object-cover bg-secondary shadow-[0_0_24px_rgba(249,115,22,0.25)] text-5xl"
            />
            <button
              type="button"
              onClick={photo.choose}
              disabled={photo.uploading}
              className="absolute inset-0 rounded-full bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
              title="Upload profile photo"
            >
              {photo.uploading ? <Loader2 className="w-6 h-6 text-white animate-spin" /> : <Camera className="w-6 h-6 text-white" />}
            </button>
          </PausedWhenReadOnly>
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm text-muted-foreground mb-3">
            {imageUrl
              ? "This photo is your picture and your face in Overhypes and memes."
              : "Add a photo of your face. It becomes your picture and stars in your Overhypes and memes. Free for everyone."}
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <PausedWhenReadOnly>
              <Button type="button" variant="outline" size="sm" onClick={photo.choose} disabled={photo.uploading} className="gap-2" data-testid="profile-photo-choose">
                {photo.uploading ? <><Loader2 className="w-4 h-4 animate-spin" /> {photo.busyLabel}</> : <><Camera className="w-4 h-4" /> {imageUrl ? "Change photo" : "Upload photo"}</>}
              </Button>
            </PausedWhenReadOnly>
            {imageUrl && !confirmRemove && (
              <PausedWhenReadOnly>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmRemove(true)}
                  disabled={photo.uploading}
                  className="gap-2 text-muted-foreground hover:text-destructive"
                  data-testid="remove-picture"
                >
                  <Eraser className="w-4 h-4" /> Remove my picture
                </Button>
              </PausedWhenReadOnly>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-2">JPEG, PNG, WebP or HEIC up to {CLIENT_MAX_UPLOAD_MB} MB, or a GIF up to {MAX_GIF_MB} MB. It saves as soon as you've framed it.</p>
          {imageUrl && confirmRemove && (
            <div className="mt-3 border-2 border-destructive/40 rounded-sm p-3 bg-card" data-testid="remove-picture-confirm">
              <p className="text-sm text-foreground font-medium">Remove your picture?</p>
              <p className="text-xs text-muted-foreground mt-1">
                Your picture becomes your initial. Your photos stay in your library. Overhypes and memes still need a photo — pick a saved one or upload one when you make one.
              </p>
              <div className="mt-3 flex gap-2">
                <PausedWhenReadOnly>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() => { void photo.remove().then(() => setConfirmRemove(false), () => {}); }}
                    disabled={photo.uploading}
                    className="gap-2"
                    data-testid="remove-picture-yes"
                  >
                    {photo.uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Eraser className="w-4 h-4" />} Remove picture
                  </Button>
                </PausedWhenReadOnly>
                <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmRemove(false)} disabled={photo.uploading}>
                  Keep it
                </Button>
              </div>
            </div>
          )}
          {photo.error && <p className="text-xs text-destructive mt-2" role="alert" data-testid="profile-photo-error">{photo.error}</p>}
          {photo.error && <LimitOffer failure={photo.uploadFailure} className="mt-2 text-xs" />}
          <RefusedPhotoRetry photo={photo.waiting} onRetry={photo.reopen} className="mt-2" />
        </div>
      </div>
      <PausedWhenReadOnly className="w-full">
        <ProfilePhotoThumbnailPicker
          currentProfileImageUrl={imageUrl}
          refused={photo.refused}
          busy={photo.uploading}
          onPick={photo.pick}
        />
      </PausedWhenReadOnly>
    </ProfileCard>
  );
}
