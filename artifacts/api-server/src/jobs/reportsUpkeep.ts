/**
 * @purpose The reports upkeep run (launch Phase 9, increments 2 and 3), every fifteen minutes: re-alerts an unresolved urgent report at 24 and 40 hours, retries handling copies still pending and re-alerts a report whose preservation or child-safety hand-off is pending, destroys handling copies past their Q13 expiry, destroys what child safety governs once its cases' evidence is destroyed (Issue #1636), and clears legal reporters' and counter-notice senders' contact details 3 years after their matter closed.
 * @subsystem community
 *
 * Idempotent and safe on several instances: each re-alert is a conditional
 * update that only one run can win, and the copy and expiry steps are
 * idempotent themselves.
 */
import { and, eq, isNull, lt, ne, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { REPORTER_IDENTITY_FORM_KEYS, contentReportsTable, copyrightCounterNoticesTable } from "@workspace/db/schema";
import { reportOperationalAlert } from "../lib/operationalAlerts";
import { expireHandlingCopies, makeHandlingCopy, pendingCopyClaims } from "../lib/reports/handlingCopies";
import { disposeChildSafetyMaterial } from "../lib/reports/childSafetyDisposal";
import { logger } from "../lib/logger";

const HOUR = 3_600_000;
/** Re-alert points for an unresolved urgent report, from receipt (plan, *Urgent alerts*). */
export const REALERT_AT_HOURS = [24, 40] as const;
/** Legal reporters' contact details are kept this long after closure (Q13: 1). */
export const CONTACT_RETENTION_MS = 3 * 365 * 24 * HOUR;

export interface UpkeepResult {
  realerted: number;
  copiesMade: number;
  copiesPending: number;
  copiesExpired: number;
  /** Items whose governed copies, original and row were destroyed (Issue #1636). */
  childSafetyDestroyed: number;
  /** Items that qualified for that but could not be completed; alerted, retried next run. */
  childSafetyFailed: number;
  contactsCleared: number;
}

export async function runReportsUpkeep(now = new Date()): Promise<UpkeepResult> {
  const result: UpkeepResult = { realerted: 0, copiesMade: 0, copiesPending: 0, copiesExpired: 0, childSafetyDestroyed: 0, childSafetyFailed: 0, contactsCleared: 0 };

  // Re-alerts: the n-th fires once the report is REALERT_AT_HOURS[n] old.
  for (let n = 0; n < REALERT_AT_HOURS.length; n++) {
    const due = new Date(now.getTime() - REALERT_AT_HOURS[n]! * HOUR);
    const won = await db.update(contentReportsTable)
      .set({ realertsSent: n + 1 })
      .where(and(
        ne(contentReportsTable.status, "closed"),
        eq(contentReportsTable.realertsSent, n),
        lt(contentReportsTable.createdAt, due),
        sql`(${contentReportsTable.category} = 'minor' OR (${contentReportsTable.category} = 'about_me' AND ${contentReportsTable.intimate}))`,
      ))
      .returning({ id: contentReportsTable.id, category: contentReportsTable.category });
    for (const r of won) reportOperationalAlert("urgent_report", { reportId: r.id, category: r.category, realert: REALERT_AT_HOURS[n]! });
    result.realerted += won.length;
  }

  // Handling copies still pending: retried; one alert per run while any remain.
  for (const claim of await pendingCopyClaims()) {
    const outcome = await makeHandlingCopy(claim.id).catch(() => "pending" as const);
    if (outcome === "made") result.copiesMade++;
    if (outcome === "pending") result.copiesPending++;
  }
  const [{ awaiting }] = await db.select({ awaiting: sql<number>`count(*)::int` }).from(contentReportsTable)
    .where(eq(contentReportsTable.status, "awaiting_handoff"));
  if (result.copiesPending > 0 || awaiting > 0) {
    reportOperationalAlert("report_attention", { preservationPending: result.copiesPending, handoffPending: awaiting });
  }

  result.copiesExpired = await expireHandlingCopies(now);

  const disposal = await disposeChildSafetyMaterial();
  result.childSafetyDestroyed = disposal.destroyed;
  result.childSafetyFailed = disposal.failed;

  const cleared = await db.update(contentReportsTable)
    // The name and email, and the form's copies of who they are (the signature included).
    .set({ reporterName: null, reporterEmail: null, form: sql`${contentReportsTable.form} - ${sql.raw(`ARRAY[${REPORTER_IDENTITY_FORM_KEYS.map((k) => `'${k}'`).join(",")}]`)}::text[]`, reporterContactClearedAt: now })
    .where(and(
      eq(contentReportsTable.status, "closed"),
      isNull(contentReportsTable.reporterContactClearedAt),
      lt(contentReportsTable.closedAt, new Date(now.getTime() - CONTACT_RETENTION_MS)),
    ))
    .returning({ id: contentReportsTable.id });
  result.contactsCleared = cleared.length;

  // A counter-notice's sender, likewise 3 years after its matter closed: the
  // material restored, a court action reported, or the counter-notice refused
  // (launch Phase 9, increment 3).
  const clearedCounters = await db.update(copyrightCounterNoticesTable)
    .set({ name: null, email: null, address: null, phone: null, signature: null, contactClearedAt: now })
    .where(and(
      isNull(copyrightCounterNoticesTable.contactClearedAt),
      lt(sql`COALESCE(${copyrightCounterNoticesTable.restoredAt}, ${copyrightCounterNoticesTable.courtActionAt},
        CASE WHEN ${copyrightCounterNoticesTable.status} = 'rejected' THEN ${copyrightCounterNoticesTable.decidedAt} END)`, new Date(now.getTime() - CONTACT_RETENTION_MS)),
    ))
    .returning({ id: copyrightCounterNoticesTable.id });
  result.contactsCleared += clearedCounters.length;

  if (result.realerted || result.copiesMade || result.copiesPending || result.copiesExpired || result.childSafetyDestroyed || result.childSafetyFailed || result.contactsCleared) {
    logger.info(result, "[reports] upkeep run");
  }
  return result;
}
