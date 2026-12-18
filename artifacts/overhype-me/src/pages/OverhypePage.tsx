/**
 * @purpose An Overhype's own page, `/o/:slug` (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §7), shown before any name is asked on a first landing (launch Phase 6, Q14), and built in the item-page frame a meme's page shares (plan docs/plans/PLAN_ITEM_PAGES.md): its maker gets Share (or "Make it public to share" while private), "Turn this into a meme", Download, the visibility switch and Delete; anyone else gets "Make your own" (to this fact's Overhype page, through sign-up when signed out) and Share; anyone may react; someone else's private one says only that it is private.
 * @subsystem studio
 *
 * Who can see what is the server's (`GET /api/overhypes/:slug`, the meme
 * visibility rule): this page shows what it is given.
 */
import { MissingItem, missingOf } from "@/components/MissingItem";
import { pickVoiceLine, RETAINED_LINE } from "@/lib/voiceLines";
import { useNoIndex } from "@/lib/useNoIndex";
import { CreatorName } from "@/components/creators/CreatorName";
import { MadeWithAiLabel } from "@/components/ai-picture/MadeWithAiLabel";
import { OverhypeRedo, redoLocked } from "@/components/ai-picture/OverhypeRedo";
import { OverhypeMaxIt, maxItLocked } from "@/components/ai-picture/OverhypeMaxIt";
import { OverhypeLegendaryOffer } from "@/components/ai-picture/OverhypeLegendaryOffer";
import { MaxedLabel } from "@/components/ai-picture/MaxedLabel";
import { PictureModal } from "@/components/ui/PictureModal";
import { useState } from "react";
import { Link, useLocation, useRoute, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { MemeShareModal } from "@/components/share/MemeShareModal";
import { ReportControl } from "@/components/reports/ReportControl";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { useToast } from "@/hooks/use-toast";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";
import { loginHrefFrom } from "@/lib/safe-return-to";
import { makeYourOwnHref } from "@/lib/loop-journey";
import { ItemPageFrame } from "@/components/itemPage/ItemPageFrame";
import { ItemActionsPanel } from "@/components/itemPage/ItemActionsPanel";
import { itemActions, makeYourOwnKind, type ItemViewer } from "@/components/itemPage/itemActions";
import { downloadPicture, DOWNLOAD_FAILED } from "@/lib/download";
import { formatShortDate } from "@/lib/formatDate";
import { useAuth } from "@workspace/replit-auth-web";
import { writePictureHandoff, clearWizardState } from "@/components/meme-builder/wizard/state/wizardStorage";
import {
  deleteOverhype,
  fetchOverhype,
  OVERHYPE_VISIBILITY_COPY,
  pictureKeys,
  setOverhypeVisibility,
  type OverhypeView,
} from "@/components/ai-picture/pictureApi";
import { DELETE_REFUSALS, failureCopy } from "@/lib/failure-copy";

export default function OverhypePage() {
  const [, params] = useRoute("/o/:slug");
  const slug = params?.slug ?? "";
  const { user } = useAuth();
  // A load that failed is retried once; an answer saying why it is missing is final (Phase 17, increment 2).
  const query = useQuery({
    queryKey: pictureKeys.overhype(slug), queryFn: () => fetchOverhype(slug), enabled: !!slug, retry: (count, err) => count < 1 && missingOf(err).kind === "load_failed",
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
        <div className="mx-auto mt-20 max-w-xl p-8 text-center" data-testid="overhype-private">
          <Lock className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
          <h1 className="font-display text-3xl uppercase">This Overhype is private</h1>
          <p className="mt-2 text-sm text-muted-foreground">Only the person who made it can see it.</p>
          {/* Sign in, only when signed out, and back here afterwards (plan §2; as the private meme page). */}
          {!user && (
            <p className="mt-4 text-sm"><Link href={loginHrefFrom(`/o/${slug}`)} className="underline" data-testid="overhype-private-sign-in">Sign in</Link> if it's yours.</p>
          )}
        </div>
      </Layout>
    );
  }
  if (query.isError || !query.data) {
    return <MissingItem item="Overhype" missing={query.isError ? missingOf(query.error) : { kind: "not_found" }} onRetry={() => void query.refetch()} />;
  }
  return <OverhypeView overhype={query.data} signedIn={!!user} />;
}

function OverhypeView({ overhype: o, signedIn }: { overhype: OverhypeView; signedIn: boolean }) {
  const [, setLocation] = useLocation();
  const search = useSearch();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [shareOpen, setShareOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const setPublic = async (next: boolean) => {
    setBusy(true);
    try {
      await setOverhypeVisibility(o.slug, next);
      toast(next ? { title: pickVoiceLine("madePublic", { noun: "Overhype" }) } : { title: "Your Overhype is private", description: CACHED_COPY_NOTICE });
      await queryClient.invalidateQueries({ queryKey: pictureKeys.overhype(o.slug) });
    } catch (err) {
      toast({ title: failureCopy(err, { fallback: "We couldn't change who can see this Overhype. Try again." }), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!o.aiImageId) return;
    setBusy(true);
    try {
      await deleteOverhype(o.aiImageId);
      // Every list this delete changes, the Library's included, before landing on Recently deleted.
      await Promise.all([
        pictureKeys.finished(String(o.factId)), ["my-member-pictures"], ["my-recently-deleted"],
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      toast({ title: "Overhype deleted", description: "You can restore it from Recently deleted in your Library." });
      setLocation("/library?tab=deleted");
    } catch (err) {
      toast({ title: failureCopy(err, { fallback: "We couldn't delete this Overhype. Try again.", codes: DELETE_REFUSALS }), variant: "destructive" });
      setBusy(false);
    }
  };

  // A fresh builder for this fact, with this Overhype as its background, in
  // its shape, and the name and pronouns it was drawn with as the caption's.
  const turnIntoMeme = () => {
    if (!o.aiImageId) return;
    clearWizardState(String(o.factId));
    writePictureHandoff({
      factId: String(o.factId),
      aiImageId: o.aiImageId,
      imageUrl: o.imageUrl,
      aspectRatio: o.aspectRatio,
      caption: o.drawnAs ? { name: o.drawnAs.name, pronouns: o.drawnAs.pronouns, chosen: true } : null,
    });
    setLocation(`/facts/${o.factId}/meme`);
  };

  // The one decision both item pages render (plan PLAN_ITEM_PAGES.md).
  const viewer: ItemViewer = o.isOwner ? "maker" : signedIn ? "signed-in" : "signed-out";
  // Its fact off the site: its owner's alone, with nothing that shows it to anyone else (Amendment 1, B).
  const retained = o.isOwner && !!o.factOff;
  const actions = itemActions({ kind: "overhype", viewer, isPublic: o.isPublic, retained });
  const made = formatShortDate(o.createdAt);
  // The Library tile's "Return for 1 Hy" lands here with the confirmation open.
  const redoOnLoad = new URLSearchParams(search).get("redo") === "1";
  // The full-screen view and the download take the full representation: the larger one once maxed (M7).
  const download = () => { void downloadPicture(o.fullImageUrl ?? o.imageUrl, o.maxed ? `overhype-${o.slug}-maxed.jpg` : `overhype-${o.slug}.png`).then((ok) => { if (!ok) toast({ title: DOWNLOAD_FAILED, variant: "destructive" }); }); };

  return (
    <Layout>
      <ItemPageFrame
        prefix="overhype"
        picture={{
          // The page keeps the screen-size picture; the full-screen view opens the larger one once maxed (Q81 as amended).
          src: o.imageUrl,
          alt: o.factText ?? "Your Overhype",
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
        byline={o.ownerName ? <>Overhyped by <CreatorName name={o.ownerName} handle={o.ownerHandle} legendary={o.ownerLegendary === true} className="font-bold text-primary" testId="overhype-creator" /> · {made}</> : made}
        reactions={<ReactionRow targetType="overhype" targetId={o.id} initialCounts={o.reactionCounts} initialViewerReactions={o.viewerReactions} ownContent={o.viewerOwns} size="md" />}
        actions={
          <>
          <ItemActionsPanel
            prefix="overhype"
            actions={actions}
            // Anyone but its maker goes to this fact's Overhype page, through sign-up when signed out (Q3: 3).
            makeHref={makeYourOwnHref(makeYourOwnKind("overhype"), o.factId, signedIn)}
            onShare={() => setShareOpen(true)}
            onMakePublic={() => { void setPublic(true); }}
            onTurnIntoMeme={turnIntoMeme}
            busy={busy}
            retainedNotice={o.factOff ? pickVoiceLine(RETAINED_LINE[o.factOff]) : null}
            maker={{
              // What its maker can do now (plan PLAN_OVERHYPE_GUIDANCE.md): every visit, no first-run state.
              whatNow: retained ? [
                "Download it, or delete it, below.",
                <>It's kept in <Link href="/library" className="underline">Library → My Overhypes</Link>.</>,
              ] : [
                <span data-testid="overhype-what-now-share">
                  {o.isPublic
                    ? "Share it: anyone with the link can see it."
                    : "It's private, so its link opens for you alone. Make it public to share it."}
                </span>,
                "Turn it into a meme to add your own caption.",
                "Change who can see it, or delete it, below.",
                <>It's kept in <Link href="/library" className="underline">Library → My Overhypes</Link>.</>,
              ],
              // The picture as it is served: an older one without the drawn mark is not re-marked; a maxed one downloads larger.
              onDownload: download,
              isPublic: o.isPublic,
              canMakePrivate: o.canMakePrivate === true,
              onSetPublic: (next) => { void setPublic(next); },
              onRequestUpgrade: () => setUpgradeOpen(true),
              visibilityCopy: OVERHYPE_VISIBILITY_COPY,
              onDelete: () => remove(),
              // Max it, the monthly redo and the way to report a broken picture (Phase 17, plans 2 and 3), above Delete.
              // Locked controls stay, greyed, under one Legendary offer naming each (#1995).
              moreControls: o.isOwner ? <>
                {!retained && <OverhypeMaxIt slug={o.slug} maxIt={o.maxIt} onDownloadCurrent={download} />}
                <OverhypeRedo slug={o.slug} redo={o.redo} openOnLoad={redoOnLoad}
                  offer={<OverhypeLegendaryOffer private={!retained && o.canMakePrivate !== true} maxIt={!retained && maxItLocked(o.maxIt)} redo={redoLocked(o.redo)} />} />
              </> : null,
            }}
          />
          </>
        }
        footer={
          <div className="flex items-center gap-4">
            {!retained && <Link href={`/facts/${o.factId}`} className="underline">See the fact</Link>}
            {actions.report && <ReportControl kind="overhype" targetKey={o.slug} className="ml-auto" />}
          </div>
        }
      />
      <MemeShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        slug={o.slug}
        kind="overhype"
        fallbackPermalink={`${typeof window !== "undefined" ? window.location.origin : ""}/o/${o.slug}`}
      />
      <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="private-overhype" />
      <PictureModal
        open={fullOpen}
        onOpenChange={setFullOpen}
        title={o.maxed ? "Your Overhype, maxed" : "Your Overhype"}
        description={o.factText ?? "An Overhype made with AI"}
        src={o.fullImageUrl ?? o.imageUrl}
        alt={o.factText ?? "An Overhype"}
        testId="overhype-full-view"
      />
    </Layout>
  );
}
