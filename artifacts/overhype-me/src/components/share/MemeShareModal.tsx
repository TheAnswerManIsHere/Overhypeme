import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchShareCopy, type ShareCopyResponse, type ShareCopyPlatform } from "./shareCopy";
import { ShareOptions } from "./ShareOptions";

/**
 * The share dialog for a meme or an Overhype: the one set of share options
 * (`ShareOptions`) with this item's copy. Anyone who can view the item may
 * share it, signed out included (Q13); only a member's share is recorded.
 *
 * A meme or an Overhype is the same picture for everyone, so unlike a fact's
 * dialog there is no recipient step: the link is the item's permalink.
 *
 * The copy (`/api/share-copy`, editable in admin_config) is fetched when the
 * dialog opens, never on the tap (#854); until it arrives, the fallback link
 * and a generic sentence stand in.
 */

type LoadedCopy = { [P in ShareCopyPlatform]?: Extract<ShareCopyResponse, { platform: P }> | null };
const PLATFORMS: ShareCopyPlatform[] = ["web_share", "twitter", "copy_link"];

/** Fetch every platform's copy while the sheet is open; a later slug starts over. */
function useShareCopy(open: boolean, slug: string, kind: "meme" | "overhype"): LoadedCopy {
  const [loaded, setLoaded] = useState<{ slug: string; copy: LoadedCopy }>({ slug, copy: {} });
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoaded({ slug, copy: {} });
    for (const platform of PLATFORMS) {
      void fetchShareCopy(slug, platform, kind).then((copy) => {
        if (cancelled) return;
        setLoaded((prev) => (prev.slug === slug ? { slug, copy: { ...prev.copy, [platform]: copy } } : prev));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [open, slug, kind]);
  return loaded.slug === slug ? loaded.copy : {};
}

export interface MemeShareModalProps {
  open: boolean;
  onClose: () => void;
  /** Permalink slug (the value in /m/:slug or /o/:slug). */
  slug: string;
  /**
   * The link used while the copy loads or when it fails — typically
   * `${window.location.origin}/m/${slug}`. A prop so preview environments can
   * override it.
   */
  fallbackPermalink: string;
  /** What is shared: a meme, or an Overhype (its share copy and its words). */
  kind?: "meme" | "overhype";
}

export function MemeShareModal({ open, onClose, slug, fallbackPermalink, kind = "meme" }: MemeShareModalProps) {
  const copy = useShareCopy(open, slug, kind);
  const loaded = copy.web_share;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md gap-6 max-h-[90vh] overflow-y-auto" data-testid="meme-share-modal">
        <DialogHeader>
          <DialogTitle className="font-display text-3xl uppercase tracking-wide text-primary">
            {kind === "overhype" ? "Share this Overhype" : "Share this meme"}
          </DialogTitle>
        </DialogHeader>
        <ShareOptions
          item={{ kind, id: slug }}
          url={copy.copy_link?.url ?? fallbackPermalink}
          title={loaded?.title ?? "overhype.me"}
          text={loaded?.text ?? "Where legends are made up."}
          twitterIntentUrl={copy.twitter?.intentUrl}
          onShared={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

export default MemeShareModal;
