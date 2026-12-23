/**
 * @purpose The member's Hypium card (the Credits card in code) on their own Profile page (Issue #1461, plan PLAN_MEMBER_CREDIT_HISTORY.md): their balance and every change to it in plain words, newest first, with the balance after each line. Every answer replaces what is shown, so the balance and the lines are always one reading of the ledger (scope C3); the card re-reads while it is on screen, so a membership's Hypium, granted after the payment confirms, appear on their own (scope C4).
 * @subsystem membership
 */
import { VoiceLine } from "@/components/VoiceLine";
import { useState } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { HypiumCoin } from "@/components/ui/HypiumCoin";
import { MEMBER_CREDIT_PAGE, memberCreditLineWords } from "@workspace/api-zod";
import { Button } from "@/components/ui/Button";
import { ListFilter, ListFilterEmpty } from "@/components/ui/ListFilter";
import { useUrlFilter } from "@/hooks/use-url-filter";
import { CREDITS_REFRESH_MS, creditStatementQuery } from "@/components/account/creditsQuery";
import { HYPIUM, hy } from "@/lib/creditWord";
import { PricingLink } from "@/components/pricing/PricingLink";
import { ProfileCard } from "@/components/profile/ProfileGroup";

const signed = (n: number): string => (n > 0 ? `+${n}` : n === 0 ? "±0" : `−${Math.abs(n)}`);

export function CreditsCard() {
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(MEMBER_CREDIT_PAGE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // The filter lives in the page address (`?q=`); a changed filter starts from its first page.
  const [filter, setFilter] = useUrlFilter(() => { setLimit(MEMBER_CREDIT_PAGE); setMoreFailed(false); });
  // Filtered or not, the card re-reads while on screen, so the balance and its lines stay one fresh reading (scope C3, C4).
  const q = useQuery({
    ...creditStatementQuery(limit, filter),
    refetchInterval: CREDITS_REFRESH_MS,
    refetchOnMount: "always",
    placeholderData: (prev) => prev,
  });
  const data = q.data;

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
      title={HYPIUM}
      icon={<HypiumCoin variant="soft" className="w-5 h-5" />}
      testId="profile-credits"
      // Every tier, in every state of the read: the way to more never waits on the balance (#1502).
      action={
        <PricingLink
          pack
          className="inline-flex h-9 items-center gap-1.5 rounded-sm border-2 border-primary bg-primary px-3 font-display text-sm uppercase tracking-wide text-primary-foreground transition-colors hover:border-orange-600 hover:bg-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          data-testid="profile-credits-get-more"
        >
          <HypiumCoin variant="stack" className="w-4 h-4" /> Get more {HYPIUM}
        </PricingLink>
      }
    >
      {!data ? (
        q.isError ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-destructive">Couldn't load your {HYPIUM}.</span>
            <Button variant="outline" size="sm" onClick={() => void q.refetch()}>Try again</Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading your {HYPIUM}…</p>
        )
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Your balance: <span className="font-display text-3xl tracking-wide text-foreground align-middle" data-testid="profile-credits-balance">{hy(data.balance)}</span>
          </p>
          {data.balance < 0 && (
            <p className="mt-2 text-sm text-muted-foreground" data-testid="profile-credits-below-zero">
              A refund or payment dispute can take back Hypium you have already used. New Hypium pays that off first, so a new Overhype waits until your balance is above zero.
            </p>
          )}
          <ListFilter
            value={filter}
            onChange={setFilter}
            listName="your Hypium history"
            matches={filter ? data.matches : null}
            className="mt-4"
          />
          {data.lines.length === 0 ? (
            filter ? (
              <ListFilterEmpty q={filter} onClear={() => setFilter("")} className="mt-4" />
            ) : (
              <p className="mt-4 text-sm text-muted-foreground"><VoiceLine k="creditsNoHistory" /></p>
            )
          ) : (
            // A fixed-height box showing about five lines, scrolling inside for
            // more (launch Phase 17, increment 7; David's F56): the same height
            // however few lines there are. Focusable so a keyboard can scroll
            // it, and named for a screen reader. A fade sits on the box's bottom
            // edge while there is more below, so it reads as scrollable on a
            // phone, which hides scrollbars: it sticks to the bottom, and at
            // the end of the list it lies under the last line, over nothing.
            <ol
              className="mt-4 h-[18.5rem] overflow-y-auto overscroll-contain divide-y divide-border border-y border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary after:pointer-events-none after:sticky after:bottom-0 after:block after:h-16 after:bg-gradient-to-t after:from-card after:to-transparent after:content-['']"
              tabIndex={0}
              aria-label="Your Hypium history"
              data-testid="profile-credits-lines"
            >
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
