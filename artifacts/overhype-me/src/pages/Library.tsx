import { isInFlight, type MemberPictureState } from "@/components/ai-picture/pictureApi";
import type { FactOff } from "@/components/ai-picture/pictureApi";
import { formatShortDate } from "@/lib/formatDate";
import { creatorKeys, fetchMyHandle } from "@/components/creators/creatorApi";
import { creatorHref } from "@/components/creators/CreatorName";
import { HiddenForReviewCard } from "@/components/library/HiddenForReviewCard";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@workspace/replit-auth-web";
import { useGetMyProfile, getGetMyProfileQueryKey } from "@workspace/api-client-react";
import type { ReactionCounts, ViewerReactions } from "@workspace/api-client-react";
import { Layout } from "@/components/layout/Layout";
import { FactCard } from "@/components/facts/FactCard";
import { Button } from "@/components/ui/Button";
import { ImageCard } from "@/components/ui/ImageCard";
import { AdminMediaInfo, AdminMediaInfoForUrl, getFileNameFromUrl, getMimeTypeFromUrl } from "@/components/ui/AdminMediaInfo";
import { AccessGate } from "@/components/AccessGate";
import { VoiceLine } from "@/components/VoiceLine";
import { pickVoiceLine } from "@/lib/voiceLines";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { SubmissionsPanel, submissionTotal, useSubmissionCounts } from "@/components/library/SubmissionsPanel";
import { Link, useLocation, useSearch } from "wouter";
import { useToast } from "@/hooks/use-toast";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle, ChevronLeft, ChevronRight, Clock,
  FileText, ImageIcon, Images, Plus, RotateCcw, Sparkles, ThumbsUp, Trash2,
} from "lucide-react";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { MemberPicturesSection } from "@/components/library/MemberPicturesSection";
import { OwnerItemTile } from "@/components/library/OwnerItemTile";
import { AddPhotoTile } from "@/components/library/AddPhotoTile";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { ListFilter, ListFilterEmpty } from "@/components/ui/ListFilter";
import { matchesAllWords } from "@workspace/api-zod";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { useFirstPageOnFilterChange } from "@/hooks/use-fact-pages";
import { LIKED_LIST_KEY } from "@/components/library/likedKey";
import { DELETE_REFUSALS, failureCopy, throwFailure } from "@/lib/failure-copy";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

type LibraryTab = "overhypes" | "memes" | "photos" | "liked" | "submitted" | "history" | "deleted";

const LIBRARY_TABS: readonly LibraryTab[] = ["overhypes", "memes", "photos", "liked", "submitted", "history", "deleted"];

/** The tab `/library` opens on, with no `?tab=`: the first in the row. */
const DEFAULT_TAB: LibraryTab = "overhypes";

/** Earlier names of a tab, so an old link still opens it ("My Images" is now My Photos). */
const TAB_ALIASES: Record<string, LibraryTab> = { images: "photos" };

/** The open tab is in the address (`?tab=`), so a link, a reload or Back returns to it. */
function tabFrom(search: string): LibraryTab {
  const raw = new URLSearchParams(search).get("tab") ?? "";
  const tab = TAB_ALIASES[raw] ?? raw;
  return (LIBRARY_TABS as readonly string[]).includes(tab) ? (tab as LibraryTab) : DEFAULT_TAB;
}

/** The tabs whose items carry words, each with the shared filter (plan PLAN_SEARCH_AND_FILTER.md §2); Submissions has its own. */
const FILTERED_TABS: Partial<Record<LibraryTab, string>> = {
  overhypes: "your Overhypes",
  memes: "your memes",
  liked: "your liked facts",
  history: "your searches",
  deleted: "recently deleted",
};

/** A list URL with the filter added, when one is in force. */
function withFilter(url: string, q: string): string {
  return q ? `${url}${url.includes("?") ? "&" : "?"}q=${encodeURIComponent(q)}` : url;
}

interface UploadItem {
  objectPath: string;
  width: number;
  height: number;
  isLowRes: boolean;
  fileSizeBytes: number;
  createdAt: string;
  /** Your current profile photo, which can't be deleted (#875, R5). */
  isProfile?: boolean;
  /** Hidden while a report is reviewed (Q8: 1). */
  restricted?: boolean;
}


interface AiImageItem {
  id: number;
  factId: number;
  storagePath: string;
  imageType: string;
  createdAt: string;
  /** An Overhype's own page slug; null for other image types. */
  permalinkSlug?: string | null;
  /** Hidden while a report is reviewed (Q8: 1). */
  restricted?: boolean;
  /** An Overhype's: who can see it, and its counts, shown as its owner's (Phase 17, increment 4). */
  isPublic?: boolean;
  reactionCounts?: ReactionCounts;
  reactionTotal?: number;
  /** Why an Overhype's fact is off the site (Phase 17 plan 1, Amendment 1): then it is its owner's alone. */
  factOff?: FactOff | null;
  /** "Max it" made a larger version (Phase 17 plan 3, M7). */
  maxed?: boolean;
}

type DeletedItem =
  | { kind: "photo"; key: string; objectPath: string; deletedAt: string; purgeAfter: string }
  | { kind: "generated"; key: string; id: number; storagePath: string; deletedAt: string; purgeAfter: string }
  | { kind: "meme"; key: string; slug: string; deletedAt: string; purgeAfter: string; madeWithAi?: boolean; imageUrl?: string };

interface RecentlyDeleted {
  items: DeletedItem[];
  truncated: boolean;
  restoreWindowDays: number;
}

/**
 * One cursor-paged list of the account's content (plan S18): each page
 * carries the next page's cursor, and `loadMore` fetches it.
 */
function usePagedList<T>(key: string, url: string, pick: (page: Record<string, unknown>) => T[], enabled: boolean) {
  // The URL carries the filter, so a changed filter is a new list, and one
  // visited before starts again from its first page (PR #1577's rule).
  const queryKey = [key, url];
  useFirstPageOnFilterChange(queryKey);
  const query = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam }) => {
      const sep = url.includes("?") ? "&" : "?";
      const res = await fetch(pageParam ? `${url}${sep}cursor=${encodeURIComponent(pageParam)}` : url, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load");
      return res.json() as Promise<Record<string, unknown> & { nextCursor?: string | null }>;
    },
    initialPageParam: "" as string,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    // While a changed filter loads, the rows shown stay (one key per list).
    placeholderData: (prev) => prev,
    enabled,
    staleTime: 30_000,
  });
  const items = query.data ? query.data.pages.flatMap(pick) : undefined;
  return {
    items,
    isLoading: query.isLoading,
    // A failed later page keeps what was loaded; only a list with nothing loaded fails.
    isError: query.isError && !query.data,
    moreFailed: query.isFetchNextPageError,
    /** With a filter, how many items match, as the first page says; null without one. */
    matches: (query.data?.pages[0]?.matches as number | null | undefined) ?? null,
    /** The first page as the server sent it, for a list-wide field beside its items. */
    first: query.data?.pages[0],
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => { void query.fetchNextPage(); },
  };
}

/** A liked fact, as the fact list draws it. */
type LikedFact = React.ComponentProps<typeof FactCard>["fact"];

interface MyMemeItem {
  id: number;
  factId: number;
  templateId: string;
  imageUrl: string;
  permalinkSlug: string;
  isPublic: boolean;
  createdAt: string;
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
  /** Hidden while a report is reviewed (Q8: 1). */
  restricted?: boolean;
  /** "Max it" made its larger file (PLAN_PHASE17_MEME_MAXIT.md): the "Maxed" label. */
  maxed?: boolean;
}

export default function Library() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const myHandle = useQuery({ queryKey: creatorKeys.myHandle, queryFn: fetchMyHandle, enabled: isAuthenticated, retry: false });
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();

  const { data: profile, isLoading } = useGetMyProfile({
    query: { queryKey: getGetMyProfileQueryKey(), enabled: isAuthenticated, retry: false },
  });

  const search = useSearch();
  const activeTab = tabFrom(search);
  // A tab change is a history entry, and starts the new tab's view afresh.
  const setActiveTab = (tab: LibraryTab) => {
    if (tab !== activeTab) setLocation(tab === DEFAULT_TAB ? "/library" : `/library?tab=${tab}`);
  };
  // The filter narrows the open tab in place, from the address; a tab change starts without it.
  const [addressFilter, setFilter] = useUrlFilter();
  const filter = FILTERED_TABS[activeTab] ? addressFilter : "";
  const submissionCounts = useSubmissionCounts("", isAuthenticated);
  const submissionCount = submissionTotal(submissionCounts.data);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [tabScroll, setTabScroll] = useState({ left: false, right: false });

  const updateTabScroll = () => {
    const el = tabsRef.current;
    if (!el) return;
    setTabScroll({
      left: el.scrollLeft > 4,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4,
    });
  };

  useEffect(() => {
    let raf2: number;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(updateTabScroll);
    });
    const timer = setTimeout(updateTabScroll, 200);
    const el = tabsRef.current;
    if (!el) return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); clearTimeout(timer); };
    const ro = new ResizeObserver(updateTabScroll);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      clearTimeout(timer);
      ro.disconnect();
    };
  }, []);

  const uploads = usePagedList<UploadItem>(
    "my-uploads", `${BASE_URL}api/users/me/uploads`,
    (page) => page.uploads as UploadItem[], isAuthenticated && activeTab === "photos",
  );
  // The member's own Overhypes (launch Phase 7), and the ones still drawing.
  const memberPictures = usePagedList<AiImageItem>(
    "my-member-pictures", withFilter(`${BASE_URL}api/users/me/ai-images?imageType=member_picture`, filter),
    (page) => page.images as AiImageItem[], isAuthenticated && activeTab === "overhypes",
  );
  // While this membership month's redo is still to use, when that month began (Phase 17 plan 2, C7).
  const redoSince = (memberPictures.first?.redoSince as string | null | undefined) ?? null;
  const { data: drawingData } = useQuery<{ pictures: MemberPictureState[] }>({
    queryKey: ["my-member-pictures-drawing"],
    queryFn: async () => {
      const res = await fetch(`${BASE_URL}api/member-pictures`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load your Overhypes");
      return res.json();
    },
    enabled: isAuthenticated && activeTab === "overhypes",
    // While any picture draws, follow it; a finished one lands in the list below.
    refetchInterval: (q) => (q.state.data?.pictures.some(isInFlight) ? 3000 : false),
  });
  const pictures = drawingData?.pictures ?? [];
  const drawing = pictures.filter(isInFlight);
  const recentlyFailed = pictures.filter((p) => p.status === "failed" && Date.now() - Date.parse(p.createdAt) < 24 * 60 * 60_000);
  // When a picture that was drawing finishes, refresh the list of your pictures.
  const wasDrawing = useRef<Set<number>>(new Set());
  useEffect(() => {
    const now = new Set(drawing.map((p) => p.attemptId));
    const finished = [...wasDrawing.current].some((id) => !now.has(id));
    wasDrawing.current = now;
    if (finished) void queryClient.invalidateQueries({ queryKey: ["my-member-pictures"] });
  }, [drawingData, queryClient]);
  const aiImages = usePagedList<AiImageItem>(
    "my-ai-images", `${BASE_URL}api/users/me/ai-images?imageType=reference`,
    (page) => page.images as AiImageItem[], isAuthenticated && activeTab === "photos",
  );
  const myMemes = usePagedList<MyMemeItem>(
    "profile-my-memes", withFilter(`${BASE_URL}api/users/me/memes`, filter),
    (page) => page.memes as MyMemeItem[], isAuthenticated && activeTab === "memes",
  );
  // Liked facts: their own paged, ordered read (plan PLAN_SEARCH_AND_FILTER.md §2).
  const liked = usePagedList<LikedFact>(
    LIKED_LIST_KEY, withFilter(`${BASE_URL}api/users/me/liked`, filter),
    (page) => page.facts as LikedFact[], isAuthenticated && activeTab === "liked",
  );

  // Read on every visit: its count labels the tab, and its window is what the
  // delete confirmations promise.
  const { data: deletedData, isLoading: isDeletedLoading } = useQuery<RecentlyDeleted>({
    queryKey: ["my-recently-deleted"],
    queryFn: async () => {
      const res = await fetch(`${BASE_URL}api/users/me/recently-deleted`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load Recently deleted");
      return res.json() as Promise<RecentlyDeleted>;
    },
    enabled: isAuthenticated,
    staleTime: 30_000,
  });
  // The server's window; until it has answered, the default it ships with.
  const windowDays = deletedData?.restoreWindowDays ?? 30;
  // Filtered, the list is read again with the filter, before the list's cap;
  // the tab's count stays the whole list's.
  const deletedFilter = activeTab === "deleted" ? filter : "";
  const { data: filteredDeleted, isLoading: isFilteredDeletedLoading } = useQuery<RecentlyDeleted>({
    queryKey: ["my-recently-deleted", deletedFilter],
    queryFn: async () => {
      const res = await fetch(withFilter(`${BASE_URL}api/users/me/recently-deleted`, deletedFilter), { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load Recently deleted");
      return res.json() as Promise<RecentlyDeleted>;
    },
    enabled: isAuthenticated && deletedFilter !== "",
    staleTime: 30_000,
  });

  /** Runs a delete or restore, then refreshes the lists it changed. */
  async function change(url: string, method: "DELETE" | "POST", lists: string[], body?: unknown) {
    const res = await fetch(url, {
      method,
      credentials: "include",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    // The toast words the failure by code and status, never the server's text (Phase 17, increment 1).
    if (!res.ok) await throwFailure(res);
    await Promise.all([...lists, "my-recently-deleted"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
  }

  const deleteMeme = (slug: string) =>
    change(`${BASE_URL}api/memes/${encodeURIComponent(slug)}`, "DELETE", ["profile-my-memes"]);
  const deleteUpload = (objectPath: string) =>
    change(`${BASE_URL}api/users/me/uploads?path=${encodeURIComponent(objectPath)}`, "DELETE", ["my-uploads"]);
  const deleteAiImage = (id: number) =>
    change(`${BASE_URL}api/users/me/ai-images/${id}`, "DELETE", ["my-ai-images", "my-member-pictures"]);

  /** "Delete now": ends the item's restore window; the purger removes it within the hour. */
  const purgeNow = (item: DeletedItem) =>
    change(`${BASE_URL}api/users/me/recently-deleted/purge`, "POST", [], { kind: item.kind, key: item.key });

  function restore(item: DeletedItem) {
    switch (item.kind) {
      case "photo":
        return change(`${BASE_URL}api/users/me/uploads/restore`, "POST", ["my-uploads"], { path: item.objectPath });
      case "generated":
        return change(`${BASE_URL}api/users/me/ai-images/${item.id}/restore`, "POST", ["my-ai-images", "my-member-pictures"]);
      case "meme":
        return change(`${BASE_URL}api/memes/${encodeURIComponent(item.slug)}/restore`, "POST", ["profile-my-memes"]);
    }
  }

  // History is whole (the twenty most recent searches), so it is filtered here, by the same rule.
  const history = (profile?.searchHistory ?? []).filter((q) => matchesAllWords(filter, [q]));
  const filterMatches = !filter ? null : ({
    overhypes: memberPictures.matches,
    memes: myMemes.matches,
    liked: liked.matches,
    history: history.length,
    deleted: filteredDeleted ? filteredDeleted.items.length : null,
  } as Partial<Record<LibraryTab, number | null>>)[activeTab] ?? null;

  if (authLoading || (isAuthenticated && isLoading)) {
    return (
      <Layout>
        <div className="max-w-5xl mx-auto px-4 py-12">
          <p className="text-muted-foreground"><BusyLabel>Loading…</BusyLabel></p>
        </div>
      </Layout>
    );
  }

  if (!isAuthenticated) {
    return (
      <Layout>
        <AccessGate
          variant="page"
          reason="login"
          description={<VoiceLine k="wallLibrary" />}
        />
      </Layout>
    );
  }

  if (!profile) return null;

  return (
    <Layout>
      <div className="max-w-6xl mx-auto px-4 py-6 md:py-10">
        <div className="mb-6 md:mb-8 flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display font-bold text-3xl md:text-5xl uppercase tracking-tight leading-none">
              Your <span className="text-primary">Library</span>
            </h1>
            <p className="text-sm md:text-base text-muted-foreground mt-2">
              Everything you've made, liked, and saved.
            </p>
            {/* Their public creator page (launch Phase 6, increment 5): what anyone sees of what they made public. */}
            {myHandle.data?.handle && (
              <Link href={creatorHref(myHandle.data.handle)} className="mt-1 inline-block text-sm underline text-muted-foreground hover:text-foreground" data-testid="library-public-page">
                See your public page (@{myHandle.data.handle})
              </Link>
            )}
          </div>
          {/* Persistent submit entry point — Submit a Fact is no longer in
              chrome, so the Library page (the natural home for "stuff I've
              made") owns it. Stays visible across all tabs. */}
          <PausedWhenReadOnly className="shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLocation("/submit")}
            className="gap-2 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" /> SUBMIT A FACT
          </Button>
          </PausedWhenReadOnly>
        </div>

        <div className="relative mb-8">
          {tabScroll.left && (
            <div className="pointer-events-none absolute left-0 top-0 bottom-0 w-16 z-10 flex items-center justify-start"
              style={{ background: "linear-gradient(to right, hsl(var(--background)) 30%, transparent)" }}>
              <ChevronLeft className="w-6 h-6 text-foreground/60 ml-1 flex-shrink-0" />
            </div>
          )}
          {tabScroll.right && (
            <div className="pointer-events-none absolute right-0 top-0 bottom-0 w-16 z-10 flex items-center justify-end"
              style={{ background: "linear-gradient(to left, hsl(var(--background)) 30%, transparent)" }}>
              <ChevronRight className="w-6 h-6 text-foreground/60 mr-1 flex-shrink-0" />
            </div>
          )}
          <div
            ref={tabsRef}
            onScroll={updateTabScroll}
            className="flex overflow-x-auto gap-2 border-b-2 border-border no-scrollbar"
          >
            <TabButton active={activeTab === "overhypes"} onClick={() => setActiveTab("overhypes")}
              icon={<Sparkles className="w-5 h-5" />} label="My Overhypes" />
            <TabButton active={activeTab === "memes"} onClick={() => setActiveTab("memes")}
              icon={<ImageIcon className="w-5 h-5" />} label="My Memes" />
            <TabButton active={activeTab === "photos"} onClick={() => setActiveTab("photos")}
              icon={<Images className="w-5 h-5" />} label="My Photos" />
            <TabButton active={activeTab === "liked"} onClick={() => setActiveTab("liked")}
              icon={<ThumbsUp className="w-5 h-5" />} label={`Liked Facts (${profile.likedFacts.length})`} />
            <TabButton active={activeTab === "submitted"} onClick={() => setActiveTab("submitted")}
              icon={<FileText className="w-5 h-5" />}
              label={submissionCount === null ? "Submissions" : `Submissions (${submissionCount})`} />
            <TabButton active={activeTab === "history"} onClick={() => setActiveTab("history")}
              icon={<Clock className="w-5 h-5" />} label="Search History" />
            <TabButton active={activeTab === "deleted"} onClick={() => setActiveTab("deleted")}
              icon={<Trash2 className="w-5 h-5" />}
              label={deletedData && deletedData.items.length > 0 ? `Recently Deleted (${deletedData.items.length}${deletedData.truncated ? "+" : ""})` : "Recently Deleted"} />
          </div>
        </div>

        <div className="min-h-[400px]">
          {FILTERED_TABS[activeTab] && (
            <ListFilter
              value={filter}
              onChange={setFilter}
              listName={FILTERED_TABS[activeTab]!}
              matches={filterMatches}
              className="mb-6 max-w-xl"
            />
          )}

          {activeTab === "liked" && (
            liked.isError ? (
              <LoadFailed what="your liked facts" />
            ) : liked.isLoading ? (
              <p className="text-muted-foreground py-12 text-center"><BusyLabel>Loading…</BusyLabel></p>
            ) : liked.items && liked.items.length > 0 ? (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {liked.items.map(fact => <FactCard key={fact.id} fact={fact} />)}
                </div>
                <LoadMore list={liked} />
              </>
            ) : filter ? (
              <ListFilterEmpty q={filter} onClear={() => setFilter("")} />
            ) : (
              <p className="text-center text-muted-foreground py-12"><VoiceLine k="libraryNoLiked" /></p>
            )
          )}

          {activeTab === "submitted" && <SubmissionsPanel />}

          {activeTab === "history" && (
            <div className="bg-card border-2 border-border rounded-sm p-6 max-w-2xl">
              <h3 className="font-display text-xl uppercase mb-6 text-foreground border-b border-border pb-4">Recent Queries</h3>
              <div className="space-y-2">
                {history.map((query, i) => (
                  <Link key={i} href={`/search?q=${encodeURIComponent(query)}`} className="block px-4 py-3 bg-secondary hover:bg-primary/20 hover:text-primary transition-colors font-medium rounded-sm border border-transparent hover:border-primary/30">
                    "{query}"
                  </Link>
                ))}
                {history.length === 0 && (filter
                  ? <ListFilterEmpty q={filter} onClear={() => setFilter("")} />
                  : <p className="text-muted-foreground"><VoiceLine k="libraryNoHistory" /></p>)}
              </div>
            </div>
          )}

          {activeTab === "overhypes" && (
            <MemberPicturesSection drawing={filter ? [] : drawing} recentlyFailed={filter ? [] : recentlyFailed} list={memberPictures} empty={filter ? <ListFilterEmpty q={filter} onClear={() => setFilter("")} /> :
              <div className="text-center py-16 bg-card border-2 border-dashed border-border rounded-sm" data-testid="my-overhypes-empty">
                <Sparkles className="w-16 h-16 text-muted-foreground/40 mx-auto mb-4" />
                <p className="text-muted-foreground text-lg font-medium mb-2"><VoiceLine k="libraryNoOverhypes" /></p>
                <p className="text-muted-foreground text-sm mb-6">Open a fact and choose Overhype Me to draw yourself, or a friend, into it.</p>
                <Link href="/"><Button variant="outline">BROWSE FACTS</Button></Link>
              </div>
            }>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                {(memberPictures.items ?? []).map((img) => {
                  if (img.restricted) {
                    return <HiddenForReviewCard key={img.id} kind="overhype" onDelete={() => deleteAiImage(img.id)} />;
                  }
                  const imgUrl = `${BASE_URL}api/memes/ai-user/image?storagePath=${encodeURIComponent(img.storagePath)}`;
                  const admin = <AdminMediaInfoForUrl url={imgUrl} fileName={getFileNameFromUrl(img.storagePath)} mimeType={getMimeTypeFromUrl(img.storagePath)} />;
                  // An Overhype with no page of its own (made before pages) keeps the picture and its delete.
                  if (!img.permalinkSlug) {
                    return (
                      <ImageCard key={img.id} src={imgUrl} alt="Your Overhype" isAuthProtected noun="Overhype" modalTitle="Your Overhype"
                        onDelete={() => deleteAiImage(img.id)} deleteKind="overhype" footer={admin} />
                    );
                  }
                  return (
                    <OwnerItemTile
                      key={img.id}
                      kind="overhype"
                      slug={img.permalinkSlug}
                      imageUrl={imgUrl}
                      isAuthProtected
                      isPublic={img.isPublic ?? true}
                      factId={img.factId}
                      factOff={img.factOff ?? null}
                      createdAt={img.createdAt}
                      madeWithAi
                      aiLabel={false}
                      redoable={!!redoSince && new Date(img.createdAt) >= new Date(redoSince)}
                      maxed={img.maxed === true}
                      onDelete={() => deleteAiImage(img.id)}
                      onChanged={() => void queryClient.invalidateQueries({ queryKey: ["my-member-pictures"] })}
                      footer={<><OwnCounts targetType="overhype" targetId={img.id} counts={img.reactionCounts} total={img.reactionTotal} />{admin}</>}
                    />
                  );
                })}
              </div>
              <LoadMore list={memberPictures} />
            </MemberPicturesSection>
          )}

          {activeTab === "photos" && (
            <div>
              <p className="text-sm text-muted-foreground mb-2">Photos you've uploaded for your memes and Overhypes. Tap one to see it large.</p>
              <p className="text-sm text-muted-foreground mb-6" data-testid="library-photos-private">
                Only you can see these, except the one marked Profile: that's your profile picture, which anyone can see. It can't be deleted; choose another on your Profile first.
              </p>
              {uploads.isError ? (
                <div className="text-center py-12 bg-card border-2 border-destructive/30 rounded-sm">
                  <AlertTriangle className="w-10 h-10 text-destructive/60 mx-auto mb-3" />
                  <p className="text-muted-foreground font-medium">Could not load your photos. Please try again later.</p>
                </div>
              ) : uploads.isLoading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="aspect-square bg-card border-2 border-border rounded-sm animate-pulse" />
                  ))}
                </div>
              ) : uploads.items && uploads.items.length > 0 ? (
                <>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                  <AddPhotoTile />
                  {uploads.items.map((upload) => {
                    if (upload.restricted) {
                      return (
                        <HiddenForReviewCard key={upload.objectPath} kind="photo"
                          onDelete={upload.isProfile ? undefined : () => deleteUpload(upload.objectPath)} />
                      );
                    }
                    const imgUrl = `${BASE_URL}api/storage${upload.objectPath}`;
                    // A photo is never shared and its storage address never handed out (Phase 17, increment 4): its menu is Delete alone.
                    return (
                      <ImageCard
                        key={upload.objectPath}
                        src={imgUrl}
                        alt="Your photo"
                        isAuthProtected
                        noun="photo"
                        modalTitle="Your photo"
                        onDelete={upload.isProfile ? undefined : () => deleteUpload(upload.objectPath)}
                        deleteKind="photo"
                        badges={upload.isProfile || upload.isLowRes ? (
                          <>
                            {upload.isProfile && (
                              <span data-testid="library-profile-badge" className="bg-primary text-primary-foreground text-[10px] font-bold px-1.5 py-0.5 rounded-sm">
                                PROFILE
                              </span>
                            )}
                            {upload.isLowRes && (
                              <span className="bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-sm" title="This photo is small, so a meme made with it may look soft.">
                                LOW RES<span className="sr-only">: this photo is small, so a meme made with it may look soft.</span>
                              </span>
                            )}
                          </>
                        ) : undefined}
                        footer={<AdminMediaInfo fileName={getFileNameFromUrl(upload.objectPath)} fileSizeBytes={upload.fileSizeBytes} mimeType={getMimeTypeFromUrl(upload.objectPath)} width={upload.width} height={upload.height} />}
                      />
                    );
                  })}
                </div>
                <LoadMore list={uploads} />
                </>
              ) : (
                <div className="text-center py-16 bg-card border-2 border-dashed border-border rounded-sm">
                  <Images className="w-16 h-16 text-muted-foreground/40 mx-auto mb-4" />
                  <p className="text-muted-foreground text-lg font-medium mb-2"><VoiceLine k="libraryNoPhotos" /></p>
                  <p className="text-muted-foreground text-sm mb-6">Add one here, or upload one while making a meme or an Overhype. It's kept here, ready to use again.</p>
                  <div className="mx-auto w-40"><AddPhotoTile /></div>
                </div>
              )}

              {(aiImages.isLoading || (aiImages.items && aiImages.items.length > 0)) && (
                <div className="mt-10">
                  <h3 className="text-lg font-display uppercase tracking-wider text-foreground mb-1">AI Reference Backgrounds</h3>
                  <p className="text-sm text-muted-foreground mb-6">Backgrounds generated from your reference photos before AI styling was retired. They stay here for you to view.</p>
                  {aiImages.isLoading ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                      {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className="aspect-square bg-card border-2 border-border rounded-sm animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                      {aiImages.items!.map((img) => {
                        if (img.restricted) {
                          return <HiddenForReviewCard key={img.id} kind="background" onDelete={() => deleteAiImage(img.id)} />;
                        }
                        const imgUrl = `${BASE_URL}api/memes/ai-user/image?storagePath=${encodeURIComponent(img.storagePath)}`;
                        return (
                          <ImageCard
                            key={img.id}
                            src={imgUrl}
                            alt="AI reference background"
                            isAuthProtected
                            noun="background"
                            modalTitle="AI reference background"
                            madeWithAi
                            onDelete={() => deleteAiImage(img.id)}
                            deleteKind="background"
                            footer={<AdminMediaInfoForUrl url={imgUrl} fileName={getFileNameFromUrl(img.storagePath)} mimeType={getMimeTypeFromUrl(img.storagePath)} />}
                          />
                        );
                      })}
                    </div>
                    <LoadMore list={aiImages} />
                    </>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === "memes" && (
            <div>
              <p className="text-sm text-muted-foreground mb-6">Memes you've created.</p>
              {myMemes.isLoading ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="aspect-square bg-card border-2 border-border rounded-sm animate-pulse" />
                  ))}
                </div>
              ) : myMemes.items && myMemes.items.length > 0 ? (
                <>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                  {myMemes.items.map(meme => {
                    if (meme.restricted) {
                      return <HiddenForReviewCard key={meme.id} kind="meme" onDelete={() => deleteMeme(meme.permalinkSlug)} />;
                    }
                    // Dates and the fact sit behind the menu's Details (Q39).
                    return (
                      <OwnerItemTile
                        key={meme.id}
                        kind="meme"
                        slug={meme.permalinkSlug}
                        imageUrl={meme.imageUrl}
                        isPublic={meme.isPublic}
                        factId={meme.factId}
                        createdAt={meme.createdAt}
                        madeWithAi={meme.madeWithAi === true}
                        maxed={meme.maxed === true}
                        onDelete={() => deleteMeme(meme.permalinkSlug)}
                        onChanged={() => void queryClient.invalidateQueries({ queryKey: ["profile-my-memes"] })}
                        footer={<>
                          <OwnCounts targetType="meme" targetId={meme.id} counts={meme.reactionCounts} total={meme.reactionTotal} />
                          <AdminMediaInfo fileName={getFileNameFromUrl(meme.imageUrl)} fileSizeBytes={meme.uploadFileSizeBytes} mimeType={getMimeTypeFromUrl(meme.imageUrl)} width={meme.originalWidth} height={meme.originalHeight} />
                        </>}
                      />
                    );
                  })}
                </div>
                <LoadMore list={myMemes} />
                </>
              ) : myMemes.isError ? (
                <LoadFailed what="your memes" />
              ) : filter ? (
                <ListFilterEmpty q={filter} onClear={() => setFilter("")} />
              ) : (
                <div className="text-center py-16 bg-card border-2 border-dashed border-border rounded-sm">
                  <ImageIcon className="w-16 h-16 text-muted-foreground/40 mx-auto mb-4" />
                  <p className="text-muted-foreground text-lg font-medium mb-2"><VoiceLine k="libraryNoMemes" /></p>
                  <p className="text-muted-foreground text-sm mb-6">Head to a fact page and build your first meme.</p>
                  <Link href="/"><Button variant="outline">BROWSE FACTS</Button></Link>
                </div>
              )}
            </div>
          )}

          {activeTab === "deleted" && (
            <RecentlyDeletedPanel
              data={deletedFilter ? filteredDeleted : deletedData}
              isLoading={deletedFilter ? isFilteredDeletedLoading : isDeletedLoading}
              windowDays={windowDays} onRestore={restore} onPurge={purgeNow}
              noMatches={deletedFilter ? <ListFilterEmpty q={deletedFilter} onClear={() => setFilter("")} /> : null}
            />
          )}
        </div>
      </div>
    </Layout>
  );
}

function TabButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  // The open tab comes from the address, so it can be one scrolled out of
  // view on a phone; bring it into the row's view.
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active]);
  return (
    <button
      ref={ref}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={`flex items-center gap-2 px-6 py-4 font-display text-lg uppercase tracking-wider transition-colors border-b-2 whitespace-nowrap ${
        active ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
      }`}
    >
      {icon} {label}
    </button>
  );
}

/** A list that could not load. */
function LoadFailed({ what }: { what: string }) {
  return (
    <div className="text-center py-12 bg-card border-2 border-destructive/30 rounded-sm">
      <AlertTriangle className="w-10 h-10 text-destructive/60 mx-auto mb-3" />
      <p className="text-muted-foreground font-medium">Could not load {what}. Please try again later.</p>
    </div>
  );
}

/** The "Load more" control under a paged list, shown while the server has more. */
function LoadMore({ list }: { list: { hasMore: boolean; loadingMore: boolean; moreFailed: boolean; loadMore: () => void } }) {
  if (!list.hasMore) return null;
  return (
    <div className="flex flex-col items-center gap-2 mt-6">
      {list.moreFailed && !list.loadingMore && <p className="text-sm text-destructive">Couldn't load more. Try again.</p>}
      <Button variant="outline" onClick={list.loadMore} disabled={list.loadingMore}>
        {list.loadingMore ? <BusyLabel>LOADING…</BusyLabel> : "LOAD MORE"}
      </Button>
    </div>
  );
}

const KIND_LABEL: Record<DeletedItem["kind"], string> = { photo: "Photo", generated: "Generated image", meme: "Meme" };

/**
 * What a deleted item's picture view opens: a meme's or a generated picture's full representation, the
 * larger file once Max it published one (PLAN_PHASE17_MEME_MAXIT.md D9; Issue #2022); a photo, itself.
 */
function deletedItemFullSrc(item: DeletedItem): string {
  switch (item.kind) {
    case "photo": return deletedItemSrc(item);
    case "generated": return `${deletedItemSrc(item)}&full=1`;
    case "meme": return `${BASE_URL}api/memes/${encodeURIComponent(item.slug)}/full`;
  }
}

/** Where a deleted item's picture is read from; its owner may still see it until it is removed. */
function deletedItemSrc(item: DeletedItem): string {
  switch (item.kind) {
    case "photo": return `${BASE_URL}api/storage${item.objectPath}`;
    case "generated": return `${BASE_URL}api/memes/ai-user/image?storagePath=${encodeURIComponent(item.storagePath)}`;
    case "meme": return item.imageUrl ?? `${BASE_URL}api/memes/${encodeURIComponent(item.slug)}/image`;
  }
}

/** Whole days until the purge, at least one while it is still listed. */
function daysLeft(purgeAfter: string): number {
  return Math.max(1, Math.ceil((Date.parse(purgeAfter) - Date.now()) / 86_400_000));
}

/**
 * Recently deleted (launch Phase 5, plan S2/S18): everything the person
 * deleted that can still come back, with how long each has left. Restoring
 * puts it back where it was, as it was.
 */
function RecentlyDeletedPanel({ data, isLoading, windowDays, onRestore, onPurge, noMatches }: {
  data: RecentlyDeleted | undefined;
  isLoading: boolean;
  windowDays: number;
  /** Shown in place of the empty state while a filter matches nothing. */
  noMatches: React.ReactNode;
  onRestore: (item: DeletedItem) => Promise<void>;
  onPurge: (item: DeletedItem) => Promise<void>;
}) {
  const { toast } = useToast();
  const [restoring, setRestoring] = useState<string | null>(null);
  /** The item whose "Delete now" is waiting for its confirmation, and the one being deleted. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [purging, setPurging] = useState<string | null>(null);

  async function purgeItem(item: DeletedItem) {
    setPurging(`${item.kind}:${item.key}`);
    try {
      await onPurge(item);
      toast({ title: `${KIND_LABEL[item.kind]} deleted for good` });
    } catch (err) {
      toast({ variant: "destructive", title: "That didn't delete", description: failureCopy(err, { fallback: "Try again in a moment.", codes: DELETE_REFUSALS }) });
    } finally {
      setPurging(null);
      setConfirming(null);
    }
  }

  async function restoreItem(item: DeletedItem) {
    setRestoring(`${item.kind}:${item.key}`);
    try {
      await onRestore(item);
      toast({ title: pickVoiceLine("restored", { Noun: KIND_LABEL[item.kind] }) });
    } catch (err) {
      toast({ variant: "destructive", title: "That didn't restore", description: failureCopy(err, { fallback: "Try again in a moment." }) });
    } finally {
      setRestoring(null);
    }
  }

  return (
    <div>
      <p className="text-sm text-muted-foreground mb-6">
        Photos, images and memes you deleted. Each stays here for {windowDays} days after you delete it,
        then it is removed from Overhype.me for good. Restore puts it back exactly as it was; Delete now
        removes it for good straight away. Tap a picture to see it large.
      </p>
      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-square bg-card border-2 border-border rounded-sm animate-pulse" />
          ))}
        </div>
      ) : data && data.items.length > 0 ? (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
            {data.items.map((item) => {
              const id = `${item.kind}:${item.key}`;
              const left = daysLeft(item.purgeAfter);
              return (
                <div key={id} className="bg-card border-2 border-border rounded-sm overflow-hidden flex flex-col">
                  {/* Tap: the picture whole, in the site's own modal (Phase 17, increment 4). */}
                  <ImageCard src={deletedItemSrc(item)} modalSrc={deletedItemFullSrc(item)} alt={`Deleted ${KIND_LABEL[item.kind].toLowerCase()}`}
                    noun={KIND_LABEL[item.kind].toLowerCase()} modalTitle={`Deleted ${KIND_LABEL[item.kind].toLowerCase()}`}
                    madeWithAi={item.kind === "generated" || (item.kind === "meme" && item.madeWithAi === true)}
                    className="[&>div]:border-0 [&>div]:rounded-none" testId="deleted-item-open" />
                  <div className="p-3 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-foreground">{KIND_LABEL[item.kind]}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {left} {left === 1 ? "day" : "days"} left
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground" data-testid="deleted-item-purge-date">
                      Removed for good on {formatShortDate(item.purgeAfter)}
                    </p>
                    <PausedWhenReadOnly>
                    <Button size="sm" variant="outline" className="gap-2" disabled={restoring === id || purging === id} onClick={() => void restoreItem(item)}>
                      {restoring === id ? <BusyLabel>RESTORING…</BusyLabel> : <><RotateCcw className="w-4 h-4" /> RESTORE</>}
                    </Button>
                    {confirming === id ? (
                      <div className="flex flex-col gap-1" data-testid="deleted-item-confirm">
                        <p className="text-[11px] text-destructive">This can't be undone.</p>
                        <div className="flex gap-2">
                          <Button size="sm" variant="danger" className="flex-1" disabled={purging === id}
                            data-testid="deleted-item-confirm-delete" onClick={() => void purgeItem(item)}>
                            {purging === id ? <BusyLabel>DELETING…</BusyLabel> : "DELETE"}
                          </Button>
                          <Button size="sm" variant="outline" className="flex-1" disabled={purging === id} onClick={() => setConfirming(null)}>
                            KEEP
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button size="sm" variant="ghost" className="gap-2 text-destructive" disabled={restoring === id}
                        data-testid="deleted-item-delete-now" onClick={() => setConfirming(id)}>
                        <Trash2 className="w-4 h-4" /> DELETE NOW
                      </Button>
                    )}
                    </PausedWhenReadOnly>
                  </div>
                </div>
              );
            })}
          </div>
          {data.truncated && (
            <p className="text-xs text-muted-foreground mt-4">Showing your most recent deletions; older ones are still restorable and appear here as these are restored or removed.</p>
          )}
        </>
      ) : noMatches ?? (
        <div className="text-center py-16 bg-card border-2 border-dashed border-border rounded-sm">
          <Trash2 className="w-16 h-16 text-muted-foreground/40 mx-auto mb-4" />
          <p className="text-muted-foreground text-lg font-medium"><VoiceLine k="recentlyDeletedEmpty" /></p>
        </div>
      )}
    </div>
  );
}

/** The reactions on one of the member's own items: counts only, and only when there are some (Q38: 1). */
function OwnCounts({ targetType, targetId, counts, total }: {
  targetType: "meme" | "overhype";
  targetId: number;
  counts: ReactionCounts | undefined;
  total: number | undefined;
}) {
  if (!counts || !total) return null;
  return (
    <div className="px-1 pt-1.5" data-testid="library-own-counts">
      <ReactionRow targetType={targetType} targetId={targetId} initialCounts={counts} initialViewerReactions={[]} ownContent stopPropagation />
    </div>
  );
}
