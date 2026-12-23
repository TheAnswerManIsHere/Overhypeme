/**
 * @purpose The owner's tile for one of their memes or Overhypes (Phase 17, increment 4; Issue #875; Q37: 1, Q38: 1, Q39): the one thumbnail with its owner's controls wired — a visible Share, the "Private" label when private, and the menu's Share, Download, make private or public (Legendary's offer for a member who may not), Details (when it was made, its fact, who can see it) and Delete through the one confirmation. The Library's My Memes and My Overhypes and a fact page's Mine use it, so the three behave alike.
 * @subsystem public-site
 */
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { ImageCard } from "@/components/ui/ImageCard";
import { MaxedLabel } from "@/components/ai-picture/MaxedLabel";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MemeShareModal } from "@/components/share/MemeShareModal";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { useToast } from "@/hooks/use-toast";
import type { AskBefore } from "@/hooks/use-identity-gate";
import { downloadPicture, DOWNLOAD_FAILED } from "@/lib/download";
import { failureCopy, failureFromResponse } from "@/lib/failure-copy";
import { pickVoiceLine, RETAINED_LINE } from "@/lib/voiceLines";
import type { FactOff } from "@/components/ai-picture/pictureApi";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";
import { formatShortDate } from "@/lib/formatDate";
import { KIND_NOUN } from "@/lib/deleteConfirm";

export type OwnedKind = "meme" | "overhype";

/** Everything that differs between the two kinds, in one place. */
const KIND: Record<OwnedKind, {
  alt: string;
  /** The item's own page and its API, by slug. */
  page: string;
  api: string;
  /** Download: the picture as its page serves it (each kind's full representation, the larger one once maxed: an Overhype's, Phase 17 plan 3, M7; a meme's, PLAN_PHASE17_MEME_MAXIT.md D9), and its file type. */
  download: (slug: string, imageUrl: string) => string;
  ext: string;
  upgrade: "private-meme" | "private-overhype";
}> = {
  // A meme's full representation (PLAN_PHASE17_MEME_MAXIT.md D9): the larger file once published, else its own.
  meme: { alt: "Meme", page: "/m/", api: "/api/memes/", download: (slug) => `/api/memes/${slug}/full`, ext: "jpg", upgrade: "private-meme" },
  overhype: { alt: "Your Overhype", page: "/o/", api: "/api/overhypes/", download: (slug) => `/api/overhypes/${slug}/full`, ext: "png", upgrade: "private-overhype" },
};

export interface OwnerItemTileProps {
  kind: OwnedKind;
  slug: string;
  /** The picture the tile draws. */
  imageUrl: string;
  isAuthProtected?: boolean;
  isPublic: boolean;
  factId: number;
  /**
   * Why an Overhype's fact is off the site (Phase 17 plan 1, Amendment 1, B): then it is its owner's alone.
   * The tile shows the "Private" label and "Only you can see this now", and offers nothing that would put it in front of
   * anyone else (no Share, no visibility switch, no link to the fact).
   */
  factOff?: FactOff | null;
  createdAt: string;
  madeWithAi: boolean;
  /** False where the surface itself says every picture on it is made with AI (My Overhypes, W23): the tile's label goes, Details keeps the line. */
  aiLabel?: boolean;
  /** An Overhype the monthly redo can return now (Phase 17 plan 2, C7): its menu offers "Return for 1 Hy". */
  redoable?: boolean;
  /** An Overhype "Max it" made a larger version of (Phase 17 plan 3, M7): the tile shows "Maxed". */
  maxed?: boolean;
  onDelete: () => Promise<void> | void;
  /** Called after its visibility changed, to refresh the lists that show it. */
  onChanged: () => void;
  askBefore?: AskBefore;
  /** Under the tile: the reaction counts, the admin's details. */
  footer?: ReactNode;
}

export function OwnerItemTile({
  kind, slug, imageUrl, isAuthProtected, isPublic, factId, factOff = null, createdAt, madeWithAi, aiLabel = true, redoable = false, maxed = false, onDelete, onChanged, askBefore, footer,
}: OwnerItemTileProps) {
  const [, setLocation] = useLocation();
  const { entitlements } = useAuth();
  const { toast } = useToast();
  const [shareOpen, setShareOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const k = KIND[kind];
  const noun = KIND_NOUN[kind];
  const href = `${k.page}${slug}`;
  const canMakePrivate = entitlements?.["meme_private_visibility"]?.allowed === true;
  const retained = factOff !== null;

  // As the item's own page does: a refusal is worded from its code, never the server's text; a dropped request says so.
  const setPublic = async (next: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`${k.api}${encodeURIComponent(slug)}/visibility`, {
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
    void downloadPicture(k.download(slug, imageUrl), `overhype-${slug}${maxed ? "-maxed.jpg" : `.${k.ext}`}`).then((ok) => {
      if (!ok) toast({ title: DOWNLOAD_FAILED, variant: "destructive" });
    });
  };

  return (
    <>
      <ImageCard
        src={imageUrl}
        alt={k.alt}
        isAuthProtected={isAuthProtected}
        href={href}
        noun={noun}
        madeWithAi={madeWithAi && aiLabel}
        badges={maxed ? <MaxedLabel size="sm" /> : undefined}
        isPrivate={!isPublic || retained}
        onShare={retained ? undefined : () => setShareOpen(true)}
        onDownload={download}
        visibility={retained ? undefined : { isPublic, canMakePrivate, onChange: (next) => void setPublic(next), onUpgrade: () => setUpgradeOpen(true) }}
        // The monthly redo opens on the Overhype's own page, which holds its confirmation and its answer.
        onRedo={redoable ? () => setLocation(`${href}?redo=1`) : undefined}
        onDetails={() => setDetailsOpen(true)}
        onDelete={onDelete}
        deleteKind={kind}
        askBefore={askBefore}
        footer={retained ? <><p className="text-xs text-muted-foreground" data-testid="owner-tile-retained">Only you can see this now</p>{footer}</> : footer}
        testId={`owner-tile-${kind}`}
      />
      {/* Mounted only while open: a grid of tiles keeps no closed dialogs. */}
      {shareOpen && (
        <MemeShareModal
          open
          onClose={() => setShareOpen(false)}
          slug={slug}
          kind={kind}
          fallbackPermalink={`${typeof window !== "undefined" ? window.location.origin : ""}${href}`}
        />
      )}
      {upgradeOpen && <UnifiedUpgradeModal open onClose={() => setUpgradeOpen(false)} context={k.upgrade} />}
      {detailsOpen && (
      <Dialog open onOpenChange={setDetailsOpen}>
        <DialogContent className="sm:max-w-sm" data-testid="tile-details">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl uppercase tracking-wide">{noun} details</DialogTitle>
            <DialogDescription className="sr-only">When it was made, its fact, and who can see it.</DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Made</dt>
            <dd data-testid="tile-details-made">{formatShortDate(createdAt)}</dd>
            <dt className="text-muted-foreground">Who can see it</dt>
            <dd data-testid="tile-details-visibility">{isPublic && !retained ? "Anyone with the link" : "Only you"}</dd>
            {madeWithAi && (<><dt className="text-muted-foreground">Picture</dt><dd>Made with AI</dd></>)}
            <dt className="text-muted-foreground">Fact</dt>
            <dd>
              {retained
                ? <span data-testid="tile-details-fact-off">{pickVoiceLine(RETAINED_LINE[factOff!])}</span>
                : <Link href={`/facts/${factId}`} className="underline" data-testid="tile-details-fact">See the fact</Link>}
            </dd>
          </dl>
        </DialogContent>
      </Dialog>
      )}
    </>
  );
}
