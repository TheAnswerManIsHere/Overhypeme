/**
 * @purpose An Overhype's own page, `/o/:slug` (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §7): the image beside its share options, built from the meme page's share sheet, shown before any name is asked on a first landing (launch Phase 6, Q14). Its owner also gets the visibility switch, Delete and "Turn this into a meme"; anyone may react with the reaction row; a visitor sees the image, "Make your own" (to this fact's Overhype page, through sign-up when signed out) and the share options; someone else's private one says only that it is private.
 * @subsystem studio
 *
 * Who can see what is the server's (`GET /api/overhypes/:slug`, the meme
 * visibility rule): this page shows what it is given.
 */
import { useNoIndex } from "@/lib/useNoIndex";
import { CreatorName } from "@/components/creators/CreatorName";
import { MadeWithAiLabel } from "@/components/ai-picture/MadeWithAiLabel";
import { useState } from "react";
import { Link, useLocation, useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Lock, Share2, Trash2, Wand2 } from "lucide-react";
import { Layout } from "@/components/layout/Layout";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { Button } from "@/components/ui/Button";
import { MemeShareModal } from "@/components/share/MemeShareModal";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { VisibilityToggle } from "@/components/meme-builder/parts/VisibilityToggle";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useToast } from "@/hooks/use-toast";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";
import { loginHrefFrom } from "@/lib/safe-return-to";
import { makeYourOwnHref } from "@/lib/loop-journey";
import { MakeYourOwnButton } from "@/components/loop/MakeYourOwnButton";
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

export default function OverhypePage() {
  const [, params] = useRoute("/o/:slug");
  const slug = params?.slug ?? "";
  const { user } = useAuth();
  const query = useQuery({ queryKey: pictureKeys.overhype(slug), queryFn: () => fetchOverhype(slug), enabled: !!slug, retry: 1 });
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
    return (
      <Layout>
        <div className="mx-auto mt-20 max-w-xl p-8 text-center" data-testid="overhype-not-found">
          <AlertCircle className="mx-auto mb-4 h-12 w-12 text-destructive" />
          <h1 className="font-display text-3xl uppercase">{query.isError ? "This Overhype didn't load" : "Overhype not found"}</h1>
          {query.isError && <button type="button" className="mt-4 underline" onClick={() => void query.refetch()}>Try again</button>}
        </div>
      </Layout>
    );
  }
  return <OverhypeView overhype={query.data} signedIn={!!user} />;
}

function OverhypeView({ overhype: o, signedIn }: { overhype: OverhypeView; signedIn: boolean }) {
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [shareOpen, setShareOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const setPublic = async (next: boolean) => {
    setBusy(true);
    try {
      await setOverhypeVisibility(o.slug, next);
      toast(next ? { title: "Your Overhype is public" } : { title: "Your Overhype is private", description: CACHED_COPY_NOTICE });
      void queryClient.invalidateQueries({ queryKey: pictureKeys.overhype(o.slug) });
    } catch (err) {
      toast({ title: (err as Error).message, variant: "destructive" });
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
      toast({ title: (err as Error).message, variant: "destructive" });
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

  return (
    <Layout>
      <div className="mx-auto grid max-w-5xl gap-8 px-4 py-10 md:grid-cols-[3fr_2fr]" data-testid="overhype-page">
        <div className="flex min-w-0 items-start justify-center">
          {/* The label's frame is the picture's own box, not the grid row, which the owner's column can make taller (#1472). */}
          <div className="relative min-w-0">
            <img src={o.imageUrl} alt={o.factText} className="block max-h-[75vh] w-auto max-w-full rounded-lg object-contain shadow-lg" data-testid="overhype-image" />
            {/* The picture carries "Made with AI" drawn in; the label only for an older one without it (#1398). */}
            {!o.marked && <MadeWithAiLabel className="absolute bottom-2 left-2" />}
          </div>
        </div>
        <div className="space-y-5">
          <p className="font-display text-2xl leading-snug" data-testid="overhype-fact">
            {/* The one renderer every fact screen uses, the name in the brand orange (#1384). */}
            {o.factReading
              ? <HighlightedFactText template={o.factReading.template} name={o.factReading.name} pronouns={o.factReading.pronouns} />
              : o.factText}
          </p>
          {o.ownerName && !o.isOwner && <p className="text-sm text-muted-foreground">Overhyped by <CreatorName name={o.ownerName} handle={o.ownerHandle} className="text-foreground" testId="overhype-creator" /></p>}

          <ReactionRow targetType="overhype" targetId={o.id} initialCounts={o.reactionCounts} initialViewerReaction={o.viewerReaction} size="md" />

          {/* The loop's one button (launch Phase 6, increment 3; Q5): anyone
              but its owner goes to this fact's Overhype page to make their
              own, through sign-up with that page as the return-to when signed
              out (Q3: 3). */}
          {!o.isOwner && (
            <PausedWhenReadOnly className="w-full">
              <MakeYourOwnButton href={makeYourOwnHref("overhype", o.factId, signedIn)} />
            </PausedWhenReadOnly>
          )}

          <Button variant={o.isOwner ? "primary" : "outline"} size="lg" className="w-full gap-2" onClick={() => setShareOpen(true)} data-testid="overhype-share">
            <Share2 className="h-4 w-4" /> Share
          </Button>

          {o.isOwner && (
            <div className="space-y-4" data-testid="overhype-owner">
              {/* What its maker can do now (plan PLAN_OVERHYPE_GUIDANCE.md): every visit, no first-run state. */}
              <section className="space-y-1 rounded-md border border-white/10 bg-white/5 p-4 text-sm" aria-labelledby="overhype-what-now" data-testid="overhype-what-now">
                <h2 id="overhype-what-now" className="font-display text-lg uppercase tracking-wide">What now?</h2>
                <ul className="list-disc space-y-1 pl-5">
                  <li data-testid="overhype-what-now-share">
                    {o.isPublic
                      ? "Share it: anyone with the link can see it."
                      : "It's private, so its link opens for you alone. Make it public below to share it."}
                  </li>
                  <li>Turn it into a meme to add your own caption.</li>
                  <li>Change who can see it, or delete it, below.</li>
                  <li>It's kept in <Link href="/library" className="underline">Library → My Overhypes</Link>.</li>
                </ul>
              </section>
              <PausedWhenReadOnly className="w-full">
                <Button variant="outline" size="lg" className="w-full gap-2" onClick={turnIntoMeme} data-testid="overhype-turn-into-meme">
                  <Wand2 className="h-4 w-4" /> Turn this into a meme
                </Button>
              </PausedWhenReadOnly>
              <PausedWhenReadOnly className="w-full">
                <VisibilityToggle
                  isPublic={o.isPublic}
                  onChange={(next) => { if (!busy) void setPublic(next); }}
                  canSetPrivate={o.canMakePrivate === true}
                  onRequestUpgrade={() => setUpgradeOpen(true)}
                  copy={OVERHYPE_VISIBILITY_COPY}
                  stored
                />
              </PausedWhenReadOnly>
              <PausedWhenReadOnly className="w-full">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => { if (window.confirm("Delete this Overhype?")) void remove(); }}
                  className="flex items-center gap-2 text-sm text-destructive underline disabled:opacity-50"
                  data-testid="overhype-delete"
                >
                  <Trash2 className="h-4 w-4" /> Delete
                </button>
              </PausedWhenReadOnly>
            </div>
          )}

          <p className="text-sm"><Link href={`/facts/${o.factId}`} className="underline">See the fact</Link></p>
        </div>
      </div>
      <MemeShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        slug={o.slug}
        kind="overhype"
        fallbackPermalink={`${typeof window !== "undefined" ? window.location.origin : ""}/o/${o.slug}`}
      />
      <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="private-meme" />
    </Layout>
  );
}
