/**
 * @purpose A database error with the statement's text and parameters taken out (#1600; plan docs/plans/PLAN_INVITE_NAMES_PREFILL.md §6): drizzle's `DrizzleQueryError` quotes the whole statement and every bound value in its message, and the driver's error can quote a value in its detail, so a failed write of an invite (its name, its link) or of an email's frozen message would put them in a log line, error monitoring or a job's stored error. Callers on those paths rethrow this in its place; it keeps only the error's class and SQLSTATE, so retry and conflict checks that read `.code` still work.
 * @subsystem accounts-auth
 */
import { DrizzleQueryError } from "drizzle-orm";

const SQLSTATE = /^[0-9A-Z]{5}$/;

/** The first SQLSTATE on the error or its cause chain, if any. */
export function sqlStateOf(err: unknown): string | null {
  let e: unknown = err;
  for (let depth = 0; e && typeof e === "object" && depth < 5; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && SQLSTATE.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}

export class SafeDbError extends Error {
  /** The SQLSTATE, top-level, where code that classifies database errors looks first. */
  readonly code: string | null;
  constructor(context: string, err: unknown) {
    const code = sqlStateOf(err);
    const kind = err instanceof Error ? (err.name !== "Error" ? err.name : err.constructor.name) : typeof err;
    super(`${context}: database write failed (${kind}${code ? `, SQLSTATE ${code}` : ""})`);
    this.name = "SafeDbError";
    this.code = code;
  }
}

/** Whether an error came from the database driver or drizzle, so may quote what was written. */
export function isDatabaseError(err: unknown): boolean {
  return err instanceof DrizzleQueryError || sqlStateOf(err) !== null;
}

/** A database error replaced by a SafeDbError; any other error returned as it is. */
export function withoutStatementText(context: string, err: unknown): unknown {
  return isDatabaseError(err) ? new SafeDbError(context, err) : err;
}
