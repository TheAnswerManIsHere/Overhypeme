/**
 * @purpose The admin Billing page's Payment history (Issue #1275): every check against Stripe, every replay of a missed Stripe event and every repair from Stripe, newest first, each in words with when, who (the automatic check or the admin), the Stripe mode and what came of it, a page at a time.
 * @subsystem payments
 *
 * These are `admin_actions` records that belong to no fact, so a fact's
 * History never shows them, and the check panel shows only the newest run.
 * The words are the History's own (factSheet/historyWords.ts). The server
 * folds a finished replay's or repair's attempt into its outcome; an attempt
 * shown alone is one whose outcome was never recorded. Who acted is the
 * server's `by`, read from what each record stores: a null actor id is not
 * "automatic", since deleting an admin's account nulls it (PR #1606).
 *
 * A refresh starts a new generation; a page or refresh answered for an older
 * generation is dropped whole — entries, cursor, error and loading state — so
 * a refresh landing while Show older is loading cannot splice two snapshots
 * and skip a record (PR #1606).
 *
 * It opens on the newest 5 (Issue #1620). Show more reveals the rest of the
 * page already loaded, with no request, in a box of fixed height; then Show
 * older pages on. A row opens in place to everything its record holds
 * (Issue #1621, `paymentHistoryDetail.ts`). A new snapshot (Refresh, or the
 * reload key changing after a replay elsewhere on the page) starts again at 5
 * with every row closed. Plan docs/plans/PLAN_PAYMENT_HISTORY_DETAIL.md.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, ExternalLink, History, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DELIVERY_CHECK_LABEL, HISTORY_WORDS } from "@/components/admin/factSheet/historyWords";
import { modeOf, paymentHistoryDetail, stripeIdParts, when, type DetailField, type StripeMode } from "./paymentHistoryDetail";

/** How many records the section shows before Show more (Issue #1620). */
export const PAYMENT_HISTORY_FIRST = 5;

export interface PaymentHistoryEntry {
  id: number;
  action: "stripe_event_replayed" | "stripe_check_run" | "stripe_check_repair" | "stripe_catalogue_applied";
  /** Who acted, read by the server from what the record stores. */
  by: "automatic" | "admin" | "unknown";
  actorId: string | null;
  actorName: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

interface Page {
  entries: PaymentHistoryEntry[];
  nextBefore: number | null;
}

export function who(e: PaymentHistoryEntry): string {
  if (e.by === "automatic") return "the automatic check";
  if (e.by === "admin") return e.actorName ?? "an admin whose account has since been deleted";
  return "not recorded: the automatic check, or an admin whose account has since been deleted";
}

/** One record in words: the History's title and line, and an unfinished attempt said as such. */
export function paymentHistoryLine(e: PaymentHistoryEntry): { title: string; line: string | null; unfinished: boolean } {
  const words = HISTORY_WORDS[e.action];
  const unfinished = e.detail["phase"] === "attempt";
  const described = words.detail?.(e.detail) ?? null;
  const line = e.detail["deliveryCheck"] === true ? `${described ? `${described}. ` : ""}${DELIVERY_CHECK_LABEL}` : described;
  return { title: words.title, line: unfinished ? `${line ?? "Started"}; no outcome was recorded` : line, unfinished };
}

/** Text with each Stripe id in it a link into the dashboard, in the record's mode; plain when the mode is unknown. */
function StripeText({ text, mode }: { text: string; mode: StripeMode | null }) {
  return (
    <>
      {stripeIdParts(text, mode).map((p, i) =>
        "text" in p ? (
          <span key={i}>{p.text}</span>
        ) : p.href ? (
          <a
            key={i}
            href={p.href}
            target="_blank"
            rel="noopener noreferrer"
            title={`Open ${p.id} in Stripe (${mode} mode)`}
            className="inline-flex items-center gap-0.5 font-mono text-primary hover:underline"
            data-testid="payment-history-stripe-link"
          >
            {p.id}
            <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
          </a>
        ) : (
          <span key={i} className="font-mono">{p.id}</span>
        ),
      )}
    </>
  );
}

function DetailFields({ fields, mode }: { fields: DetailField[]; mode: StripeMode | null }) {
  return (
    <dl className="space-y-1">
      {fields.map((f, i) => (
        <div key={i} className={f.children ? "" : "flex flex-wrap gap-x-2"}>
          <dt className="text-muted-foreground"><StripeText text={f.label} mode={mode} />{f.children ? "" : ":"}</dt>
          {f.children ? (
            <dd className="ml-3 mt-1 pl-3 border-l border-border"><DetailFields fields={f.children} mode={mode} /></dd>
          ) : (
            <dd className="text-foreground break-words min-w-0"><StripeText text={f.value ?? ""} mode={mode} /></dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function RecordDetail({ entry }: { entry: PaymentHistoryEntry }) {
  const { notes, fields } = useMemo(() => paymentHistoryDetail(entry), [entry]);
  const mode = modeOf(entry.detail);
  return (
    <div className="mt-2 mb-1 rounded-md bg-muted/40 px-3 py-2 text-xs space-y-2" data-testid="payment-history-detail">
      {notes.map((n, i) => <p key={i} className="text-foreground">{n}</p>)}
      {fields.length === 0 ? <p className="text-muted-foreground">This record holds no further detail.</p> : <DetailFields fields={fields} mode={mode} />}
    </div>
  );
}

export function PaymentHistoryPanel({ reloadKey = 0 }: { reloadKey?: number }) {
  const [entries, setEntries] = useState<PaymentHistoryEntry[] | null>(null);
  /** Whether Show more has revealed the loaded records beyond the newest 5. */
  const [showAll, setShowAll] = useState(false);
  /** The records opened to their detail. */
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The current refresh; a response for an earlier one is dropped. */
  const generation = useRef(0);

  const fetchPage = useCallback(async (before: number | null): Promise<Page> => {
    const res = await fetch(`/api/admin/stripe/history${before !== null ? `?before=${before}` : ""}`, { credentials: "include", cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as Page;
  }, []);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    try {
      const page = await fetchPage(null);
      if (mine !== generation.current) return;
      setEntries(page.entries);
      setNextBefore(page.nextBefore);
      setShowAll(false);
      setOpen(new Set());
      setError(null);
    } catch (err) {
      if (mine !== generation.current) return;
      setError(`The payment history could not be loaded (${err instanceof Error ? err.message : String(err)}).`);
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  async function more() {
    if (nextBefore === null) return;
    const mine = generation.current;
    setLoading(true);
    try {
      const page = await fetchPage(nextBefore);
      if (mine !== generation.current) return;
      setEntries((prev) => [...(prev ?? []), ...page.entries]);
      setNextBefore(page.nextBefore);
      // Show older is only offered once every loaded record shows, so its page shows too.
      setShowAll(true);
      setError(null);
    } catch (err) {
      if (mine !== generation.current) return;
      setError(`Older records could not be loaded (${err instanceof Error ? err.message : String(err)}).`);
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }

  function toggle(id: number) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const hidden = entries !== null && !showAll && entries.length > PAYMENT_HISTORY_FIRST;
  const shown = entries === null ? null : hidden ? entries.slice(0, PAYMENT_HISTORY_FIRST) : entries;

  return (
    <div className="bg-card border border-border rounded-lg overflow-hidden" data-testid="payment-history-panel">
      <div className="px-5 py-4 border-b border-border flex items-center gap-3 flex-wrap">
        <History className="w-4 h-4 text-primary shrink-0" />
        <h2 className="font-display font-bold uppercase tracking-wide text-sm text-foreground">Payment history</h2>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>
      <p className="px-5 pt-3 text-xs text-muted-foreground">
        Every check against Stripe, every replay of a missed Stripe event and every repair from Stripe, newest first, in
        both Stripe modes, whether the automatic check or an admin did it.
      </p>
      <div className="px-5 py-3">
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        {entries === null && !error && (
          <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>
        )}
        {entries !== null && entries.length === 0 && (
          <p className="text-sm text-muted-foreground" data-testid="payment-history-empty">Nothing yet: no check, replay or repair has been recorded.</p>
        )}
        {shown !== null && shown.length > 0 && (
          <>
          <p className="text-xs text-muted-foreground mb-2">
            The newest records show first. Click a record to see everything it holds.
            {showAll ? " Scroll inside the box below for older ones ↓" : ""}
          </p>
          <div className="relative">
          <ul
            className={`divide-y divide-border ${showAll ? "max-h-[24rem] overflow-y-scroll border border-border rounded-md px-3 pb-6" : ""}`}
            data-testid="payment-history-list"
            data-scrolls={showAll ? "true" : "false"}
          >
            {shown.map((e) => {
              const { title, line, unfinished } = paymentHistoryLine(e);
              const mode = modeOf(e.detail);
              const isOpen = open.has(e.id);
              const Chevron = isOpen ? ChevronDown : ChevronRight;
              return (
                <li key={e.id} className="py-2 text-sm" data-testid="payment-history-entry">
                  <button
                    type="button"
                    onClick={() => toggle(e.id)}
                    aria-expanded={isOpen}
                    aria-controls={`payment-history-detail-${e.id}`}
                    className="w-full text-left flex items-start gap-1.5 rounded-sm hover:bg-muted/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                    data-testid="payment-history-toggle"
                  >
                    <Chevron className="w-3.5 h-3.5 mt-1 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-semibold text-foreground">{title}</span>
                        <span className="text-xs text-muted-foreground">
                          {when(e.createdAt)} · {who(e)}{mode ? ` · ${mode} mode` : ""}
                        </span>
                      </span>
                      {line && <span className={`block text-xs break-words ${unfinished ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>{line}</span>}
                    </span>
                  </button>
                  {isOpen && <div id={`payment-history-detail-${e.id}`}><RecordDetail entry={e} /></div>}
                </li>
              );
            })}
          </ul>
          {showAll && <div aria-hidden="true" className="pointer-events-none absolute inset-x-px bottom-px h-10 rounded-b-md bg-gradient-to-t from-card to-transparent" />}
          </div>
          </>
        )}
        {hidden && (
          <Button variant="outline" size="sm" className="mt-2 h-7 px-2 text-xs gap-1" onClick={() => setShowAll(true)} data-testid="payment-history-show-more">
            Show more ({entries!.length - PAYMENT_HISTORY_FIRST} older)
          </Button>
        )}
        {!hidden && nextBefore !== null && (
          <Button variant="outline" size="sm" className="mt-2 h-7 px-2 text-xs gap-1" onClick={() => void more()} disabled={loading} data-testid="payment-history-more">
            {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
            Show older
          </Button>
        )}
      </div>
    </div>
  );
}
