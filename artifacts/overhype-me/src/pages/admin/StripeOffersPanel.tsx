/**
 * @purpose The admin Billing page's Offers panel (launch Phase 17, Plan 2, increment 2a, section B3): each Stripe account this environment can reach, named in words, compared with the approved launch offers — per offer whether it matches, is missing or differs and in what; every other price on sale with a catalogue tag; products whose default price or sharing must change; payment links that sell a price to be retired; product wording that contradicts a price; and, for the account the app sells from, whether the app's copy of the catalogue is in step. Read-only.
 * @subsystem payments
 *
 * A comparison that could not read Stripe says so, never "nothing differs".
 * Making an account match (apply) arrives with increment 2b.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { formatAmount } from "@/components/subscriptionHelpers";

export interface Target {
  target: "test" | "live";
  label: string;
  mode: "test" | "live";
  active: boolean;
  accountId: string | null;
}

interface Offer {
  key: "pack" | "monthly" | "annual";
  label: string;
  unitAmount: number;
  interval: "month" | "year" | null;
  hy: number;
}

interface PriceRef {
  priceId: string;
  productId: string;
  productName: string;
  unitAmount: number | null;
  currency: string;
  interval: string | null;
}

export type Comparison =
  | {
      readable: true;
      readAt: string;
      offers: Array<{ offer: Offer["key"]; status: "matches" | "missing" | "differs"; matched: PriceRef | null; differing: Array<PriceRef & { fields: string[] }> }>;
      extras: Array<PriceRef & { reason: "duplicate" | "not_an_offer" }>;
      products: Array<{ productId: string; name: string; defaultPrice: string | null; defaultIsObsolete: boolean; shared: boolean }>;
      paymentLinks: Array<{ id: string; url: string; priceIds: string[] }>;
      wording: Array<{ productId: string; name: string; field: "description" | "unit_label"; says: string }>;
      mirror: { inStep: boolean; behind: Array<{ priceId: string; stripe: string; mirror: string }> } | null | undefined;
      matchesDefinition: boolean;
    }
  | { readable: false; readAt: string; reason: string };

const FIELD_WORDS: Record<string, string> = {
  amount: "amount",
  currency: "currency",
  billing: "billing (quantity transform, tiers, chosen amount or metered)",
  product_name: "product name",
  hy: "Hypium granted",
  price_archived: "price archived",
  product_archived: "product archived",
};

function money(unitAmount: number | null, currency: string, interval: string | null): string {
  if (unitAmount == null) return "no fixed amount";
  const base = formatAmount(unitAmount, currency);
  return interval ? `${base} a ${interval}` : `${base} once`;
}

const offerPrice = (o: Offer) => money(o.unitAmount, "usd", o.interval);

/** "Production sandbox (test mode)": the account and its mode, as the screen names every target. */
export const targetWords = (t: Target) => `${t.label} (${t.mode} mode)`;

export function StripeOffersPanel({ onActiveComparison }: { onActiveComparison?: (matches: boolean | null) => void }) {
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [selected, setSelected] = useState<Target["target"] | null>(null);
  const [results, setResults] = useState<Partial<Record<Target["target"], Comparison>>>({});
  const [comparing, setComparing] = useState<Target["target"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A response that lands after this panel is gone (the mode changed and the page keyed a new one) changes nothing.
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  const compare = useCallback(async (target: Target["target"]) => {
    setComparing(target);
    setError(null);
    try {
      const res = await fetch(`/api/admin/stripe/catalogue/compare?target=${target}`, { credentials: "include", cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!mounted.current) return;
      if (!res.ok) { setError(body?.error ?? "The comparison could not be made."); return; }
      const comparison = body.comparison as Comparison;
      const info = body.target as Target;
      setResults((r) => ({ ...r, [target]: comparison }));
      // Whether this account is selling now is the server's answer at this read, not the list's from opening.
      setTargets((ts) => ts?.map((t) => (t.target === info.target ? info : info.active ? { ...t, active: false } : t)) ?? ts);
      // The account selling now matches only on a readable comparison whose mirror was read and agrees.
      if (info.active) onActiveComparison?.(comparison.readable ? comparison.matchesDefinition && comparison.mirror?.inStep === true : null);
    } catch {
      if (mounted.current) setError("The comparison could not be made. Check your connection and press Compare again.");
    } finally {
      if (mounted.current) setComparing(null);
    }
  }, [onActiveComparison]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/admin/stripe/catalogue", { credentials: "include", cache: "no-store" });
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) { setError(body?.error ?? "The Stripe accounts could not be listed."); return; }
        setTargets(body.targets);
        setOffers(body.offers);
        const active = (body.targets as Target[]).find((t) => t.active) ?? body.targets[0];
        if (active) {
          setSelected(active.target);
          void compare(active.target);
        }
      } catch {
        if (!cancelled) setError("The Stripe accounts could not be listed. Check your connection and reload the page.");
      }
    })();
    return () => { cancelled = true; };
  }, [compare]);

  const target = targets?.find((t) => t.target === selected) ?? null;
  const result = selected ? results[selected] : undefined;
  const offerOf = (key: Offer["key"]) => offers.find((o) => o.key === key);

  return (
    <div className="space-y-4 text-sm" data-testid="stripe-offers">
      <p className="text-muted-foreground">
        The approved launch offers: {offers.map((o) => `${o.label} ${offerPrice(o)} with ${o.hy} Hy`).join("; ")}.
        Each account below is read directly from Stripe and compared with them. Nothing here changes Stripe.
      </p>

      {error && (
        <div className="bg-destructive/10 border border-destructive/30 text-destructive rounded-lg p-3 flex items-center gap-2" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {!targets && !error && <BusyLabel>Listing the Stripe accounts…</BusyLabel>}

      {targets && (
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Stripe account">
          {targets.map((t) => (
            <Button
              key={t.target}
              variant={t.target === selected ? "primary" : "outline"}
              size="sm"
              role="tab"
              aria-selected={t.target === selected}
              onClick={() => { setSelected(t.target); if (!results[t.target]) void compare(t.target); }}
            >
              {targetWords(t)}{t.active ? " · selling now" : ""}
            </Button>
          ))}
          {target && (
            <Button variant="outline" size="sm" className="gap-1" onClick={() => void compare(target.target)} disabled={comparing !== null}>
              <RefreshCw className="w-3 h-3" /> Compare again
            </Button>
          )}
        </div>
      )}

      {target && comparing === target.target && <BusyLabel>Reading {targetWords(target)} from Stripe…</BusyLabel>}

      {target && result && comparing !== target.target && (
        result.readable === false ? (
          <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-3" role="alert" data-testid="stripe-offers-unreadable">
            <p className="font-semibold text-destructive">Stripe could not be read for {targetWords(target)}.</p>
            <p className="text-muted-foreground mt-1">This is not a difference: nothing is known about this account's offers until a read succeeds. {result.reason}</p>
          </div>
        ) : (
          <div className="space-y-4">
            <p className={result.matchesDefinition ? "text-foreground" : "text-amber-400"} data-testid="stripe-offers-verdict">
              {result.matchesDefinition
                ? `${targetWords(target)} sells exactly the approved offers.`
                : `${targetWords(target)} does not match the approved offers yet.`}
              <span className="text-muted-foreground"> Read {new Date(result.readAt).toLocaleString()}.</span>
            </p>

            <ul className="space-y-2" aria-label="Offers">
              {result.offers.map((o) => {
                const def = offerOf(o.offer);
                return (
                  <li key={o.offer} className="border border-border rounded-md p-3" data-testid={`stripe-offer-${o.offer}`}>
                    <div className="flex items-start gap-2">
                      {o.status === "matches" ? <CheckCircle className="w-4 h-4 text-green-400 shrink-0 mt-0.5" /> : <XCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />}
                      <div className="min-w-0">
                        <p className="font-semibold text-foreground">
                          {def?.label ?? o.offer}: {o.status}
                        </p>
                        {def && <p className="text-muted-foreground">Approved: {offerPrice(def)}, {def.hy} Hy.</p>}
                        {o.matched && <p className="font-mono text-xs break-all">{o.matched.priceId} · {o.matched.productName}</p>}
                        {o.status === "missing" && <p className="text-muted-foreground">No price on sale has this offer's shape.</p>}
                        {o.differing.map((d) => (
                          <p key={d.priceId} className="text-muted-foreground break-words">
                            <span className="font-mono text-xs">{d.priceId}</span> ({d.productName}, {money(d.unitAmount, d.currency, d.interval)}) differs in: {d.fields.map((f) => FIELD_WORDS[f] ?? f).join(", ")}.
                          </p>
                        ))}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            {result.extras.length > 0 && (
              <div>
                <p className="font-semibold text-foreground">Also on sale with a catalogue tag</p>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {result.extras.map((x) => (
                    <li key={x.priceId} className="break-words">
                      <span className="font-mono text-xs">{x.priceId}</span> ({x.productName}, {money(x.unitAmount, x.currency, x.interval)}): {x.reason === "duplicate" ? "a second copy of an offer" : "not one of the launch offers"}.
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.products.some((p) => p.defaultIsObsolete || p.shared) && (
              <div>
                <p className="font-semibold text-foreground">Products to adjust</p>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {result.products.filter((p) => p.defaultIsObsolete || p.shared).map((p) => (
                    <li key={p.productId} className="break-words">
                      {p.name} (<span className="font-mono text-xs">{p.productId}</span>):
                      {p.defaultIsObsolete ? ` its default price ${p.defaultPrice} is not the offer price, and must move before that price is archived.` : ""}
                      {p.shared ? " it carries an offer price beside a price to retire." : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.paymentLinks.length > 0 && (
              <div>
                <p className="font-semibold text-foreground">Payment links selling a price to retire</p>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {result.paymentLinks.map((l) => (
                    <li key={l.id} className="break-words"><span className="font-mono text-xs">{l.id}</span> ({l.url}) sells {l.priceIds.join(", ")}.</li>
                  ))}
                </ul>
              </div>
            )}

            {result.wording.length > 0 && (
              <div>
                <p className="font-semibold text-foreground">Product wording that contradicts a price</p>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {result.wording.map((w, i) => (
                    <li key={`${w.productId}-${i}`}>{w.name}'s {w.field === "unit_label" ? "unit label" : "description"} says "{w.says}".</li>
                  ))}
                </ul>
              </div>
            )}

            {result.mirror !== undefined && (
              <div data-testid="stripe-offers-mirror">
                <p className="font-semibold text-foreground">The app's copy of this catalogue (Pricing reads it)</p>
                {result.mirror === null ? (
                  <p className="text-destructive">The app's copy could not be read.</p>
                ) : result.mirror.inStep ? (
                  <p className="text-muted-foreground">In step with Stripe.</p>
                ) : (
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {result.mirror.behind.map((b) => (
                      <li key={b.priceId} className="break-words"><span className="font-mono text-xs">{b.priceId}</span>: Stripe says {b.stripe}; the app's copy says {b.mirror}.</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
}
