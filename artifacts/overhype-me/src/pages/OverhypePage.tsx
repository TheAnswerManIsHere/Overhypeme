import { useEffect, useState } from "react";
import { ITEM_NOUN } from "@/lib/itemNoun";
import { MissingItem, missingOf } from "@/components/MissingItem";
import { pickVoiceLine } from "@/lib/voiceLines";
import { useNoIndex } from "@/lib/useNoIndex";
import { CreatorName } from "@/components/creators/CreatorName";
import { useLocation, useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useGetFact, getGetFactQueryKey } from "@workspace/api-client-react";
import { useAuth } from "@workspace/replit-auth-web";
import { useToast } from "@/hooks/use-toast";
import { CACHED_COPY_NOTICE } from "@/lib/cachedCopyNotice";
import { Layout } from "@/components/layout/Layout";
import { ArrowLeft, Lock } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Link } from "wouter";
import {
  AdminMediaInfoForUrl,
  getFileNameFromUrl,
  getMimeTypeFromUrl,
} from "@/components/ui/AdminMediaInfo";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { makeYourOwnHref } from "@/lib/loop-journey";
import { makingHref } from "@/lib/makingAddress";
import { useSignedIn } from "@/hooks/use-make";
import { ItemPageFrame } from "@/components/itemPage/ItemPageFrame";
import { ItemActionsPanel } from "@/components/itemPage/ItemActionsPanel";
import { FreeTasteRow } from "@/components/itemPage/FreeTasteRow";
import { itemActions, makeYourOwnKind, overhypeKind, type ItemViewer } from "@/components/itemPage/itemActions";
import { useDownloadPicture } from "@/hooks/use-download-picture";
import { pictureName } from "@/lib/download";
import { fetchOverhype, type OverhypeResult } from "@/lib/fetchOverhype";
import { takeJustSaved } from "@/lib/justSaved";
import { relistItem } from "@/lib/relistItem";
import { formatShortDate } from "@/lib/formatDate";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { OverhypeShareModal } from "@/components/share/OverhypeShareModal";
import { ReportControl } from "@/components/reports/ReportControl";
import { useAskBefore } from "@/hooks/use-identity-gate";
import { failureCopy, failureFromResponse, throwFailure } from "@/lib/failure-copy";
import { MaxedLabel } from "@/components/ai-picture/MaxedLabel";
import { PictureModal } from "@/components/ui/PictureModal";
import { OverhypeMaxItControl, overhypeMaxItBusy } from "@/components/ai-picture/OverhypeMaxIt";

export default function OverhypePage() {
  const [, params] = useRoute("/o/:slug");
  const { user, can } = useAuth();
  const signedIn = useSignedIn();
  const slug = params?.slug ?? "";

  const { data: overhypeResult, isLoading, error, refetch } = useQuery<OverhypeResult>({
    queryKey: ["overhype-page", slug],
    queryFn: () => fetchOverhype(slug),
    enabled: !!slug,
    retry: false,
    // While Max it is under way (the source being maxed, or the larger Overhype being prepared), the page reads it
    // again until it settles (async-ui-status.md).
    refetchInterval: (q) => (overhypeMaxItBusy(q.state.data?.overhype?.maxIt) ? 4000 : false),
  });

  const overhype = overhypeResult?.overhype ?? null;
  // An Overhype embedding a Someone Else AI Image: not for search engines (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7).
  useNoIndex(overhype?.noIndex);
  const isPrivate = overhypeResult?.private === true;
  const factId = overhype?.factId;
  const { data: fact } = useGetFact(factId ?? 0, {
    query: { queryKey: getGetFactQueryKey(factId ?? 0), enabled: !!factId },
  });

  const [, setLocation] = useLocation();
  const save = useDownloadPicture();
  // In-page actions ask for a missing identity first (identity-flow Phase 3);
  // sign-in and sign-up go straight there (P3-1).
  const askBefore = useAskBefore();
  const [shareOpen, setShareOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  // Straight from a save, the share window opens once, and only when this page's own read says it is its maker's and public.
  const [justSaved, setJustSaved] = useState<string | null>(null);
  useEffect(() => { if (takeJustSaved()) setJustSaved(slug); }, [slug]);
  const makerHere = !!user && !!overhype?.createdById && user.id === overhype.createdById;
  useEffect(() => {
    if (!overhype || !makerHere || justSaved !== slug) return;
    setJustSaved(null);
    if (overhype.isPublic) askBefore(() => setShareOpen(true));
  }, [overhype, makerHere, justSaved, slug, askBefore]);

  if (isLoading) {
    return (
      <Layout>
        <div className="flex h-[50vh] items-center justify-center">
          <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      </Layout>
    );
  }

  if (isPrivate) {
    return (
      <Layout>
        <div className="max-w-xl mx-auto mt-20 p-8 bg-card border border-border rounded-[20px] text-center" data-testid="overhype-private">
          <Lock className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
          <h2 className="text-3xl font-display uppercase mb-2">This Overhype Is Private</h2>
          <p className="text-muted-foreground mb-6">
            {user
              ? "Its creator has kept it to themselves."
              : "Its creator has kept it to themselves. If it's yours, sign in to see it."}
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            {!user && (
              <Link href={`/login?from=${encodeURIComponent(`/o/${slug}`)}`}>
                <Button className="gap-2" data-testid="overhype-private-sign-in">Sign in</Button>
              </Link>
            )}
            <Link href="/">
              <Button variant="outline" className="gap-2">
                <ArrowLeft className="w-4 h-4" /> Back to the facts
              </Button>
            </Link>
          </div>
        </div>
      </Layout>
    );
  }

  if (error || !overhype) return <MissingItem item="Overhype" missing={missingOf(error)} onRetry={() => void refetch()} />;

  // The one decision both item pages render (plan PLAN_ITEM_PAGES.md). Its
  // maker is the signed-in account that made it, never a role: an admin who
  // can open someone else's private Overhype is not its maker.
  const kind = overhypeKind(overhype.imageSource);
  const viewer: ItemViewer = makerHere ? "maker" : user ? "signed-in" : "signed-out";
  const actions = itemActions({ kind, viewer, isPublic: overhype.isPublic });

  // Both ways to make something from this Overhype wait for its fact, so a fact
  // that is gone never opens an empty builder (#851, plan C2). Make your own
  // goes to the Overhype builder on this fact, or, on an Overhype built on an AI Image,
  // to the fact's AI Image page (Q4: 1), through sign-up when signed out.
  const makeHref = fact ? makeYourOwnHref(makeYourOwnKind(kind), overhype.factId, signedIn) : null;
  const overhypeItHref = fact ? makingHref({ kind: "ai-image", factId: overhype.factId, signedIn, drawable: fact.canDrawAiImage !== false }) : null;

  // #875 R3: visibility and delete from the Overhype's own page. A refusal (a read-only
  // pause, the Legendary gate) is worded from its code, never the server's text;
  // a request that never completes says so too, and leaves nothing changed (C3).
  const ownerRequest = async (path: string, init: RequestInit): Promise<boolean> => {
    setOwnerBusy(true);
    try {
      const res = await fetch(path, { credentials: "include", ...init });
      if (!res.ok) {
        toast({ title: failureCopy(await failureFromResponse(res), { fallback: "That didn't work, and nothing was changed. Try again." }), variant: "destructive" });
        return false;
      }
      return true;
    } catch {
      toast({ title: "That didn't work. Check your connection and try again.", variant: "destructive" });
      return false;
    } finally {
      setOwnerBusy(false);
    }
  };
  const handleSetPublic = async (next: boolean) => {
    const ok = await ownerRequest(`/api/overhypes/${slug}/visibility`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublic: next }),
    });
    if (!ok) return;
    toast(next ? { title: pickVoiceLine("madePublic", { noun: ITEM_NOUN.overhype }) } : { title: "Your Overhype is private", description: CACHED_COPY_NOTICE });
    void relistItem(queryClient, "overhype", slug);
  };
  const handleDelete = async () => {
    const ok = await ownerRequest(`/api/overhypes/${slug}`, { method: "DELETE" });
    if (!ok) return;
    void queryClient.invalidateQueries({ queryKey: ["profile-my-overhypes"] });
    void queryClient.invalidateQueries({ queryKey: ["my-recently-deleted"] });
    if (factId) void queryClient.invalidateQueries({ queryKey: ["listFactOverhypes", factId] });
    toast({ title: "Overhype deleted", description: "You can restore it from Recently deleted in your Library." });
    setLocation("/library?tab=deleted");
  };

  const made = formatShortDate(overhype.createdAt);
  // The full-screen view and every download take the full representation: the larger file once published,
  // while the page itself keeps the Overhype's own (Intent 7; D9).
  const fullUrl = overhype.fullImageUrl ?? overhype.imageUrl;
  const download = () => save(fullUrl, pictureName("overhype", slug, overhype.maxed));
  // Max it sits with its maker's controls, and, greyed with the one offer, for everyone else too (D9).
  const maxItControl = <OverhypeMaxItControl slug={slug} maxIt={overhype.maxIt} viewerLegendary={can("max_it")} onDownloadCurrent={viewer === "maker" ? download : undefined} />;

  return (
    <Layout>
      <ItemPageFrame
        prefix="overhype"
        // The Overhype carries its fact in the picture, so the page does not repeat it
        // beside it (David, UAT T1, Q6: 1); the picture's description carries it instead.
        picture={{
          src: overhype.imageUrl,
          alt: overhype.factText || "Overhype",
          onOpen: () => setFullOpen(true),
          overlay: overhype.maxed ? <MaxedLabel className="absolute right-2 top-2" /> : undefined,
        }}
        belowPicture={
          <AdminMediaInfoForUrl
            url={overhype.imageUrl}
            fileName={getFileNameFromUrl(overhype.imageUrl)}
            fileSizeBytes={overhype.uploadFileSizeBytes}
            mimeType={getMimeTypeFromUrl(overhype.imageUrl)}
          />
        }
        byline={overhype.createdByName ? <>Made by <CreatorName name={overhype.createdByName} handle={overhype.createdByHandle} legendary={overhype.createdByLegendary === true} className="font-bold text-primary" testId="overhype-creator" /> · {made}</> : made}
        reactions={
          <ReactionRow
            targetType="overhype"
            targetId={overhype.id}
            initialCounts={overhype.reactionCounts}
            initialViewerReactions={overhype.viewerReactions}
            ownContent={overhype.viewerOwns}
            size="md"
          />
        }
        actions={
          <>
          <ItemActionsPanel
            prefix="overhype"
            actions={actions}
            makeHref={makeHref}
            // Its maker's share and download ask for a missing name first (identity-flow Phase 3).
            onShare={() => (viewer === "maker" ? askBefore(() => setShareOpen(true)) : setShareOpen(true))}
            onMakePublic={() => { void handleSetPublic(true); }}
            overhypeItHref={overhypeItHref}
            underButtons={makerHere && overhype.freeTaste ? <FreeTasteRow taste={overhype.freeTaste} /> : null}
            busy={ownerBusy}
            maker={{
              whatNow: [
                <span data-testid="overhype-what-now-share">
                  {overhype.isPublic
                    ? "Share it: anyone with the link can see it."
                    : "It's private, so its link opens for you alone. Make it public to share it."}
                </span>,
                ...(kind === "overhype-on-photo" ? ["Overhype it to see this fact drawn by AI."] : []),
                "Change who can see it, or delete it, below.",
                <>It's kept in <Link href="/library?tab=overhypes" className="underline">your Library</Link>.</>,
              ],
              onDownload: () => askBefore(download),
              isPublic: overhype.isPublic,
              canMakePrivate: can("overhype_private_visibility"),
              onSetPublic: (next) => { void handleSetPublic(next); },
              onRequestUpgrade: () => setUpgradeOpen(true),
              onDelete: () => handleDelete(),
              moreControls: maxItControl,
            }}
          />
          {viewer !== "maker" && <div className="mt-4">{maxItControl}</div>}
          </>
        }
        footer={
          <div className="flex items-center gap-4">
            {fact && <Link href={`/facts/${factId}`} className="underline">See the fact</Link>}
            {actions.report && <ReportControl kind="overhype" targetKey={slug} className="ml-auto" />}
          </div>
        }
      />

      <OverhypeShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        slug={slug}
        fallbackPermalink={`${typeof window !== "undefined" ? window.location.origin : ""}/o/${slug}`}
      />
      <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="private-overhype" />
      <PictureModal
        open={fullOpen}
        onOpenChange={setFullOpen}
        title={overhype.maxed ? "This Overhype, maxed" : "This Overhype"}
        description={overhype.factText || "An Overhype"}
        src={fullUrl}
        alt={overhype.factText || "Overhype"}
        testId="overhype-full-view"
      />
    </Layout>
  );
}
