/**
 * @purpose The /activity page: a signed-in member's paginated feed of the outcomes of what they submitted and what happened to them or their content (Phase 17 plan 1, increment 6), worded by the server and shown as given, read from /api/activity-feed, with mark-all-read.
 * @subsystem community
 */
import { useState, useEffect, useRef } from "react";
import { Link } from "wouter";
import { ListFilter, ListFilterEmpty } from "@/components/ui/ListFilter";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { useAuth } from "@workspace/replit-auth-web";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import {
  Activity, CheckCircle2, XCircle, ClipboardList, MessageSquare, Flag, Heart, Sparkles,
  FileText, Bell, Loader2, ChevronLeft, ChevronRight, Eye, EyeOff, Coins, Crown, ImageIcon, RotateCcw,
} from "lucide-react";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { AccessGate } from "@/components/AccessGate";
import { VoiceLine } from "@/components/VoiceLine";

/**
 * One entry as the server words it (artifacts/api-server/src/lib/activityFormat.ts, `ActivityView`): the
 * page shows these words as given and words nothing itself, so the filter matches exactly what is shown.
 */
interface ActivityEntry {
  id: number;
  kind: string;
  read: boolean;
  createdAt: string;
  label: string;
  text: string;
  excerpt: string | null;
  details: { label: string; value: string }[];
  link: { href: string; text: string } | null;
}

interface FeedResponse {
  entries: ActivityEntry[];
  total: number;
  unread: number;
  page: number;
  limit: number;
}

/** The icon and its colour for each kind; anything unlisted is a plain bell. */
const KIND_ICON: Record<string, { icon: React.ElementType; color: string }> = {
  fact_submitted:       { icon: FileText,      color: "text-blue-500" },
  fact_approved:        { icon: CheckCircle2,  color: "text-green-500" },
  duplicate_flagged:    { icon: ClipboardList, color: "text-yellow-500" },
  review_approved:      { icon: CheckCircle2,  color: "text-green-500" },
  review_rejected:      { icon: XCircle,       color: "text-red-500" },
  comment_approved:     { icon: CheckCircle2,  color: "text-green-500" },
  comment_rejected:     { icon: XCircle,       color: "text-red-500" },
  comment_on_your_fact: { icon: MessageSquare, color: "text-purple-500" },
  report_received:      { icon: Flag,          color: "text-muted-foreground" },
  report_outcome:       { icon: Flag,          color: "text-primary" },
  reactions_received:   { icon: Heart,         color: "text-primary" },
  made_from_your_fact:  { icon: Sparkles,      color: "text-primary" },
  content_hidden:       { icon: EyeOff,        color: "text-yellow-500" },
  content_removed:      { icon: XCircle,       color: "text-red-500" },
  content_restored:     { icon: Eye,           color: "text-green-500" },
  ai_image_fact_off:    { icon: EyeOff,        color: "text-yellow-500" },
  ai_image_fact_back:   { icon: Eye,           color: "text-green-500" },
  ai_image_finished:    { icon: ImageIcon,     color: "text-green-500" },
  ai_image_failed:      { icon: RotateCcw,     color: "text-yellow-500" },
  credits_arrived:      { icon: Coins,         color: "text-green-500" },
  credits_taken_back:   { icon: Coins,         color: "text-red-500" },
  membership_started:   { icon: Crown,         color: "text-primary" },
  membership_renewed:   { icon: Crown,         color: "text-primary" },
  membership_set_to_end:    { icon: Crown,     color: "text-yellow-500" },
  membership_ending_undone: { icon: Crown,     color: "text-primary" },
  membership_ended:     { icon: Crown,         color: "text-muted-foreground" },
};
const PLAIN = { icon: Bell, color: "text-muted-foreground" };

function TimeAgo({ iso }: { iso: string }) {
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return <span>just now</span>;
  if (mins < 60) return <span>{mins}m ago</span>;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return <span>{hrs}h ago</span>;
  const days = Math.floor(hrs / 24);
  if (days < 7) return <span>{days}d ago</span>;
  return <span>{new Date(iso).toLocaleDateString()}</span>;
}


function EntryCard({ entry }: { entry: ActivityEntry }) {
  const { icon: Icon, color } = KIND_ICON[entry.kind] ?? PLAIN;

  return (
    <div data-testid="activity-entry" className={`flex gap-4 p-4 rounded-sm border transition-colors ${entry.read ? "bg-card border-border" : "bg-primary/5 border-primary/20"}`}>
      <div className={`shrink-0 w-9 h-9 rounded-full bg-muted flex items-center justify-center ${color}`}>
        <Icon className="w-4 h-4" aria-hidden="true" />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 mb-1 flex-wrap">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{entry.label}</span>
          {!entry.read && (
            <span className="w-2 h-2 rounded-full bg-primary shrink-0" title="Unread" />
          )}
          <span className="text-xs text-muted-foreground ml-auto"><TimeAgo iso={entry.createdAt} /></span>
        </div>

        <p className="text-sm text-foreground leading-relaxed">{entry.text}</p>

        {entry.excerpt && (
          <p className="text-xs text-muted-foreground italic mt-1 truncate">"{entry.excerpt}"</p>
        )}

        {entry.details.map((d) => (
          <p key={d.label} className="text-xs text-muted-foreground mt-1 border-l-2 border-border pl-2">
            <span className="font-semibold text-foreground">{d.label}:</span> {d.value}
          </p>
        ))}

        {entry.link && (
          <div className="mt-2">
            <Link href={entry.link.href} className="text-xs text-primary hover:underline">
              {entry.link.text} →
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default function ActivityFeed() {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [data, setData] = useState<FeedResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  // The filter (plan PLAN_SEARCH_AND_FILTER.md §2) lives in the address; the server matches what
  // each card shows, before paging, and a changed filter starts from page one.
  const [filter, setFilter] = useUrlFilter(() => setPage(1));
  /** The latest request; an older answer that arrives late is dropped. */
  const latest = useRef(0);

  const load = async (p = page) => {
    const id = ++latest.current;
    setLoading(true);
    try {
      const q = filter.trim() ? `&q=${encodeURIComponent(filter)}` : "";
      const r = await fetch(`/api/activity-feed?page=${p}&limit=20${q}`, { credentials: "include" });
      if (r.ok && id === latest.current) setData(await r.json() as FeedResponse);
    } finally {
      if (id === latest.current) setLoading(false);
    }
  };

  const markAllRead = async () => {
    await fetch("/api/activity-feed/mark-read", { method: "POST", credentials: "include" });
    setData((prev) => prev ? { ...prev, unread: 0, entries: prev.entries.map((e) => ({ ...e, read: true })) } : prev);
  };

  useEffect(() => {
    if (isAuthenticated) void load(page);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, page, filter]);

  if (authLoading) {
    return (
      <Layout>
        <div className="flex h-[50vh] items-center justify-center">
          <div className="w-10 h-10 border-4 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      </Layout>
    );
  }

  if (!isAuthenticated) {
    return (
      <Layout>
        <AccessGate variant="page" reason="login" returnTo="/activity" description={<VoiceLine k="wallActivity" />} />
      </Layout>
    );
  }

  const totalPages = data ? Math.ceil(data.total / data.limit) : 1;

  return (
    <Layout>
      <div className="max-w-2xl mx-auto px-4 py-12">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-display uppercase tracking-wider text-foreground flex items-center gap-3">
              <Activity className="w-7 h-7 text-primary" />
              Activity Feed
            </h1>
            {data && data.unread > 0 && (
              <p className="text-sm text-muted-foreground mt-1">
                {data.unread} unread notification{data.unread !== 1 ? "s" : ""}
              </p>
            )}
          </div>
          {data && data.unread > 0 && (
            <Button size="sm" variant="outline" onClick={markAllRead}>
              Mark all read
            </Button>
          )}
        </div>

        {loading && !data && (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
          </div>
        )}

        <ListFilter
          value={filter}
          onChange={setFilter}
          listName="your activity"
          matches={filter && data ? data.total : null}
          className="mb-6"
        />

        {data && data.entries.length === 0 && filter && <ListFilterEmpty q={filter} onClear={() => setFilter("")} />}

        {data && data.entries.length === 0 && !filter && (
          <div className="text-center py-20 text-muted-foreground">
            <Activity className="w-14 h-14 mx-auto mb-4 opacity-20" />
            <p className="text-lg"><VoiceLine k="activityEmpty" /></p>
            <p className="text-sm mt-2">
              Start by{" "}
              <PausedWhenReadOnly><Link href="/submit" className="text-primary underline">submitting a fact</Link></PausedWhenReadOnly>.
            </p>
          </div>
        )}

        {data && data.entries.length > 0 && (
          <div className="space-y-3">
            {data.entries.map((entry) => (
              <EntryCard key={entry.id} entry={entry} />
            ))}
          </div>
        )}

        {data && totalPages > 1 && (
          <div className="flex items-center justify-between mt-8">
            <span className="text-sm text-muted-foreground">
              Page {data.page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </Layout>
  );
}
