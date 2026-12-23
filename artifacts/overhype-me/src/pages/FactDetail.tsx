import { useState, useEffect, useRef, Suspense } from "react";
import { MissingItem, missingOf } from "@/components/MissingItem";
import { VoiceLine } from "@/components/VoiceLine";
import { scrollBehavior } from "@/lib/motion";
import { CreatorName } from "@/components/creators/CreatorName";
import { useRoute, Link, useLocation, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useGetFact, useListRelatedFacts, getGetFactQueryKey, getListRelatedFactsQueryKey } from "@workspace/api-client-react";
import type { ReactionCounts, ViewerReactions } from "@workspace/api-client-react";
import { FactCard } from "@/components/facts/FactCard";
import { CommunityGalleryEmpty, communityEmptyState } from "@/components/facts/GalleryEmpty";
import { FactComments } from "@/components/facts/FactComments";
import { HeroFactCard } from "@/components/facts/hero/HeroFactCard";
import { useHeroPictures } from "@/components/facts/hero/heroPictures";
import { useAuth } from "@workspace/replit-auth-web";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { AdSlot } from "@/components/AdSlot";

import { Flame, Lock } from "lucide-react";
import { UpgradeOfferButton } from "@/components/upgrade/UpgradeOfferButton";
import { ImageCard } from "@/components/ui/ImageCard";
import { OwnerItemTile } from "@/components/library/OwnerItemTile";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { cn } from "@/components/ui/Button";
import { useAskBefore, useIdentityGate, useRenderIdentity } from "@/hooks/use-identity-gate";
import { FREE_SIGN_UP_LINE } from "@/lib/makeSignup";
import { signupHrefFrom } from "@/lib/safe-return-to";

import { lazyWithRetry } from "@/lib/lazy-retry";
import { AdminMediaInfo, getFileNameFromUrl, getMimeTypeFromUrl } from "@/components/ui/AdminMediaInfo";
import { roleToIdentity } from "@/components/meme-builder/integration/studioAdapter";
import { overhypePagePath } from "@/components/ai-picture/pictureApi";
import { ShareModal } from "@/components/ShareModal";
import { ReportControl } from "@/components/reports/ReportControl";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { throwFailure } from "@/lib/failure-copy";

const AiPictureFlow = lazyWithRetry(() =>
  import("@/components/ai-picture/AiPictureFlow").then(m => ({ default: m.AiPictureFlow })),
);
const MemeBuilderWizard = lazyWithRetry(() =>
  import("@/components/meme-builder/wizard").then(m => ({ default: m.MemeBuilderWizard })),
);

type MemeItem = {
  id: number;
  factId: number;
  templateId: string;
  imageUrl: string;
  permalinkSlug: string;
  isPublic: boolean;
  createdById: string | null;
  createdAt: string;
  aspectRatio?: "landscape" | "square" | "portrait";
  originalWidth: number | null;
  originalHeight: number | null;
  uploadFileSizeBytes: number | null;
  reactionCounts: ReactionCounts;
  reactionTotal: number;
  viewerReactions: ViewerReactions;
  /** The viewer owns it: the reaction row shows counts only (Phase 17, increment 3). */
  viewerOwns: boolean;
  /** Built on an Overhype: its tile says "Made with AI" (Phase 17, increment 4). */
  madeWithAi?: boolean;
};

type MemeSort = "top" | "new";

async function fetchMemes(factId: number, visibility: "community" | "my-public" | "my-private", sort: MemeSort): Promise<{ memes: MemeItem[] }> {
  const res = await fetch(`/api/facts/${factId}/memes?visibility=${visibility}&sort=${sort}`, { credentials: "include" });
  if (!res.ok) throw new Error("Failed to fetch memes");
  return res.json() as Promise<{ memes: MemeItem[] }>;
}

export default function FactDetail() {
  const [, params] = useRoute("/facts/:id/:sub?");
  // An address that is not a whole number is malformed, never fetched (Phase 17, increment 2).
  const addressOk = /^[1-9]\d{0,15}$/.test(params?.id ?? "");
  const factId = addressOk ? parseInt(params!.id!, 10) : 0;
  const isMemeRoute = params?.sub === "meme";
  // The Overhype page (plan PLAN_PHASE7_OVERHYPES.md §6): /facts/:id/overhype,
  // optionally ?gag=<id> to start on a gag. The old /picture address redirects.
  const isPictureRoute = params?.sub === "overhype";
  const isOldPictureRoute = params?.sub === "picture";
  const search = new URLSearchParams(useSearch());
  const pictureGag = Number(search.get("gag")) || null;
  // ?attempt=<id>: follow that Overhype of this fact from the start (a Library tile's progress page).
  const pictureAttempt = Number(search.get("attempt")) || null;
  // Fact of the Day's two buttons (launch Phase 12, increment 2): "Make it
  // about someone" opens the Overhype page on Someone Else, and "Send this to a
  // friend" opens this page's share dialog (?share=1).
  const pictureWho = search.get("who") === "someone" ? "someone" : "me";
  const shareOnArrival = search.get("share") === "1";
  const [location, setLocation] = useLocation();
  const { isAuthenticated, isLoading: authLoading, user, role, entitlements } = useAuth();
  // Told, not derived: whether this member may make a meme private (the Mine tab's hint and its offer).
  const canSetPrivate = entitlements?.["meme_private_visibility"]?.allowed === true;

  const { data: fact, isLoading: factLoading, error: factError, refetch: refetchFact } = useGetFact(factId, {
    // A load that failed is retried; an answer saying why the fact is missing is final.
    query: { queryKey: getGetFactQueryKey(factId), enabled: !!factId, retry: (count, err) => count < 2 && missingOf(err).kind === "load_failed" }
  });
  const heroPictures = useHeroPictures(factId ? [factId] : []);
  // Asking to make a meme or an Overhype while signed out goes straight to
  // Create account, which says why and returns here (Issue #1731, version 3).
  const searchString = useSearch();
  useEffect(() => {
    if (authLoading || isAuthenticated) return;
    if (!(isMemeRoute || isPictureRoute || isOldPictureRoute)) return;
    // A fact with nothing to draw yet keeps its own answer on the Overhype page
    // (it offers a meme instead, Q26: 1), so that waits for the fact.
    if (!isMemeRoute && (factLoading || fact?.canOverhype === false)) return;
    setLocation(signupHrefFrom(`${location}${searchString ? `?${searchString}` : ""}`), { replace: true });
  }, [authLoading, isAuthenticated, isMemeRoute, isPictureRoute, isOldPictureRoute, location, searchString, setLocation, factLoading, fact?.canOverhype]);

  // In the address, as the Library's tabs are, so coming back opens the tab they were on.
  const galleryTab: "community" | "mine" = isAuthenticated && new URLSearchParams(searchString).get("gallery") === "mine" ? "mine" : "community";
  const setGalleryTab = (tab: "community" | "mine") => {
    const params = new URLSearchParams(window.location.search);
    if (tab === "mine") params.set("gallery", "mine"); else params.delete("gallery");
    const query = params.toString();
    setLocation(`${window.location.pathname}${query ? `?${query}` : ""}`, { replace: true });
  };
  const [memeSort, setMemeSort] = useState<MemeSort>("top");
  const [belowFoldMounted, setBelowFoldMounted] = useState(false);
  const queryClient = useQueryClient();

  const belowFoldSentinelRef = useRef<HTMLDivElement>(null);

  // A builder copies the identity once at mount, so a builder reached by its
  // route waits until the identity sheet has a complete identity (#719). The
  // fact itself waits too (identity-flow Phase 4): a visitor without a name
  // sees the identity sheet over the loading surface, never a fact read as
  // "__", and the page renders once the identity is ready.
  const { builderReady, builderSeed, contentReady } = useIdentityGate();

  useEffect(() => {
    if (belowFoldMounted) return;
    const sentinel = belowFoldSentinelRef.current;
    if (!sentinel) return;

    if (typeof IntersectionObserver !== "undefined") {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries[0].isIntersecting) {
            setBelowFoldMounted(true);
            observer.disconnect();
          }
        },
        { rootMargin: "200px" }
      );
      observer.observe(sentinel);

      const ric = typeof requestIdleCallback !== "undefined" ? requestIdleCallback : null;
      let ricId: number;
      const fallback = () => {
        setBelowFoldMounted(true);
        observer.disconnect();
      };
      if (ric) {
        ricId = ric(fallback, { timeout: 5000 });
      } else {
        ricId = setTimeout(fallback, 5000) as unknown as number;
      }

      return () => {
        observer.disconnect();
        if (ric) cancelIdleCallback(ricId);
        else clearTimeout(ricId as unknown as ReturnType<typeof setTimeout>);
      };
    } else {
      const ric = typeof requestIdleCallback !== "undefined" ? requestIdleCallback : null;
      let id: number;
      if (ric) {
        id = ric(() => setBelowFoldMounted(true));
      } else {
        id = setTimeout(() => setBelowFoldMounted(true), 0) as unknown as number;
      }
      return () => {
        if (ric) cancelIdleCallback(id);
        else clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
      };
    }
    // contentReady: the sentinel mounts only once the identity hold releases
    // (Phase 4), which may be after the fact has arrived.
  }, [fact, belowFoldMounted, contentReady]);

  const { data: relatedFactsData } = useListRelatedFacts(factId, { limit: 6 }, {
    query: { queryKey: getListRelatedFactsQueryKey(factId, { limit: 6 }), enabled: !!factId && belowFoldMounted }
  });

  const communityQuery = useQuery({
    queryKey: ["listFactMemes", factId, "community", memeSort],
    queryFn: () => fetchMemes(factId, "community", memeSort),
    enabled: !!factId && belowFoldMounted,
  });

  const myPublicQuery = useQuery({
    queryKey: ["listFactMemes", factId, "my-public", memeSort],
    queryFn: () => fetchMemes(factId, "my-public", memeSort),
    enabled: !!factId && isAuthenticated && belowFoldMounted,
  });

  const myPrivateQuery = useQuery({
    queryKey: ["listFactMemes", factId, "my-private", memeSort],
    queryFn: () => fetchMemes(factId, "my-private", memeSort),
    enabled: !!factId && isAuthenticated && belowFoldMounted,
  });

  const communityMemes = communityQuery.data?.memes ?? [];
  const myPublicMemes = myPublicQuery.data?.memes ?? [];
  const myPrivateMemes = myPrivateQuery.data?.memes ?? [];
  const galleryList = (q: { data?: { memes: MemeItem[] }; isError: boolean }) => ({ count: q.data?.memes.length, failed: q.isError });
  const communityEmpty = communityEmptyState(
    galleryList(communityQuery),
    // Until sign-in is known, whether the viewer has memes here isn't either.
    authLoading ? [{ count: undefined, failed: false }] : isAuthenticated ? [galleryList(myPublicQuery), galleryList(myPrivateQuery)] : [],
  );

  // What the fact renders with: the fallback in a tab that closed the sheet (#1557).
  const { name, pronouns } = useRenderIdentity();

  // Meme builder open state is derived from URL (/facts/:id/meme)
  // so that mobile browsers reloading the tab re-open the builder automatically.

  // In-page actions on this page ask for a missing identity first, then run
  // (identity-flow Phase 3); navigations need nothing, the next page asks.
  const askBefore = useAskBefore();
  const showMemeStudio = isMemeRoute && builderReady;
  const openMemeStudio = () => {
    setLocation(`/facts/${factId}/meme`);
  };
  const closeMemeStudio = () => {
    setLocation(`/facts/${factId}`);
    void queryClient.invalidateQueries({ queryKey: ["listFactMemes", factId] });
  };

  // "Send this to a friend" from the email: the share dialog opens once, on
  // arrival, after the identity gate (as the card's own Share button does),
  // and the flag leaves the address bar so a reload or Back does not reopen it.
  const [shareOpen, setShareOpen] = useState(false);
  const shareHandled = useRef(false);
  useEffect(() => {
    // Only a fact that loaded shares: a pending share would make a dead end ask for a name (round 1).
    if (!shareOnArrival || shareHandled.current || !contentReady || !factId || !fact) return;
    shareHandled.current = true;
    const params = new URLSearchParams(window.location.search);
    params.delete("share");
    const rest = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
    askBefore(() => setShareOpen(true));
  }, [shareOnArrival, contentReady, factId, fact, askBefore]);

  // Signed out, only a fact with nothing to draw yet stays here, to offer a meme instead; it needs no name (Issue #1731, version 3).
  const showPictureFlow = isPictureRoute && (builderReady || (!authLoading && !isAuthenticated && fact?.canOverhype === false));
  const closePictureFlow = () => setLocation(`/facts/${factId}`);
  useEffect(() => {
    if (isOldPictureRoute) setLocation(overhypePagePath(factId, { gagId: pictureGag ?? undefined }), { replace: true });
  }, [isOldPictureRoute, factId, pictureGag, setLocation]);

  async function handleDeleteMeme(slug: string) {
    const res = await fetch(`/api/memes/${slug}`, { method: "DELETE", credentials: "include" });
    // The toast words the failure from its code and status, never the server's text (Phase 17, increment 1).
    if (!res.ok) await throwFailure(res);
    await queryClient.invalidateQueries({ queryKey: ["listFactMemes", factId] });
    // The same meme is listed in your Library and now sits in Recently deleted.
    void queryClient.invalidateQueries({ queryKey: ["profile-my-memes"] });
    void queryClient.invalidateQueries({ queryKey: ["my-recently-deleted"] });
  }


  if (!addressOk) return <MissingItem item="fact" missing={{ kind: "bad_address" }} />;
  // A settled failure comes before the identity hold, so the missing-item screen mounts and holds the name ask
  // back (round 1); only a fact that loaded waits for the identity it renders with.
  if (!factLoading && factError) return <MissingItem item="fact" missing={missingOf(factError)} onRetry={() => void refetchFact()} />;
  if (factLoading || !contentReady) return <Layout><div className="flex h-[50vh] items-center justify-center"><div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div></Layout>;
  if (!fact) return <MissingItem item="fact" missing={{ kind: "not_found" }} />;

  return (
    <Layout>
      {showPictureFlow && (
        <Suspense fallback={null}>
          <AiPictureFlow
            factId={String(factId)}
            factText={fact.text}
            memberName={builderSeed.name || user?.displayName || ""}
            memberPronouns={builderSeed.pronouns || (user as { pronouns?: string } | undefined)?.pronouns || "they/them"}
            signedIn={roleToIdentity(role) !== "unregistered"}
            verified={(user as { eligibility?: string } | undefined)?.eligibility !== "unverified"}
            initialGagId={pictureGag}
            initialWho={pictureWho}
            initialAttemptId={pictureAttempt}
            canSetPrivate={canSetPrivate}
            canRemoveWatermark={entitlements?.["remove_watermark"]?.allowed === true}
            drawable={fact.canOverhype !== false}
            onMakeMeme={openMemeStudio}
            onBack={closePictureFlow}
            onFinished={(slug) => setLocation(`/o/${slug}`)}
          />
        </Suspense>
      )}
      {shareOpen && (
        <ShareModal
          open
          onClose={() => setShareOpen(false)}
          path={`/facts/${factId}`}
          factId={factId}
          factTemplate={fact.text}
        />
      )}
      {showMemeStudio && (
        <Suspense fallback={null}>
          <MemeBuilderWizard
              factId={String(factId)}
              factText={fact.text}
              viewerContext={{
                tier: roleToIdentity(role),
                entitlements,
                userId: user?.id,
                name: user?.displayName ?? undefined,
                pronouns: (user as { pronouns?: string } | undefined)?.pronouns ?? pronouns ?? undefined,
                hasLibraryImages: role !== "anonymous" && role !== "unregistered",
              }}
              entryFlow="fact-detail"
              initialName={builderSeed.name || undefined}
              initialPronouns={builderSeed.pronouns || undefined}
              onComplete={(result) => {
                if (result.kind === "saved" && result.permalinkUrl) {
                                void queryClient.invalidateQueries({ queryKey: ["listFactMemes", factId] });
                  setLocation(result.permalinkUrl);
                } else {
                  closeMemeStudio();
                }
              }}
              onCancel={closeMemeStudio}
            />
        </Suspense>
      )}
      <div className="max-w-4xl mx-auto px-4 py-12 md:py-20">

        {/* Main Fact Card (Issue #1731, version 4: the list's hero card, below); formerly the FactCard primitive used on the Facts
            page, with size="detail" for h1/larger padding/no Link wrap, and
            its G.O.A.T rank badge (Issue #1646, Q23: 1).
            Personalization edit + authorship byline live in the header chrome
            and PR description respectively, not on the card. */}
        <div className="mb-4">
          {/* The list's hero card, its picture the fact's hero Overhype (the
              member's own, else the gag's example), which opens full size in
              a new tab (Issue #1731, version 4, replacing "See it drawn"). */}
          <HeroFactCard
            fact={fact}
            showRank
            picture={heroPictures.get(fact.id)}
            pictureOpensFull
            onCommentClick={() => {
              setBelowFoldMounted(true);
              requestAnimationFrame(() => {
                requestAnimationFrame(() => {
                  document.getElementById("comments")?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
                });
              });
            }}
          />
          {/* Who submitted it, linked to their creator page (launch Phase 6, increment 5). */}
          <div className="mt-2 flex items-center gap-4">
            {fact.submittedBy && (
              <p className="text-sm text-muted-foreground" data-testid="fact-submitted-by">
                Submitted by <CreatorName name={fact.submittedBy} handle={fact.submittedByHandle} legendary={fact.submittedByLegendary === true} className="text-foreground font-semibold" testId="fact-submitter" />
              </p>
            )}
            {/* Anyone may report a fact (Issue #1634). */}
            <ReportControl kind="fact" targetKey={String(factId)} className="ml-auto" />
          </div>
        </div>

        {/* PRIMARY CTAs (plan PLAN_PHASE7_OVERHYPES.md §5, Q22: 1): "Overhype me",
            the big button, and "Make a meme" beside it, on every fact whatever
            the state of its visual gags (David, #1350, reversing the plan's
            "only when the fact can be Overhyped"). */}
        <div className="mb-4 flex flex-col gap-2 sm:flex-row">
            <PausedWhenReadOnly className="sm:flex-[2]">
            <Button
              variant="primary"
              size="lg"
              onClick={() => setLocation(overhypePagePath(factId))}
              className="w-full h-14 gap-3 shadow-[0_8px_20px_rgba(255,101,0,0.22)] tracking-widest"
              data-testid="fact-overhype-me"
            >
              <Flame className="w-5 h-5" />
              OVERHYPE ME
            </Button>
            </PausedWhenReadOnly>
          <PausedWhenReadOnly className="sm:flex-1">
          <Button
            variant="secondary"
            size="lg"
            onClick={() => openMemeStudio()}
            className="w-full h-14 gap-3 tracking-widest"
            data-testid="fact-make-meme"
          >
            MAKE A MEME
          </Button>
          </PausedWhenReadOnly>
        </div>
        {!authLoading && !isAuthenticated && (
          <p className="-mt-4 mb-8 text-center text-sm text-muted-foreground" data-testid="fact-sign-up-line">{FREE_SIGN_UP_LINE}</p>
        )}


        {/* Ad slot — hidden for premium users */}
        <AdSlot slot={import.meta.env.VITE_ADSENSE_SLOT_FACT_FOOTER ?? "1234567890"} format="horizontal" className="mb-8" />

        {/* Sentinel: IntersectionObserver watches this to trigger below-fold content */}
        <div ref={belowFoldSentinelRef} aria-hidden="true" />

        {belowFoldMounted && (<>

        {/* Gallery — the reason you came here */}
        <div className="mb-12">
          <div className="flex items-baseline justify-between mb-4">
            <h3 className="text-2xl font-display uppercase tracking-wide">Memes from this fact</h3>
            <span className="text-sm text-muted-foreground font-medium">
              {communityMemes.length + myPublicMemes.length + myPrivateMemes.length} total
            </span>
          </div>

          {/* COMMUNITY / MINE segmented tabs */}
          <div className="flex gap-1 bg-secondary border border-border/60 rounded-xl p-1 mb-4">
            <button
              onClick={() => askBefore(() => setGalleryTab("community"))}
              className={cn(
                "flex-1 h-9 rounded-[10px] font-display font-bold text-xs tracking-widest uppercase transition-all flex items-center justify-center gap-2",
                galleryTab === "community"
                  ? "bg-card text-foreground shadow-sm border border-border/40"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Community
              <span className={cn("text-[10px]", galleryTab === "community" ? "text-muted-foreground" : "opacity-50")}>
                {communityMemes.length}
              </span>
            </button>
            {isAuthenticated && (
              <button
                onClick={() => askBefore(() => setGalleryTab("mine"))}
                className={cn(
                  "flex-1 h-9 rounded-[10px] font-display font-bold text-xs tracking-widest uppercase transition-all flex items-center justify-center gap-2",
                  galleryTab === "mine"
                    ? "bg-card text-foreground shadow-sm border border-border/40"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                Mine
                <span className={cn("text-[10px]", galleryTab === "mine" ? "text-muted-foreground" : "opacity-50")}>
                  {myPublicMemes.length + myPrivateMemes.length}
                </span>
              </button>
            )}
          </div>

          {/* Top/Newest sort */}
          <div className="flex flex-wrap items-center gap-2 mb-6">
            <div className="ml-auto flex items-center gap-2 text-xs">
              <span className="text-muted-foreground font-display tracking-wider uppercase">Sort</span>
              <select
                value={memeSort}
                onChange={(e) => {
                  const next = e.target.value as MemeSort;
                  askBefore(() => setMemeSort(next));
                }}
                className="bg-secondary border border-border/80 rounded-full px-3 py-1.5 text-xs font-semibold text-foreground hover:border-primary/50 transition-colors focus:border-primary"
                aria-label="Sort memes"
              >
                <option value="top">Top</option>
                <option value="new">Newest</option>
              </select>
            </div>
          </div>

          {/* Meme image grid */}
          {(() => {
            const memes = galleryTab === "community"
              ? communityMemes
              : [...myPublicMemes, ...myPrivateMemes];

            return memes.length > 0 ? (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4 items-start mb-6" data-testid="fact-meme-grid">
                {memes.map(meme => {
                  const isMyMeme = galleryTab === "mine" || (!!user?.id && meme.createdById === user.id);
                  const admin = <AdminMediaInfo fileName={getFileNameFromUrl(meme.imageUrl)} fileSizeBytes={meme.uploadFileSizeBytes} mimeType={getMimeTypeFromUrl(meme.imageUrl)} width={meme.originalWidth} height={meme.originalHeight} />;
                  const reactions = (
                    <div className="w-full flex items-center px-1 py-1">
                      <ReactionRow
                        targetType="meme"
                        targetId={meme.id}
                        initialCounts={meme.reactionCounts}
                        initialViewerReactions={meme.viewerReactions}
                        ownContent={meme.viewerOwns}
                        stopPropagation
                      />
                    </div>
                  );
                  // Yours: the owner's tile (Share, the lock, the menu). Anyone else's: its page on a tap, and the full reaction row (Phase 17, increment 4).
                  return isMyMeme ? (
                    <OwnerItemTile
                      key={meme.id}
                      kind="meme"
                      slug={meme.permalinkSlug}
                      imageUrl={meme.imageUrl}
                      isPublic={meme.isPublic}
                      factId={meme.factId}
                      createdAt={meme.createdAt}
                      madeWithAi={meme.madeWithAi === true}
                      onDelete={() => handleDeleteMeme(meme.permalinkSlug)}
                      onChanged={() => void queryClient.invalidateQueries({ queryKey: ["listFactMemes", factId] })}
                      askBefore={askBefore}
                      footer={<>{reactions}{admin}</>}
                    />
                  ) : (
                    <ImageCard
                      key={meme.id}
                      src={meme.imageUrl}
                      alt="Meme"
                      href={`/m/${meme.permalinkSlug}`}
                      noun="meme"
                      madeWithAi={meme.madeWithAi === true}
                      footer={<>{reactions}{admin}</>}
                    />
                  );
                })}
              </div>
            ) : galleryTab === "mine" ? (
              <div className="mb-6 p-8 md:p-10 text-center bg-gradient-to-br from-primary/15 via-primary/5 to-transparent border-2 border-primary/40 rounded-2xl">
                <p className="text-lg md:text-xl font-bold text-foreground mb-6 max-w-md mx-auto">
                  <VoiceLine k="factNoMemeOfYours" />
                </p>
                <PausedWhenReadOnly>
                <Button
                  variant="primary"
                  size="lg"
                  onClick={() => openMemeStudio()}
                  className="gap-3 tracking-widest shadow-[0_8px_20px_rgba(255,101,0,0.22)]"
                >
                  <Flame className="w-5 h-5" />
                  MAKE A MEME OF THIS
                </Button>
                </PausedWhenReadOnly>
              </div>
            ) : (
              <CommunityGalleryEmpty state={communityEmpty} onRetry={() => void queryClient.invalidateQueries({ queryKey: ["listFactMemes", factId] })} />
            );
          })()}

          {/* Visibility hint — only shown in Mine tab when there's content, and only to a
              member who cannot yet make a meme private, with the offer's button (Phase 17,
              increment 5; F30). New memes are public by default (the site is for sharing);
              making one private is a Legendary perk (David, Q15, 2026-11-23; inventory F21). */}
          {galleryTab === "mine" && isAuthenticated && !canSetPrivate && (myPublicMemes.length + myPrivateMemes.length) > 0 && (
            <div className="flex flex-wrap gap-3 items-center p-4 bg-secondary rounded-2xl border border-border mt-2" data-testid="fact-private-meme-hint">
              <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <p className="flex-1 min-w-[12rem] text-xs text-muted-foreground leading-relaxed">
                Your memes are <strong className="text-foreground">public by default</strong>, so others can find them. Legendary members can make one private from its ⋮ menu.
              </p>
              <UpgradeOfferButton context="private-meme" testId="fact-private-meme-upgrade" />
            </div>
          )}
        </div>

        {/* PRIMARY CTA — repeated after the meme grid so deep-scroll visitors keep the affordance */}
        <div className="mb-12">
          <PausedWhenReadOnly>
          <Button
            variant="primary"
            size="lg"
            onClick={() => openMemeStudio()}
            className="w-full h-14 gap-3 shadow-[0_8px_20px_rgba(255,101,0,0.22)] tracking-widest"
          >
            <Flame className="w-5 h-5" />
            MAKE A MEME OF THIS
          </Button>
          </PausedWhenReadOnly>
        </div>

        {/* Comments — list first, composer at bottom (variant="detail") */}
        <FactComments fact={fact} variant="detail" />

        {/* Related facts — convert share-arrival traffic into session traffic */}
        {relatedFactsData?.facts && relatedFactsData.facts.length > 0 && (
          <div className="mt-16">
            <h3 className="text-2xl font-display uppercase tracking-wide border-b-2 border-border pb-2 mb-8">
              More facts you'll like
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {relatedFactsData.facts.map((rf, i) => (
                <FactCard key={rf.id} fact={rf} index={i} />
              ))}
            </div>
          </div>
        )}

        </>)}

      </div>
    </Layout>
  );
}
