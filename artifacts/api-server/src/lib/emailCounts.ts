/**
 * @purpose The admin email counts (launch Phase 12, increment 5; plan docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Counts*): one read that keeps three things apart — what members answered at sign-up, what they have chosen now, and which addresses are blocked from delivery — plus the last Fact of the Day batch. Counts only; no address or member is named.
 * @subsystem email
 */
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { EMAIL_CHOICE_SOURCES, EMAIL_LIST_TOPICS, EMAIL_SUPPRESSION_REASONS, type EmailChoiceSource, type EmailListTopic, type EmailSuppressionReason } from "@workspace/db/schema";

type Executor = Pick<typeof db, "execute">;

/** Where a turn-off can come from: every choice source but the sign-up answer itself, which is not a change. */
export const TURN_OFF_SOURCES = EMAIL_CHOICE_SOURCES.filter((s) => s !== "signup") as Exclude<EmailChoiceSource, "signup">[];
type TurnOffSource = (typeof TURN_OFF_SOURCES)[number];

export interface EmailCounts {
  /** Members who finished signing up. */
  onboarded: number;
  /** Their sign-up answer, as recorded then and never rewritten: ticked, pre-ticked and left, declined, or none (onboarded before the answer was recorded). */
  signupAnswers: { ticked: number; default_checked: number; declined: number; none: number };
  /** Members whose choice is on now, per list. */
  choicesOn: Record<EmailListTopic, number>;
  /** Choices turned off in the last 7 and 30 days, by where the change came from. */
  turnedOff: { last7Days: Record<TurnOffSource, number>; last30Days: Record<TurnOffSource, number> };
  /** Addresses blocked from delivery, by reason. */
  suppressions: Record<EmailSuppressionReason, number>;
  /**
   * The last Fact of the Day batch: its day, how many were queued, how many
   * were left out at queueing, and how many of those queued were then held
   * back at delivery. Null before the first. `heldBackAtDelivery` is read from
   * the batch's queue rows, which can be cleared (Email Queue → Clear finished,
   * retention): when fewer of them remain than were queued it is null, "not
   * available", never a false 0 (PR #1514 round 2).
   */
  lastFactOfTheDay: { sendDay: string; queued: number; skippedAtQueueing: number; heldBackAtDelivery: number | null } | null;
}

const zeros = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

function rowsOf<T>(result: { rows: unknown[] }): T[] {
  return result.rows as T[];
}

export async function readEmailCounts(executor: Executor = db): Promise<EmailCounts> {
  const [members] = rowsOf<{ onboarded: number; ticked: number; default_checked: number; declined: number; none: number }>(await executor.execute(sql`
    SELECT count(*)::int AS onboarded,
           count(*) FILTER (WHERE marketing_consent_method = 'ticked')::int AS ticked,
           count(*) FILTER (WHERE marketing_consent_method = 'default_checked')::int AS default_checked,
           count(*) FILTER (WHERE marketing_consent_method = 'declined')::int AS declined,
           count(*) FILTER (WHERE marketing_consent_method IS NULL)::int AS none
      FROM users WHERE onboarding_completed_at IS NOT NULL`));

  const choicesOn = zeros(EMAIL_LIST_TOPICS);
  for (const r of rowsOf<{ topic: string; n: number }>(await executor.execute(sql`
    SELECT topic, count(*)::int AS n FROM email_list_choices WHERE subscribed GROUP BY topic`))) {
    if (r.topic in choicesOn) choicesOn[r.topic as EmailListTopic] = r.n;
  }

  const last7Days = zeros(TURN_OFF_SOURCES);
  const last30Days = zeros(TURN_OFF_SOURCES);
  for (const r of rowsOf<{ source: string; d7: number; d30: number }>(await executor.execute(sql`
    SELECT source,
           count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS d7,
           count(*)::int AS d30
      FROM email_list_choice_history
     WHERE NOT subscribed AND source <> 'signup' AND created_at > now() - interval '30 days'
     GROUP BY source`))) {
    if (r.source in last30Days) {
      last7Days[r.source as TurnOffSource] = r.d7;
      last30Days[r.source as TurnOffSource] = r.d30;
    }
  }

  const suppressions = zeros(EMAIL_SUPPRESSION_REASONS);
  for (const r of rowsOf<{ reason: string; n: number }>(await executor.execute(sql`
    SELECT reason, count(*)::int AS n FROM email_suppressions GROUP BY reason`))) {
    if (r.reason in suppressions) suppressions[r.reason as EmailSuppressionReason] = r.n;
  }

  // The batch is one transaction, so its email rows were written at the record's own moment.
  // Every row of the batch is counted, whatever its status, so a batch still
  // going out is not mistaken for one whose rows were cleared.
  const [last] = rowsOf<{ send_day: string; queued: number; skipped: number; rows: number; held_back: number }>(await executor.execute(sql`
    SELECT s.send_day::text AS send_day, s.queued, s.skipped, b.rows, b.held_back
      FROM fact_of_the_day_sends s
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS rows,
               count(*) FILTER (WHERE j.status = 'done' AND (j.result->>'skipped')::boolean IS TRUE)::int AS held_back
          FROM async_jobs j
         WHERE j.queue = 'email' AND j.payload->>'kind' = 'fact_of_the_day'
           AND j.created_at BETWEEN s.created_at - interval '1 minute' AND s.created_at + interval '1 minute'
      ) b
     ORDER BY s.send_day DESC LIMIT 1`));

  return {
    onboarded: members?.onboarded ?? 0,
    signupAnswers: {
      ticked: members?.ticked ?? 0,
      default_checked: members?.default_checked ?? 0,
      declined: members?.declined ?? 0,
      none: members?.none ?? 0,
    },
    choicesOn,
    turnedOff: { last7Days, last30Days },
    suppressions,
    lastFactOfTheDay: last
      ? { sendDay: last.send_day, queued: last.queued, skippedAtQueueing: last.skipped, heldBackAtDelivery: last.rows >= last.queued ? last.held_back : null }
      : null,
  };
}
