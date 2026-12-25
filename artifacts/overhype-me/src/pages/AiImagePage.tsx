/**
 * @purpose An AI Image's own page, `/i/:slug` (the bare AI picture, stored as an `ai_image`; plan docs/plans/PLAN_ONE_BUILDER.md) (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §7), shown before any name is asked on a first landing (launch Phase 6, Q14), and built in the item-page frame an Overhype's page shares (plan docs/plans/PLAN_ITEM_PAGES.md): its maker gets "Turn this into an Overhype", then Share (or "Make it public to share" while private), Download, the visibility switch and Delete; anyone else gets "Make your own" (to this fact's Overhype page, through sign-up when signed out) and Share; anyone may react; someone else's private one says only that it is private.
 * @subsystem studio
 *
 * Who can see what is the server's (`GET /api/ai-images/:slug`, the Overhype
 * visibility rule): this page shows what it is given.
 */
import { captionPath } from "@/lib/makingAddress";
import { ITEM_NOUN } from "@/lib/itemNoun";
import { MissingItem, missingOf } from "@/components/MissingItem";
import { pickVoiceLine, RETAINED_LINE } from "@/lib/voiceLines";
import { useNoIndex } from "@/lib/useNoIndex";
import { CreatorName } from "@/components/creators/CreatorName";
import { MadeWithAiLabel } from "@/components/ai-picture/MadeWithAiLabel";
import { AiImageRedo } from "@/components/ai-picture/AiImageRedo";
import { AiImageMaxIt } from "@/components/ai-picture/AiImageMaxIt";
import { MaxedLabel } from "@/components/ai-picture/MaxedLabel";
import { PictureModal } from "@/components/ui/PictureModal";
import { useState } from "react";
import { Link, useLocation, useRoute, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { OverhypeShareModal } from "@/components/share/OverhypeShareModal";
import { ReportControl } from "@/components/reports/ReportControl";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { useToast } from "@/hooks/use-toast";
import { relistItem } from "@/lib/relistItem";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";
import { loginHrefFrom } from "@/lib/safe-return-to";
import { makeYourOwnHref } from "@/lib/loop-journey";
import { useSignedIn } from "@/hooks/use-make";
import { ItemPageFrame } from "@/components/itemPage/ItemPageFrame";
import { ItemActionsPanel } from "@/components/itemPage/ItemActionsPanel";
import { itemActions, makeYourOwnKind, type ItemViewer } from "@/components/itemPage/itemActions";
import { useDownloadPicture } from "@/hooks/use-download-picture";
import { pictureName } from "@/lib/download";
import { formatShortDate } from "@/lib/formatDate";
import { useAuth } from "@workspace/replit-auth-web";
import {
  deleteAiImage,
  aiImageQuery,
  AI_IMAGE_VISIBILITY_COPY,
  pictureKeys,
  setAiImageVisibility,
  type AiImageView,
} from "@/components/ai-picture/pictureApi";
import { DELETE_REFUSALS, failureCopy } from "@/lib/failure-copy";

export default function AiImagePage() {
  const [, params] = useRoute("/i/:slug");
  const slug = params?.slug ?? "";
  const { user } = useAuth();
  const query = useQuery({
    ...aiImageQuery(slug), enabled: !!slug,
    // While "Max it" is working, the page reads it again until it is done or has failed (async-ui-status.md).
    refetchInterval: (q) => {
      const run = (q.state.data as { maxIt?: { run?: string } } | null | "private" | undefined);
      const state = run && typeof run === "object" ? run.maxIt?.run : undefined;
      return state === "queued" || state === "running" ? 4000 : false;
    },
  });
  // Hooks before any early return: the robots meta follows the server's word.
  useNoIndex(query.data && typeof query.data === "object" ? query.data.noIndex : false);

  if (query.isPending) {
    return <Layout><div className="flex h-[50vh] items-center justify-center"><div className="h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent" /></div></Layout>;
  }
  if (query.data === "private") {
    return (
      <Layout>
        <div className="mx-auto mt-20 max-w-xl p-8 text-center" data-testid="ai-image-private">
          <Lock className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
          <h1 className="font-display text-3xl uppercase">This AI Image is private</h1>
          <p className="mt-2 text-sm text-muted-foreground">Only the person who made it can see it.</p>
          {/* Sign in, only when signed out, and back here afterwards (plan §2; as the private Overhype page). */}
          {!user && (
            <p className="mt-4 text-sm"><Link href={loginHrefFrom(`/i/${slug}`)} className="underline" data-testid="ai-image-private-sign-in">Sign in</Link> if it's yours.</p>
          )}
        </div>
      </Layout>
    );
  }
  if (query.isError || !query.data) {
    return <MissingItem item="AI Image" missing={query.isError ? missingOf(query.error) : { kind: "not_found" }} onRetry={() => void query.refetch()} />;
  }
  return <AiImageView aiImage={query.data} signedIn={!!user} />;
}

function AiImageView({ aiImage: o, signedIn }: { aiImage: AiImageView; signedIn: boolean }) {
  const known = useSignedIn();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const save = useDownloadPicture();
  const [shareOpen, setShareOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const setPublic = async (next: boolean) => {
    setBusy(true);
    try {
      await setAiImageVisibility(o.slug, next);
      toast(next ? { title: pickVoiceLine("madePublic", { noun: ITEM_NOUN.ai_image }) } : { title: "Your AI Image is private", description: CACHED_COPY_NOTICE });
      await relistItem(queryClient, "ai_image", o.slug);
    } catch (err) {
      toast({ title: failureCopy(err, { fallback: "We couldn't change who can see this AI Image. Try again." }), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!o.aiImageId) return;
    setBusy(true);
    try {
      await deleteAiImage(o.aiImageId);
      // Every list this delete changes, the Library's included, before landing on Recently deleted.
      await Promise.all([
        pictureKeys.finished(String(o.factId)), ["my-member-pictures"], ["my-recently-deleted"],
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      toast({ title: "AI Image deleted", description: "You can restore it from Recently deleted in your Library." });
      setLocation("/library?tab=deleted");
    } catch (err) {
      toast({ title: failureCopy(err, { fallback: "We couldn't delete this AI Image. Try again.", codes: DELETE_REFUSALS }), variant: "destructive" });
      setBusy(false);
    }
  };

  // A fresh builder for this fact, with this AI Image as its background, in
  // its shape, and the name and pronouns it was drawn with as the caption's.
  const turnIntoOverhype = () => setLocation(captionPath(o.factId, o.slug));

  // The one decision both item pages render (plan PLAN_ITEM_PAGES.md).
  const viewer: ItemViewer = o.isOwner ? "maker" : signedIn ? "signed-in" : "signed-out";
  // Its fact off the site: its owner's alone, with nothing that shows it to anyone else (Amendment 1, B).
  const retained = o.isOwner && !!o.factOff;
  const actions = itemActions({ kind: "ai_image", viewer, isPublic: o.isPublic, retained });
  const made = formatShortDate(o.createdAt);
  // The Library tile's "Return for 1 Hy" lands here with the confirmation open.
  const redoOnLoad = new URLSearchParams(search).get("redo") === "1";
  // The full-screen view and the download take the full representation: the larger one once maxed (M7).
  const download = () => save(o.fullImageUrl ?? o.imageUrl, pictureName("ai_image", o.slug, o.maxed));

  return (
    <Layout>
      <ItemPageFrame
        prefix="ai-image"
        picture={{
          // The page keeps the screen-size picture; the full-screen view opens the larger one once maxed (Q81 as amended).
          src: o.imageUrl,
          alt: o.factText ?? "Your AI Image",
          onOpen: () => setFullOpen(true),
          // The picture carries "Made with AI" drawn in; the label only for an older one without it (#1398).
          overlay: <>
            {!o.marked && <MadeWithAiLabel className="absolute bottom-2 left-2" />}
            {o.maxed && <MaxedLabel className="absolute right-2 top-2" />}
          </>,
        }}
        fact={
          // The one renderer every fact screen uses, the name in the brand orange (#1384).
          o.factReading
            ? <HighlightedFactText template={o.factReading.template} name={o.factReading.name} pronouns={o.factReading.pronouns} />
            : o.factText
        }
        byline={o.ownerName ? <>Overhyped by <CreatorName name={o.ownerName} handle={o.ownerHandle} legendary={o.ownerLegendary === true} className="font-bold text-primary" testId="ai-image-creator" /> · {made}</> : made}
        reactions={<ReactionRow targetType="ai_image" targetId={o.id} initialCounts={o.reactionCounts} initialViewerReactions={o.viewerReactions} ownContent={o.viewerOwns} size="md" />}
        actions={
          <>
          <ItemActionsPanel
            prefix="ai-image"
            actions={actions}
            // Anyone but its maker goes to this fact's AI Image page, through sign-up when signed out (Q3: 3).
            makeHref={makeYourOwnHref(makeYourOwnKind("ai_image"), o.factId, known)}
            onShare={() => setShareOpen(true)}
            onMakePublic={() => { void setPublic(true); }}
            onTurnIntoOverhype={turnIntoOverhype}
            busy={busy}
            retainedNotice={o.factOff ? pickVoiceLine(RETAINED_LINE[o.factOff]) : null}
            maker={{
              // What its maker can do now (plan PLAN_OVERHYPE_GUIDANCE.md): every visit, no first-run state.
              whatNow: retained ? [
                "Download it, or delete it, below.",
                <>It's kept in <Link href="/library?tab=ai-images" className="underline">your Library</Link>.</>,
              ] : [
                "Turn it into an Overhype by adding the words. That's free.",
                <span data-testid="ai-image-what-now-share">
                  {o.isPublic
                    ? "Share it: anyone with the link can see it."
                    : "It's private, so its link opens for you alone. Make it public to share it."}
                </span>,
                "Change who can see it, or delete it, below.",
                <>It's kept in <Link href="/library?tab=ai-images" className="underline">your Library</Link>.</>,
              ],
              // The picture as it is served: an older one without the drawn mark is not re-marked; a maxed one downloads larger.
              onDownload: download,
              isPublic: o.isPublic,
              canMakePrivate: o.canMakePrivate === true,
              onSetPublic: (next) => { void setPublic(next); },
              onRequestUpgrade: () => setUpgradeOpen(true),
              visibilityCopy: AI_IMAGE_VISIBILITY_COPY,
              onDelete: () => remove(),
              // Max it, the monthly redo and the way to report a broken picture (Phase 17, plans 2 and 3), above Delete.
              // Locked controls stay, greyed; a tap opens that feature's Legendary offer, as the Private pill's does.
              moreControls: o.isOwner ? <>
                {!retained && <AiImageMaxIt slug={o.slug} maxIt={o.maxIt} onDownloadCurrent={download} />}
                <AiImageRedo slug={o.slug} redo={o.redo} openOnLoad={redoOnLoad} />
              </> : null,
            }}
          />
          </>
        }
        footer={
          <div className="flex items-center gap-4">
            {!retained && <Link href={`/facts/${o.factId}`} className="underline">See the fact</Link>}
            {actions.report && <ReportControl kind="ai_image" targetKey={o.slug} className="ml-auto" />}
          </div>
        }
      />
      <OverhypeShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        slug={o.slug}
        kind="ai_image"
        fallbackPermalink={`${typeof window !== "undefined" ? window.location.origin : ""}/i/${o.slug}`}
      />
      <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="private-ai-image" />
      <PictureModal
        open={fullOpen}
        onOpenChange={setFullOpen}
        title={o.maxed ? "Your AI Image, maxed" : "Your AI Image"}
        description={o.factText ?? "A picture made with AI"}
        src={o.fullImageUrl ?? o.imageUrl}
        alt={o.factText ?? "An AI Image"}
        testId="ai-image-full-view"
      />
    </Layout>
  );
}
