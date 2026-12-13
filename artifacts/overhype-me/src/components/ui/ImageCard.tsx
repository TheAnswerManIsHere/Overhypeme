import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type ReactNode,
} from "react";
import { pickVoiceLine } from "@/lib/voiceLines";
import { createPortal } from "react-dom";
import type { AskBefore } from "@/hooks/use-identity-gate";
import { Link } from "wouter";
import {
  Trash2,
  Link2,
  Maximize2,
  CheckCircle2,
  ChevronDown,
  Loader2,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { activateOnKey } from "@/lib/dialogFocus";
import { failureCopy, DELETE_REFUSALS } from "@/lib/failure-copy";

// Spring entrance animation injected once per menu render (idempotent)
const GLASSMORPHIC_KEYFRAMES = `
  @keyframes kebabSlideIn {
    from { opacity: 0; transform: scale(0.92) translateY(-4px); }
    to   { opacity: 1; transform: scale(1)    translateY(0);    }
  }
`;

type ActionType = "delete" | "copyLink" | "openFull";

export interface ImageCardProps {
  src: string;
  alt?: string;
  isAuthProtected?: boolean;
  aspectRatio?: string;
  href?: string;
  onSelect?: () => void;
  selected?: boolean;
  compact?: boolean;
  actions?: ActionType[];
  onDelete?: () => Promise<void> | void;
  deleteConfirmMessage?: string;
  permalink?: string;
  footer?: ReactNode;
  imageOverlay?: ReactNode;
  className?: string;
  /**
   * The identity module's `askBefore` (identity-flow Phase 3), passed by a
   * page that asks before an in-page action. The menu opener and the
   * action-bar shortcuts go through it; a gesture-gated shortcut that has to
   * wait opens the menu instead, so its tap is the visitor's next one.
   */
  askBefore?: AskBefore;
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

// ─── Action Menu ───────────────────────────────────────────────────────────

interface ActionMenuProps {
  actions: ActionType[];
  onDeleteConfirm?: () => Promise<void> | void;
  onDeleteRequest?: () => void;
  onCopy?: () => void;
  onOpenFull?: () => void;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  /** Shown above "Confirm Delete" on desktop, as the mobile sheet already does (#875, R2). */
  deleteConfirmMessage?: string;
}

function ActionMenu({
  actions,
  deleteConfirmMessage,
  onDeleteConfirm,
  onDeleteRequest,
  onCopy,
  onOpenFull,
  onClose,
  anchorRef,
}: ActionMenuProps) {
  const isMobile = useIsMobile();
  const menuRef = useRef<HTMLDivElement>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useClickOutside(menuRef as React.RefObject<HTMLElement | null>, onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (confirmDelete) { setConfirmDelete(false); return; }
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, confirmDelete]);

  // ── Mobile bottom sheet ──────────────────────────────────────────────────
  if (isMobile) {
    const mobileItems = [
      actions.includes("openFull") && onOpenFull && {
        icon: <Maximize2 className="w-4 h-4" />,
        label: "Open Full Resolution",
        action: onOpenFull,
      },
      actions.includes("copyLink") && onCopy && {
        icon: <Link2 className="w-4 h-4" />,
        label: "Copy Link",
        action: onCopy,
      },
      actions.includes("delete") && (onDeleteRequest ?? onDeleteConfirm) && {
        icon: <Trash2 className="w-4 h-4 text-red-400" />,
        label: <span className="text-red-400">Delete</span>,
        action: onDeleteRequest ?? (() => { void onDeleteConfirm?.(); }),
        writes: true,
      },
    ].filter(Boolean) as { icon: ReactNode; label: ReactNode; action: () => void; writes?: boolean }[];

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
          {mobileItems.map((item, i) => {
            const row = (
              <button
                key={i}
                role="menuitem"
                onClick={() => { item.action(); onClose(); }}
                className="flex items-center gap-4 w-full px-6 py-4 text-left text-sm font-medium hover:bg-accent transition-colors"
              >
                {item.icon}
                {item.label}
              </button>
            );
            // Deleting is paused while the site is read-only (#1109).
            return item.writes ? <PausedWhenReadOnly key={i} className="w-full">{row}</PausedWhenReadOnly> : row;
          })}
          <button
            role="menuitem"
            onClick={onClose}
            className="flex items-center justify-center w-full px-6 py-4 text-sm font-semibold text-muted-foreground border-t border-border hover:bg-accent transition-colors"
          >
            <ChevronDown className="w-4 h-4 mr-2" /> Cancel
          </button>
        </div>
      </div>,
      document.body
    );
  }

  // ── Desktop glassmorphic dropdown ────────────────────────────────────────
  const position = (() => {
    if (!anchorRef.current) return {};
    const rect = anchorRef.current.getBoundingClientRect();
    return {
      top: rect.bottom + 6,
      right: window.innerWidth - rect.right,
    };
  })();

  async function handleDeleteClick() {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    if (!onDeleteConfirm) return;
    setDeleting(true);
    try { await onDeleteConfirm(); onClose(); }
    catch { /* toast handled upstream */ }
    finally { setDeleting(false); setConfirmDelete(false); }
  }

  const desktopItems: Array<{
    key: string;
    icon: ReactNode;
    label: string;
    kbd?: string;
    action: () => void;
  }> = [];

  if (actions.includes("openFull") && onOpenFull) {
    desktopItems.push({
      key: "openFull",
      icon: <Maximize2 size={15} />,
      label: "Open Full Resolution",
      action: () => { onOpenFull(); onClose(); },
    });
  }
  if (actions.includes("copyLink") && onCopy) {
    desktopItems.push({
      key: "copy",
      icon: <Link2 size={15} />,
      label: "Copy Link",
      kbd: "⌘C",
      action: () => { onCopy(); onClose(); },
    });
  }

  const hasDelete = actions.includes("delete") && !!onDeleteConfirm;

  return createPortal(
    <>
      <style dangerouslySetInnerHTML={{ __html: GLASSMORPHIC_KEYFRAMES }} />
      <div
        ref={menuRef}
        role="menu"
        className="fixed z-[9998] min-w-[200px]"
        style={{
          ...position,
          background: "rgba(18, 18, 22, 0.92)",
          backdropFilter: "blur(24px) saturate(1.4)",
          WebkitBackdropFilter: "blur(24px) saturate(1.4)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          borderRadius: 12,
          padding: "4px",
          boxShadow: "0 8px 32px rgba(0,0,0,0.5), 0 2px 8px rgba(0,0,0,0.3)",
          animation: "kebabSlideIn 0.18s cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        {/* Non-destructive actions */}
        {desktopItems.map(item => {
          const itemStyle = {
            display: "flex",
            alignItems: "center",
            gap: 10,
            width: "100%",
            padding: "8px 12px",
            border: "none",
            borderRadius: 8,
            background: "transparent",
            color: "rgba(255, 255, 255, 0.92)",
            fontSize: 13,
            fontWeight: 500,
            cursor: "pointer",
            transition: "background 0.15s ease",
            textAlign: "left" as const,
            textDecoration: "none",
          };
          const innerContent = (
            <>
              <span style={{ color: "rgba(255,255,255,0.5)", flexShrink: 0, display: "flex" }}>
                {item.icon}
              </span>
              <span style={{ flex: 1 }}>{item.label}</span>
              {item.kbd && (
                <span style={{ fontSize: 10, color: "rgba(255,255,255,0.35)", fontFamily: "monospace", letterSpacing: "0.05em" }}>
                  {item.kbd}
                </span>
              )}
            </>
          );
          return (
            <button
              key={item.key}
              role="menuitem"
              onClick={e => { e.stopPropagation(); item.action(); }}
              style={itemStyle}
              onMouseEnter={e => { e.currentTarget.style.background = "rgba(255,255,255,0.06)"; }}
              onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
            >
              {innerContent}
            </button>
          );
        })}

        {/* Divider */}
        {hasDelete && desktopItems.length > 0 && (
          <div style={{ height: 1, background: "rgba(255,255,255,0.08)", margin: "4px 8px" }} />
        )}

        {/* Delete — two-step inline confirm */}
        {hasDelete && (
          <PausedWhenReadOnly className="w-full">
          <button
            role="menuitem"
            onClick={e => { e.stopPropagation(); void handleDeleteClick(); }}
            disabled={deleting}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              width: "100%",
              padding: "8px 12px",
              border: "none",
              borderRadius: 8,
              background: confirmDelete ? "rgba(255,71,87,0.15)" : "transparent",
              color: "#ff4757",
              fontSize: 13,
              fontWeight: 500,
              cursor: "pointer",
              transition: "all 0.15s ease",
              textAlign: "left",
            }}
            onMouseEnter={e => { e.currentTarget.style.background = "rgba(255,71,87,0.12)"; }}
            onMouseLeave={e => {
              e.currentTarget.style.background = confirmDelete ? "rgba(255,71,87,0.15)" : "transparent";
            }}
          >
            <span style={{ display: "flex", flexShrink: 0 }}>
              {deleting
                ? <Loader2 size={15} className="animate-spin" />
                : <Trash2 size={15} />}
            </span>
            <span>{confirmDelete ? "Confirm Delete" : "Delete"}</span>
          </button>
          </PausedWhenReadOnly>
        )}

        {/* What deleting does, on desktop too (#875, R2) */}
        {confirmDelete && deleteConfirmMessage && (
          <p
            data-testid="image-card-delete-message"
            style={{ margin: "4px 12px 2px", fontSize: 11, lineHeight: 1.4, color: "rgba(255,255,255,0.6)", maxWidth: 220 }}
          >
            {deleteConfirmMessage}
          </p>
        )}

        {/* Inline cancel for delete confirm */}
        {confirmDelete && (
          <button
            onClick={e => { e.stopPropagation(); setConfirmDelete(false); }}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "100%",
              padding: "5px 12px",
              border: "none",
              borderRadius: 8,
              background: "transparent",
              color: "rgba(255,255,255,0.38)",
              fontSize: 11,
              cursor: "pointer",
              transition: "background 0.15s ease",
            }}
            onMouseEnter={e => { e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
            onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}
          >
            Cancel
          </button>
        )}
      </div>
    </>,
    document.body
  );
}

// ─── ImageCard ─────────────────────────────────────────────────────────────

const runNow = (action: () => void) => action();

export function ImageCard({
  src,
  alt,
  isAuthProtected = false,
  aspectRatio = "aspect-square",
  href,
  onSelect,
  selected = false,
  compact = false,
  actions = ["delete", "copyLink", "openFull"],
  onDelete,
  deleteConfirmMessage = "Permanently delete this image? This cannot be undone.",
  permalink,
  footer,
  imageOverlay,
  className,
  askBefore = runNow,
}: ImageCardProps) {
  const displaySrc = useBlobSrc(src, isAuthProtected);
  const isMobile = useIsMobile();
  const { toast } = useToast();

  const [menuOpen, setMenuOpen] = useState(false);
  // confirmingDelete drives the card overlay: compact mini overlay always; non-compact only on mobile
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [imgError, setImgError] = useState(false);
  useEffect(() => { setImgError(false); }, [src]);

  const kebabRef = useRef<HTMLButtonElement>(null);

  const openLightbox = useCallback(() => {
    // Always open the real `src` URL, not a blob: URL.
    // Blob URLs are tied to this page's document context and cannot be
    // loaded in a new tab. The user's session cookie will authenticate the
    // request for auth-protected images automatically.
    window.open(src, "_blank", "noopener,noreferrer");
  }, [src]);

  const handleCopy = useCallback(async () => {
    if (!permalink) return;
    // A copy the browser refuses is said, not swallowed (Phase 17, increment 1).
    try { await navigator.clipboard.writeText(permalink); }
    catch { toast({ variant: "destructive", title: "Couldn't copy the link", description: "Open it and copy the address from the address bar." }); return; }
    setCopied(true);
    toast({ title: pickVoiceLine("linkCopied"), duration: 2000 });
    setTimeout(() => setCopied(false), 2000);
  }, [permalink, toast]);

  // Compact bottom bar + mobile menu: triggers card overlay
  const handleDeleteRequest = useCallback(() => {
    setMenuOpen(false);
    setConfirmingDelete(true);
  }, []);

  // Desktop glassmorphic menu: executes the actual delete
  const handleDeleteConfirm = useCallback(async () => {
    if (!onDelete) return;
    setDeleting(true);
    try { await onDelete(); }
    catch (err) {
      // Worded from the failure-copy table; a refusal the server explains (your profile photo, say) arrives as a code.
      toast({ variant: "destructive", title: "That didn't delete", description: failureCopy(err, { fallback: "Try again in a moment.", codes: DELETE_REFUSALS }) });
    }
    finally { setDeleting(false); setConfirmingDelete(false); }
  }, [onDelete, toast]);

  const visibleActions = actions.filter(a => {
    if (a === "delete" && !onDelete) return false;
    if (a === "copyLink" && !permalink) return false;
    return true;
  });

  const hasActions = visibleActions.length > 0;

  // compact: always visible; non-compact: desktop hover only
  const showActionBar = compact
    ? hasActions && !confirmingDelete
    : !isMobile && isHovered && !confirmingDelete && !menuOpen;

  const imageEl = displaySrc && !imgError ? (
    <img
      src={displaySrc}
      alt={alt}
      className={cn(
        "w-full h-full object-cover transition-transform duration-300",
        // Only scale on devices that actually support hover. iOS Safari fires
        // mouseenter on the first tap, which would otherwise cause a visible
        // grow on tap-1 followed by navigation only on tap-2.
        !isMobile && isHovered && !compact && "scale-105",
      )}
      loading="lazy"
      onError={() => setImgError(true)}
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

  const handleImageClick = useCallback(() => {
    if (confirmingDelete) return;
    if (onSelect) { onSelect(); return; }
    openLightbox();
  }, [confirmingDelete, onSelect, openLightbox]);

  const clickableArea = href ? (
    <Link href={href} className="block">
      <div className={cn("relative overflow-hidden", aspectRatio)}>
        {imageEl}
        {imageOverlay}
      </div>
      {footer}
    </Link>
  ) : (
    <>
      <div
        className={cn(
          "relative overflow-hidden",
          aspectRatio,
          "cursor-pointer",
        )}
        onClick={handleImageClick}
        // The picture is a control (it selects, or opens full size); the keyboard reaches it too (Issue #1596).
        role="button"
        tabIndex={0}
        onKeyDown={activateOnKey(handleImageClick)}
      >
        {imageEl}
        {imageOverlay}
      </div>
      {footer}
    </>
  );

  const borderClass = selected
    ? "border-primary ring-2 ring-primary/30 scale-[1.03]"
    : "border-border hover:border-primary/60";

  return (
    <div
      className={cn("group relative border-2 rounded-sm overflow-hidden transition-all", borderClass, className)}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {clickableArea}

      {/* Permanent top gradient scrim — keeps kebab readable over any image */}
      {hasActions && (
        <div
          className="absolute top-0 left-0 right-0 z-10 h-14 pointer-events-none"
          style={{ background: "linear-gradient(rgba(0,0,0,0.45) 0%, transparent 100%)" }}
        />
      )}

      {/* Kebab — rounded-rect, dims at rest, brightens on hover/open */}
      {hasActions && !confirmingDelete && (
        <button
          ref={kebabRef}
          aria-label="Image actions"
          aria-haspopup="true"
          aria-expanded={menuOpen}
          onClick={e => {
            e.preventDefault();
            e.stopPropagation();
            if (menuOpen) setMenuOpen(false);
            else askBefore(() => setMenuOpen(true));
          }}
          className="absolute top-1.5 right-1.5 z-20 flex items-center justify-center transition-all duration-200"
          style={{
            width: 32,
            height: 32,
            borderRadius: 8,
            background: menuOpen ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.55)",
            backdropFilter: "blur(8px)",
            WebkitBackdropFilter: "blur(8px)",
            opacity: isHovered || menuOpen ? 1 : 0.6,
            border: "none",
            cursor: "pointer",
            color: "white",
          }}
        >
          {/* Filled circle three-dots — more prominent than stroke circles */}
          <svg width="16" height="16" viewBox="0 0 24 24" fill="rgba(255,255,255,0.92)">
            <circle cx="12" cy="5"  r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="12" cy="19" r="1.8" />
          </svg>
        </button>
      )}

      {/* Bottom action bar
           compact: always visible, corner icons (openFull / copyLink / delete)
           non-compact: hover-only gradient bar (openFull / copyLink only — delete lives in kebab) */}
      {showActionBar && (
        <div
          className={cn(
            "absolute bottom-0 z-10 flex items-center justify-end pointer-events-none",
            compact
              ? "right-0 gap-0.5 px-1 py-1"
              : "left-0 right-0 gap-1 px-2 py-1.5",
          )}
          style={compact ? undefined : { background: "linear-gradient(transparent, rgba(0,0,0,0.65))" }}
        >
          {visibleActions.includes("openFull") && !href && (
            <button
              aria-label="Open full resolution"
              tabIndex={0}
              onClick={e => { e.preventDefault(); e.stopPropagation(); askBefore(openLightbox, { afterAsking: () => setMenuOpen(true) }); }}
              className={cn(
                "pointer-events-auto rounded-full text-white transition-colors",
                compact ? "p-1 bg-black/55 hover:bg-black/75" : "p-1.5 bg-white/10 hover:bg-white/25",
              )}
              title="Open full resolution"
            >
              <Maximize2 className={compact ? "w-3 h-3" : "w-3.5 h-3.5"} />
            </button>
          )}
          {visibleActions.includes("copyLink") && permalink && (
            <button
              aria-label="Copy link"
              tabIndex={0}
              onClick={e => { e.preventDefault(); e.stopPropagation(); askBefore(() => void handleCopy(), { afterAsking: () => setMenuOpen(true) }); }}
              className={cn(
                "pointer-events-auto rounded-full text-white transition-colors",
                compact ? "p-1 bg-black/55 hover:bg-black/75" : "p-1.5 bg-white/10 hover:bg-white/25",
              )}
              title={copied ? "Copied!" : "Copy link"}
            >
              {copied
                ? <CheckCircle2 className={compact ? "w-3 h-3 text-green-400" : "w-3.5 h-3.5 text-green-400"} />
                : <Link2 className={compact ? "w-3 h-3" : "w-3.5 h-3.5"} />}
            </button>
          )}
          {/* Delete in bar: compact mode only — non-compact delete is in the kebab menu */}
          {compact && visibleActions.includes("delete") && onDelete && (
            <PausedWhenReadOnly className="pointer-events-auto">
            <button
              aria-label="Delete"
              tabIndex={0}
              onClick={e => { e.preventDefault(); e.stopPropagation(); askBefore(handleDeleteRequest); }}
              className="pointer-events-auto rounded-full text-white transition-colors p-1 bg-black/55 hover:bg-red-600"
              title="Delete"
            >
              <Trash2 className="w-3 h-3" />
            </button>
            </PausedWhenReadOnly>
          )}
        </div>
      )}

      {/* Delete confirm overlay
           compact → mini overlay within card (compact bar's delete button)
           non-compact → full card overlay (mobile menu's delete, preserves mobile UX) */}
      {confirmingDelete && compact && (
        <div className="absolute inset-0 z-30 bg-black/80 flex flex-col items-center justify-center gap-1 p-1">
          <p className="text-[9px] font-bold text-white uppercase tracking-wide">Delete?</p>
          <div className="flex gap-1">
            <button
              onClick={e => { e.stopPropagation(); setConfirmingDelete(false); }}
              className="px-2 py-0.5 text-[9px] font-semibold rounded bg-white/20 text-white hover:bg-white/30 transition-colors"
            >
              Cancel
            </button>
            <PausedWhenReadOnly className="flex-1">
            <button
              onClick={e => { e.stopPropagation(); void handleDeleteConfirm(); }}
              disabled={deleting}
              className="px-2 py-0.5 text-[9px] font-semibold rounded bg-red-600 text-white hover:bg-red-500 transition-colors flex items-center gap-0.5 disabled:opacity-60"
            >
              {deleting && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
              Delete
            </button>
            </PausedWhenReadOnly>
          </div>
        </div>
      )}

      {confirmingDelete && !compact && (
        <div className="absolute inset-0 z-30 bg-black/85 flex flex-col items-center justify-center gap-3 p-4">
          <Trash2 className="w-6 h-6 text-red-400" />
          <p className="text-xs font-bold text-white text-center uppercase tracking-wider">Delete image?</p>
          <p className="text-[11px] text-white/60 text-center leading-relaxed">{deleteConfirmMessage}</p>
          <div className="flex gap-2 w-full">
            <button
              onClick={e => { e.stopPropagation(); setConfirmingDelete(false); }}
              className="flex-1 py-2 text-xs font-semibold rounded-sm bg-white/20 text-white hover:bg-white/30 transition-colors"
            >
              Cancel
            </button>
            <PausedWhenReadOnly className="flex-1">
            <button
              onClick={e => { e.stopPropagation(); void handleDeleteConfirm(); }}
              disabled={deleting}
              className="flex-1 py-2 text-xs font-semibold rounded-sm bg-red-600 text-white hover:bg-red-500 transition-colors flex items-center justify-center gap-1 disabled:opacity-60"
            >
              {deleting && <Loader2 className="w-3 h-3 animate-spin" />}
              Delete
            </button>
            </PausedWhenReadOnly>
          </div>
        </div>
      )}

      {/* Action menu: glassmorphic dropdown (desktop) / bottom sheet (mobile) */}
      {menuOpen && (
        <ActionMenu
          actions={visibleActions}
          deleteConfirmMessage={deleteConfirmMessage}
          onDeleteConfirm={visibleActions.includes("delete") && onDelete ? handleDeleteConfirm : undefined}
          onDeleteRequest={visibleActions.includes("delete") && onDelete ? handleDeleteRequest : undefined}
          onCopy={visibleActions.includes("copyLink") && permalink ? () => { void handleCopy(); } : undefined}
          onOpenFull={visibleActions.includes("openFull") ? openLightbox : undefined}
          onClose={() => setMenuOpen(false)}
          anchorRef={kebabRef as React.RefObject<HTMLElement | null>}
        />
      )}

    </div>
  );
}
