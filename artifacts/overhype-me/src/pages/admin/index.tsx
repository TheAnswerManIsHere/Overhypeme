/**
 * @purpose The admin dashboard: what needs the admin now, most urgent first, with the status strip, the moderation pipeline, spending today and the week's numbers.
 * @subsystem admin-console
 *
 * Launch Phase 13, increment 1 (plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md;
 * the mock-up David approved, Q4 "as drawn", Q5: 1). Every section says when it
 * could not be read; a source that failed never reads as empty, and "Nothing
 * needs you right now" shows only once every source answered.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { EmailCountsPanel } from "@/components/admin/EmailCountsPanel";
import { SeedInvitesTile } from "@/components/admin/SeedInvitesTile";
import { Loader2, RefreshCw } from "lucide-react";
import {
  type DashboardData,
  type NumbersData,
  type Section,
  ago,
  money,
  needsRows, paymentsLine,
  numberTiles,
  pipelineColumns,
  stripTiles,
} from "./dashboardModel";
import { BusyLabel } from "@/components/ui/BusyLabel";

const REFRESH_MS = 60_000;

function useJson<T>(url: string): { data: T | null; error: string | null; loadedAt: Date | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const reload = useCallback(() => {
    fetch(url, { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`);
        return r.json() as Promise<T>;
      })
      .then((d) => { setData(d); setError(null); setLoadedAt(new Date()); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [url]);
  useEffect(() => {
    reload();
    const t = setInterval(() => { if (document.visibilityState === "visible") reload(); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [reload]);
  return { data, error, loadedAt, reload };
}

function Card({ title, note, children, testId }: { title: string; note?: string; children: React.ReactNode; testId?: string }) {
  return (
    <section className="bg-card border border-border rounded-lg p-4 sm:p-5 mb-5" data-testid={testId}>
      <h2 className="font-display uppercase tracking-wide text-lg mb-3 flex flex-wrap items-baseline gap-x-3">
        {title}
        {note && <span className="font-sans normal-case tracking-normal text-xs text-muted-foreground">{note}</span>}
      </h2>
      {children}
    </section>
  );
}

const Unavailable = ({ what }: { what: string }) => (
  <span className="text-amber-500 text-sm">Couldn't load {what}.</span>
);

function StatusStrip({ data }: { data: DashboardData }) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-5" data-testid="dashboard-strip">
      {stripTiles(data.strip).map((t) => (
        <Link key={t.key} href={t.href} className="block bg-card border border-border rounded-md px-3 py-2 hover:bg-muted/40 hover:border-foreground/30" data-testid={`strip-${t.key}`}>
          <div className="text-[11px] uppercase tracking-wider text-muted-foreground">{t.label}</div>
          <div className="font-semibold text-sm flex items-center gap-2">
            <span aria-hidden className={`inline-block w-2 h-2 rounded-full ${t.tone === "good" ? "bg-green-400" : t.tone === "warn" ? "bg-amber-400" : t.tone === "bad" ? "bg-red-400" : "bg-muted-foreground"}`} />
            {t.text}
          </div>
        </Link>
      ))}
    </div>
  );
}

const TAG = {
  now: "bg-red-950 text-red-200",
  today: "bg-amber-950 text-amber-200",
  free: "bg-muted text-muted-foreground",
} as const;
const TAG_WORDS = { now: "Now", today: "Today", free: "When free" } as const;

function NeedsYou({ data }: { data: DashboardData }) {
  const { rows, unavailable, allAnswered } = needsRows(data.needsYou);
  return (
    <Card title="Needs you" note="most urgent first · a row disappears when it is done" testId="dashboard-needs-you">
      {rows.length === 0 && allAnswered && <p className="text-sm text-muted-foreground" data-testid="needs-you-empty">Nothing needs you right now.</p>}
      <ul>
        {rows.map((r) => (
          <li key={r.key} className="border-t border-border first:border-t-0" data-testid={`needs-${r.key}`}>
            {/* The whole row opens its screen, not only the button at its end. */}
            <Link href={r.href} className="grid grid-cols-[76px_1fr] sm:grid-cols-[86px_1fr_160px_150px] gap-3 items-center py-3 -mx-2 px-2 rounded-sm hover:bg-muted/40">
            <span className={`text-[10.5px] font-semibold uppercase tracking-wider text-center rounded px-1.5 py-1 ${TAG[r.urgency]}`}>{TAG_WORDS[r.urgency]}</span>
            <div>
              <div className="font-semibold text-sm">{r.title}</div>
              {r.detail && <div className="text-xs text-muted-foreground">{r.detail}</div>}
            </div>
            <span className={`font-mono text-xs ${r.hot ? "text-red-400" : "text-muted-foreground"} col-start-2 sm:col-start-auto`}>{r.when}</span>
            <span className={`inline-block justify-self-start text-center text-xs rounded-md px-3 py-1.5 col-start-2 sm:col-start-auto ${r.primary ? "bg-primary text-primary-foreground font-semibold" : "bg-muted border border-border"}`}>{r.action}</span>
            </Link>
          </li>
        ))}
      </ul>
      {paymentsLine(data.needsYou) && (
        <p className="text-xs text-muted-foreground mt-3" data-testid="needs-you-payments">
          <Link href="/admin/billing#check-against-stripe"><span className="cursor-pointer hover:text-foreground">{paymentsLine(data.needsYou)}</span></Link>
        </p>
      )}
      {unavailable.length > 0 && (
        <p className="text-xs text-amber-500 mt-3" data-testid="needs-you-unavailable">
          Couldn't check: {unavailable.join(", ")}. These may need you; open their screens to see.
        </p>
      )}
    </Card>
  );
}

function Pipeline({ data }: { data: DashboardData }) {
  if (data.pipeline.status !== "ok") return <Card title="Moderation pipeline"><Unavailable what="the pipeline" /></Card>;
  return (
    <Card title="Moderation pipeline" note="where every submitted fact is now · orange is your turn" testId="dashboard-pipeline">
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-y-3">
        {pipelineColumns(data.pipeline.data, data.needsYou.stuck).map((c) => (
          <Link key={c.key} href={c.href}>
            <div className="px-3 sm:border-l border-border first:border-l-0 cursor-pointer hover:bg-muted/40 rounded-sm" data-testid={`pipeline-${c.key}`}>
              <div className={`font-display text-3xl ${c.tone === "yours" ? "text-primary" : c.tone === "bad" ? "text-red-400" : ""}`}>{c.count}</div>
              <div className="text-xs text-muted-foreground">{c.label}</div>
              <div className="font-mono text-[11px] text-muted-foreground">{c.sub}</div>
            </div>
          </Link>
        ))}
      </div>
    </Card>
  );
}

export function Numbers() {
  const { data, error, loadedAt } = useJson<NumbersData>("/api/admin/dashboard/numbers");
  return (
    <Card title="The numbers" note={data ? `last 7 days (UTC, ${data.windows.current.from} to ${data.windows.current.to}), with the 7 before` : "last 7 days, with the 7 before"} testId="dashboard-numbers">
      {!data && !error && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
      {!data && error && <Unavailable what="the numbers" />}
      {data && error && loadedAt && (
        <p className="text-xs text-amber-500 mb-3" data-testid="numbers-stale">
          Refreshing the numbers failed; these are from {ago(loadedAt.toISOString())}.
        </p>
      )}
      {data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {numberTiles(data).map((t) => {
            const body = (
              <>
                <div className="text-xs text-muted-foreground">{t.label}</div>
                <div className="font-display text-2xl">{t.value}</div>
                <div className="font-mono text-[11px] text-muted-foreground">{t.sub}</div>
              </>
            );
            return t.href
              ? <Link key={t.key} href={t.href} className="block -mx-2 px-2 rounded-sm hover:bg-muted/40" data-testid={`number-${t.key}`}>{body}</Link>
              : <div key={t.key} data-testid={`number-${t.key}`}>{body}</div>;
          })}
        </div>
      )}
    </Card>
  );
}

function Spending({ section }: { section: Section<DashboardData["spending"] extends Section<infer T> ? T : never> }) {
  return (
    <Card title="Spending today" testId="dashboard-spending">
      {section.status !== "ok" ? <Unavailable what="spending" /> : (
        <Link href="/admin/costs" className="block -mx-2 px-2 rounded-sm hover:bg-muted/40" data-testid="spending-link">
        <dl className="text-sm">
          {[
            ["AI spend today", money(section.data.todayUsd)],
            ["Uncovered AI spend against the pause", `${money(section.data.unpaidTodayUsd)} of ${money(section.data.tripwireTodayUsd)}`],
            ["Month so far", `${money(section.data.monthUsd)}${section.data.monthIncomplete ? " (some bills not read yet)" : ""}`],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between py-1.5 border-t border-border first:border-t-0">
              <dt>{k}</dt><dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
        </Link>
      )}
    </Card>
  );
}

export default function AdminDashboard() {
  const { data, error, loadedAt, reload } = useJson<DashboardData>("/api/admin/dashboard");
  return (
    <AdminLayout title="Dashboard">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <p className="text-sm text-muted-foreground" data-testid="dashboard-updated">
          {loadedAt ? `Updated ${ago(loadedAt.toISOString())}` : <BusyLabel>Reading the current state…</BusyLabel>}
          {error && data && <span className="text-amber-500"> · refreshing failed, showing the last reading</span>}
        </p>
        <button onClick={reload} className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1">
          <RefreshCw className="w-3 h-3" /> Refresh
        </button>
      </div>
      {!data && error && (
        <div className="rounded-md border border-destructive p-3 text-sm mb-5" data-testid="dashboard-load-error">
          Could not read the dashboard ({error}). This is not a reading that nothing needs you.
        </div>
      )}
      {!data && !error && <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />}
      {data && (
        <>
          <StatusStrip data={data} />
          <NeedsYou data={data} />
          <Pipeline data={data} />
          <Numbers />
          {/* Phase 13, increment 4: temporary, removed after launch with its file. */}
          <SeedInvitesTile />
          {/* Phase 12, increment 5: the email counts (sent, bounced, list choices). */}
          <EmailCountsPanel />
          <Spending section={data.spending} />
        </>
      )}
    </AdminLayout>
  );
}

