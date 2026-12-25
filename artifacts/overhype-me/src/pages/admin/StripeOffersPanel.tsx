/**
 * @purpose The admin Billing page's Offers panel (launch Phase 17, Plan 2, increments 2a and 2b, sections B3 and B5): each Stripe account this environment can reach, named in words, compared with the approved launch offers — per offer whether it matches, is missing or differs and in what; every other price on sale with a catalogue tag; products whose default price or sharing must change; payment links that sell a price to be retired; product wording that contradicts a price; and, for the account the app sells from, whether the app's copy of the catalogue is in step — and Apply, which makes the account match after the admin reads what it will do and types the account's name.
 * @subsystem payments
 *
 * A comparison that could not read Stripe says so, never "nothing differs".
 * Comparing never changes Stripe; only Apply does, and only once confirmed.
 */
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, RefreshCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { Input } from "@/components/ui/Input";
import { formatAmount } from "@/components/subscriptionHelpers";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";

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

interface ApplyChange { kind: string; id: string; words: string }
interface MirrorRefresh {
  refreshed: string[];
  failed: Array<{ id: string; reason: string }>;
  after: { inStep: boolean; behind: Array<{ priceId: string }> } | null;
}
/** What the server answered an apply with (`lib/stripeCatalogue/apply.ts`). */
export type ApplyResult =
  | { status: "unreadable"; reason: string }
  | { status: "applied" | "nothing_to_do"; changes: ApplyChange[]; mirror: MirrorRefresh | null; leftForAPerson: string[] }
  | { status: "failed"; changes: ApplyChange[]; step: string; reason: string; mirror: MirrorRefresh | null };
/** An apply's outcome on screen: the server's result, or why the request itself was refused. */
type ApplyOutcome = { result: ApplyResult } | { refused: string };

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
  const [applying, setApplying] = useState<Target["target"] | null>(null);
  const [outcomes, setOutcomes] = useState<Partial<Record<Target["target"], ApplyOutcome>>>({});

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

  const apply = useCallback(async (t: Target, confirm: string) => {
    setApplying(t.target);
    setOutcomes((o) => ({ ...o, [t.target]: undefined }));
    let outcome: ApplyOutcome;
    try {
      const res = await fetch("/api/admin/stripe/catalogue/apply", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: t.target, confirm }),
      });
      const body = await res.json().catch(() => null);
      outcome = res.ok && body?.result
        ? { result: body.result as ApplyResult }
        : { refused: body?.error ?? "The apply could not be run. Compare again to see what, if anything, changed." };
    } catch {
      outcome = { refused: "The apply's answer did not arrive. Something may have changed: press Compare again to see where the account stands." };
    }
    if (!mounted.current) return;
    setOutcomes((o) => ({ ...o, [t.target]: outcome }));
    setApplying(null);
    // What the account holds now, read afresh, whatever the apply's answer was.
    void compare(t.target);
  }, [compare]);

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
        Each account below is read directly from Stripe and compared with them. Comparing never changes Stripe; Apply does, only after you read what it will do and type the account's name.
      </p>

      {error && (
        <div className="bg-destructive/10 border border-destructive/30 text-destructive rounded-lg p-3 flex items-center gap-2" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {!targets && !error && <BusyLabel>Listing the Stripe accounts…</BusyLabel>}

      {targets && (
        <div className="flex flex-wrap items-center gap-2" role="tablist" onKeyDown={rovingKeys} aria-label="Stripe account">
          {targets.map((t, i) => (
            <Button
              key={t.target}
              variant={t.target === selected ? "primary" : "outline"}
              size="sm"
              role="tab"
              aria-selected={t.target === selected}
              tabIndex={rovingTabIndex(selected ? t.target === selected : i === 0)}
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

      {target && outcomes[target.target] && <ApplyOutcomeView target={target} outcome={outcomes[target.target]!} />}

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

            <ApplySection
              key={target.target}
              target={target}
              comparison={result}
              offers={offers}
              applying={applying === target.target}
              disabled={applying !== null || comparing !== null}
              onApply={(confirm) => void apply(target, confirm)}
            />
          </div>
        )
      )}
    </div>
  );
}

type Readable = Extract<Comparison, { readable: true }>;

/**
 * Apply (B5): what it will do, in words, before the admin is asked to type the
 * account's name. Shown only when there is something to do: an offer not on
 * sale as approved, another tagged price on sale, or the app's copy behind.
 */
function ApplySection({ target, comparison, offers, applying, disabled, onApply }: {
  target: Target;
  comparison: Readable;
  offers: Offer[];
  applying: boolean;
  disabled: boolean;
  onApply: (confirm: string) => void;
}) {
  const [confirm, setConfirm] = useState("");
  const inputId = useId();
  const toCreate = comparison.offers.filter((o) => o.status !== "matches").map((o) => offers.find((d) => d.key === o.offer)).filter((o): o is Offer => !!o);
  const toRetire = [...comparison.offers.flatMap((o) => o.differing), ...comparison.extras];
  const mirrorBehind = !!comparison.mirror && !comparison.mirror.inStep;
  if (toCreate.length === 0 && toRetire.length === 0 && !mirrorBehind) return null;
  const confirmed = confirm.trim() === target.label;

  return (
    <section className="border border-border rounded-md p-3 space-y-3" aria-labelledby={`${inputId}-title`} data-testid="stripe-offers-apply">
      <p id={`${inputId}-title`} className="font-semibold text-foreground">Make {targetWords(target)} match the approved offers</p>
      {target.mode === "live" && (
        <p className="text-amber-400" data-testid="stripe-offers-apply-live">
          This is the live account: applying here changes what real buyers can be sold. Apply to it only with David's go-ahead for this apply.
        </p>
      )}
      <div className="text-muted-foreground space-y-2">
        <p>Pressing Apply will, in this order:</p>
        <ol className="list-decimal pl-5 space-y-1">
          {toCreate.length > 0 && (
            <li>
              Create {toCreate.map((o) => `${o.label} at ${offerPrice(o)} with ${o.hy} Hy`).join("; ")}, reusing a product that already fits, and check each is on sale as approved before anything is retired.
            </li>
          )}
          {toRetire.length > 0 && (
            <li>
              Take off sale (archive, never delete) {toRetire.map((x) => `${x.priceId} (${x.productName}, ${money(x.unitAmount, x.currency, x.interval)})`).join("; ")}.
              {" "}Where one is its product's default price and nothing approved is on that product, the product is archived instead, keeping its name and details, because Stripe will not archive a default price.
            </li>
          )}
          {target.active && (
            <li>Refresh the app's copy of this catalogue from Stripe, so Pricing shows exactly what is on sale.</li>
          )}
        </ol>
        {comparison.paymentLinks.length > 0 && (
          <p className="text-amber-400">
            Payment links that sell a price it archives will stop selling it: {comparison.paymentLinks.map((l) => `${l.id} (${l.url})`).join("; ")}.
          </p>
        )}
        {comparison.wording.length > 0 && (
          <p>Apply does not edit product wording; change the wording listed above in Stripe's dashboard.</p>
        )}
        <p>
          It never touches a subscription, a customer, a payment or a product without an Overhype.me tag. Anything already sold keeps the terms it was sold at, and renews on them.
          {!target.active && " The app is not selling from this account now, so its copy of the catalogue is left alone."}
        </p>
      </div>
      <div className="space-y-2">
        <label htmlFor={inputId} className="block text-foreground">
          To apply, type <span className="font-mono">{target.label}</span> exactly:
        </label>
        <Input
          id={inputId}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          disabled={applying}
          data-testid="stripe-offers-apply-confirm"
        />
        <Button size="sm" onClick={() => onApply(confirm)} disabled={!confirmed || disabled} data-testid="stripe-offers-apply-button">
          {applying ? <BusyLabel>Applying to {target.label}… keep this page open</BusyLabel> : `Apply to ${target.label}`}
        </Button>
      </div>
    </section>
  );
}

/** What the last apply to this account did, in words, kept on screen beside the fresh comparison. */
function ApplyOutcomeView({ target, outcome }: { target: Target; outcome: ApplyOutcome }) {
  if ("refused" in outcome) {
    return (
      <div className="bg-destructive/10 border border-destructive/30 text-destructive rounded-lg p-3" role="alert" data-testid="stripe-offers-apply-outcome">
        {outcome.refused}
      </div>
    );
  }
  const r = outcome.result;
  if (r.status === "unreadable") {
    return (
      <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-3" role="alert" data-testid="stripe-offers-apply-outcome">
        <p className="font-semibold text-destructive">Stripe could not be read for {targetWords(target)}, so nothing was changed.</p>
        <p className="text-muted-foreground mt-1">{r.reason}</p>
      </div>
    );
  }
  const failed = r.status === "failed";
  return (
    <div className={`rounded-lg p-3 border ${failed ? "bg-destructive/10 border-destructive/30" : "border-border"}`} role="status" data-testid="stripe-offers-apply-outcome">
      <p className={`font-semibold ${failed ? "text-destructive" : "text-foreground"}`}>
        {r.status === "applied" && `Applied to ${targetWords(target)}.`}
        {r.status === "nothing_to_do" && `${targetWords(target)} already sold exactly the approved offers: nothing was changed in Stripe.`}
        {r.status === "failed" && `Apply stopped part-way, while trying to ${r.step}: ${r.reason}`}
      </p>
      {r.changes.length > 0 && (
        <>
          <p className="text-muted-foreground mt-2">{failed ? "What it did before stopping:" : "What it changed in Stripe:"}</p>
          <ul className="list-disc pl-5 text-muted-foreground break-words">
            {r.changes.map((c, i) => <li key={`${c.id}-${i}`}>{c.words}</li>)}
          </ul>
        </>
      )}
      {failed && (
        <p className="text-muted-foreground mt-2">
          {r.changes.length === 0 ? "Nothing was changed. " : ""}It is safe to press Apply again: it reads the account afresh and carries on from where it is. Nothing was retired before every approved offer was on sale.
        </p>
      )}
      {r.mirror && (
        <p className="text-muted-foreground mt-2">
          The app's copy of this catalogue: {r.mirror.refreshed.length} object(s) refreshed from Stripe
          {r.mirror.failed.length > 0 ? `; ${r.mirror.failed.length} could not be (${r.mirror.failed.map((f) => `${f.id}: ${f.reason}`).join("; ")}), so press Apply again` : ""}.
          {" "}{r.mirror.after === null ? "Its state afterwards could not be read." : r.mirror.after.inStep ? "It is now in step with Stripe." : `It still disagrees on ${r.mirror.after.behind.length} price(s).`}
        </p>
      )}
      {"leftForAPerson" in r && r.leftForAPerson.length > 0 && (
        <ul className="list-disc pl-5 text-amber-400 mt-2">
          {r.leftForAPerson.map((w) => <li key={w}>{w}</li>)}
        </ul>
      )}
    </div>
  );
}
