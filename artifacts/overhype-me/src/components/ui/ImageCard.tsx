/**
 * @purpose The one content thumbnail (Phase 17, increment 4; Issue #875): every meme, Overhype, photo and background tile on a member surface shares its look — the whole picture, never cropped, on a dark frame; a lock when private; "Made with AI" on an AI picture — while the surface decides what a tap does (its item page, a selection, or the picture whole in the site's own modal; never a new tab) and ownership decides the controls: a visible Share, and a menu (also by long-press or right-click) of Share, Download, make private or public, Details and Delete, whose Delete asks through the one confirmation dialog.
 * @subsystem public-site
 */
import { useState, useEffect, useRef, useCallback, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import { Download, Globe, Info, Lock, Share2, Trash2, ChevronDown } from "lucide-react";
import type { AskBefore } from "@/hooks/use-identity-gate";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { activateOnKey } from "@/lib/dialogFocus";
import { failureCopy, DELETE_REFUSALS } from "@/lib/failure-copy";
import { MadeWithAiLabel } from "@/components/ai-picture/MadeWithAiLabel";
import { PictureModal } from "@/components/ui/PictureModal";
import { DeleteConfirmDialog } from "@/components/ui/DeleteConfirmDialog";
import type { DeleteKind } from "@/lib/deleteConfirm";

/** How long a touch must rest on a picture to open its menu. */
const LONG_PRESS_MS = 500;

/** The owner's switch for who can see the item, in the menu. */
export interface TileVisibility {
  isPublic: boolean;
  /** False for a member who may not make it private: the item says so and offers Legendary. */
  canMakePrivate: boolean;
  onChange: (next: boolean) => void;
  /** The upsell, for a member who may not make it private. */
  onUpgrade: () => void;
}

export interface ImageCardProps {
  src: string;
  alt?: string;
  isAuthProtected?: boolean;
  /** The frame's shape; the picture is drawn whole inside it whatever its own shape. */
  aspectRatio?: string;
  /** A tap opens this page (the item's own). */
  href?: string;
  /** A tap selects the picture (a picker). */
  onSelect?: () => void;
  selected?: boolean;
  /** With no `href` and no `onSelect`, a tap opens the picture whole in the site's modal, under this heading. */
  modalTitle?: string;
  /** What it is, in the menu's name and the share button's: "meme", "Overhype", "photo". */
  noun?: string;
  /** An AI picture: the "Made with AI" label, which a thumbnail always shows. */
  madeWithAi?: boolean;
  /** Private to its owner: the lock. */
  isPrivate?: boolean;
  /** Other marks at the top left (the profile photo's, a low-resolution warning). */
  badges?: ReactNode;
  onShare?: () => void;
  onDownload?: () => void;
  visibility?: TileVisibility;
  onDetails?: () => void;
  /** A reversible delete; asked through the one confirmation for `deleteKind`. */
  onDelete?: () => Promise<void> | void;
  deleteKind?: DeleteKind;
  footer?: ReactNode;
  className?: string;
  /**
   * The identity module's `askBefore` (identity-flow Phase 3), passed by a
   * page that asks before an in-page action. The menu opener and the visible
   * Share go through it; a Share that has to wait opens the menu instead, so
   * its tap is the visitor's next one.
   */
  askBefore?: AskBefore;
  testId?: string;
}

function useBlobSrc(src: string, isAuthProtected: boolean) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!isAuthProtected || !src) { setBlobUrl(null); return; }
    let url: string | null = null;
    fetch(src, { credentials: "include" })
      .then(r => r.ok ? r.blob() : null)
      .then(blob => { if (blob) { url = URL.createObjectURL(blob); setBlobUrl(url); } })
      .catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [src, isAuthProtected]);
  return isAuthProtected ? blobUrl : src;
}

function useClickOutside(ref: React.RefObject<HTMLElement | null>, handler: () => void) {
  useEffect(() => {
    const listener = (e: MouseEvent | TouchEvent) => {
      if (!ref.current || ref.current.contains(e.target as Node)) return;
      handler();
    };
    document.addEventListener("mousedown", listener);
    document.addEventListener("touchstart", listener);
    return () => {
      document.removeEventListener("mousedown", listener);
      document.removeEventListener("touchstart", listener);
    };
  }, [ref, handler]);
}

interface MenuItem {
  key: string;
  icon: ReactNode;
  label: ReactNode;
  action: () => void;
  /** Saves something: paused while the site is read-only. */
  writes?: boolean;
  danger?: boolean;
}

/** The tile's menu: a bottom sheet on a phone, a dropdown under the button otherwise. */
function ActionMenu({ items, onClose, anchorRef }: { items: MenuItem[]; onClose: () => void; anchorRef: React.RefObject<HTMLElement | null> }) {
  const isMobile = useIsMobile();
  const menuRef = useRef<HTMLDivElement>(null);
  useClickOutside(menuRef as React.RefObject<HTMLElement | null>, onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const row = (item: MenuItem, rowClass: string) => {
    const button = (
      <button
        key={item.key}
        role="menuitem"
        onClick={e => { e.stopPropagation(); item.action(); onClose(); }}
        className={cn(rowClass, item.danger && "text-red-400")}
        data-testid={`tile-menu-${item.key}`}
      >
        {item.icon}
        {item.label}
      </button>
    );
    // Saving is paused while the site is read-only (#1109).
    return item.writes ? <PausedWhenReadOnly key={item.key} className="w-full">{button}</PausedWhenReadOnly> : button;
  };

  if (isMobile) {
    return createPortal(
      <div className="fixed inset-0 z-[9998] flex items-end" onClick={onClose}>
        <div className="absolute inset-0 bg-black/40" />
        <div
          ref={menuRef}
          className="relative w-full bg-card border-t-2 border-border rounded-t-xl pb-safe animate-in slide-in-from-bottom duration-200"
          onClick={e => e.stopPropagation()}
          role="menu"
        >
          <div className="flex justify-center pt-2.5 pb-1">
            <div className="w-10 h-1 bg-muted-foreground/30 rounded-full" />
          </div>
          {items.map(item => row(item, "flex items-center gap-4 w-full px-6 py-4 text-left text-sm font-medium hover:bg-accent transition-colors"))}
          <button
            role="menuitem"
            onClick={onClose}
            className="flex items-center justify-center w-full px-6 py-4 text-sm font-semibold text-muted-foreground border-t border-border hover:bg-accent transition-colors"
          >
            <ChevronDown className="w-4 h-4 mr-2" /> Cancel
          </button>
        </div>
      </div>,
      document.body,
    );
  }

  const rect = anchorRef.current?.getBoundingClientRect();
  const position = rect ? { top: rect.bottom + 6, right: window.innerWidth - rect.right } : {};
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      className="fixed z-[9998] min-w-[200px] rounded-md border border-border bg-card p-1 shadow-xl animate-in fade-in zoom-in-95 duration-150"
      style={position}
    >
      {items.map(item => row(item, "flex w-full items-center gap-2.5 rounded-sm px-3 py-2 text-left text-sm font-medium hover:bg-accent transition-colors [&>svg]:h-4 [&>svg]:w-4"))}
    </div>,
    document.body,
  );
}

const runNow = (action: () => void) => action();

export function ImageCard({
  src,
  alt,
  isAuthProtected = false,
  aspectRatio = "aspect-square",
  href,
  onSelect,
  selected = false,
  modalTitle = "The picture",
  noun = "picture",
  madeWithAi = false,
  isPrivate = false,
  badges,
  onShare,
  onDownload,
  visibility,
  onDetails,
  onDelete,
  deleteKind,
  footer,
  className,
  askBefore = runNow,
  testId,
}: ImageCardProps) {
  const displaySrc = useBlobSrc(src, isAuthProtected);
  const { toast } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [imgError, setImgError] = useState(false);
  useEffect(() => { setImgError(false); }, [src]);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const runDelete = useCallback(async () => {
    if (!onDelete) return;
    try { await onDelete(); }
    catch (err) {
      // Worded from the failure-copy table; a refusal the server explains (your profile photo, say) arrives as a code.
      toast({ variant: "destructive", title: "That didn't delete", description: failureCopy(err, { fallback: "Try again in a moment.", codes: DELETE_REFUSALS }) });
      throw err;
    }
  }, [onDelete, toast]);

  const items: MenuItem[] = [];
  if (onShare) items.push({ key: "share", icon: <Share2 className="w-4 h-4" />, label: "Share", action: onShare });
  if (onDownload) items.push({ key: "download", icon: <Download className="w-4 h-4" />, label: "Download", action: onDownload });
  if (visibility) {
    items.push(visibility.isPublic
      ? visibility.canMakePrivate
        ? { key: "make-private", icon: <Lock className="w-4 h-4" />, label: "Make private", action: () => visibility.onChange(false), writes: true }
        : {
          key: "make-private",
          icon: <Lock className="w-4 h-4" />,
          label: <span className="flex flex-1 items-center justify-between gap-2">Make private <span className="rounded-sm bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">Legendary</span></span>,
          action: visibility.onUpgrade,
        }
      : { key: "make-public", icon: <Globe className="w-4 h-4" />, label: "Make public", action: () => visibility.onChange(true), writes: true });
  }
  if (onDetails) items.push({ key: "details", icon: <Info className="w-4 h-4" />, label: "Details", action: onDetails });
  if (onDelete && deleteKind) items.push({ key: "delete", icon: <Trash2 className="w-4 h-4" />, label: "Delete", action: () => setConfirmingDelete(true), writes: true, danger: true });
  const hasMenu = items.length > 0;
  const openMenu = useCallback(() => askBefore(() => setMenuOpen(true)), [askBefore]);

  // A long press (a touch resting on the picture) opens the menu, and the tap it ends in does nothing else.
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressed = useRef(false);
  const cancelPress = () => { if (pressTimer.current) clearTimeout(pressTimer.current); pressTimer.current = null; };
  useEffect(() => cancelPress, []);
  const pressHandlers = hasMenu ? {
    onTouchStart: () => { pressed.current = false; cancelPress(); pressTimer.current = setTimeout(() => { pressed.current = true; openMenu(); }, LONG_PRESS_MS); },
    onTouchMove: cancelPress,
    onTouchEnd: cancelPress,
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); cancelPress(); pressed.current = true; openMenu(); },
    onClickCapture: (e: React.MouseEvent) => { if (pressed.current) { pressed.current = false; e.preventDefault(); e.stopPropagation(); } },
  } : {};

  const imageEl = displaySrc && !imgError ? (
    <img
      src={displaySrc}
      alt={alt}
      className="w-full h-full object-contain"
      loading="lazy"
      draggable={false}
      onError={() => setImgError(true)}
      data-testid="tile-picture"
    />
  ) : imgError ? (
    <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-muted text-muted-foreground">
      <svg xmlns="http://www.w3.org/2000/svg" className="w-7 h-7 opacity-40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <rect width="18" height="18" x="3" y="3" rx="2" />
        <circle cx="9" cy="9" r="2" />
        <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
      </svg>
      <span className="text-xs opacity-50">Not available</span>
    </div>
  ) : (
    <div className="w-full h-full bg-muted animate-pulse" />
  );

  const frame = (
    <div className={cn("relative overflow-hidden bg-black", aspectRatio)}>
      {imageEl}
      {(isPrivate || badges) && (
        <div className="absolute top-1.5 left-1.5 z-10 flex gap-1">
          {isPrivate && (
            <span className="inline-flex items-center justify-center rounded-sm bg-black/70 p-1.5 text-white shadow-sm" title={`Private ${noun}`} data-testid="tile-private">
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span className="sr-only">Private {noun}</span>
            </span>
          )}
          {badges}
        </div>
      )}
      {madeWithAi && <MadeWithAiLabel className="absolute bottom-1.5 left-1.5 z-10" />}
    </div>
  );

  const tap = () => {
    if (onSelect) { onSelect(); return; }
    setModalOpen(true);
  };

  const clickable = href ? (
    <Link href={href} className="block" {...pressHandlers}>
      {frame}
    </Link>
  ) : (
    <div
      className="cursor-pointer"
      onClick={tap}
      // The picture is a control (it selects, or opens whole); the keyboard reaches it too (Issue #1596).
      role="button"
      tabIndex={0}
      aria-label={onSelect ? `Use this ${noun}` : `Open this ${noun} large`}
      aria-pressed={onSelect ? selected : undefined}
      onKeyDown={activateOnKey(tap)}
      {...pressHandlers}
    >
      {frame}
    </div>
  );

  return (
    <div className={cn("group", className)} data-testid={testId}>
      <div
        className={cn(
          "relative border-2 rounded-sm overflow-hidden transition-colors",
          selected ? "border-primary ring-2 ring-primary/30" : "border-border hover:border-primary/60",
        )}
      >
        {clickable}

        {hasMenu && (
          <button
            ref={menuButtonRef}
            aria-label={`More for this ${noun}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={e => {
              e.preventDefault();
              e.stopPropagation();
              if (menuOpen) setMenuOpen(false); else openMenu();
            }}
            className="absolute top-1.5 right-1.5 z-20 flex h-8 w-8 items-center justify-center rounded-md bg-black/60 text-white transition-colors hover:bg-black/80"
            data-testid="tile-menu"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="12" cy="5" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="12" cy="19" r="1.8" />
            </svg>
          </button>
        )}

        {onShare && (
          <button
            type="button"
            aria-label={`Share this ${noun}`}
            onClick={e => { e.preventDefault(); e.stopPropagation(); askBefore(onShare, { afterAsking: () => setMenuOpen(true) }); }}
            className="absolute bottom-1.5 right-1.5 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white transition-colors hover:bg-primary"
            data-testid="tile-share"
          >
            <Share2 className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </div>
      {footer}

      {menuOpen && <ActionMenu items={items} onClose={() => setMenuOpen(false)} anchorRef={menuButtonRef as React.RefObject<HTMLElement | null>} />}
      {onDelete && deleteKind && (
        <DeleteConfirmDialog open={confirmingDelete} onOpenChange={setConfirmingDelete} kind={deleteKind} onConfirm={runDelete} />
      )}
      {!href && !onSelect && displaySrc && (
        <PictureModal open={modalOpen} onOpenChange={setModalOpen} title={modalTitle} description={alt ?? modalTitle} src={displaySrc} alt={alt} testId="tile-modal" />
      )}
    </div>
  );
}
