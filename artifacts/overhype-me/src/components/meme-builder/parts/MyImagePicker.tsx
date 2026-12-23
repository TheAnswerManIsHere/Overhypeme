import { useState, type ReactNode } from "react";
import { VoiceLine } from "@/components/VoiceLine";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { useDesktopModality } from "../hooks/useDesktopModality";
import { useMyImages, type MyImageRow } from "../hooks/useMyImages";
import { useAutoSelectDefault } from "../hooks/useAutoSelectDefault";
import { SelfUploadZone } from "./SelfUploadZone";
import type { MyImageSource } from "../types";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { PHOTO_SIZE_UNREADABLE_MESSAGE, PHOTO_TOO_SMALL_MESSAGE, isPhotoSizeKnown, meetsPhotoMinimum } from "@workspace/api-zod";
import { sizedPictureUrl } from "@/lib/pictureSize";

interface Props {
  selected: MyImageSource | null;
  onSelect: (next: MyImageSource) => void;
  /** Receives the picker's own default pick, as distinct from a tap; defaults to `onSelect`. Null: it picks none, and the member must. */
  onAutoSelect?: ((next: MyImageSource) => void) | null;
  /** A new upload has started, before it finishes; the photo it will replace is no longer the one being decided on (#1393). */
  onUploadStart?: () => void;
  /** The Upload new tab was opened (a tap, not the first render): the photo chosen in My photos is no longer the one being decided on (#1428). */
  onUploadTabOpen?: () => void;
  /** Tabs to hide entirely. Useful when a parent wants to restrict available choices. */
  hideTabs?: Tab[];
  /**
   * Someone Else (plan PLAN_OVERHYPE_WHO_2.md): leave the profile photo out of
   * the list, pick nothing by default, and offer `uploadSlot` (a friend's-photo
   * upload) in place of the ordinary one.
   */
  forSomeoneElse?: { uploadSlot: ReactNode };
  /**
   * For AI work (an Overhype; plan PLAN_MIN_PHOTO_SIZE.md): only photos known
   * to meet the minimum photo size can be chosen or picked by default; the rest
   * are greyed out with the reason. Plain memes leave it off and are unchanged.
   */
  forAi?: boolean;
  /** The tab to open on, when a page brings unfinished work back; My photos otherwise. Opening on it is not a tap. */
  initialTab?: Tab;
  onTabChange?: (tab: Tab) => void;
  /** What a photo uploaded here is for: one today's limit refuses waits for it. */
  photoFor: string;
}

/** Why a photo can't be chosen for AI work, in the agreed words; null when it can. */
function aiUnavailable(r: { width: number; height: number }): string | null {
  if (!isPhotoSizeKnown(r.width, r.height)) return PHOTO_SIZE_UNREADABLE_MESSAGE;
  return meetsPhotoMinimum(r.width, r.height) ? null : PHOTO_TOO_SMALL_MESSAGE;
}

type Tab = "library" | "upload";

/**
 * Task #507 — the "Profile photo" tab is gone. The user's profile photo now
 * appears as the first tile in the "My photos" grid with a small "PROFILE"
 * badge (the server tags it via `upload_image_metadata.is_profile=true` and
 * sorts it first). The library tab auto-selects whichever image is first
 * (so the profile photo is the implicit default on tab activation).
 */
export function MyImagePicker({ selected, onSelect, onAutoSelect, onUploadStart, onUploadTabOpen, hideTabs, forSomeoneElse, forAi, initialTab, onTabChange, photoFor }: Props) {
  const [tab, setTab] = useState<Tab>(() => (hideTabs?.includes("library") ? "upload" : initialTab ?? "library"));
  const [reloadKey, setReloadKey] = useState(0);
  const isDesktop = useDesktopModality();
  const openTab = (next: Tab) => {
    if (next === tab) return;
    setTab(next);
    onTabChange?.(next);
    if (next === "upload") onUploadTabOpen?.();
  };

  const allLibrary = useMyImages({ enabled: tab === "library", reloadKey });
  // The profile photo is filtered before display and before any default pick.
  const library = forSomeoneElse ? { ...allLibrary, rows: allLibrary.rows.filter((r) => !r.isProfile) } : allLibrary;

  // Auto-pick the first library image on tab activation so the preview lights
  // up immediately without an extra tap. The server already sorts the profile
  // photo first (is_profile DESC, created_at DESC), so this is also how the
  // old "primary" default is preserved.
  // For AI work, the first photo that meets the minimum, never a small one (plan PLAN_MIN_PHOTO_SIZE.md).
  const firstEligible = forAi ? library.rows.find((r) => aiUnavailable(r) === null) : library.rows[0];
  const firstLibraryPath = !library.isLoading && firstEligible ? firstEligible.objectPath : null;
  const [unavailableNote, setUnavailableNote] = useState<string | null>(null);
  useAutoSelectDefault<MyImageSource>({
    enabled: !forSomeoneElse && onAutoSelect !== null && tab === "library" && !selected && !!firstLibraryPath,
    identityKey: firstLibraryPath,
    resolveDefault: () => firstLibraryPath ? { kind: "library", objectPath: firstLibraryPath } : null,
    onSelect: onAutoSelect ?? onSelect,
  });

  const isSelectedObject = (objectPath: string) =>
    selected !== null && selected.objectPath === objectPath;

  const tabs: { value: Tab; label: string; visible: boolean }[] = [
    { value: "library", label: "My photos",   visible: !hideTabs?.includes("library") },
    { value: "upload",  label: "Upload new",  visible: !hideTabs?.includes("upload") },
  ];

  return (
    <div className="space-y-3">
      <div className="flex gap-1 rounded-md bg-secondary/40 p-1">
        {tabs.filter((t) => t.visible).map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => openTab(t.value)}
            className={cn(
              "flex-1 rounded px-3 py-1.5 text-xs font-mono uppercase tracking-widest transition",
              tab === t.value ? "bg-background text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "library" && (
        <ImageGrid
          isDesktop={isDesktop}
          isLoading={library.isLoading}
          isError={library.isError}
          rows={library.rows.map((r) => ({
            objectPath: r.objectPath,
            url: storageUrlFor(r.objectPath),
            isProfile: r.isProfile,
            unavailable: forAi ? aiUnavailable(r) : null,
          }))}
          isSelected={isSelectedObject}
          onSelect={(objectPath) => { setUnavailableNote(null); onSelect({ kind: "library", objectPath }); }}
          onUnavailable={setUnavailableNote}
          emptyText={forSomeoneElse ? "No stored photos to use yet. Upload one of them instead." : <VoiceLine k="builderNoPhotos" />}
        />
      )}
      {tab === "library" && unavailableNote && (
        <p role="alert" className="text-sm text-destructive" data-testid="my-images-unavailable-note">{unavailableNote}</p>
      )}
      {tab === "library" && library.hasMore && (
        <button
          type="button"
          data-testid="my-images-load-more"
          onClick={library.loadMore}
          disabled={library.loadingMore}
          className="mt-2 w-full rounded-md border border-border py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:border-primary/60 disabled:opacity-50"
        >
          {library.loadingMore ? <BusyLabel>Loading…</BusyLabel> : "Show more photos"}
        </button>
      )}

      {tab === "upload" && forSomeoneElse && forSomeoneElse.uploadSlot}
      {tab === "upload" && !forSomeoneElse && (
        <SelfUploadZone
          photoFor={photoFor}
          storedUrl={selected?.kind === "fresh" ? storageUrlFor(selected.objectPath) : null}
          onUploadStart={onUploadStart}
          onUploaded={(objectPath) => {
            onSelect({ kind: "fresh", objectPath });
            setReloadKey((k) => k + 1);
          }}
        />
      )}

      {tab === "library" && library.rows.length === 0 && !library.isLoading && (
        <Button variant="secondary" type="button" onClick={() => openTab("upload")}>
          {forSomeoneElse ? "Upload a photo of them" : "Upload your first photo"}
        </Button>
      )}
    </div>
  );
}

function storageUrlFor(objectPath: string): string {
  // Object paths are stored as `/objects/uploads/<uuid>.<ext>`. The auth-gated
  // delivery route is `/api/storage/objects/<rest>`.
  return `/api/storage/objects${objectPath.replace(/^\/objects/, "")}`;
}

interface ImageGridRow {
  objectPath: string;
  url: string;
  isProfile: boolean;
  /** Why it can't be chosen here (greyed out, the reason shown when tapped); null when it can. */
  unavailable?: string | null;
}

interface ImageGridProps {
  isDesktop: boolean;
  isLoading: boolean;
  isError: boolean;
  rows: ImageGridRow[];
  isSelected: (objectPath: string) => boolean;
  onSelect: (objectPath: string) => void;
  onUnavailable?: (reason: string) => void;
  emptyText: ReactNode;
}

function ImageGrid({ isDesktop, isLoading, isError, rows, isSelected, onSelect, onUnavailable, emptyText }: ImageGridProps) {
  if (isLoading) return <div className="h-32 animate-pulse rounded-md bg-secondary/40" />;
  if (isError) return <p className="text-sm text-destructive">Could not load images.</p>;
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  return (
    <div
      className={cn(
        isDesktop
          ? "grid grid-cols-3 gap-2 sm:grid-cols-4"
          : "flex snap-x snap-mandatory gap-2 overflow-x-auto pb-1",
      )}
    >
      {rows.map((r) => (
        <button
          key={r.objectPath}
          type="button"
          onClick={() => (r.unavailable ? onUnavailable?.(r.unavailable) : onSelect(r.objectPath))}
          aria-disabled={r.unavailable ? true : undefined}
          title={r.unavailable ?? undefined}
          data-testid={r.unavailable ? "my-image-unavailable" : undefined}
          className={cn(
            "relative shrink-0 snap-start overflow-hidden rounded-md border-2 transition",
            isDesktop ? "aspect-square" : "h-24 w-32",
            isSelected(r.objectPath) ? "border-primary" : "border-transparent hover:border-secondary",
            r.unavailable && "cursor-not-allowed opacity-40 grayscale",
          )}
        >
          <img src={sizedPictureUrl(r.url, "tile")} alt="" loading="lazy" className="h-full w-full bg-black object-contain" />
          {r.unavailable && (
            <span className="absolute inset-x-1 bottom-1 rounded-sm bg-black/80 px-1 py-0.5 text-center font-mono text-[9px] uppercase tracking-wider text-white">
              {r.unavailable === PHOTO_TOO_SMALL_MESSAGE ? "Too small" : "Size unknown"}
            </span>
          )}
          {r.isProfile && (
            <span
              aria-label="Profile photo"
              data-testid="my-image-profile-badge"
              className="absolute left-1 top-1 rounded-sm bg-primary/90 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-primary-foreground"
            >
              Profile
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

export type { MyImageRow };
