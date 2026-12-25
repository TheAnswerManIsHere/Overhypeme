/**
 * @purpose The pricing page (#1447): what an AI Image is and that the first one is free, the three offers (Free, a Hypium pack, Legendary monthly or annual — monthly first and recommended) with their prices, billing terms and savings computed from Stripe's catalogue (Phase 17, Plan 2, B7: no cost per picture), and the signed-in account's balance and membership, all on the first screen of a phone or a desktop.
 * @subsystem membership
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { HypiumCoin } from "@/components/ui/HypiumCoin";
import { HY, HYPIUM, HYPIUM_PACK, hy } from "@/lib/creditWord";
import { Link, useSearch } from "wouter";
import { ArrowLeft, Check, Loader2, Lock } from "lucide-react";
import { signupHrefHere } from "@/lib/safe-return-to";
import { useAuth } from "@workspace/replit-auth-web";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { PackConfirmation, usePackCheckout } from "@/components/pricing/CreditPacks";
// Q8's credit-loss line, stated once beneath every purchase control on the page.
import { CREDITS_NOT_REFUNDED } from "@/components/pricing/purchaseCopy";
import { LEGENDARY_GIST, LEGENDARY_GIST_TAIL, LEGENDARY_PERKS, LEGENDARY_REDO_SHORT } from "@/components/pricing/legendaryPerks";
import { useAccountSummary } from "@/components/pricing/useAccountSummary";
import { CREDITS_TARGET_ID, useCreditsLanding } from "@/lib/creditsLanding";
import { returnFromSearch } from "@/lib/pricingRoute";
import { formatDollars, packMultipleWords, pricingOffers, type PaidOffer, type StripePlan } from "./pricingPlans";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { HelpTip } from "@/components/help/HelpTip";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";

type Catalogue = { state: "loading" } | { state: "failed" } | { state: "loaded"; plans: StripePlan[] };
type Interval = "month" | "year";


function useCatalogue() {
  const [catalogue, setCatalogue] = useState<Catalogue>({ state: "loading" });
  const load = useCallback(() => {
    setCatalogue({ state: "loading" });
    fetch("/api/stripe/plans")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { plans?: StripePlan[] }) => {
        // The plans route answers its own failures with `200 { plans: [] }`, so
        // an empty catalogue cannot be told from a failed one: both read as
        // unavailable, never as "nothing is sold".
        const plans = d.plans ?? [];
        setCatalogue(plans.length > 0 ? { state: "loaded", plans } : { state: "failed" });
      })
      .catch(() => setCatalogue({ state: "failed" }));
  }, []);
  useEffect(load, [load]);
  return { catalogue, retry: load };
}

interface OfferCardProps {
  /** A "?" beside the offer's name (launch Phase 13, increment 5). */
  tip?: React.ReactNode;
  id?: string;
  testId: string;
  name: string;
  /** The Hypium coin beside the name: a stack on the pack, thick on Legendary (A4). */
  icon?: ReactNode;
  featured?: boolean;
  badge?: string;
  control?: ReactNode;
  gist: ReactNode;
  price: ReactNode;
  /** How it is billed and ended, in plain words, under the price. */
  terms?: string;
  action: ReactNode;
}

/** One offer: a compact row on a phone, a column from tablet width up. */
function OfferCard({ id, testId, name, icon, featured, badge, control, gist, price, terms, action, tip }: OfferCardProps) {
  return (
    <div
      id={id}
      data-testid={testId}
      className={`relative flex gap-3 rounded-[14px] border bg-card p-3 md:flex-col md:gap-4 md:p-6 scroll-mt-24 ${featured ? "border-primary shadow-[0_0_24px_rgba(249,115,22,0.18)]" : "border-border"}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {icon}
          <h2 className={`font-display uppercase tracking-tight text-[20px] leading-none md:text-[28px] ${featured ? "text-primary" : "text-foreground"}`}>{name}</h2>
          {tip}
          {/* Orange on the dark card, never white on orange, which fails colour contrast (e2e/a11y/baseline.json cannot grow). */}
          {badge && <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary ring-1 ring-primary">{badge}</span>}
        </div>
        {control && <div className="mt-2">{control}</div>}
        <p className="mt-1.5 text-[12px] leading-snug text-muted-foreground md:text-sm">{gist}</p>
      </div>
      <div className="flex w-[118px] shrink-0 flex-col items-end justify-between gap-1.5 text-right md:w-full md:items-stretch md:text-left">
        <div>
          <div className="font-display text-[24px] leading-none text-foreground md:text-[40px]" data-testid={`${testId}-price`}>{price}</div>
          {terms && <div className="mt-1 text-[11px] font-semibold text-muted-foreground md:text-[13px]" data-testid={`${testId}-terms`}>{terms}</div>}
        </div>
        <div className="w-full">{action}</div>
      </div>
    </div>
  );
}

function IntervalSwitch({ value, onChange }: { value: Interval; onChange: (v: Interval) => void }) {
  const option = (v: Interval, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={value === v}
      tabIndex={rovingTabIndex(value === v)}
      onClick={() => onChange(v)}
      data-testid={`pricing-interval-${v}`}
      className={`rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider transition-colors ${value === v ? "bg-primary/15 text-primary ring-1 ring-primary" : "text-muted-foreground hover:text-foreground"}`}
    >
      {label}
    </button>
  );
  return (
    <div role="radiogroup" onKeyDown={rovingKeys} aria-label="Billing" className="inline-flex rounded-full border border-border bg-background p-0.5">
      {option("month", "Monthly")}
      {option("year", "Annual")}
    </div>
  );
}

/** A link styled as the outline button, so no button sits inside a link. */
const LINK_BUTTON = "flex h-9 w-full items-center justify-center whitespace-nowrap rounded-sm border-2 border-border bg-transparent px-3 font-display text-sm font-medium uppercase tracking-wide text-foreground transition-colors hover:border-primary hover:text-primary";

/** What the card of the plan a member is on says. */
const YOUR_PLAN = "Your current plan";

const placeholder = <span className="text-muted-foreground" aria-label="Loading">—</span>;

function Unavailable({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="text-[11px] text-muted-foreground md:text-sm">
      {text}
      {onRetry && (
        <button type="button" onClick={onRetry} className="ml-1 font-semibold text-primary underline underline-offset-2" data-testid="pricing-retry">Retry</button>
      )}
    </div>
  );
}

/**
 * The button for a paid offer, through every state the catalogue can be in:
 * loading (disabled), failed or empty (unavailable, with a retry), loaded
 * without this offer (not on sale), or the purchase itself.
 */
function PurchaseAction({ catalogue, onRetry, offer, label, testId, onBuy, busyPriceId, variant = "primary" }: {
  catalogue: Catalogue["state"];
  onRetry: () => void;
  offer?: PaidOffer;
  label: string;
  testId: string;
  onBuy: (priceId: string) => void;
  busyPriceId: string | null;
  /** Legendary, the featured offer, is the one filled button; a pack's is outlined, like Free's. */
  variant?: "primary" | "outline";
}) {
  if (catalogue === "loading") return <Button size="sm" className="w-full" disabled>{label}</Button>;
  if (catalogue === "failed") return <Unavailable text="Unavailable right now." onRetry={onRetry} />;
  if (!offer) return <Unavailable text="Not on sale right now." />;
  const busy = busyPriceId === offer.priceId;
  return (
    <PausedWhenReadOnly className="w-full">
      <Button size="sm" variant={variant} className="w-full" onClick={() => onBuy(offer.priceId)} disabled={busy} data-testid={testId}>
        {busy ? <BusyLabel>Loading…</BusyLabel> : label}
      </Button>
    </PausedWhenReadOnly>
  );
}

export default function Pricing() {
  const { isAuthenticated } = useAuth();
  useCreditsLanding();
  // The page they came from inside the app; null when Pricing was opened on its own.
  // Read from the address bar: the router's own copy is decoded, which would split a nested address.
  useSearch();
  const from = returnFromSearch(window.location.search);
  const { catalogue, retry } = useCatalogue();
  const pack = usePackCheckout();
  const account = useAccountSummary(pack.confirming.state === "done" ? pack.confirming.balance : undefined);
  // Monthly is shown first and recommended (Phase 17, Plan 2, Product Intent 4).
  const [interval, setBilling] = useState<Interval>("month");

  const offers = useMemo(() => (catalogue.state === "loaded" ? pricingOffers(catalogue.plans) : null), [catalogue]);
  // The switch's choice, or the one interval on sale when only one is.
  const shownInterval: Interval | undefined = !offers ? undefined
    : (interval === "year" ? offers.annual : offers.monthly) ? interval
    : offers.annual ? "year" : offers.monthly ? "month" : undefined;
  const membershipOffer = shownInterval === "year" ? offers?.annual : shownInterval === "month" ? offers?.monthly : undefined;
  const packOffer = offers?.pack;

  // A Legendary member already has it: their card says so, and drops what is there to sell it (W28, Issue #1566).
  const hasLegendary = account?.isLegendary === true;

  const freeAction = !isAuthenticated
    ? <Link href={signupHrefHere()} className={LINK_BUTTON} data-testid="pricing-free-signup">Sign up</Link>
    : account && !account.isLegendary
      ? <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground md:text-xs" data-testid="pricing-free-current">{YOUR_PLAN}</span>
      : null;

  // Legendary leads with the perks, then its Hy and the saving, every figure computed from the catalogue (B7).
  const credits = membershipOffer?.credits;
  const hyLine = !credits ? null
    : shownInterval === "year"
      ? `${hy(credits)} up front. ${LEGENDARY_REDO_SHORT}${!hasLegendary && offers?.annualSavingsPct ? ` Save ${offers.annualSavingsPct}% versus 12 monthly payments.` : ""}`
      : `${hy(credits)} every month${offers?.monthlyPacks ? ` — ${packMultipleWords(offers.monthlyPacks)}` : ""}. ${LEGENDARY_REDO_SHORT}${!hasLegendary && offers?.monthlySavingsPct ? ` Save ${offers.monthlySavingsPct}% on included ${HY} versus packs.` : ""}`;
  const legendaryGist = membershipOffer && hyLine ? `${LEGENDARY_GIST_TAIL} ${hyLine} ${HY} never expire.` : LEGENDARY_GIST;
  const legendaryTerms = shownInterval === "year" ? "Billed yearly. Cancel any time." : shownInterval === "month" ? "Billed monthly. Cancel any time." : undefined;
  const legendaryBadge = hasLegendary ? YOUR_PLAN
    : shownInterval === "month" ? "Recommended"
    : shownInterval === "year" && offers?.annualSavingsPct ? `Save ${offers.annualSavingsPct}%` : undefined;

  const anyPurchasable = !!packOffer || !!membershipOffer;

  return (
    <Layout>
      <div className="mx-auto max-w-6xl px-4 pb-12 pt-4 md:px-8 md:pt-10" data-testid="pricing-page">
        {/* ── Hero ─────────────────────────────────────────────────────── */}
        <header data-testid="pricing-hero">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h1 className="font-display text-[36px] uppercase leading-[0.95] tracking-tight md:text-[64px]">
              Keep <span className="text-primary">Overhyping.</span>
            </h1>
            {from && (
              <Link href={from} className="inline-flex items-center gap-1 py-1 text-[13px] font-semibold text-primary underline underline-offset-2 hover:text-foreground md:text-sm" data-testid="pricing-back">
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> Back to what you were doing
              </Link>
            )}
          </div>
          <p className="mt-2 max-w-2xl text-[13px] leading-snug text-muted-foreground md:text-base">
            An AI Image is a picture of a friend, or you, starring in a fact, drawn from your photo. {hy(1)} makes one AI Image,{" "}
            <span className="font-semibold text-foreground" data-testid="pricing-free-line">and your first one is free.</span>
          </p>
        </header>

        {/* ── The signed-in account ──────────────────────────────────── */}
        {account && (
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-[12px] border border-border bg-card px-3 py-2 text-[13px] md:mt-5 md:text-sm" data-testid="pricing-account">
            {account.credits !== null && (
              <span data-testid="pricing-account-credits">
                You have{" "}
                <b className="text-foreground">{account.credits === undefined ? <Loader2 aria-label="Loading" className="inline h-3 w-3 animate-spin align-[-2px]" /> : hy(account.credits)}</b>
              </span>
            )}
            {account.membership !== null && (
              <span data-testid="pricing-account-membership">
                Membership: <b className="text-foreground">{account.membership === undefined ? <Loader2 aria-label="Loading" className="inline h-3 w-3 animate-spin align-[-2px]" /> : account.membership}</b>
              </span>
            )}
          </div>
        )}

        {pack.confirming.state !== "idle" && (
          <div className="mt-3 space-y-2">
            <PackConfirmation confirming={pack.confirming} />
          </div>
        )}

        {/* ── The three offers ───────────────────────────────────────── */}
        <div className="mt-3 grid grid-cols-1 gap-2 md:mt-6 md:grid-cols-3 md:gap-4" data-testid="pricing-offers">
          <OfferCard
            testId="pricing-offer-free"
            name="Free"
            gist="Browse and personalise every fact, and make memes with your own photo."
            price="$0"
            terms="First AI Image free"
            action={freeAction}
          />
          <OfferCard
            id={CREDITS_TARGET_ID}
            testId="pricing-offer-pack"
            name={HYPIUM_PACK}
            icon={<HypiumCoin variant="stack" className="h-6 w-6 md:h-8 md:w-8" />}
            tip={<HelpTip passage="hypium-and-membership#what-is-hypium" label={HYPIUM} />}
            gist={`${packOffer?.credits ? hy(packOffer.credits) : HYPIUM}, bought once. ${HY} never expire.`}
            price={packOffer ? formatDollars(packOffer.unitAmount) : placeholder}
            terms={packOffer ? "One payment, no subscription." : undefined}
            action={<PurchaseAction catalogue={catalogue.state} onRetry={retry} offer={packOffer} label="Buy" testId="credit-pack-buy" onBuy={pack.buy} busyPriceId={pack.loadingPriceId} variant="outline" />}
          />
          <OfferCard
            testId="pricing-offer-legendary"
            name="Legendary"
            icon={<HypiumCoin variant="thick" className="h-6 w-6 md:h-8 md:w-8" />}
            featured
            badge={legendaryBadge}
            control={offers?.monthly && offers.annual ? <IntervalSwitch value={interval} onChange={setBilling} /> : undefined}
            gist={legendaryGist}
            price={membershipOffer
              ? <>{formatDollars(membershipOffer.unitAmount)}<span className="ml-0.5 font-sans text-[11px] text-muted-foreground md:text-sm">/{shownInterval === "year" ? "yr" : "mo"}</span></>
              : placeholder}
            terms={legendaryTerms}
            action={hasLegendary
              ? <Link href="/profile#membership" className={LINK_BUTTON} data-testid="pricing-manage-membership">Manage</Link>
              : <PurchaseAction catalogue={catalogue.state} onRetry={retry} offer={membershipOffer} label="Join" testId="pricing-join" onBuy={pack.buy} busyPriceId={pack.loadingPriceId} />}
          />
        </div>

        {anyPurchasable && (
          <p className="mt-2 text-[11px] text-muted-foreground md:mt-4 md:text-xs" data-testid="membership-credits-note">{CREDITS_NOT_REFUNDED}</p>
        )}

        {/* ── Below the first screen: what each offer gives ─────────────── */}
        <section className="mt-10 grid grid-cols-1 gap-6 border-t border-border pt-8 md:grid-cols-3" aria-label="What each offer gives" data-testid="pricing-details">
          <Details title="Free" items={[
            "Browse and personalise every fact, for anyone you like",
            "Vote, comment and submit facts",
            "Memes with your own photo behind the fact",
            "One free AI Image per verified account",
          ]} />
          <Details title={HYPIUM_PACK} items={[
            `${hy(1)} makes one AI Image`,
            `${HY} never expire`,
            "One balance, with or without Legendary",
            "Bought once, no subscription",
            "Up to 99 packs in one payment",
          ]}>
            {offers && offers.packs.length > 1 && (
              <div className="mt-4 space-y-2" data-testid="pricing-other-packs">
                <p className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground">Every pack on sale</p>
                {offers.packs.map((o) => (
                  <div key={o.priceId} className="flex items-center justify-between gap-3 rounded-[10px] border border-border bg-card px-3 py-2">
                    <span className="text-[13px] text-foreground">
                      {o.credits != null && `${hy(o.credits)}, `}{formatDollars(o.unitAmount)}
                    </span>
                    <div className="w-20 shrink-0">
                      <PurchaseAction catalogue="loaded" onRetry={retry} offer={o} label="Buy" testId="credit-pack-buy-other" onBuy={pack.buy} busyPriceId={pack.loadingPriceId} variant="outline" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Details>
          <Details title="Legendary" items={[
            ...(offers?.monthly?.credits ? [`${hy(offers.monthly.credits)} every month on Monthly`] : []),
            ...(offers?.annual?.credits ? [`${hy(offers.annual.credits)} up front on Annual`] : []),
            ...(!offers?.monthly?.credits && !offers?.annual?.credits ? [`${HYPIUM} with every payment`] : []),
            ...LEGENDARY_PERKS,
          ]} />
        </section>

        <p className="mt-8 flex items-center gap-2 text-[12px] text-muted-foreground">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          One balance for all your {HYPIUM}, and {HY} never expire. Billed securely by Stripe. Cancel Legendary any time.
        </p>
      </div>
    </Layout>
  );
}

function Details({ title, items, children }: { title: string; items: string[]; children?: ReactNode }) {
  return (
    <div>
      <h3 className="font-display text-[20px] uppercase tracking-tight text-foreground">{title}</h3>
      <ul className="mt-2 space-y-1.5">
        {items.map((t) => (
          <li key={t} className="flex items-start gap-2 text-[13px] text-muted-foreground">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            {t}
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}
