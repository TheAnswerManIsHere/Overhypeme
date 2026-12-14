/**
 * @purpose The owner's tile for one of their memes or Overhypes (Phase 17, increment 4; Issue #875; Q37: 1, Q38: 1, Q39): the one thumbnail with its owner's controls wired — a visible Share, the lock when private, and the menu's Share, Download, make private or public (Legendary's offer for a member who may not), Details (when it was made, its fact, who can see it) and Delete through the one confirmation. The Library's My Memes and My Overhypes and a fact page's Mine use it, so the three behave alike.
 * @subsystem public-site
 */
import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { ImageCard } from "@/components/ui/ImageCard";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MemeShareModal } from "@/components/share/MemeShareModal";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { useToast } from "@/hooks/use-toast";
import type { AskBefore } from "@/hooks/use-identity-gate";
import { downloadPicture, DOWNLOAD_FAILED } from "@/lib/download";
import { failureCopy, failureFromResponse } from "@/lib/failure-copy";
import { pickVoiceLine } from "@/lib/voiceLines";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";
import { formatShortDate } from "@/lib/formatDate";

export type OwnedKind = "meme" | "overhype";

const NOUN: Record<OwnedKind, string> = { meme: "meme", overhype: "Overhype" };

/** The item's own page. */
export const ownedItemHref = (kind: OwnedKind, slug: string) => (kind === "meme" ? `/m/${slug}` : `/o/${slug}`);

/** The picture as its page serves it, for Download: a meme's image, an Overhype's marked copy. */
const servedImage = (kind: OwnedKind, slug: string, imageUrl: string) => (kind === "meme" ? imageUrl : `/api/overhypes/${slug}/image`);

export interface OwnerItemTileProps {
  kind: OwnedKind;
  slug: string;
  /** The picture the tile draws. */
  imageUrl: string;
  isAuthProtected?: boolean;
  isPublic: boolean;
  factId: number;
  createdAt: string;
  madeWithAi: boolean;
  onDelete: () => Promise<void> | void;
  /** Called after its visibility changed, to refresh the lists that show it. */
  onChanged: () => void;
  aspectRatio?: string;
  askBefore?: AskBefore;
  /** Under the tile: the reaction counts, the admin's details. */
  footer?: ReactNode;
}

export function OwnerItemTile({
  kind, slug, imageUrl, isAuthProtected, isPublic, factId, createdAt, madeWithAi, onDelete, onChanged, aspectRatio, askBefore, footer,
}: OwnerItemTileProps) {
  const { entitlements } = useAuth();
  const { toast } = useToast();
  const [shareOpen, setShareOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const noun = NOUN[kind];
  const canMakePrivate = entitlements?.["meme_private_visibility"]?.allowed === true;

  // As the item's own page does: a refusal is worded from its code, never the server's text; a dropped request says so.
  const setPublic = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/${kind === "meme" ? "memes" : "overhypes"}/${encodeURIComponent(slug)}/visibility`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isPublic: next }),
      });
      if (!res.ok) {
        toast({ title: failureCopy(await failureFromResponse(res), { fallback: "That didn't work, and nothing was changed. Try again." }), variant: "destructive" });
        return;
      }
      toast(next ? { title: pickVoiceLine("madePublic", { noun }) } : { title: `Your ${noun} is private`, description: CACHED_COPY_NOTICE });
      onChanged();
    } catch {
      toast({ title: "That didn't work. Check your connection and try again.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const download = () => {
    void downloadPicture(servedImage(kind, slug, imageUrl), `overhype-${slug}.${kind === "meme" ? "jpg" : "png"}`).then((ok) => {
      if (!ok) toast({ title: DOWNLOAD_FAILED, variant: "destructive" });
    });
  };

  return (
    <>
      <ImageCard
        src={imageUrl}
        alt={kind === "meme" ? "Meme" : "Your Overhype"}
        isAuthProtected={isAuthProtected}
        aspectRatio={aspectRatio}
        href={ownedItemHref(kind, slug)}
        noun={noun}
        madeWithAi={madeWithAi}
        isPrivate={!isPublic}
        onShare={() => setShareOpen(true)}
        onDownload={download}
        visibility={{ isPublic, canMakePrivate, onChange: (next) => void setPublic(next), onUpgrade: () => setUpgradeOpen(true) }}
        onDetails={() => setDetailsOpen(true)}
        onDelete={onDelete}
        deleteKind={kind}
        askBefore={askBefore}
        footer={footer}
        testId={`owner-tile-${kind}`}
      />
      <MemeShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        slug={slug}
        kind={kind}
        fallbackPermalink={`${typeof window !== "undefined" ? window.location.origin : ""}${ownedItemHref(kind, slug)}`}
      />
      <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context={kind === "meme" ? "private-meme" : "private-overhype"} />
      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogContent className="sm:max-w-sm" data-testid="tile-details">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl uppercase tracking-wide">{kind === "meme" ? "Meme details" : "Overhype details"}</DialogTitle>
            <DialogDescription className="sr-only">When it was made, its fact, and who can see it.</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Made</dt>
            <dd data-testid="tile-details-made">{formatShortDate(createdAt)}</dd>
            <dt className="text-muted-foreground">Who can see it</dt>
            <dd data-testid="tile-details-visibility">{isPublic ? "Anyone with the link" : "Only you"}</dd>
            {madeWithAi && (<><dt className="text-muted-foreground">Picture</dt><dd>Made with AI</dd></>)}
            <dt className="text-muted-foreground">Fact</dt>
            <dd><Link href={`/facts/${factId}`} className="underline" data-testid="tile-details-fact">See the fact</Link></dd>
          </dl>
        </DialogContent>
      </Dialog>
    </>
  );
}
