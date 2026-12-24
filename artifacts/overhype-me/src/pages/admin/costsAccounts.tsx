/**
 * @purpose The Costs page's list of accounts whose uncovered AI spending reached $5 today: what each spent, the figure it stops at, whether it is stopped, and its member sheet
 * @subsystem cost-ledger
 *
 * Plan docs/plans/PLAN_AI_SPEND_ALERT.md, PI-7. Its own load, as the pause's:
 * a failure here never hides the figures or the pause.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/Button";
import { usd } from "./costsFormat";
import { Scroller } from "@/components/ui/Scroller";

interface AccountRow {
  userId: string;
  email: string | null;
  spentUsd: number;
  stopUsd: number;
  stopped: boolean;
}

export function AccountsTodayPanel() {
  const [accounts, setAccounts] = useState<AccountRow[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await fetch("/api/admin/costs/accounts-today", { credentials: "include" });
      const body = (await res.json()) as { accounts?: AccountRow[] };
      if (!res.ok || !Array.isArray(body.accounts)) throw new Error(`HTTP ${res.status}`);
      setAccounts(body.accounts);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return (
    <section id="accounts-today" className="p-4 rounded-lg border flex flex-col gap-2 scroll-mt-4" data-testid="costs-accounts-today" aria-busy={!accounts && !failed}>
      <h2 className="text-sm font-semibold">Accounts using the most AI today</h2>
      <p className="text-xs text-muted-foreground">
        Accounts whose uncovered AI spending reached $5 today (UTC). Your phone rings once for each, and again if one stops: past its daily stop an account's new AI work waits until tomorrow, and nobody else is affected.
      </p>
      {failed && (
        <div className="flex flex-col gap-2" role="alert">
          <p className="text-xs text-destructive">Today's accounts could not be loaded.</p>
          <Button variant="outline" size="sm" className="self-start" onClick={() => void load()}>Retry</Button>
        </div>
      )}
      {!failed && !accounts && <div className="h-8 rounded bg-muted animate-pulse" />}
      {!failed && accounts?.length === 0 && <p className="text-sm">No account has reached $5 today.</p>}
      {!failed && accounts && accounts.length > 0 && (
        <Scroller axis="x">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1 pr-3">Account</th>
                <th className="py-1 pr-3 text-right">Spent today</th>
                <th className="py-1 pr-3 text-right">Daily stop</th>
                <th className="py-1">New AI work</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.userId} className="border-t" data-testid={`costs-account-${a.userId}`}>
                  <td className="py-1 pr-3"><Link href={`/admin/users?member=${encodeURIComponent(a.userId)}&tab=billing`} className="underline">{a.email ?? a.userId}</Link></td>
                  <td className="py-1 pr-3 text-right font-mono">{usd(a.spentUsd)}</td>
                  <td className="py-1 pr-3 text-right font-mono">{usd(a.stopUsd)}</td>
                  <td className={`py-1 ${a.stopped ? "font-semibold text-destructive" : ""}`}>{!a.stopped ? "Running" : a.stopUsd === 0 ? "Stopped: turned off" : "Stopped until tomorrow"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroller>
      )}
    </section>
  );
}
