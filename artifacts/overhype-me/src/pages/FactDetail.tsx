import { appSetting } from "@/lib/appSettings";
import { useState, useEffect, useRef } from "react";
import MakingPage from "@/pages/MakingPage";
import { MissingItem, missingOf } from "@/components/MissingItem";
import { VoiceLine } from "@/components/VoiceLine";
import { scrollBehavior } from "@/lib/motion";
import { CreatorName } from "@/components/creators/CreatorName";
import { useRoute, useLocation, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useListRelatedFacts, getListRelatedFactsQueryKey } from "@workspace/api-client-react";
import type { ReactionCounts, ViewerReactions } from "@workspace/api-client-react";
import { FactCardList } from "@/components/facts/hero/FactCardList";
import { CommunityGalleryEmpty, communityEmptyState } from "@/components/facts/GalleryEmpty";
import { FactComments } from "@/components/facts/FactComments";
import { HeroFactCard } from "@/components/facts/hero/HeroFactCard";
import { MainButtons } from "@/components/layout/MainButtons";
import { useRoomForCard } from "@/components/itemPage/useRoomForCard";
import { PageMoreBelow } from "@/components/ui/MoreBelow";
import { useHeroPictures } from "@/components/facts/hero/heroPictures";
import { useAuth } from "@workspace/replit-auth-web";
import { useFactAddress } from "@/hooks/use-fact-address";
import { useMake } from "@/hooks/use-make";
import { useFactExpansion } from "@/contexts/fact-expansion-context";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { AdSlot } from "@/components/AdSlot";

import { Flame, Lock } from "lucide-react";
import { UpgradeOfferButton } from "@/components/upgrade/UpgradeOfferButton";
import { ImageCard } from "@/components/ui/ImageCard";
import { OwnerItemTile } from "@/components/library/OwnerItemTile";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { cn } from "@/components/ui/Button";
import { useAskBefore, useIdentityGate } from "@/hooks/use-identity-gate";
import { FREE_SIGN_UP_LINE } from "@/lib/makeSignup";

import { AdminMediaInfo, getFileNameFromUrl, getMimeTypeFromUrl } from "@/components/ui/AdminMediaInfo";
import { ShareModal } from "@/components/ShareModal";
import { ReportControl } from "@/components/reports/ReportControl";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { throwFailure } from "@/lib/failure-copy";

type OverhypeItem = {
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
  /** Built on an AI Image: its tile says "Made with AI" (Phase 17, increment 4). */
  madeWithAi?: boolean;
};

type OverhypeSort = "top" | "new";

async function fetchOverhypes(factId: number, visibility: "community" | "my-public" | "my-private", sort: OverhypeSort): Promise<{ overhypes: OverhypeItem[] }> {
  const res = await fetch(`/api/facts/${factId}/overhypes?visibility=${visibility}&sort=${sort}`, { credentials: "include" });
  if (!res.ok) throw new Error("Failed to fetch Overhypes");
  return res.json() as Promise<{ overhypes: OverhypeItem[] }>;
}

/** The addresses under a fact that make something: pages of their own, chosen before any of the fact page is mounted. */
const MAKING = new Set(["overhype", "ai-image", "picture"]);

/** Each fact opens afresh: going straight from one to another never carries a comment, a half-made picture or a photo across. */
export default function FactDetail() {
  const [, params] = useRoute("/facts/:id/:sub?");
  if (MAKING.has(params?.sub ?? "")) return <MakingPage key={`${params?.id}/${params?.sub}`} />;
  return <FactPage key={params?.id} />;
}

function FactPage() {
  const { addressOk, factId, fact, factLoading, factError, refetchFact } = useFactAddress();
  // "Send this to a friend", from Fact of the Day (launch Phase 12, increment 2), opens the share dialog (?share=1).
  const shareOnArrival = new URLSearchParams(useSearch()).get("share") === "1";
  const [, setLocation] = useLocation();
  const { isAuthenticated, isLoading: authLoading, user, entitlements } = useAuth();
  const comments = useFactExpansion();
  const card = useRoomForCard();
  // Told, not derived: whether this member may make an Overhype private (the Mine tab's hint and its offer).
  const canSetPrivate = entitlements?.["overhype_private_visibility"]?.allowed === true;

  const heroPictures = useHeroPictures(factId ? [factId] : []);
  // Its make buttons know whether it can be drawn, so they go straight to where they lead.
  const { make } = useMake(factId, fact ? fact.canDrawAiImage !== false : null);
  const searchString = useSearch();
  // In the address, as the Library's tabs are, so coming back opens the tab they were on.
  const galleryTab: "community" | "mine" = isAuthenticated && new URLSearchParams(searchString).get("gallery") === "mine" ? "mine" : "community";
  const setGalleryTab = (tab: "community" | "mine") => {
    const params = new URLSearchParams(window.location.search);
    if (tab === "mine") params.set("gallery", "mine"); else params.delete("gallery");
    const query = params.toString();
    setLocation(`${window.location.pathname}${query ? `?${query}` : ""}`, { replace: true });
  };
  const [overhypeSort, setOverhypeSort] = useState<OverhypeSort>("top");
  const [belowFoldMounted, setBelowFoldMounted] = useState(false);
  const queryClient = useQueryClient();

  const belowFoldSentinelRef = useRef<HTMLDivElement>(null);

  // The fact waits for the identity (identity-flow Phase 4): a visitor without a name
  // sees the identity sheet over the loading surface, never a fact read as "__",
  // and the page renders once the identity is ready.
  const { contentReady } = useIdentityGate();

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
    queryKey: ["listFactOverhypes", factId, "community", overhypeSort],
    queryFn: () => fetchOverhypes(factId, "community", overhypeSort),
    enabled: !!factId && belowFoldMounted,
  });

  const myPublicQuery = useQuery({
    queryKey: ["listFactOverhypes", factId, "my-public", overhypeSort],
    queryFn: () => fetchOverhypes(factId, "my-public", overhypeSort),
    enabled: !!factId && isAuthenticated && belowFoldMounted,
  });

  const myPrivateQuery = useQuery({
    queryKey: ["listFactOverhypes", factId, "my-private", overhypeSort],
    queryFn: () => fetchOverhypes(factId, "my-private", overhypeSort),
    enabled: !!factId && isAuthenticated && belowFoldMounted,
  });

  const communityOverhypes = communityQuery.data?.overhypes ?? [];
  const myPublicOverhypes = myPublicQuery.data?.overhypes ?? [];
  const myPrivateOverhypes = myPrivateQuery.data?.overhypes ?? [];
  const galleryList = (q: { data?: { overhypes: OverhypeItem[] }; isError: boolean }) => ({ count: q.data?.overhypes.length, failed: q.isError });
  const communityEmpty = communityEmptyState(
    galleryList(communityQuery),
    // Until sign-in is known, whether the viewer has Overhypes here isn't either.
    authLoading ? [{ count: undefined, failed: false }] : isAuthenticated ? [galleryList(myPublicQuery), galleryList(myPrivateQuery)] : [],
  );

  // In-page actions on this page ask for a missing identity first, then run
  // (identity-flow Phase 3); navigations need nothing, the next page asks.
  const askBefore = useAskBefore();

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

  async function handleDeleteOverhype(slug: string) {
    const res = await fetch(`/api/overhypes/${slug}`, { method: "DELETE", credentials: "include" });
    // The toast words the failure from its code and status, never the server's text (Phase 17, increment 1).
    if (!res.ok) await throwFailure(res);
    await queryClient.invalidateQueries({ queryKey: ["listFactOverhypes", factId] });
    // The same Overhype is listed in your Library and now sits in Recently deleted.
    void queryClient.invalidateQueries({ queryKey: ["profile-my-overhypes"] });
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
      {shareOpen && (
        <ShareModal
          open
          onClose={() => setShareOpen(false)}
          path={`/facts/${factId}`}
          factId={factId}
          factTemplate={fact.text}
        />
      )}
      <div className="max-w-4xl mx-auto px-4 py-12 md:py-20">

        {/* Main Fact Card (Issue #1731, version 4: the list's hero card, below), with
            its G.O.A.T rank badge (Issue #1646, Q23: 1).
            Personalization edit + authorship byline live in the header chrome
            and PR description respectively, not on the card. */}
        <div ref={card.place} className="mb-4">
          {/* The list's hero card, its picture the fact's hero AI Image (the
              member's own, else the gag's example), which opens full size in
              a new tab (Issue #1731, version 4, replacing "See it drawn"). */}
          <HeroFactCard
            fact={fact}
            showRank
            picture={heroPictures.get(fact.id)}
            pictureOpensFull
            room={card.room}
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

        {/* PRIMARY CTA (plan PLAN_PHASE7_OVERHYPES.md §5, Q22: 1): "Overhype me",
            alone (Q5: 1, plan PLAN_ONE_BUILDER.md), on every fact whatever the
            state of its visual gags (#1350). */}
        <MainButtons place="foot">
            <PausedWhenReadOnly className="flex-1">
            <Button
              variant="primary"
              size="lg"
              onClick={make}
              className="w-full h-14 gap-3 shadow-[0_8px_20px_rgba(255,101,0,0.22)] tracking-widest"
              data-testid="fact-overhype-me"
            >
              <Flame className="w-5 h-5" />
              OVERHYPE ME
            </Button>
            </PausedWhenReadOnly>
        </MainButtons>
        <PageMoreBelow />
        {!authLoading && !isAuthenticated && (
          <p className="mb-8 text-center text-sm text-muted-foreground" data-testid="fact-sign-up-line">{FREE_SIGN_UP_LINE}</p>
        )}


        {/* Ad slot — hidden for premium users */}
        <AdSlot slot={appSetting("VITE_ADSENSE_SLOT_FACT_FOOTER") ?? "1234567890"} format="horizontal" className="mb-8" />

        {/* Sentinel: IntersectionObserver watches this to trigger below-fold content */}
        <div ref={belowFoldSentinelRef} aria-hidden="true" />

        {belowFoldMounted && (<>

        {/* Gallery — the reason you came here */}
        <div className="mb-12">
          <div className="flex items-baseline justify-between mb-4">
            <h3 className="text-2xl font-display uppercase tracking-wide">Overhypes of this fact</h3>
            <span className="text-sm text-muted-foreground font-medium">
              {communityOverhypes.length + myPublicOverhypes.length + myPrivateOverhypes.length} total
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
                {communityOverhypes.length}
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
                  {myPublicOverhypes.length + myPrivateOverhypes.length}
                </span>
              </button>
            )}
          </div>

          {/* Top/Newest sort */}
          <div className="flex flex-wrap items-center gap-2 mb-6">
            <div className="ml-auto flex items-center gap-2 text-xs">
              <span className="text-muted-foreground font-display tracking-wider uppercase">Sort</span>
              <select
                value={overhypeSort}
                onChange={(e) => {
                  const next = e.target.value as OverhypeSort;
                  askBefore(() => setOverhypeSort(next));
                }}
                className="bg-secondary border border-border/80 rounded-full px-3 py-1.5 text-xs font-semibold text-foreground hover:border-primary/50 transition-colors focus:border-primary"
                aria-label="Sort Overhypes"
              >
                <option value="top">Top</option>
                <option value="new">Newest</option>
              </select>
            </div>
          </div>

          {/* Overhype image grid */}
          {(() => {
            const overhypes = galleryTab === "community"
              ? communityOverhypes
              : [...myPublicOverhypes, ...myPrivateOverhypes];

            return overhypes.length > 0 ? (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4 items-start mb-6" data-testid="fact-overhype-grid">
                {overhypes.map(overhype => {
                  const isMyOverhype = galleryTab === "mine" || (!!user?.id && overhype.createdById === user.id);
                  const admin = <AdminMediaInfo fileName={getFileNameFromUrl(overhype.imageUrl)} fileSizeBytes={overhype.uploadFileSizeBytes} mimeType={getMimeTypeFromUrl(overhype.imageUrl)} width={overhype.originalWidth} height={overhype.originalHeight} />;
                  const reactions = (
                    <div className="w-full flex items-center px-1 py-1">
                      <ReactionRow
                        targetType="overhype"
                        targetId={overhype.id}
                        initialCounts={overhype.reactionCounts}
                        initialViewerReactions={overhype.viewerReactions}
                        ownContent={overhype.viewerOwns}
                        stopPropagation
                      />
                    </div>
                  );
                  // Yours: the owner's tile (Share, the lock, the menu). Anyone else's: its page on a tap, and the full reaction row (Phase 17, increment 4).
                  return isMyOverhype ? (
                    <OwnerItemTile
                      key={overhype.id}
                      kind="overhype"
                      noun="Overhype"
                      slug={overhype.permalinkSlug}
                      imageUrl={overhype.imageUrl}
                      isPublic={overhype.isPublic}
                      factId={overhype.factId}
                      createdAt={overhype.createdAt}
                      madeWithAi={overhype.madeWithAi === true}
                      onDelete={() => handleDeleteOverhype(overhype.permalinkSlug)}
                      askBefore={askBefore}
                      footer={<>{reactions}{admin}</>}
                    />
                  ) : (
                    <ImageCard
                      key={overhype.id}
                      src={overhype.imageUrl}
                      alt="Overhype"
                      href={`/o/${overhype.permalinkSlug}`}
                      noun="Overhype"
                      madeWithAi={overhype.madeWithAi === true}
                      footer={<>{reactions}{admin}</>}
                    />
                  );
                })}
              </div>
            ) : galleryTab === "mine" ? (
              <div className="mb-6 p-8 md:p-10 text-center bg-gradient-to-br from-primary/15 via-primary/5 to-transparent border-2 border-primary/40 rounded-2xl">
                <p className="text-lg md:text-xl font-bold text-foreground mb-6 max-w-md mx-auto">
                  <VoiceLine k="factNoOverhypeOfYours" />
                </p>
                <PausedWhenReadOnly>
                <Button
                  variant="primary"
                  size="lg"
                  onClick={make}
                  className="gap-3 tracking-widest shadow-[0_8px_20px_rgba(255,101,0,0.22)]"
                >
                  <Flame className="w-5 h-5" />
                  MAKE AN OVERHYPE OF THIS
                </Button>
                </PausedWhenReadOnly>
              </div>
            ) : (
              <CommunityGalleryEmpty state={communityEmpty} onRetry={() => void queryClient.invalidateQueries({ queryKey: ["listFactOverhypes", factId] })} />
            );
          })()}

          {/* Visibility hint — only shown in Mine tab when there's content, and only to a
              member who cannot yet make an Overhype private, with the offer's button (Phase 17,
              increment 5; F30). New Overhypes are public by default (the site is for sharing);
              making one private is a Legendary perk (David, Q15, 2026-11-23; inventory F21). */}
          {galleryTab === "mine" && isAuthenticated && !canSetPrivate && (myPublicOverhypes.length + myPrivateOverhypes.length) > 0 && (
            <div className="flex flex-wrap gap-3 items-center p-4 bg-secondary rounded-2xl border border-border mt-2" data-testid="fact-private-overhype-hint">
              <Lock className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <p className="flex-1 min-w-[12rem] text-xs text-muted-foreground leading-relaxed">
                Your Overhypes are <strong className="text-foreground">public by default</strong>, so others can find them. Legendary members can make one private from its ⋮ menu.
              </p>
              <UpgradeOfferButton context="private-overhype" testId="fact-private-overhype-upgrade" />
            </div>
          )}
        </div>

        {/* Comments — list first, composer at bottom (variant="detail") */}
        <FactComments fact={fact} variant="detail" draft={comments.getDraft(factId)} onDraftChange={(t) => comments.setDraft(factId, t)} />

        {/* Related facts — convert share-arrival traffic into session traffic */}
        {relatedFactsData?.facts && relatedFactsData.facts.length > 0 && (
          <div className="mt-16">
            <h3 className="text-2xl font-display uppercase tracking-wide border-b-2 border-border pb-2 mb-8">
              More facts you'll like
            </h3>
            <FactCardList facts={relatedFactsData.facts} sign={false} />
          </div>
        )}

        </>)}

      </div>
    </Layout>
  );
}
