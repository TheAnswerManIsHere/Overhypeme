/**
 * @purpose The member's Credits card on their own Profile page (Issue #1461, plan PLAN_MEMBER_CREDIT_HISTORY.md): their balance and every change to it in plain words, newest first, with the balance after each line. Every answer replaces what is shown, so the balance and the lines are always one reading of the ledger (scope C3); the card re-reads while it is on screen, so a membership's credits, granted after the payment confirms, appear on their own (scope C4).
 * @subsystem membership
 */
import { useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins, Loader2, Plus } from "lucide-react";
import { MAX_QUERY_LENGTH, MEMBER_CREDIT_PAGE, memberCreditLineWords } from "@workspace/api-zod";
import { Button } from "@/components/ui/Button";
import { ListFilter } from "@/components/ui/ListFilter";
import { CREDITS_REFRESH_MS, creditStatementQuery, creditsWord } from "@/components/account/creditsQuery";
import { CREDITS_HREF } from "@/lib/creditsLanding";
import { ProfileCard } from "@/components/profile/ProfileGroup";

const signed = (n: number): string => (n > 0 ? `+${n}` : n === 0 ? "±0" : `−${Math.abs(n)}`);
const credits = (n: number): string => `${n} ${creditsWord(n)}`;

export function CreditsCard() {
  const queryClient = useQueryClient();
  const [location, setLocation] = useLocation();
  const search = useSearch();
  // The filter lives in the page address (`?q=`), replaced as it is typed, so reload and Back keep it.
  const filter = (new URLSearchParams(search).get("q") ?? "").slice(0, MAX_QUERY_LENGTH);
  const [limit, setLimit] = useState(MEMBER_CREDIT_PAGE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const q = useQuery({ ...creditStatementQuery(limit, filter), refetchInterval: CREDITS_REFRESH_MS, refetchOnMount: "always", placeholderData: (prev) => prev });
  const data = q.data;

  /** A changed filter starts from its first page. */
  function setFilter(next: string) {
    const p = new URLSearchParams(search);
    if (next.trim()) p.set("q", next); else p.delete("q");
    const qs = p.toString();
    setLimit(MEMBER_CREDIT_PAGE);
    setMoreFailed(false);
    setLocation(`${location}${qs ? `?${qs}` : ""}`, { replace: true });
  }

  // The deeper reading is fetched first and shown only once it arrives, whole:
  // a failure leaves the lines already shown in place.
  async function showMore() {
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      await queryClient.fetchQuery(creditStatementQuery(limit + MEMBER_CREDIT_PAGE, filter));
      setLimit(limit + MEMBER_CREDIT_PAGE);
    } catch {
      setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <ProfileCard
      title="Credits"
      icon={<Coins className="w-5 h-5 text-primary" />}
      testId="profile-credits"
      // Every tier, in every state of the read: the way to more never waits on the balance (#1502).
      action={
        <Link
          href={CREDITS_HREF}
          className="inline-flex h-9 items-center gap-1.5 rounded-sm border-2 border-primary bg-primary px-3 font-display text-sm uppercase tracking-wide text-primary-foreground transition-colors hover:border-orange-600 hover:bg-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          data-testid="profile-credits-get-more"
        >
          <Plus className="w-4 h-4" /> Get more credits
        </Link>
      }
    >
      {!data ? (
        q.isError ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-destructive">Couldn't load your credits.</span>
            <Button variant="outline" size="sm" onClick={() => void q.refetch()}>Try again</Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading your credits…</p>
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Your balance: <span className="font-display text-3xl tracking-wide text-foreground align-middle" data-testid="profile-credits-balance">{credits(data.balance)}</span>
          </p>
          {data.balance < 0 && (
            <p className="mt-2 text-sm text-muted-foreground" data-testid="profile-credits-below-zero">
              A refund or payment dispute can take back credits you have already used. New credits pay that off first, so a new Overhype waits until your balance is above zero.
            </p>
          )}
          <ListFilter
            value={filter}
            onChange={setFilter}
            listName="your credit history"
            matches={filter ? data.matches : null}
            className="mt-4"
          />
          {data.lines.length === 0 ? (
            filter ? (
              <div className="mt-4 flex flex-wrap items-center gap-3 text-sm" data-testid="list-filter-empty">
                <span className="text-muted-foreground">No credit changes match "{filter}".</span>
                <Button variant="outline" size="sm" onClick={() => setFilter("")}>Clear filter</Button>
              </div>
            ) : (
              <p className="mt-4 text-sm text-muted-foreground">No credit changes yet.</p>
            )
          ) : (
            <ol className="mt-4 divide-y divide-border border-y border-border" data-testid="profile-credits-lines">
              {data.lines.map((line) => {
                const words = memberCreditLineWords(line);
                const slug = line.picture?.slug ?? null;
                return (
                  <li key={line.id} className="py-2.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 items-baseline" data-testid="profile-credits-line">
                    <span className="text-sm text-foreground">
                      {slug !== null ? <Link href={`/o/${slug}`} className="underline underline-offset-2 hover:text-primary">{words}</Link> : words}
                    </span>
                    <span className={`text-sm font-bold tabular-nums text-right ${line.credits > 0 ? "text-green-500" : line.credits < 0 ? "text-destructive" : "text-muted-foreground"}`}>
                      {signed(line.credits)}
                    </span>
                    <time className="font-mono text-xs text-muted-foreground" dateTime={line.createdAt}>
                      {new Date(line.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                    </time>
                    <span className="font-mono text-xs text-muted-foreground text-right tabular-nums">balance {line.balanceAfter}</span>
                  </li>
                );
              })}
            </ol>
          )}
          {moreFailed ? (
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <span className="text-destructive">Couldn't load older changes.</span>
              <Button variant="outline" size="sm" onClick={() => void showMore()}>Try again</Button>
            </div>
          ) : data.hasOlder ? (
            <Button variant="outline" size="sm" className="mt-3 gap-2" disabled={loadingMore} onClick={() => void showMore()}>
              {loadingMore && <Loader2 className="w-4 h-4 animate-spin" />} Show more
            </Button>
          ) : null}
        </>
      )}
    </ProfileCard>
  );
}
