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
import { USABLE_PHOTOS_LINE, isOfferedForOverhype } from "@/lib/usablePhotos";
import { useReadOn } from "@/hooks/use-read-on";
import { sizedPictureUrl } from "@/lib/pictureSize";
import { Scroller } from "@/components/ui/Scroller";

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
   * For an Overhype (walk item W13; lib/usablePhotos.ts): only photos that can
   * be used are listed, and one line says what a photo needs. `refused` holds
   * the photos whose check answered "unusable" while the page was open, newer
   * than the list. Plain memes leave it off and list every photo.
   */
  forAi?: { refused: ReadonlySet<string> };
  /** The My photos tab was opened (a tap, not the first render). */
  onLibraryTabOpen?: () => void;
  /** The tab to open on, when a page brings unfinished work back; My photos otherwise. Opening on it is not a tap. */
  initialTab?: Tab;
  onTabChange?: (tab: Tab) => void;
  /** What a photo uploaded here is for: one today's limit refuses waits for it. */
  photoFor: string;
}

type Tab = "library" | "upload";

/**
 * Task #507 — the "Profile photo" tab is gone. The user's profile photo now
 * appears as the first tile in the "My photos" grid with a small "PROFILE"
 * badge (the server tags it via `upload_image_metadata.is_profile=true` and
 * sorts it first). The library tab auto-selects whichever image is first
 * (so the profile photo is the implicit default on tab activation).
 */
export function MyImagePicker({ selected, onSelect, onAutoSelect, onUploadStart, onUploadTabOpen, onLibraryTabOpen, hideTabs, forSomeoneElse, forAi, initialTab, onTabChange, photoFor }: Props) {
  const [tab, setTab] = useState<Tab>(() => (hideTabs?.includes("library") ? "upload" : initialTab ?? "library"));
  const [reloadKey, setReloadKey] = useState(0);
  const isDesktop = useDesktopModality();
  // Each opening of My photos for an Overhype is a fresh choice: with nothing chosen, the first photo is picked again.
  const [visit, setVisit] = useState(0);
  const openTab = (next: Tab) => {
    if (next === tab) return;
    if (next === "library") setVisit((v) => v + 1);
    setTab(next);
    onTabChange?.(next);
    if (next === "upload") onUploadTabOpen?.();
    else onLibraryTabOpen?.();
  };

  const allLibrary = useMyImages({ enabled: tab === "library", reloadKey });
  // The profile photo (Someone Else) and, for an Overhype, every photo that cannot be used are filtered before display and before any default pick.
  const candidates = forSomeoneElse ? allLibrary.rows.filter((r) => !r.isProfile) : allLibrary.rows;
  const library = { ...allLibrary, rows: forAi ? candidates.filter((r) => isOfferedForOverhype(r) && !forAi.refused.has(r.objectPath)) : candidates };
  const leftOut = candidates.length - library.rows.length;

  const { readingOn, showMore } = useReadOn({ ...library, listed: library.rows.length, enabled: !!forAi && tab === "library" && !library.isLoading && !library.isError });

  // Auto-pick the first library image on tab activation so the preview lights
  // up immediately without an extra tap. The server already sorts the profile
  // photo first (is_profile DESC, created_at DESC), so this is also how the
  // old "primary" default is preserved.
  const firstLibraryPath = !library.isLoading && library.rows[0] ? library.rows[0].objectPath : null;
  useAutoSelectDefault<MyImageSource>({
    enabled: !forSomeoneElse && onAutoSelect !== null && tab === "library" && !selected && !!firstLibraryPath,
    identityKey: firstLibraryPath && forAi ? `${visit}:${firstLibraryPath}` : firstLibraryPath,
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
          isLoading={library.isLoading || (readingOn && library.rows.length === 0)}
          isError={library.isError}
          rows={library.rows.map((r) => ({
            objectPath: r.objectPath,
            url: storageUrlFor(r.objectPath),
            isProfile: r.isProfile,
          }))}
          isSelected={isSelectedObject}
          onSelect={(objectPath) => onSelect({ kind: "library", objectPath })}
          emptyText={library.hasMore ? "Some of your photos didn't load." : leftOut > 0 ? "None of your photos can be used for an Overhype. Upload one that can." : forSomeoneElse ? "No stored photos to use yet. Upload one of them instead." : <VoiceLine k="builderNoPhotos" />}
        />
      )}
      {tab === "library" && library.hasMore && (
        <button
          type="button"
          data-testid="my-images-load-more"
          onClick={showMore}
          disabled={library.loadingMore || readingOn}
          className="mt-2 w-full rounded-md border border-border py-2 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:border-primary/60 disabled:opacity-50"
        >
          {library.loadingMore || readingOn ? <BusyLabel>Loading…</BusyLabel> : library.moreFailed ? "More photos didn't load. Try again" : "Show more photos"}
        </button>
      )}

      {tab === "library" && forAi && (
        <p className="text-xs text-muted-foreground" data-testid="usable-photos-line">{USABLE_PHOTOS_LINE}</p>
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

      {tab === "library" && library.rows.length === 0 && !library.isLoading && !library.hasMore && (
        <Button variant="secondary" type="button" onClick={() => openTab("upload")}>
          {forSomeoneElse ? "Upload a photo of them" : leftOut > 0 ? "Upload a photo" : "Upload your first photo"}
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
}

interface ImageGridProps {
  isDesktop: boolean;
  isLoading: boolean;
  isError: boolean;
  rows: ImageGridRow[];
  isSelected: (objectPath: string) => boolean;
  onSelect: (objectPath: string) => void;
  emptyText: ReactNode;
}

function ImageGrid({ isDesktop, isLoading, isError, rows, isSelected, onSelect, emptyText }: ImageGridProps) {
  if (isLoading) return <div className="h-32 animate-pulse rounded-md bg-secondary/40" />;
  if (isError) return <p className="text-sm text-destructive">Could not load images.</p>;
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  const tiles = rows.map((r) => (
        <button
          key={r.objectPath}
          type="button"
          onClick={() => onSelect(r.objectPath)}
          className={cn(
            "relative shrink-0 snap-start overflow-hidden rounded-md border-2 transition",
            isDesktop ? "aspect-square" : "h-24 w-32",
            isSelected(r.objectPath) ? "border-primary" : "border-transparent hover:border-secondary",
          )}
        >
          <img src={sizedPictureUrl(r.url, "tile")} alt="" loading="lazy" className="h-full w-full bg-black object-contain" />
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
  ));
  return isDesktop
    ? <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{tiles}</div>
    : <Scroller axis="x" className="flex snap-x snap-mandatory gap-2 pb-1">{tiles}</Scroller>;
}

export type { MyImageRow };
