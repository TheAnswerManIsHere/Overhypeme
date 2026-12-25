import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fetchShareCopy, type ShareCopyResponse, type ShareCopyPlatform } from "./shareCopy";
import { ShareOptions } from "./ShareOptions";
import { useShareable } from "./useShareable";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/hooks/use-toast";
import { relistItem, type PicturedKind } from "@/lib/relistItem";
import { ITEM_NOUN } from "@/lib/itemNoun";

/**
 * The share dialog for an Overhype or an AI Image: the one set of share options
 * (`ShareOptions`) with this item's copy. Anyone who can view the item may
 * share it, signed out included (Q13); only a member's share is recorded.
 *
 * An Overhype or an AI Image is the same picture for everyone, so unlike a fact's
 * dialog there is no recipient step: the link is the item's permalink.
 *
 * The copy (`/api/share-copy`, editable in admin_config) is fetched when the
 * dialog opens, never on the tap (#854); until it arrives, the fallback link
 * and a generic sentence stand in.
 *
 * Opening it asks the server whether the item may still be shared, and nothing
 * leaves before the answer; an item that is private now closes it (`useShareable`).
 */

type LoadedCopy = { [P in ShareCopyPlatform]?: Extract<ShareCopyResponse, { platform: P }> | null };
const PLATFORMS: ShareCopyPlatform[] = ["web_share", "twitter", "copy_link"];

/** Fetch every platform's copy while the sheet is open; a later slug starts over. */
function useShareCopy(open: boolean, slug: string, kind: PicturedKind): LoadedCopy {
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

export interface OverhypeShareModalProps {
  open: boolean;
  onClose: () => void;
  /** Permalink slug (the value in /o/:slug or /i/:slug). */
  slug: string;
  /**
   * The link used while the copy loads or when it fails — typically
   * `${window.location.origin}/o/${slug}`. A prop so preview environments can
   * override it.
   */
  fallbackPermalink: string;
  /** What is shared, for its share copy and its words. */
  kind?: PicturedKind;
}

export function OverhypeShareModal({ open, onClose, slug, fallbackPermalink, kind = "overhype" }: OverhypeShareModalProps) {
  const copy = useShareCopy(open, slug, kind);
  const loaded = copy.web_share;
  const { answer, again } = useShareable(open, kind, slug);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const noun = ITEM_NOUN[kind];
  const refusal = answer.state === "private" || answer.state === "gone" ? answer.state : null;
  useEffect(() => {
    if (!refusal) return;
    toast(refusal === "private"
      ? { title: `This ${noun} is private`, description: "Make it public to share it." }
      : { title: `This ${noun} isn't here any more`, variant: "destructive" });
    void relistItem(queryClient, kind, slug);
    onClose();
    // Said once for each answer, not for each render of the page behind.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refusal]);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent scrolls className="sm:max-w-md" data-testid="overhype-share-modal">
        <DialogHeader className="mb-2">
          <DialogTitle className="font-display text-3xl uppercase tracking-wide text-primary">
            {`Share this ${noun}`}
          </DialogTitle>
        </DialogHeader>
        {answer.state === "unknown" ? (
          <div className="space-y-3" role="alert">
            <p className="text-sm">{`We couldn't check this ${noun}. Check your connection and try again.`}</p>
            <Button variant="primary" className="w-full" onClick={again}>Try again</Button>
          </div>
        ) : <ShareOptions
          item={{ kind, id: slug }}
          url={copy.copy_link?.url ?? fallbackPermalink}
          title={loaded?.title ?? "overhype.me"}
          text={loaded?.text ?? "Where legends are made up."}
          twitterIntentUrl={copy.twitter?.intentUrl}
          picture={answer.state === "yes" ? answer.picture : undefined}
          onShared={onClose}
        />}
      </DialogContent>
    </Dialog>
  );
}

export default OverhypeShareModal;
