/**
 * @purpose The admin dashboard's view model: the server's sections turned into the strip's tiles, the "Needs you" rows in David's order, the pipeline's columns and the eight numbers — pure, so every wording and order is tested without rendering.
 * @subsystem admin-console
 *
 * Launch Phase 13, increment 1 (plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md).
 * The order of "Needs you" is David's (Q4, "as drawn"): child-safety cases,
 * urgent reports, payment disputes, payment problems, facts needing a first
 * pass, renders to approve, facts stuck, other reports and held comments,
 * failed emails. Payment problems have no source on this build; its row is
 * absent until its source exists, never shown as empty. The report rows are
 * increment 3's.
 */

export type Section<T> = { status: "ok"; data: T } | { status: "unavailable" };
export interface CountRow { count: number; oldest: string | null }
type Capped = CountRow & { capped: boolean };

export interface DashboardData {
  checkedAt: string;
  strip: {
    site: Section<{ healthy: boolean; ongoingIncidents: number | null }>;
    readOnly: Section<{ enforcing: "on" | "off"; status: "ok" | "stale" | "unavailable" }>;
    ai: Section<{ enforcing: "paused" | "running" | "unconfirmed"; paused: boolean }>;
    background: Section<{ stuckQueues: number; heldJobs: number; failedEmails: number; judged: boolean }>;
    stripe: Section<{ mode: "live" | "test"; paymentsHealthy: boolean | null }>;
  };
  needsYou: {
    safety: Section<CountRow>;
    disputes: Section<{ source: "stripe" | "records"; count: number; nextDueBy: string | null }>;
    triage: Section<CountRow>;
    /** Optional: a server from before increment 3 sends none. */
    reportsUrgent?: Section<CountRow>;
    reportsOther?: Section<CountRow>;
    rendersAwaiting: Section<Capped>;
    readyToPublish: Section<Capped>;
    stuck: Section<Capped>;
    heldComments: Section<CountRow>;
    failedEmails: Section<{ count: number; since: string | null }>;
    /** The automatic check against Stripe (launch Phase 10, increment 4); absent from a server before it. */
    paymentProblems?: Section<PaymentCheckData>;
  };
  pipeline: Section<{ stages: Record<"triage" | "reading" | "gags" | "test_renders", CountRow>; liveThisWeek: number }>;
  spending: Section<{ todayUsd: number; unpaidTodayUsd: number; tripwireTodayUsd: number; monthUsd: number; monthIncomplete: boolean }>;
}

export interface PaymentCheckData {
  mode: "live" | "test";
  open: number;
  oldestOpenAt: string | null;
  lastRun: { at: string; complete: boolean } | null;
  overdue: boolean;
  repairedThisWeek: { total: number; byKind: Record<string, number> };
}

interface Pair { current: number; previous: number }
interface MoneyWindow { revenue: Array<{ currency: string; netMinor: number }>; aiUsd: number; incomplete: boolean; testMode: boolean }
export interface NumbersData {
  windows: { current: { from: string; to: string }; previous: { from: string; to: string }; timeZone: "UTC" };
  newMembers: Section<Pair>;
  factsSubmitted: Section<Pair>;
  overhypesMade: Section<Pair>;
  shares: Section<Pair>;
  linkOpens: Section<{ current: number | null; previous: number | null }>;
  aiImages: Section<Pair>;
  /** Live-mode members the membership policy accepts now (the plan's "non-test" population). */
  payingMembers: Section<{ now: number; joined: number; cancelled: number }>;
  money: Section<{ current: MoneyWindow; previous: MoneyWindow }>;
}

// ─── Words ──────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "42m ago", "14h ago", "3d ago"; "just now" under a minute. */
export function ago(iso: string, now = new Date()): string {
  const ms = now.getTime() - new Date(iso).getTime();
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** "due in 6 days", "due in 19h", "overdue". */
export function until(iso: string, now = new Date()): string {
  const ms = new Date(iso).getTime() - now.getTime();
  if (ms <= 0) return "overdue";
  const h = Math.floor(ms / 3_600_000);
  if (h < 48) return `due in ${Math.max(h, 1)}h`;
  return `due in ${Math.floor(h / 24)} days`;
}

export function money(usd: number): string {
  return `$${usd.toFixed(2)}`;
}

// ─── The strip ──────────────────────────────────────────────────────────────

/**
 * Every tile opens the screen that deals with what it shows, at the section
 * that shows it (David, 2026-12-16: "1 incident open" should take you to the
 * incident). A tile whose source could not be read opens the same screen,
 * where the reading is repeated in full.
 */
export interface StripTile { key: string; label: string; text: string; tone: "good" | "warn" | "bad" | "unknown"; href: string }

/** Where each tile goes when nothing in its reading picks a narrower place. */
export const STRIP_HREFS = {
  site: "/admin/operations#uptime-check",
  incidents: "/admin/operations#incidents",
  readOnly: "/admin/operations#read-only",
  ai: "/admin/costs#paid-ai-work",
  background: "/admin/operations#background-work",
  stuckJobs: "/admin/operations#stuck-jobs",
  failedEmails: "/admin/email-queue?status=failed",
  heldComments: "/admin/moderation?section=comments",
  stripe: "/admin/billing#check-against-stripe",
  webhooksBehind: "/admin/billing#missed-stripe-events",
} as const;

export function stripTiles(s: DashboardData["strip"]): StripTile[] {
  const tile = <T,>(key: string, label: string, sec: Section<T>, href: string, f: (d: T) => Pick<StripTile, "text" | "tone"> & { href?: string }): StripTile =>
    sec.status === "ok" ? { key, label, href, ...f(sec.data) } : { key, label, text: "Couldn't check", tone: "unknown", href };
  return [
    tile("site", "Site", s.site, STRIP_HREFS.site, (d) =>
      d.healthy ? { text: "Healthy", tone: "good" }
      : d.ongoingIncidents
        ? { text: plural(d.ongoingIncidents, "incident open", "incidents open"), tone: "bad", href: STRIP_HREFS.incidents }
        : { text: "Something is unhealthy", tone: "bad" }),
    tile("readOnly", "Read-only mode", s.readOnly, STRIP_HREFS.readOnly, (d) =>
      d.status === "unavailable" ? { text: "Not confirmed", tone: "warn" }
      : d.enforcing === "on" ? { text: "On", tone: "warn" } : { text: d.status === "stale" ? "Off (not refreshed)" : "Off", tone: d.status === "stale" ? "warn" : "good" }),
    tile("ai", "Paid AI work", s.ai, STRIP_HREFS.ai, (d) =>
      d.enforcing === "unconfirmed" ? { text: "Not confirmed", tone: "warn" }
      : d.enforcing === "paused" ? { text: "Paused", tone: "bad" } : { text: "Running", tone: "good" }),
    tile("background", "Background work", s.background, STRIP_HREFS.background, (d) => {
      const parts: string[] = [];
      if (d.stuckQueues + d.heldJobs > 0) parts.push(plural(d.stuckQueues + d.heldJobs, "job stuck", "jobs stuck"));
      if (d.failedEmails > 0) parts.push(plural(d.failedEmails, "email failed", "emails failed"));
      if (!d.judged) parts.push("jobs not checked");
      // Stuck jobs are the worse news, so they choose the screen; failed emails
      // alone open the email queue.
      const stuck = d.stuckQueues + d.heldJobs > 0;
      const href = stuck ? STRIP_HREFS.stuckJobs : d.failedEmails > 0 ? STRIP_HREFS.failedEmails : undefined;
      return parts.length ? { text: parts.join(" · "), tone: stuck ? "bad" : "warn", ...(href ? { href } : {}) } : { text: "Running", tone: "good" };
    }),
    tile("stripe", "Stripe", s.stripe, STRIP_HREFS.stripe, (d) => {
      const mode = d.mode === "live" ? "Live" : "Test mode";
      if (d.paymentsHealthy === null) return { text: `${mode} · webhooks not checked`, tone: "warn" };
      return d.paymentsHealthy ? { text: `${mode} · webhooks OK`, tone: d.mode === "live" ? "good" : "warn" } : { text: `${mode} · webhooks behind`, tone: "bad", href: STRIP_HREFS.webhooksBehind };
    }),
  ];
}

// ─── Needs you ──────────────────────────────────────────────────────────────

export interface NeedsRow {
  key: string;
  urgency: "now" | "today" | "free";
  title: string;
  detail?: string;
  when: string;
  hot?: boolean;
  href: string;
  action: string;
  primary?: boolean;
}

/** David's order (Q4). A key absent from the build has no row at all. */
export const NEEDS_ORDER = ["safety", "reports-urgent", "disputes", "payment-problems", "triage", "renders", "publish", "stuck", "reports-other", "comments", "emails"] as const;

const SOURCE_NAMES: Record<Exclude<keyof DashboardData["needsYou"], "paymentProblems">, string> = {
  safety: "child-safety cases",
  disputes: "payment disputes",
  triage: "facts at triage",
  reportsUrgent: "urgent reports",
  reportsOther: "other reports",
  rendersAwaiting: "renders to approve",
  readyToPublish: "facts ready to publish",
  stuck: "facts stuck in preparation",
  heldComments: "held comments",
  failedEmails: "failed emails",
};

export function needsRows(n: DashboardData["needsYou"], now = new Date()): { rows: NeedsRow[]; unavailable: string[]; allAnswered: boolean } {
  const rows: NeedsRow[] = [];
  const unavailable: string[] = (Object.keys(SOURCE_NAMES) as Array<keyof typeof SOURCE_NAMES>).filter((k) => n[k] !== undefined && n[k]!.status !== "ok").map((k) => SOURCE_NAMES[k]);
  const atLeast = (c: { count: number; capped?: boolean }) => (c.capped ? `at least ${c.count}` : String(c.count));

  if (n.safety.status === "ok" && n.safety.data.count > 0) {
    const d = n.safety.data;
    rows.push({ key: "safety", urgency: "now", title: `${plural(d.count, "child-safety case needs", "child-safety cases need")} filing`, detail: "Waiting on you on the Safety screen", when: d.oldest ? `waiting ${ago(d.oldest, now).replace(" ago", "")}` : "", hot: true, href: "/admin/safety", action: "Open Safety", primary: true });
  }
  if (n.reportsUrgent?.status === "ok" && n.reportsUrgent.data.count > 0) {
    const d = n.reportsUrgent.data;
    rows.push({ key: "reports-urgent", urgency: "now", title: `${plural(d.count, "urgent report needs", "urgent reports need")} you`, detail: "Involves a minor, or an intimate picture of the reporter", when: d.oldest ? `waiting ${ago(d.oldest, now).replace(" ago", "")}` : "", hot: true, href: "/admin/reports", action: "Open Reports", primary: true });
  }
  if (n.disputes.status === "ok" && n.disputes.data.count > 0) {
    const d = n.disputes.data;
    rows.push({
      key: "disputes", urgency: "today",
      title: `${plural(d.count, "payment dispute needs", "payment disputes need")} a response`,
      detail: d.source === "records" ? "Stripe not reachable — from our records, no deadlines" : "Memberships and Hypium packs; Stripe's deadline applies",
      when: d.nextDueBy ? until(d.nextDueBy, now) : d.source === "records" ? "deadline not available" : "",
      hot: !!d.nextDueBy && new Date(d.nextDueBy).getTime() - now.getTime() < 48 * 3_600_000,
      href: "/admin/refunds-disputes", action: "Open disputes",
    });
  }
  // Payment problems: what the automatic check against Stripe could not fix,
  // and a check that could not read Stripe (launch Phase 10, increment 4).
  const p = n.paymentProblems;
  if (p && p.status !== "ok") unavailable.push("payment problems");
  if (p?.status === "ok") {
    const d = p.data;
    if (d.open > 0) {
      rows.push({ key: "payment-problems", urgency: "today", title: `${plural(d.open, "payment mismatch needs", "payment mismatches need")} you`, detail: "Found by the automatic check against Stripe, which could not fix them", when: d.oldestOpenAt ? `oldest ${ago(d.oldestOpenAt, now).replace(" ago", "")}` : "", href: STRIP_HREFS.stripe, action: "Open Billing" });
    } else if (d.overdue || (d.lastRun && !d.lastRun.complete)) {
      rows.push({ key: "payment-problems", urgency: "today", title: "The check against Stripe could not finish", detail: d.overdue ? "No complete run for over a day" : "Its last run could not read everything", when: d.lastRun ? ago(d.lastRun.at, now) : "", href: STRIP_HREFS.stripe, action: "Open Billing" });
    }
  }
  if (n.triage.status === "ok" && n.triage.data.count > 0) {
    const d = n.triage.data;
    rows.push({ key: "triage", urgency: "today", title: `${plural(d.count, "fact needs", "facts need")} a first pass`, when: d.oldest ? `oldest ${ago(d.oldest, now).replace(" ago", "")}` : "", href: "/admin/moderation?stage=triage", action: "Start reviewing", primary: true });
  }
  // These three are counted over the oldest reviews only; past that limit
  // (`capped`) the count is a lower bound, and a zero means "not fully checked",
  // never "none" — so the row stays, and "Nothing needs you" is never claimed.
  const partly: string[] = [];
  const capped = (key: NeedsRow["key"], d: Capped, what: string, count: string, detail: string, href: string, action: string, when: string) => {
    if (d.count === 0 && !d.capped) return;
    if (d.capped) partly.push(what);
    rows.push(d.count === 0
      ? { key, urgency: "today", title: `Too many facts to check for ${what}`, detail: "Partly checked: the oldest were checked and none were found; open the queue to see the rest", when: "", href, action }
      : { key, urgency: "today", title: count, detail: d.capped ? `${detail} · partly checked` : detail, when: d.capped && when ? `${when}, of those checked` : when, href, action });
  };
  if (n.rendersAwaiting.status === "ok") {
    const d = n.rendersAwaiting.data;
    capped("renders", d, "renders to approve", `${atLeast(d)} ${d.count === 1 ? "fact has" : "facts have"} test renders ready to approve`, "Approving a render does not make the fact live", "/admin/moderation?view=renders", "Review renders", d.oldest ? `oldest ${ago(d.oldest, now).replace(" ago", "")}` : "");
  }
  if (n.readyToPublish.status === "ok") {
    const d = n.readyToPublish.data;
    capped("publish", d, "facts ready to publish", `${atLeast(d)} ${d.count === 1 ? "fact is" : "facts are"} ready to publish`, "Every gag has its approved example; publishing makes them live", "/admin/moderation?view=publish", "Publish", d.oldest ? `oldest ${ago(d.oldest, now).replace(" ago", "")}` : "");
  }
  if (n.stuck.status === "ok") {
    const d = n.stuck.data;
    capped("stuck", d, "facts stuck in preparation", `${atLeast(d)} ${d.count === 1 ? "fact is" : "facts are"} stuck in preparation`, "A reading, the gag ideas or a fill failed; retry or reject", "/admin/moderation", "See what failed", d.oldest ? `since ${ago(d.oldest, now)}` : "");
  }
  if (n.reportsOther?.status === "ok" && n.reportsOther.data.count > 0) {
    const d = n.reportsOther.data;
    rows.push({ key: "reports-other", urgency: "free", title: `${plural(d.count, "report", "reports")} to review`, when: d.oldest ? `oldest ${ago(d.oldest, now).replace(" ago", "")}` : "", href: "/admin/reports", action: "Open Reports" });
  }
  if (n.heldComments.status === "ok" && n.heldComments.data.count > 0) {
    const d = n.heldComments.data;
    rows.push({ key: "comments", urgency: "free", title: `${plural(d.count, "comment held", "comments held")}`, when: d.oldest ? `oldest ${ago(d.oldest, now).replace(" ago", "")}` : "", href: STRIP_HREFS.heldComments, action: "Open" });
  }
  if (n.failedEmails.status === "ok" && n.failedEmails.data.count > 0) {
    const d = n.failedEmails.data;
    rows.push({ key: "emails", urgency: "free", title: `${plural(d.count, "email failed", "emails failed")} to send`, when: d.since ? `since ${ago(d.since, now)}` : "", href: STRIP_HREFS.failedEmails, action: "Email queue" });
  }
  rows.sort((a, b) => NEEDS_ORDER.indexOf(a.key as (typeof NEEDS_ORDER)[number]) - NEEDS_ORDER.indexOf(b.key as (typeof NEEDS_ORDER)[number]));
  return { rows, unavailable, allAnswered: unavailable.length === 0 && partly.length === 0 };
}

// ─── Pipeline ───────────────────────────────────────────────────────────────

export interface PipelineColumn { key: string; label: string; count: number | string; sub: string; tone: "yours" | "bad" | "plain"; href: string }

export function pipelineColumns(p: { stages: Record<"triage" | "reading" | "gags" | "test_renders", CountRow>; liveThisWeek: number }, stuck: Section<Capped>, now = new Date()): PipelineColumn[] {
  const oldest = (c: CountRow) => (c.oldest ? `oldest ${ago(c.oldest, now).replace(" ago", "")}` : "none waiting");
  return [
    { key: "triage", label: "Needs first pass", count: p.stages.triage.count, sub: oldest(p.stages.triage), tone: "yours", href: "/admin/moderation?stage=triage" },
    { key: "reading", label: "Analysis", count: p.stages.reading.count, sub: oldest(p.stages.reading), tone: "yours", href: "/admin/moderation?stage=reading" },
    { key: "gags", label: "Gags", count: p.stages.gags.count, sub: oldest(p.stages.gags), tone: "yours", href: "/admin/moderation?stage=gags" },
    { key: "test_renders", label: "Test renders", count: p.stages.test_renders.count, sub: oldest(p.stages.test_renders), tone: "yours", href: "/admin/moderation?stage=test_renders" },
    { key: "stuck", label: "Stuck", count: stuck.status !== "ok" ? "?" : stuck.data.capped ? `${stuck.data.count}+` : stuck.data.count, sub: stuck.status !== "ok" ? "couldn't check" : stuck.data.capped ? `at least ${stuck.data.count} · partly checked` : "needs you", tone: "bad", href: "/admin/moderation" },
    { key: "live", label: "Went live", count: p.liveThisWeek, sub: "this week", tone: "plain", href: "/admin/facts" },
  ];
}

// ─── The eight numbers ──────────────────────────────────────────────────────

/** `href`: the screen holding what the number counts; a number with no such screen (Overhypes, shares, link opens, AI Images) has none. */
export interface NumberTile { key: string; label: string; value: string; sub: string; href?: string }

function revenueWords(m: MoneyWindow): string {
  if (m.revenue.length === 0) return "$0.00";
  return m.revenue.map((r) => (r.currency.toLowerCase() === "usd" ? money(r.netMinor / 100) : `${(r.netMinor / 100).toFixed(2)} ${r.currency.toUpperCase()}`)).join(" + ");
}

export function numberTiles(d: NumbersData): NumberTile[] {
  const pairTile = (key: string, label: string, s: Section<Pair>): NumberTile =>
    s.status === "ok" ? { key, label, value: String(s.data.current), sub: `was ${s.data.previous}` } : { key, label, value: "—", sub: "couldn't load" };
  const opens: NumberTile = d.linkOpens.status !== "ok"
    ? { key: "linkOpens", label: "Friend links opened", value: "—", sub: "couldn't load" }
    : d.linkOpens.data.current === null
      ? { key: "linkOpens", label: "Friend links opened", value: "—", sub: "not yet collected" }
      : { key: "linkOpens", label: "Friend links opened", value: String(d.linkOpens.data.current), sub: d.linkOpens.data.previous === null ? "opens, not people · week before not collected" : `opens, not people · was ${d.linkOpens.data.previous}` };
  const paying: NumberTile = d.payingMembers.status !== "ok"
    ? { key: "paying", label: "Paying members", value: "—", sub: "couldn't load" }
    : { key: "paying", label: "Paying members", value: String(d.payingMembers.data.now), sub: `+${d.payingMembers.data.joined} · ${d.payingMembers.data.cancelled} cancelled · live payments only` };
  const moneyTile: NumberTile = d.money.status !== "ok"
    ? { key: "money", label: "Money in − AI cost", value: "—", sub: "couldn't load" }
    : (() => {
        const c = d.money.data.current;
        const usd = c.revenue.find((r) => r.currency.toLowerCase() === "usd");
        const net = usd ? money(usd.netMinor / 100 - c.aiUsd) : "—";
        const flags = [c.testMode ? "test mode" : null, c.incomplete ? "some AI bills not read yet" : null].filter(Boolean).join(" · ");
        return { key: "money", label: "Money in − AI cost", value: `${revenueWords(c)} − ${money(c.aiUsd)}`, sub: `net ${net}${flags ? ` · ${flags}` : ""}` };
      })();
  return [
    { ...pairTile("newMembers", "New members", d.newMembers), href: "/admin/users" },
    { ...pairTile("factsSubmitted", "Facts submitted", d.factsSubmitted), href: "/admin/moderation" },
    pairTile("overhypesMade", "Overhypes made", d.overhypesMade),
    pairTile("shares", "Shared with a friend", d.shares),
    opens,
    pairTile("ai-images", "AI Images made", d.aiImages),
    { ...paying, href: "/admin/users" },
    { ...moneyTile, href: "/admin/costs" },
  ];
}

/**
 * The line beside "Needs you" that shows the check against Stripe working:
 * "Payments: 3 fixed automatically this week, nothing waiting". Null when the
 * server sent nothing for it.
 */
export function paymentsLine(n: DashboardData["needsYou"]): string | null {
  const p = n.paymentProblems;
  if (!p || p.status !== "ok") return null;
  const d = p.data;
  const fixed = d.repairedThisWeek.total === 0 ? "nothing needed fixing this week" : `${plural(d.repairedThisWeek.total, "fixed", "fixed")} automatically this week`;
  const waiting = d.open === 0 ? "nothing waiting" : `${d.open} waiting`;
  const last = d.lastRun ? "" : " (the check has not run yet)";
  return `Payments (${d.mode} mode): ${fixed}, ${waiting}${last}.`;
}
