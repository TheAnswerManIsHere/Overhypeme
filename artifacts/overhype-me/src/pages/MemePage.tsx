import { useState } from "react";
import { MissingItem, missingOf } from "@/components/MissingItem";
import { pickVoiceLine } from "@/lib/voiceLines";
import { useNoIndex } from "@/lib/useNoIndex";
import { CreatorName } from "@/components/creators/CreatorName";
import { useLocation, useRoute } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useGetFact, getGetFactQueryKey } from "@workspace/api-client-react";
import type { ReactionCounts, ViewerReactions } from "@workspace/api-client-react";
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
import { itemActions, makeYourOwnKind, memeKind, type ItemViewer } from "@/components/itemPage/itemActions";
import { downloadPicture, DOWNLOAD_FAILED } from "@/lib/download";
import { formatShortDate } from "@/lib/formatDate";
import { UnifiedUpgradeModal } from "@/components/upgrade/UnifiedUpgradeModal";
import { MemeShareModal } from "@/components/share/MemeShareModal";
import { ReportControl } from "@/components/reports/ReportControl";
import { useAskBefore } from "@/hooks/use-identity-gate";
import { failureCopy, failureFromResponse, throwFailure } from "@/lib/failure-copy";
import { MaxedLabel } from "@/components/ai-picture/MaxedLabel";
import { PictureModal } from "@/components/ui/PictureModal";
import { MemeMaxItControl, memeMaxItBusy, type MemeMaxIt } from "@/components/ai-picture/MemeMaxIt";

/** The meme's stored recipe: its own photo (`upload`, `identity`) or one of its maker's Overhypes (`ai_picture`). */
interface StoredImageSource {
  type?: "upload" | "identity" | "ai_picture";
}

interface MemeData {
  /** Embeds a Someone Else Overhype: not for search engines (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7). */
  noIndex?: boolean;
  id: number;
  factId: number;
  templateId: string;
  imageUrl: string;
  permalinkSlug: string;
  permalinkUrl: string;
  isPublic: boolean;
  factText: string;
  createdAt: string;
  createdById: string | null;
  createdByName: string | null;
  /** The creator page the name links to (launch Phase 6, increment 5). */
  createdByHandle?: string | null;
  /** The maker carries the Legendary mark beside their name (Phase 17, increment 5). */
  createdByLegendary?: boolean;
  originalWidth: number | null;
  originalHeight: number | null;
  uploadFileSizeBytes: number | null;
  reactionCounts: ReactionCounts;
  reactionTotal: number;
  viewerReactions: ViewerReactions;
  /** The viewer owns it: the reaction row shows counts only (Phase 17, increment 3). */
  viewerOwns: boolean;
  isNsfw: boolean;
  imageTransform: string | null;
  imageSource: StoredImageSource | null;
  /** "Max it" made this meme's larger file (PLAN_PHASE17_MEME_MAXIT.md D5): the "Maxed" label. */
  maxed?: boolean;
  /** What the full-screen view and a download open: the larger file once published, else the meme's own (D9). */
  fullImageUrl?: string;
  /** Max it on this meme, as the server's one rule reads it for this viewer (D8). */
  maxIt?: MemeMaxIt;
}

type MemeResult =
  | { meme: MemeData; private: false }
  // A live private meme this visitor may not see: the server says only that
  // it is private, so its link reads as real rather than broken (#591).
  | { meme: null; private: true };

export default function MemePage() {
  const [, params] = useRoute("/m/:slug");
  const { user, can } = useAuth();
  const signedIn = useSignedIn();
  const slug = params?.slug ?? "";

  const { data: memeResult, isLoading, error, refetch } = useQuery<MemeResult>({
    queryKey: ["meme-page", slug],
    queryFn: async () => {
      const res = await fetch(`/api/memes/${slug}`, { credentials: "include" });
      if (res.status === 403) return { meme: null, private: true as const };
      // Why it cannot be shown is read off the answer by MissingItem (Phase 17, increment 2).
      if (!res.ok) await throwFailure(res);
      const data = (await res.json()) as MemeData;
      return { meme: data, private: false as const };
    },
    enabled: !!slug,
    retry: false,
    // While Max it is under way (the source being maxed, or the larger meme being prepared), the page reads it
    // again until it settles (async-ui-status.md).
    refetchInterval: (q) => (memeMaxItBusy(q.state.data?.meme?.maxIt) ? 4000 : false),
  });

  const meme = memeResult?.meme ?? null;
  // A meme embedding a Someone Else Overhype: not for search engines (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7).
  useNoIndex(meme?.noIndex);
  const isPrivate = memeResult?.private === true;
  const factId = meme?.factId;
  const { data: fact } = useGetFact(factId ?? 0, {
    query: { queryKey: getGetFactQueryKey(factId ?? 0), enabled: !!factId },
  });

  const [, setLocation] = useLocation();
  // In-page actions ask for a missing identity first (identity-flow Phase 3);
  // sign-in and sign-up go straight there (P3-1).
  const askBefore = useAskBefore();
  const [shareOpen, setShareOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [fullOpen, setFullOpen] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();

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
        <div className="max-w-xl mx-auto mt-20 p-8 bg-card border border-border rounded-[20px] text-center" data-testid="meme-private">
          <Lock className="w-16 h-16 text-muted-foreground mx-auto mb-4" />
          <h2 className="text-3xl font-display uppercase mb-2">This Meme Is Private</h2>
          <p className="text-muted-foreground mb-6">
            {user
              ? "Its creator has kept it to themselves."
              : "Its creator has kept it to themselves. If it's yours, sign in to see it."}
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            {!user && (
              <Link href={`/login?from=${encodeURIComponent(`/m/${slug}`)}`}>
                <Button className="gap-2" data-testid="meme-private-sign-in">Sign in</Button>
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

  if (error || !meme) return <MissingItem item="meme" missing={missingOf(error)} onRetry={() => void refetch()} />;

  // The one decision both item pages render (plan PLAN_ITEM_PAGES.md). Its
  // maker is the signed-in account that made it, never a role: an admin who
  // can open someone else's private meme is not its maker.
  const kind = memeKind(meme.imageSource);
  const viewer: ItemViewer = user && meme.createdById && user.id === meme.createdById ? "maker" : user ? "signed-in" : "signed-out";
  const actions = itemActions({ kind, viewer, isPublic: meme.isPublic });

  // Both ways to make something from this meme wait for its fact, so a fact
  // that is gone never opens an empty builder (#851, plan C2). Make your own
  // goes to the meme builder on this fact, or, on a meme built on an Overhype,
  // to the fact's Overhype page (Q4: 1), through sign-up when signed out.
  const makeHref = fact ? makeYourOwnHref(makeYourOwnKind(kind), meme.factId, signedIn) : null;
  const overhypeItHref = fact ? makingHref({ kind: "overhype", factId: meme.factId, signedIn, drawable: fact.canOverhype !== false }) : null;

  // #875 R3: visibility and delete from the meme's own page. A refusal (a read-only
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
    const ok = await ownerRequest(`/api/memes/${slug}/visibility`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPublic: next }),
    });
    if (!ok) return;
    toast(next ? { title: pickVoiceLine("madePublic", { noun: "meme" }) } : { title: "Your meme is private", description: CACHED_COPY_NOTICE });
    void queryClient.invalidateQueries({ queryKey: ["meme-page", slug] });
    void queryClient.invalidateQueries({ queryKey: ["profile-my-memes"] });
    if (factId) void queryClient.invalidateQueries({ queryKey: ["listFactMemes", factId] });
  };
  const handleDelete = async () => {
    const ok = await ownerRequest(`/api/memes/${slug}`, { method: "DELETE" });
    if (!ok) return;
    void queryClient.invalidateQueries({ queryKey: ["profile-my-memes"] });
    void queryClient.invalidateQueries({ queryKey: ["my-recently-deleted"] });
    if (factId) void queryClient.invalidateQueries({ queryKey: ["listFactMemes", factId] });
    toast({ title: "Meme deleted", description: "You can restore it from Recently deleted in your Library." });
    setLocation("/library?tab=deleted");
  };

  const made = formatShortDate(meme.createdAt);
  // The full-screen view and every download take the full representation: the larger file once published,
  // while the page itself keeps the meme's own (Intent 7; D9).
  const fullUrl = meme.fullImageUrl ?? meme.imageUrl;
  const download = () => { void downloadPicture(fullUrl, meme.maxed ? `overhype-${slug}-maxed.jpg` : `overhype-${slug}.jpg`).then((ok) => { if (!ok) toast({ title: DOWNLOAD_FAILED, variant: "destructive" }); }); };
  // Max it sits with its maker's controls, and, greyed with the one offer, for everyone else too (D9).
  const maxItControl = <MemeMaxItControl slug={slug} maxIt={meme.maxIt} viewerLegendary={can("max_it")} onDownloadCurrent={viewer === "maker" ? download : undefined} />;

  return (
    <Layout>
      <ItemPageFrame
        prefix="meme"
        // The meme carries its fact in the picture, so the page does not repeat it
        // beside it (David, UAT T1, Q6: 1); the picture's description carries it instead.
        picture={{
          src: meme.imageUrl,
          alt: meme.factText || "Meme",
          onOpen: () => setFullOpen(true),
          overlay: meme.maxed ? <MaxedLabel className="absolute right-2 top-2" /> : undefined,
        }}
        belowPicture={
          <AdminMediaInfoForUrl
            url={meme.imageUrl}
            fileName={getFileNameFromUrl(meme.imageUrl)}
            fileSizeBytes={meme.uploadFileSizeBytes}
            mimeType={getMimeTypeFromUrl(meme.imageUrl)}
          />
        }
        byline={meme.createdByName ? <>Made by <CreatorName name={meme.createdByName} handle={meme.createdByHandle} legendary={meme.createdByLegendary === true} className="font-bold text-primary" testId="meme-creator" /> · {made}</> : made}
        reactions={
          <ReactionRow
            targetType="meme"
            targetId={meme.id}
            initialCounts={meme.reactionCounts}
            initialViewerReactions={meme.viewerReactions}
            ownContent={meme.viewerOwns}
            size="md"
          />
        }
        actions={
          <>
          <ItemActionsPanel
            prefix="meme"
            actions={actions}
            makeHref={makeHref}
            // Its maker's share and download ask for a missing name first (identity-flow Phase 3).
            onShare={() => (viewer === "maker" ? askBefore(() => setShareOpen(true)) : setShareOpen(true))}
            onMakePublic={() => { void handleSetPublic(true); }}
            overhypeItHref={overhypeItHref}
            busy={ownerBusy}
            maker={{
              whatNow: [
                <span data-testid="meme-what-now-share">
                  {meme.isPublic
                    ? "Share it: anyone with the link can see it."
                    : "It's private, so its link opens for you alone. Make it public to share it."}
                </span>,
                ...(kind === "meme-on-photo" ? ["Overhype it to see this fact drawn as an AI picture."] : []),
                "Change who can see it, or delete it, below.",
                <>It's kept in <Link href="/library?tab=memes" className="underline">Library → My Memes</Link>.</>,
              ],
              onDownload: () => askBefore(download),
              isPublic: meme.isPublic,
              canMakePrivate: can("meme_private_visibility"),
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
            {actions.report && <ReportControl kind="meme" targetKey={slug} className="ml-auto" />}
          </div>
        }
      />

      <MemeShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        slug={slug}
        fallbackPermalink={`${typeof window !== "undefined" ? window.location.origin : ""}/m/${slug}`}
      />
      <UnifiedUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} context="private-meme" />
      <PictureModal
        open={fullOpen}
        onOpenChange={setFullOpen}
        title={meme.maxed ? "This meme, maxed" : "This meme"}
        description={meme.factText || "A meme"}
        src={fullUrl}
        alt={meme.factText || "Meme"}
        testId="meme-full-view"
      />
    </Layout>
  );
}
