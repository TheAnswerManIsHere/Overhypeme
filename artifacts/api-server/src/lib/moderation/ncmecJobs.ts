/**
 * @purpose The names and predicates the automated NCMEC filing shares between the worker (`ncmecSubmission.ts`) and the manual path (`safetyCases.ts`): the queue name, the one dedupe key per case, the live-job and filed predicates, and the retry budget. Kept apart so neither module imports the other.
 * @subsystem legal-safety
 */
import { IN_FLIGHT_JOB_STATUSES } from "@workspace/db";
import { ncmecReportsTable } from "@workspace/db/schema";
import { sql, type SQL } from "drizzle-orm";
import { getConfigStringStrict } from "../adminConfig";
import type { NcmecEligibilityConfig } from "./ncmecWorker";

/** The queue that files a case with NCMEC, production and test alike (7b, A13/A14). */
export const NCMEC_SUBMIT_QUEUE = "ncmec_submit";

/**
 * One key per case for both modes, so a production attempt and a test send
 * can never run on the same case at once (A13): the queue's dedupe index
 * admits one live job per key.
 */
export function submitDedupeKey(caseId: number): string {
  return `ncmec:submit:${caseId}`;
}

/**
 * The retry budget (July plan §5.2): 8 attempts, the fourth and later delays
 * 24 hours, about 98.6 hours in all. 0097 seeds the same values; these are
 * the fallbacks when that config cannot be read (July gap G4).
 */
export const NCMEC_SUBMIT_MAX_ATTEMPTS = 8;
export const NCMEC_SUBMIT_RETRY_DELAYS_MS = [5 * 60_000, 30 * 60_000, 2 * 3_600_000, 24 * 3_600_000] as const;

/** A live `ncmec_submit` job holds this case (queued, running, or being recovered). */
export function hasLiveSubmitJobSql(): SQL {
  return sql`EXISTS (SELECT 1 FROM async_jobs j
    WHERE j.queue = ${NCMEC_SUBMIT_QUEUE}
      AND j.dedupe_key = 'ncmec:submit:' || ${ncmecReportsTable.id}::text
      AND j.status IN (${sql.join(IN_FLIGHT_JOB_STATUSES.map((s) => sql`${s}`), sql`, `)}))`;
}

/**
 * Filed with NCMEC, by either method (7b, A12): recorded as filed by hand, or
 * finally submitted to NCMEC's production service (0187 makes `submitted`
 * imply a complete filing). A test submission sets neither. The one meaning
 * of "filed" for the screen, the re-alert, retention and the purge.
 */
export function isFiledSql(): SQL {
  return sql`(${ncmecReportsTable.manuallyFiledAt} IS NOT NULL OR ${ncmecReportsTable.submissionStatus} IN ('submitted','filed_manually'))`;
}

/** A case still to be filed: not filed, and not recorded as not reportable. */
export function isUnfiledSql(): SQL {
  return sql`(NOT ${isFiledSql()} AND ${ncmecReportsTable.submissionStatus} <> 'not_reportable')`;
}

/**
 * The switch and the environment, read from the row each time (no cache, no
 * default on a failed read): a worker must not act on a superseded value.
 */
export async function readSubmissionConfig(): Promise<NcmecEligibilityConfig> {
  if (configOverride) return configOverride;
  const [enabled, environment] = await Promise.all([
    getConfigStringStrict("ncmec_submission_enabled"),
    getConfigStringStrict("ncmec_ispws_environment"),
  ]);
  return { submissionEnabled: enabled === "true", environment: environment === "production" ? "production" : "test" };
}

let configOverride: NcmecEligibilityConfig | null = null;

/**
 * Pin the switch and environment for this process, for a test; no argument
 * restores the database read. Process-local on purpose: a test that writes
 * the shared config rows would switch filing on for every suite beside it.
 */
export function _setSubmissionConfigForTests(config?: NcmecEligibilityConfig): void {
  configOverride = config ?? null;
}
