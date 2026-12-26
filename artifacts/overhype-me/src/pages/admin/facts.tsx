/**
 * The admin Facts page (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, items
 * 18–19; Issue #1018, increment 3.1): approved facts only, live or
 * deactivated, searchable, each row carrying the reasons it needs attention.
 * A row opens the fact sheet, the one editor for a fact's data.
 *
 * Increment 3.3 (plan 3D): the needs-attention counts across the top, each a
 * filter; a checkbox per row, the page and "all matching"; the two bulk fixes
 * over the selection, their cost stated first and each run tracked; and next
 * and previous through the filtered set inside the sheet.
 *
 * Issue #1616, increment 1: each row shows the fact's heat now and the
 * credited reactions, shares and makes behind it, and the list can be
 * ordered hottest first; the sheet steps through it in that order.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { Search } from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { GagFoldPanel } from "@/components/admin/GagFoldPanel";
import { FACT_SHEET_TABS, FactSheet } from "@/components/admin/factSheet/FactSheet";
import { ATTENTION_WORDS, knownReasons } from "@/components/admin/factSheet/factSheetView";
import type { FactSheetTab } from "@/components/admin/factSheet/FactSheet";
import { AttentionStrip } from "@/components/admin/factsList/AttentionStrip";
import { BulkBar, BulkRuns } from "@/components/admin/factsList/BulkActions";
import { loadFactIds } from "@/components/admin/factsList/factBulkApi";
import { FACT_BULK_MAX_FACTS, type AttentionReason } from "@workspace/api-zod";
import { BusyLabel } from "@/components/ui/BusyLabel";

/** One row of GET /admin/facts. */
interface FactRow {
  id: number;
  text: string;
  isActive: boolean;
  upvotes: number;
  downvotes: number;
  wilsonScore: number;
  createdAt: string;
  attention?: string[];
  /** The draft differs from the published set (plan 3B). */
  hasUnpublishedChanges?: boolean;
  /** Heat now, and the credited events behind it (lib/heat.ts). */
  heat: number;
  heatReactions: number;
  heatShares: number;
  heatMakes: number;
}

interface FactsResponse {
  facts: FactRow[];
  total: number;
  attentionCounts?: Partial<Record<AttentionReason, number>>;
}

type FactsTab = "facts" | "utilities";
type FactVisibilityFilter = "active" | "inactive" | "both";
type FactSort = "newest" | "heat";

/** "1 share", "3 shares". */
function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const LIMIT = 25;

/** One row in the Facts list: the fact, its state and the reasons it needs a look. */
function FactListRow({ fact, onOpen, selected, onSelect }: { fact: FactRow; onOpen: () => void; selected: boolean; onSelect: (on: boolean) => void }) {
  const reasons = knownReasons(fact.attention);
  return (
    <div className="flex items-stretch">
      <label className="flex items-start pl-4 pt-3.5 cursor-pointer" title="Select for a bulk action">
        <input
          type="checkbox"
          checked={selected}
          onChange={(e) => onSelect(e.target.checked)}
          aria-label={`Select fact #${fact.id}`}
          data-testid={`fact-row-${fact.id}-select`}
          className="w-4 h-4 accent-primary"
        />
      </label>
      <button
        type="button"
        onClick={onOpen}
        data-testid={`fact-row-${fact.id}`}
        className="w-full text-left flex items-start gap-3 px-4 py-3 hover:bg-muted/40 transition-colors"
      >
        <span
          className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${fact.isActive ? "bg-green-500" : "bg-red-500"}`}
          title={fact.isActive ? "Live" : "Deactivated"}
        />
        <span className="flex-1 min-w-0">
          <span className={`block text-sm leading-snug line-clamp-2 ${fact.isActive ? "text-foreground" : "text-muted-foreground"}`}>{fact.text}</span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-muted-foreground">
            <span className="font-mono">#{fact.id}</span>
            {!fact.isActive && <span className="font-semibold text-red-500">Deactivated</span>}
            {fact.hasUnpublishedChanges && (
              <span
                data-testid={`fact-row-${fact.id}-unpublished`}
                className="px-1.5 py-0.5 rounded-sm border border-primary/50 bg-primary/10 text-primary font-semibold"
                title="Its gags have changes members don't see yet: open it to publish or discard them."
              >
                Unpublished changes
              </span>
            )}
            <span className="font-mono" title="People reacting with any of the five, and people who chose 👎">↑{fact.upvotes} ↓{fact.downvotes}</span>
            <span className="font-mono">W {(fact.wilsonScore ?? 0).toFixed(3)}</span>
            <span
              data-testid={`fact-row-${fact.id}-heat`}
              title="Heat now, and the credited events behind it: each verified member's first reaction, share, and Overhype or AI Image made. The weights and half-life are set in the site's code."
            >
              <span className="font-mono">🔥 {fact.heat.toFixed(1)}</span>
              {" · "}{plural(fact.heatReactions, "reaction")}
              {" · "}{plural(fact.heatShares, "share")}
              {" · "}{fact.heatMakes} made
            </span>
            <span className="font-mono">{new Date(fact.createdAt).toLocaleDateString()}</span>
            {reasons.map((r) => (
              <span
                key={r}
                data-testid={`fact-row-${fact.id}-reason-${r}`}
                className="px-1.5 py-0.5 rounded-sm border border-amber-500/40 bg-amber-500/10 text-amber-600 font-semibold"
                title={ATTENTION_WORDS[r].sentence}
              >
                {ATTENTION_WORDS[r].label}
              </span>
            ))}
          </span>
        </span>
      </button>
    </div>
  );
}

/** What the address opens: ?focus=<fact id>, its tab and its gag. */
function openedBy(search: string): { factId: number | null; tab: FactSheetTab; gag: string | null } {
  const q = new URLSearchParams(search);
  const id = Number(q.get("focus"));
  const tab = q.get("tab");
  return {
    factId: Number.isInteger(id) && id > 0 ? id : null,
    tab: FACT_SHEET_TABS.find((t) => t.id === tab)?.id ?? "overview",
    gag: q.get("gag"),
  };
}
const FACTS = "/admin/facts";
const sheetAddress = (factId: number, tab: FactSheetTab, gag: string | null = null) =>
  `${FACTS}?${new URLSearchParams({ focus: String(factId), ...(tab !== "overview" ? { tab } : {}), ...(gag && tab === "gags" ? { gag } : {}) })}`;

export default function AdminFacts() {
  const [facts, setFacts] = useState<FactRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [activeTab, setActiveTab] = useState<FactsTab>("facts");
  const [visibilityFilter, setVisibilityFilter] = useState<FactVisibilityFilter>("active");
  const [sort, setSort] = useState<FactSort>("newest");
  const [attention, setAttention] = useState<AttentionReason | null>(null);
  const [counts, setCounts] = useState<Partial<Record<AttentionReason, number>> | null>(null);
  // The address says which fact is open, so a refresh, a link and the Back button all agree with the screen.
  const [, navigate] = useLocation();
  const address = openedBy(useSearch());
  const [opened, setOpened] = useState(address);
  const askLeave = useRef<((leave: () => void) => void) | null>(null);
  /** This screen is moving on, and has already asked where it had to. */
  const leaving = useRef(false);
  useEffect(() => {
    if (address.factId === opened.factId) { if (address.tab !== opened.tab || address.gag !== opened.gag) setOpened(address); return; }
    if (opened.factId != null && askLeave.current && !leaving.current) {
      // Back was pressed over unsaved work: the address returns to the fact, and the sheet asks.
      const to = address.factId == null ? FACTS : sheetAddress(address.factId, address.tab, address.gag);
      navigate(sheetAddress(opened.factId, opened.tab, opened.gag));
      askLeave.current(() => { leaving.current = true; navigate(to, { replace: true }); });
      return;
    }
    leaving.current = false;
    setOpened(address);
  }, [address.factId, address.tab, address.gag]); // eslint-disable-line react-hooks/exhaustive-deps
  const { factId: openFactId, tab: openTab } = opened;
  const goTo = useCallback((to: string, how?: { replace: true }) => { leaving.current = true; navigate(to, how); }, [navigate]);
  // The filtered set the open sheet steps through, in the list's order (plan 3D).
  const [stepIds, setStepIds] = useState<number[] | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<number>>(() => new Set());
  const [selectError, setSelectError] = useState("");
  const [startedRun, setStartedRun] = useState<string | null>(null);
  const [runNote, setRunNote] = useState("");

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 400);
    return () => clearTimeout(t);
  }, [search]);

  // A new filter is a new set: back to its first page, and a selection made under the old one is dropped.
  useEffect(() => { setPage(1); setSelected(new Set()); setSelectError(""); }, [debouncedSearch, visibilityFilter, attention]);
  // A new order is the same set: back to its first page, the selection kept.
  useEffect(() => { setPage(1); }, [sort]);

  /** The list's filters and order, without paging: the list, select-all and step-through all read these. */
  const filterParams = useMemo(() => new URLSearchParams({
    visibility: visibilityFilter,
    sort,
    ...(debouncedSearch ? { search: debouncedSearch } : {}),
    ...(attention ? { attention } : {}),
  }), [visibilityFilter, sort, debouncedSearch, attention]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    const params = new URLSearchParams(filterParams);
    params.set("page", String(page));
    params.set("limit", String(LIMIT));
    fetch(`/api/admin/facts?${params}`, { credentials: "include" })
      .then(async (r) => {
        const data = (await r.json().catch(() => ({}))) as Partial<FactsResponse> & { error?: string };
        if (!r.ok || !Array.isArray(data.facts)) throw new Error(data.error ?? `Could not load the facts (${r.status}).`);
        if (cancelled) return;
        setFacts(data.facts);
        setTotal(data.total ?? 0);
        setCounts(data.attentionCounts ?? null);
      })
      .catch((err: unknown) => { if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not load the facts."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [page, filterParams, refreshNonce]);

  // The filter's ids, fetched once per filter and reload: select-all and step-through share them.
  const idsCache = useRef<{ key: string; ids: Promise<{ ids: number[]; truncated: boolean }> } | null>(null);
  const filterIds = useCallback(() => {
    const key = `${filterParams}#${refreshNonce}`;
    if (idsCache.current?.key !== key) {
      const ids = loadFactIds(filterParams);
      ids.catch(() => { if (idsCache.current?.key === key) idsCache.current = null; });
      idsCache.current = { key, ids };
    }
    return idsCache.current.ids;
  }, [filterParams, refreshNonce]);

  // The filter as it stands now, so an answer asked under an earlier one is dropped (PR #1364 round 1).
  const currentFilter = useRef(filterParams);
  currentFilter.current = filterParams;

  const reload = useCallback(() => setRefreshNonce((n) => n + 1), []);
  const closeSheet = useCallback(() => { setStepIds(null); goTo(FACTS, { replace: true }); }, [goTo]);

  /** Open a fact from the list, with the filtered set to step through. */
  const openFromList = useCallback((factId: number) => {
    goTo(sheetAddress(factId, "overview"));
    setStepIds(null);
    const askedUnder = filterParams;
    filterIds()
      .then(({ ids }) => { if (currentFilter.current === askedUnder) setStepIds(ids.includes(factId) ? ids : null); })
      .catch(() => { if (currentFilter.current === askedUnder) setStepIds(null); });
  }, [filterIds, filterParams, goTo]);

  const stepIndex = openFactId != null && stepIds ? stepIds.indexOf(openFactId) : -1;
  const step = stepIds && stepIndex >= 0 ? {
    index: stepIndex,
    total: stepIds.length,
    onStep: (direction: -1 | 1, tab: FactSheetTab) => {
      const next = stepIds[stepIndex + direction];
      if (next == null) return;
      goTo(sheetAddress(next, tab), { replace: true });
    },
  } : undefined;

  const chooseReason = useCallback((r: AttentionReason | null) => {
    setAttention(r);
    // A reason names its facts live or deactivated, so its count and its list agree.
    if (r) setVisibilityFilter("both");
  }, []);

  const pageIds = facts.map((f) => f.id);
  // A stable list for the bar, so its estimate resets only when the selection changes.
  const selectedIds = useMemo(() => [...selected], [selected]);
  const pageAllSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const select = (ids: readonly number[], on: boolean) => {
    setSelected((sel) => {
      const next = new Set(sel);
      for (const id of ids) { if (on) next.add(id); else next.delete(id); }
      return next;
    });
  };
  const selectAllMatching = async () => {
    setSelectError("");
    const askedUnder = filterParams;
    try {
      const { ids, truncated } = await filterIds();
      if (currentFilter.current !== askedUnder) return; // the filter changed while it was asked
      setSelected(new Set(ids));
      if (truncated) setSelectError(`Only the ${sort === "heat" ? "hottest" : "newest"} ${ids.length} facts could be selected.`);
    } catch (e) {
      if (currentFilter.current !== askedUnder) return;
      setSelectError(e instanceof Error ? e.message : "Could not select them.");
    }
  };
  const onRunStarted = useCallback((batchId: string | null, alreadyQueued: number[]) => {
    // No new run (every fact is still in an earlier one): keep following what is shown.
    if (batchId) setStartedRun(batchId);
    setSelected(new Set());
    setRunNote(!batchId
      ? `All ${alreadyQueued.length} facts are already queued by an earlier run, which carries on with them. Nothing new was started.`
      : alreadyQueued.length
        ? `${alreadyQueued.length} of the facts were already queued by an earlier run, which carries on with them.`
        : "");
  }, []);

  const totalPages = Math.ceil(total / LIMIT);

  return (
    <AdminLayout title="Facts Management">
      {openFactId != null && (
        <FactSheet
          key={openFactId} factId={openFactId} step={step} onClose={closeSheet} onChanged={reload} leaveRef={askLeave}
          tab={openTab} onTab={(tab) => navigate(sheetAddress(openFactId, tab, opened.gag), { replace: true })}
          gag={opened.gag} onGag={(gag) => navigate(sheetAddress(openFactId, "gags", gag), { replace: true })}
        />
      )}

      <div className="mb-4 flex gap-2 border-b border-border">
        {(["facts", "utilities"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setActiveTab(t)}
            className={`px-4 py-2 text-sm font-bold uppercase tracking-wide border-b-2 transition-colors ${activeTab === t ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {t === "facts" ? "Facts" : "Utilities"}
          </button>
        ))}
      </div>

      {activeTab === "facts" ? (
        <div className="bg-card border border-border rounded-lg overflow-hidden flex flex-col" data-testid="facts-list">
          <div className="p-4 border-b border-border flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[12rem]">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search wording or fact number…"
                className="pl-9"
                aria-label="Search facts"
              />
            </div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground shrink-0">
              <span>Show</span>
              <select
                value={visibilityFilter}
                onChange={(e) => setVisibilityFilter(e.target.value as FactVisibilityFilter)}
                className="h-9 rounded-sm border border-border bg-background px-2 text-xs font-medium text-foreground focus:border-primary"
                aria-label="Show facts"
              >
                <option value="active">Live</option>
                <option value="inactive">Deactivated</option>
                <option value="both">Both</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground shrink-0">
              <span>Order</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as FactSort)}
                className="h-9 rounded-sm border border-border bg-background px-2 text-xs font-medium text-foreground focus:border-primary"
                aria-label="Order facts"
                data-testid="facts-sort"
              >
                <option value="newest">Newest first</option>
                <option value="heat">Hottest first</option>
              </select>
            </label>
            <span className="text-sm text-muted-foreground whitespace-nowrap font-mono" data-testid="facts-total">{total}</span>
          </div>
          <p className="px-4 py-2 text-xs text-muted-foreground border-b border-border">
            Approved facts only. A submission still in moderation is on the Moderation page.
          </p>
          <AttentionStrip counts={counts} active={attention} onSelect={chooseReason} />
          <BulkRuns started={startedRun} onOpenFact={openFromList} onRunFinished={reload} />
          {runNote && <p className="px-4 py-2 text-xs text-muted-foreground border-b border-border" role="status">{runNote}</p>}
          <div className="px-4 py-2 border-b border-border flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-2 font-medium text-muted-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={pageAllSelected}
                onChange={(e) => select(pageIds, e.target.checked)}
                disabled={pageIds.length === 0}
                aria-label="Select this page"
                data-testid="select-page"
                className="w-4 h-4 accent-primary"
              />
              Select this page
            </label>
            {pageAllSelected && total > selected.size && (
              <button type="button" onClick={() => void selectAllMatching()} className="font-semibold text-primary hover:underline" data-testid="select-all-matching">
                Select all {total} matching{total > FACT_BULK_MAX_FACTS ? ` (a run takes at most ${FACT_BULK_MAX_FACTS})` : ""}
              </button>
            )}
            {selectError && <span className="text-destructive" role="alert">{selectError}</span>}
          </div>
          {selected.size > 0 && <BulkBar selected={selectedIds} onClear={() => setSelected(new Set())} onStarted={onRunStarted} />}

          <div className="divide-y divide-border">
            {loadError ? (
              <div className="p-8 text-center text-destructive text-sm" role="alert">{loadError}</div>
            ) : loading ? (
              <div className="p-8 text-center text-muted-foreground text-sm"><BusyLabel>Loading…</BusyLabel></div>
            ) : facts.length === 0 ? (
              <div className="p-8 text-center text-muted-foreground text-sm">{attention ? `No facts need attention for "${ATTENTION_WORDS[attention].label}".` : "No facts found."}</div>
            ) : (
              facts.map((fact) => (
                <FactListRow
                  key={fact.id}
                  fact={fact}
                  onOpen={() => openFromList(fact.id)}
                  selected={selected.has(fact.id)}
                  onSelect={(on) => select([fact.id], on)}
                />
              ))
            )}
          </div>

          {totalPages > 1 && (
            <div className="p-3 border-t border-border flex items-center justify-between">
              <Button variant="ghost" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}>
                Previous
              </Button>
              <span className="text-xs text-muted-foreground">Page {page} of {totalPages}</span>
              <Button variant="ghost" size="sm" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
                Next
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-card border border-border rounded-lg p-5 flex flex-col gap-4" data-testid="facts-utilities">
          {/* The gag fold (Issue #982): its run on the live database is still
              owed, so it moved here when Taxonomy Health went (plan
              PLAN_FACT_LIFECYCLE_REBUILD.md, 2A). */}
          <GagFoldPanel />
        </div>
      )}
    </AdminLayout>
  );
}
