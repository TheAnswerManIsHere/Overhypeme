/**
 * @purpose The Refunds page's "Credit purchases" section (launch Phase 7, increment 5; plan §5, Q7: 1): each paid purchase of credits — a pack, or a membership invoice that granted them — with the credits it granted, how many are unspent, and the suggested refund, which the operator issues in Stripe. Nothing here issues a refund.
 * @subsystem membership
 */
import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { stripeDashboardUrl } from "@/lib/stripeDashboardUrl";

export interface CreditPurchaseRow {
  id: number;
  createdAt: string;
  kind: "pack" | "membership";
  userId: string;
  userEmail: string | null;
  userDisplayName: string | null;
  stripePaymentIntentId: string;
  stripeInvoiceId: string | null;
  amountCents: number;
  currency: string;
  livemode: boolean;
  creditsGranted: number;
  creditsUnspent: number;
  refundedCents: number;
  disputedCents: number;
  disputeOpen: boolean;
  suggestedRefundCents: number;
}

const PAGE_SIZE = 25;

function money(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(cents / 100);
}

export function CreditPurchases() {
  const [rows, setRows] = useState<CreditPurchaseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (search) params.set("search", search);
    try {
      const res = await fetch(`/api/admin/credit-purchases?${params.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Failed to load (HTTP ${res.status})`);
      const body = (await res.json()) as { rows: CreditPurchaseRow[]; total: number };
      setRows(body.rows);
      setTotal(body.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => { void load(); }, [load]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <section className="bg-card border border-border rounded-lg p-4 space-y-3" aria-labelledby="credit-purchases-heading">
      <div>
        <h2 id="credit-purchases-heading" className="font-display text-lg uppercase tracking-wide text-foreground">Credit purchases</h2>
        <p className="text-xs text-muted-foreground mt-1">
          Each payment that bought credits: a pack, or a membership invoice. The suggested refund is the price times the share of its credits still unspent.
          Issue a refund in Stripe; the credits it covers are taken back when Stripe reports it.
        </p>
      </div>
      <form
        className="flex gap-2"
        onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(searchInput.trim()); }}
      >
        <input
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Email, name or user id"
          aria-label="Search credit purchases"
          className="flex-1 h-8 px-2 rounded-sm border border-border bg-background text-sm"
        />
        <Button type="submit" size="sm" variant="outline" className="h-8 gap-1"><Search className="w-3.5 h-3.5" /> Search</Button>
      </form>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      {loading && rows.length === 0 ? (
        <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No credit purchases{search ? " match that search" : " yet"}.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="credit-purchases-table">
            <thead>
              <tr className="text-left text-xs uppercase text-muted-foreground border-b border-border">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Member</th>
                <th className="py-2 pr-3">Bought</th>
                <th className="py-2 pr-3 text-right">Paid</th>
                <th className="py-2 pr-3 text-right">Credits granted</th>
                <th className="py-2 pr-3 text-right">Unspent</th>
                <th className="py-2 pr-3 text-right">Refunded / disputed</th>
                <th className="py-2 pr-3 text-right">Suggested refund</th>
                <th className="py-2">Stripe</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-border/50 align-top">
                  <td className="py-2 pr-3 whitespace-nowrap">{new Date(r.createdAt).toLocaleDateString()}</td>
                  <td className="py-2 pr-3">
                    <div className="text-foreground">{r.userDisplayName ?? r.userEmail ?? r.userId}</div>
                    {r.userEmail && r.userDisplayName && <div className="text-xs text-muted-foreground">{r.userEmail}</div>}
                  </td>
                  <td className="py-2 pr-3">{r.kind === "pack" ? "Credit pack" : "Membership"}{!r.livemode && <span className="ml-1 text-xs text-muted-foreground">(test)</span>}</td>
                  <td className="py-2 pr-3 text-right">{money(r.amountCents, r.currency)}</td>
                  <td className="py-2 pr-3 text-right">{r.creditsGranted}</td>
                  <td className="py-2 pr-3 text-right">{r.creditsUnspent}</td>
                  <td className="py-2 pr-3 text-right">
                    {money(r.refundedCents, r.currency)} / {money(r.disputedCents, r.currency)}
                    {r.disputeOpen && <div className="text-xs text-amber-600">Dispute open</div>}
                  </td>
                  <td className="py-2 pr-3 text-right font-bold text-foreground">{money(r.suggestedRefundCents, r.currency)}</td>
                  <td className="py-2">
                    <a
                      href={stripeDashboardUrl("payments", r.stripePaymentIntentId, { liveMode: r.livemode })}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs underline underline-offset-2"
                    >
                      Payment <ExternalLink className="w-3 h-3" />
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
          <Button size="sm" variant="outline" className="h-7" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button size="sm" variant="outline" className="h-7" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      )}
    </section>
  );
}
