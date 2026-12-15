/**
 * @purpose The header's Hypium chip (#1502, plan PLAN_PRICING_ENTRY_POINTS.md): a signed-in visitor's Hypium balance beside the avatar, on phone and desktop, and the standing way to buy more — it opens the Hypium pack on the pricing page. It is a link in every state; while the balance is loading or unreadable it shows no number, so an unknown balance never reads as zero. It shares the Credits card's read, so a spend or a purchase refreshes both, and re-reads on the card's interval while on screen.
 * @subsystem membership
 */
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { HypiumCoin } from "@/components/ui/HypiumCoin";
import { CREDITS_REFRESH_MS, creditStatementQuery } from "@/components/account/creditsQuery";
import { HY, HYPIUM } from "@/lib/creditWord";
import { CREDITS_HREF } from "@/lib/creditsLanding";

/** A balance as the chip writes it: whole, with a true minus sign when below zero. */
export function chipBalance(n: number): string {
  return n < 0 ? `−${Math.abs(n)}` : String(n);
}

export function CreditsChip() {
  // One line is the smallest statement the ledger read serves: the chip needs the balance alone.
  // Fresh for one interval, so a tab focus or a header remount does not read again between polls.
  const q = useQuery({ ...creditStatementQuery(1), refetchInterval: CREDITS_REFRESH_MS, staleTime: CREDITS_REFRESH_MS });
  const balance = q.data?.balance;
  const label = balance !== undefined
    ? `${chipBalance(balance)} ${HY}. Get more ${HYPIUM}`
    : `Your ${HYPIUM}. Get more ${HYPIUM}`;

  return (
    <Link
      href={CREDITS_HREF}
      aria-label={label}
      title={label}
      data-testid="nav-credits-chip"
      data-state={balance !== undefined ? "loaded" : q.isError ? "failed" : "loading"}
      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-primary/40 bg-card px-2.5 text-sm font-bold tabular-nums text-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <HypiumCoin variant="soft" className="h-5 w-5" />
      {balance !== undefined ? (
        <span data-testid="nav-credits-balance">{chipBalance(balance)}</span>
      ) : q.isError ? null : (
        <span className="h-3 w-4 animate-pulse rounded-sm bg-muted" aria-hidden="true" />
      )}
    </Link>
  );
}
