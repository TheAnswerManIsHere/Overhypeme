/**
 * @purpose The member's Credits card on their own Profile page (Issue #1461, plan PLAN_MEMBER_CREDIT_HISTORY.md): their balance and every change to it in plain words, newest first, with the balance after each line. Every answer replaces what is shown, so the balance and the lines are always one reading of the ledger (scope C3); the card re-reads while it is on screen, so a membership's credits, granted after the payment confirms, appear on their own (scope C4).
 * @subsystem membership
 */
import { useState } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins, Loader2 } from "lucide-react";
import { MEMBER_CREDIT_PAGE, memberCreditLineWords, type MemberCreditStatement } from "@workspace/api-zod";
import { Button } from "@/components/ui/Button";

/** The query key every Credits re-read shares, so Profile's membership confirmation can ask for a fresh one. */
export const MY_CREDITS_QUERY_KEY = ["my-credits"] as const;

/** How often the card re-reads while it is on screen (scope C4). */
export const CREDITS_REFRESH_MS = 30_000;

async function fetchStatement(limit: number): Promise<MemberCreditStatement> {
  const res = await fetch(`/api/me/credits?limit=${limit}`, { credentials: "include" });
  const body = (await res.json().catch(() => ({}))) as MemberCreditStatement & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

const signed = (n: number): string => (n > 0 ? `+${n}` : n === 0 ? "±0" : `−${Math.abs(n)}`);
const credits = (n: number): string => `${n} ${Math.abs(n) === 1 ? "credit" : "credits"}`;

export function CreditsCard() {
  const queryClient = useQueryClient();
  const [limit, setLimit] = useState(MEMBER_CREDIT_PAGE);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const statement = (n: number) => ({ queryKey: [...MY_CREDITS_QUERY_KEY, n], queryFn: () => fetchStatement(n) });
  const q = useQuery({ ...statement(limit), refetchInterval: CREDITS_REFRESH_MS, refetchOnMount: "always" });
  const data = q.data;

  // The deeper reading is fetched first and shown only once it arrives, whole:
  // a failure leaves the lines already shown in place.
  async function showMore() {
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      await queryClient.fetchQuery(statement(limit + MEMBER_CREDIT_PAGE));
      setLimit(limit + MEMBER_CREDIT_PAGE);
    } catch {
      setMoreFailed(true);
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="bg-card border-2 border-border p-6 rounded-sm shadow mb-8" data-testid="profile-credits">
      <h2 className="font-display text-xl uppercase tracking-wide text-foreground mb-4 border-b border-border pb-4 flex items-center gap-2">
        <Coins className="w-5 h-5 text-primary" /> Credits
      </h2>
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
              A refund or payment dispute can take back credits you have already used. New credits pay that off first, so a new picture waits until your balance is above zero.
            </p>
          )}
          {data.lines.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No credit changes yet.</p>
          ) : (
            <ol className="mt-4 divide-y divide-border border-y border-border" data-testid="profile-credits-lines">
              {data.lines.map((line) => {
                const words = memberCreditLineWords(line);
                const factId = line.picture?.factId ?? null;
                return (
                  <li key={line.id} className="py-2.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 items-baseline" data-testid="profile-credits-line">
                    <span className="text-sm text-foreground">
                      {factId !== null ? <Link href={`/facts/${factId}`} className="underline underline-offset-2 hover:text-primary">{words}</Link> : words}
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
    </div>
  );
}
