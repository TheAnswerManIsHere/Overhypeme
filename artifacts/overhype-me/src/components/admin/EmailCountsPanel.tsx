/**
 * @purpose The admin dashboard's email panel (launch Phase 12, increment 5; plan *Counts*, *Admin/User UX Impact*): what members answered at sign-up for each list (Issue #1535), what they have chosen now, which addresses are blocked from delivery, choices turned off lately by where the change came from, and the last Fact of the Day batch — three things kept apart. Loading, loaded and failed-with-retry; a zero is shown as 0.
 * @subsystem email
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Mail, RefreshCw } from "lucide-react";
import { EMAIL_LISTS } from "@/lib/emailLists";

type TurnOffSource = "profile" | "unsubscribe_link" | "mail_client_one_click" | "complaint" | "hard_bounce" | "admin";

export interface SignupAnswerCounts { ticked: number; default_checked: number; declined: number; none: number }

export interface EmailCounts {
  onboarded: number;
  /** Per list, keyed by topic (Issue #1535). */
  signupAnswers: Record<string, SignupAnswerCounts>;
  choicesOn: { fact_of_the_day: number; product_news: number };
  turnedOff: { last7Days: Record<TurnOffSource, number>; last30Days: Record<TurnOffSource, number> };
  suppressions: { hard_bounce: number; complaint: number; invite_block: number };
  /** `heldBackAtDelivery` is null once the batch's emails were cleared from the queue. */
  lastFactOfTheDay: { sendDay: string; queued: number; skippedAtQueueing: number; heldBackAtDelivery: number | null } | null;
}

const SOURCE_LABEL: Record<TurnOffSource, string> = {
  profile: "On their Profile",
  unsubscribe_link: "The email's unsubscribe link",
  mail_client_one_click: "Their mail app's unsubscribe button",
  complaint: "A spam report",
  hard_bounce: "A bounce",
  admin: "An admin, from Admin → Users",
};

function Row({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm font-semibold text-foreground tabular-nums">{value}</span>
    </div>
  );
}

function Group({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-xs uppercase tracking-wide font-semibold text-foreground">{title}</h3>
      <p className="text-xs text-muted-foreground mb-2">{note}</p>
      {children}
    </div>
  );
}

export function EmailCountsPanel() {
  const [counts, setCounts] = useState<EmailCounts | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await fetch("/api/admin/email-counts", { credentials: "include", cache: "no-store" });
      if (!res.ok) { setFailed(true); return; }
      setCounts((await res.json()) as EmailCounts);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const sources = Object.keys(SOURCE_LABEL) as TurnOffSource[];

  return (
    <div className="mb-6 bg-card border border-border rounded-lg overflow-hidden" data-testid="email-counts">
      <div className="px-5 py-4 border-b border-border flex items-center gap-3">
        <Mail className="w-4 h-4 text-primary shrink-0" />
        <h2 className="font-display font-bold uppercase tracking-wide text-sm text-foreground">Email</h2>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      {failed && (
        <div className="px-5 py-4 flex items-center gap-3" data-testid="email-counts-failed">
          <p className="text-sm text-destructive" role="alert">The email counts didn't load.</p>
          <button type="button" onClick={() => void load()} className="text-sm text-primary hover:underline">Try again</button>
        </div>
      )}
      {!counts && !failed && (
        <div className="px-5 py-6 flex justify-center" data-testid="email-counts-loading">
          <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" aria-label="Loading the email counts" />
        </div>
      )}

      {counts && (
        <div className="px-5 py-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <Group title="Sign-up answer" note={`What the ${counts.onboarded} members who finished signing up answered then. Never changed later.`}>
            {EMAIL_LISTS.filter((l) => counts.signupAnswers[l.topic]).map((l) => {
              const a = counts.signupAnswers[l.topic]!;
              return (
                <div key={l.topic} className="mb-2" data-testid={`email-counts-signup-${l.topic}`}>
                  <p className="text-xs font-medium text-foreground">{l.name}</p>
                  <Row label="Ticked the box" value={a.ticked} />
                  <Row label="Left it ticked" value={a.default_checked} />
                  <Row label="Unticked it" value={a.declined} />
                  <Row label="Not recorded" value={a.none} />
                </div>
              );
            })}
          </Group>
          <Group title="Chosen now" note="Members whose email is switched on today.">
            <Row label="Fact of the Day" value={counts.choicesOn.fact_of_the_day} />
            <Row label="Product news" value={counts.choicesOn.product_news} />
          </Group>
          <Group title="Turned off" note="Lists switched off, by where the change came from. Last 7 days / last 30 days.">
            {sources.map((s) => (
              <Row key={s} label={SOURCE_LABEL[s]} value={`${counts.turnedOff.last7Days[s] ?? 0} / ${counts.turnedOff.last30Days[s] ?? 0}`} />
            ))}
          </Group>
          <Group title="Blocked addresses" note="Addresses we no longer send list email or invites to. Account email still goes.">
            <Row label="Bounced" value={counts.suppressions.hard_bounce} />
            <Row label="Reported as spam" value={counts.suppressions.complaint} />
            <Row label="Asked for no invites (invites only)" value={counts.suppressions.invite_block} />
          </Group>
          <div className="md:col-span-2 lg:col-span-4 border-t border-border pt-4">
            <Group title="Last Fact of the Day" note={counts.lastFactOfTheDay
              ? `Sent on ${counts.lastFactOfTheDay.sendDay} (New York day).${counts.lastFactOfTheDay.heldBackAtDelivery === null ? " Held back at sending is not available: some of its emails are no longer in the email queue." : ""}`
              : "None sent yet."}>
              {counts.lastFactOfTheDay && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6">
                  <Row label="Queued" value={counts.lastFactOfTheDay.queued} />
                  <Row label="Left out before queueing" value={counts.lastFactOfTheDay.skippedAtQueueing} />
                  <Row label="Held back at sending" value={counts.lastFactOfTheDay.heldBackAtDelivery ?? "Not available"} />
                </div>
              )}
            </Group>
          </div>
        </div>
      )}
    </div>
  );
}
