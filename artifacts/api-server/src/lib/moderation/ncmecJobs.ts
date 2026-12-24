/**
 * @purpose The names and predicates the automated NCMEC filing shares between the worker (`ncmecSubmission.ts`) and the manual path (`safetyCases.ts`): the queue name, the one dedupe key per case, the live-job and filed predicates, and the retry budget. Kept apart so neither module imports the other.
 * @subsystem legal-safety
 */
import { IN_FLIGHT_JOB_STATUSES } from "@workspace/db";
import { adminConfigTable, ncmecReportsTable } from "@workspace/db/schema";
import { AsyncLocalStorage } from "node:async_hooks";
import { db } from "@workspace/db";
import { inArray, sql, type SQL } from "drizzle-orm";
import type { NcmecEligibilityConfig } from "./ncmecWorker";

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The queue that files a case with NCMEC, production and test alike (7b, A13/A14). */
export const NCMEC_SUBMIT_QUEUE = "ncmec_submit";

/**
 * One key per case for both modes, so a production attempt and a test send
 * can never run on the same case at once (A13): the queue's dedupe index
 * admits one live job per key.
 */
export function submitDedupeKey(caseId: number): string {
  return `${SUBMIT_DEDUPE_PREFIX}${caseId}`;
}

/** The key's prefix, shared by `submitDedupeKey` and `hasLiveSubmitJobSql`. */
const SUBMIT_DEDUPE_PREFIX = "ncmec:submit:";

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
      AND j.dedupe_key = ${SUBMIT_DEDUPE_PREFIX} || ${ncmecReportsTable.id}::text
      AND j.status IN (${sql.join(IN_FLIGHT_JOB_STATUSES.map((s) => sql`${s}`), sql`, `)}))`;
}

/**
 * Filed with NCMEC, by either method (7b, A12): recorded as filed by hand, or
 * finally submitted to NCMEC's production service (0189 makes `submitted`
 * imply a complete filing). A test submission sets neither. The one meaning
 * of "filed" for the screen, the re-alert, retention and the purge.
 */
export function isFiledSql(): SQL {
  return sql`(${ncmecReportsTable.manuallyFiledAt} IS NOT NULL OR ${ncmecReportsTable.submissionStatus} IN ('submitted','filed_manually'))`;
}

/** `isFiledSql`, for a row already read. */
export const isFiled = (r: Pick<typeof ncmecReportsTable.$inferSelect, "manuallyFiledAt" | "submissionStatus">): boolean =>
  r.manuallyFiledAt != null || r.submissionStatus === "submitted" || r.submissionStatus === "filed_manually";

/** A case still to be filed: not filed, and not recorded as not reportable. */
export function isUnfiledSql(): SQL {
  return sql`(NOT ${isFiledSql()} AND ${ncmecReportsTable.submissionStatus} <> 'not_reportable')`;
}

/**
 * The switch and the environment, read from the rows each time (no cache, no
 * default on a failed read): a worker must not act on a superseded value.
 * Both rows in one statement, so one snapshot: the two are one decision,
 * written together, and a reader straddling that write must never see the old
 * environment beside the new switch (off/real → on/test would read on/real).
 * A missing row reads as off / test.
 */
export async function readSubmissionConfig(ex: Executor = db): Promise<NcmecEligibilityConfig> {
  const pinned = TEST_CONTEXT.getStore()?.config;
  if (pinned) return pinned;
  const rows = await ex
    .select({ key: adminConfigTable.key, value: adminConfigTable.value })
    .from(adminConfigTable)
    .where(inArray(adminConfigTable.key, ["ncmec_submission_enabled", "ncmec_ispws_environment"]));
  const value = (key: string) => rows.find((r) => r.key === key)?.value;
  return {
    submissionEnabled: value("ncmec_submission_enabled") === "true",
    environment: value("ncmec_ispws_environment") === "production" ? "production" : "test",
  };
}

/**
 * A test's own pinned switch and seams, scoped to its async context so a test
 * file running beside another in the same process never switches filing on
 * for the other (the runner shares one process across files).
 */
export interface SubmissionTestContext {
  config?: NcmecEligibilityConfig;
  /** `ncmecSubmission.SubmissionDeps`, kept untyped here to avoid an import cycle. */
  deps?: unknown;
}

const TEST_CONTEXT = new AsyncLocalStorage<SubmissionTestContext>();

/** Run `fn` in its own test context. */
export function runInSubmissionTestContext<T>(fn: () => Promise<T>): Promise<T> {
  return TEST_CONTEXT.run({}, fn);
}

/** The current test context, if any (`ncmecSubmission` reads its seams from it). */
export function submissionTestContext(): SubmissionTestContext | undefined {
  return TEST_CONTEXT.getStore();
}

/** Pin the switch and environment within the current test context; no argument restores the database read. */
export function _setSubmissionConfigForTests(config?: NcmecEligibilityConfig): void {
  const ctx = TEST_CONTEXT.getStore();
  if (!ctx) throw new Error("_setSubmissionConfigForTests outside runInSubmissionTestContext");
  ctx.config = config;
}
