/**
 * Email delivery via Resend.
 * Requires RESEND_API_KEY. RESEND_FROM_EMAIL overrides the default sender.
 * When the key is absent, emails are logged to stdout (development fallback).
 *
 * Production mode: sendEmail() enqueues a row in the shared `async_jobs`
 * table (queue "email") and returns immediately. The email queue is processed by
 * the async-jobs worker's `bulk` lane (runAsyncJobsWorker, started in index.ts),
 * whose default poll interval is 5 seconds; it claims pending rows, dispatches by
 * queue to the registered handler (this file registers `"email"` →
 * emailJobHandler), and applies the standard retry + abandon flow. The handler retains all the email-specific behaviors that
 * existed before: Resend-401 process-wide disable, abandoned-email admin
 * alert, retention exclusion for the alert thread itself.
 *
 * Never twice (Issue #1000 increment 3, plan §E): each job freezes the message
 * it will send and records its sending state on the job (`payload.delivery`),
 * and every send carries a no-duplicate key Resend honours for 24 hours. A job
 * resumed after a server stop resends with the same key, finishes without
 * sending, or, when a duplicate can no longer be ruled out, is marked failed
 * for a person (Q14: 2). See `emailJobHandler`.
 *
 * Brand: dark bg (#0d0d0e), danger orange (BRAND_ORANGE), Oswald + Inter typography.
 */
import { escapeHtml, textAsHtml } from "./htmlEscape";
import { randomUUID } from "node:crypto";
import { BRAND_ORANGE, type RejectionReason } from "@workspace/api-zod";
import { Resend } from "resend";
import { eq, sql } from "drizzle-orm";
import { db as defaultDb } from "@workspace/db";
import { asyncJobsTable, usersTable, type AsyncJobRow } from "@workspace/db/schema";
import { getSiteBaseUrl } from "./siteUrl";
import { logger } from "./logger";
import {
  enqueueJob,
  JOB_PRIORITY,
  registerJobHandler,
  terminalFailure,
  notAttempted,
  type ClaimedJobRow,
  type HandlerResult,
  type JobHandler,
} from "./asyncJobs";
import { fencedTransaction } from "./jobFence";
import { withoutStatementText } from "./safeDbError";
import { emailClassOf, type EmailKind } from "./emailKinds";
import { listDeliveryBlock, suppressionBlock, type ListSkipReason, type SUPPRESSED_SKIP_REASON } from "./emailChoices";
import { tagEmailLinks } from "./emailLinks";
import { CODE_SETTINGS } from "./codeSettings";
import { isProductionEnv } from "./env";
import { processRole } from "./processRole";
// NOTE: Do NOT add a static import of ./adminNotify here. adminNotify imports
// sendEmail from this file, so a static import would create a circular module
// dependency. With ESM + top-level await anywhere in the bundled graph, esbuild
// turns module init into async wrappers that deadlock on the cycle (Node exit
// code 13: "Detected unsettled top-level await"). Use a lazy dynamic import
// inside the function body instead — see notifyAdminsOfAbandonedEmail call below.
// The validate-no-cycles script (pnpm --filter @workspace/api-server run check:cycles)
// will fail CI if a static import is reintroduced.

/** Where members reach a person: the Resend support inbox (launch Phase 16, increment 5). */
export const SUPPORT_ADDRESS = "support@overhype.me";

async function getFromAddress(): Promise<string> {
  return CODE_SETTINGS.emailFromAddress;
}

/** A message's own reply-to wins; otherwise the configured one. */
async function resolveReplyTo(override?: string | null): Promise<string | undefined> {
  return override?.trim() || (await getReplyToAddress());
}

async function getReplyToAddress(): Promise<string | undefined> {
  return CODE_SETTINGS.emailReplyTo.trim() || undefined;
}

/** The key this process sends with. */
export function getResendApiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  // Use || rather than ?? so that empty-string values (e.g. RESEND_API_KEY_DEV="")
  // are treated as absent and the next key in the chain is tried.
  // Production's own key is read in production alone.
  const own = isProductionEnv(env) ? env.RESEND_API_KEY_PROD : env.RESEND_API_KEY_DEV;
  return own || env.RESEND_API_KEY || undefined;
}

/**
 * The message the delivery layer hands to whatever sends it: the shape of
 * Resend's `emails.send` argument, which is the one real transport.
 */
export interface OutgoingEmail {
  to: string;
  from: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  /** Extra headers: a list email's `List-Unsubscribe` pair (RFC 8058), frozen with the message. */
  headers?: Record<string, string>;
}

/** What a transport reports back — the subset of Resend's response we read. */
export interface EmailTransportResult {
  /** Resend's id for the accepted email. */
  data?: { id?: string } | null;
  error?: { message: unknown; name?: unknown; statusCode?: unknown } | null;
  /** The response's headers, lower-cased by the SDK; a rate-limit refusal's `retry-after` is read from here. */
  headers?: Record<string, string> | null;
}

/** Per-send options: the subset of Resend's `emails.send` options we use. */
export interface EmailSendOptions {
  /** Sent as Resend's `Idempotency-Key` header: a repeat within 24 h is not sent again. */
  idempotencyKey?: string;
}

export interface EmailTransport {
  send(message: OutgoingEmail, options?: EmailSendOptions): Promise<EmailTransportResult>;
}

/**
 * The one transport this process sends through, or null when none is
 * configured: Resend when a key was present at load, or the transport a test
 * harness installed. `isEnabled()`, the worker's `unavailableReason` and the
 * send itself all read this one value, so no path can consult the key and miss
 * the harness (or the reverse).
 *
 * The harness install happens only through `installEmailTransportForTestHarness`,
 * which only the two launchers in `src/testing/` call: the deployment
 * entrypoint (`index.ts`) has no path to it, and `testHarnessIsolation.test.ts`
 * fails if any other module references the installer.
 */
let transport: EmailTransport | null = getResendApiKey() ? new Resend(getResendApiKey()!).emails : null;

/**
 * Replace the email transport for this process, below the email queue: the
 * enqueue, the worker's claim and the job handler all still run, and only the
 * final send goes to `transport` instead of Resend. Refuses a second install and
 * an install after a Resend client was already built from a real key, so a
 * harness can never end up sending part of a run through the real vendor.
 */
export function installEmailTransportForTestHarness(harnessTransport: EmailTransport): void {
  if (transport) {
    throw new Error(
      "[email] refusing to install a test-harness transport: this process already has one " +
        "(a Resend API key is configured, or a harness transport was installed)",
    );
  }
  transport = harnessTransport;
}

/** Whether this process can send. */
export function isEnabled(): boolean {
  return transport !== null;
}

/**
 * Whether a message queued here will be sent: by this process, or by the
 * worker. Production's api role holds no key and needs none, because its
 * worker does not start without one (lib/processRole.ts).
 */
export function canQueueEmail(): boolean {
  return isEnabled() || (processRole() === "api" && isProductionEnv());
}

/**
 * Set to true once Resend returns an authentication error (HTTP 401 / invalid
 * key). Subsequent calls short-circuit so we don't spam the API or trigger
 * follow-on logger.error calls that have, in the past, killed the process via
 * a broken pino-pretty transport. The flag lives for the lifetime of the
 * process — restarting the server (e.g. after rotating RESEND_API_KEY) clears
 * it. Outbox rows return ok:false and remain pending so they retry once the
 * key is fixed.
 *
 * Exported for tests to reset between runs.
 */
let resendAuthDisabled = false;
const RESEND_DISABLED_ERROR =
  "Resend disabled this process: invalid RESEND_API_KEY (HTTP 401). Restart after rotating the key.";
export function _resetResendAuthDisabledForTests(): void {
  resendAuthDisabled = false;
}

interface MaybeResendError {
  message?: unknown;
  name?: unknown;
  statusCode?: unknown;
}

function isResendAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as MaybeResendError;
  if (e.statusCode === 401) return true;
  const name = typeof e.name === "string" ? e.name.toLowerCase() : "";
  if (name.includes("auth") || name.includes("api_key") || name === "restricted_api_key") {
    return true;
  }
  const msg = typeof e.message === "string" ? e.message.toLowerCase() : "";
  if (msg.includes("api key is invalid") || msg.includes("invalid api key") || msg.includes("missing api key")) {
    return true;
  }
  return false;
}

export interface EmailPayload {
  to: string;
  /** What the email is, and so its class (lib/emailKinds.ts). Required, so no email goes unclassified. */
  kind: EmailKind;
  /**
   * The member a list email was written for. Its delivery is gated on that
   * member's choice and on `to` still being their address (plan, *The gate is
   * on the address and the member together*).
   */
  memberId?: string;
  /** Extra headers, frozen with the message. */
  headers?: Record<string, string>;
  subject: string;
  text: string;
  html?: string;
  /** This message's reply-to, in place of the configured one (a support request answers its sender). */
  replyTo?: string;
  /**
   * What the message reports, as its sender names it, so the sender can read
   * back from the queue whether it was delivered (a child-safety failure alert
   * is marked sent only once its emails were, increment 7b).
   */
  ref?: string;
}

/**
 * Internal payload shape stored in `async_jobs.payload` for queue "email".
 * Mirrors the legacy email_outbox row columns.
 */
export interface EmailJobPayload {
  to: string;
  subject: string;
  text: string;
  html?: string | null;
  /** This message's own reply-to; absent or null uses the configured one. */
  replyTo?: string | null;
  kind?: string | null;
  /** `EmailPayload.memberId`, carried on the job. Absent on a list job an earlier release wrote. */
  memberId?: string | null;
  /** `EmailPayload.headers`, carried on the job. */
  headers?: Record<string, string> | null;
  /** `EmailPayload.ref`, carried on the job. */
  ref?: string | null;
  /** The job's sending record (plan §E). Absent on a job an earlier release enqueued. */
  delivery?: EmailDelivery;
}

/**
 * Where one email job stands with Resend (plan §E). Kept on the job's payload,
 * written only through fenced updates, so the job row is its one home.
 *
 * - `unsent`: no send has been attempted by a run that records here.
 * - `possibly_sent`: a send was attempted (from `firstDispatchAt`); it may
 *   have reached Resend. Every later attempt resends the same message with the
 *   same key, which Resend delivers once while the key lives (24 h).
 * - `sent`: Resend accepted it (`providerId`).
 *
 * Written only by a release that keeps it (one that declares email's recovery
 * protocol), so an `unsent` record is trusted only when the claim before this
 * one came from such a release (`unsentIsTrustworthy`), or a person approved
 * the resend from the email queue (`resendApproved`).
 */
export interface EmailDelivery {
  v: 1;
  /** Mixed into the no-duplicate key, so job ids reused across databases never collide at Resend. */
  nonce: string;
  /** The resolved message, frozen before the first possible send. */
  message?: OutgoingEmail;
  state: "unsent" | "possibly_sent" | "sent";
  firstDispatchAt?: string;
  providerId?: string | null;
  /** Set by the email queue's Retry: a person chose to send it, whatever happened before. */
  resendApproved?: boolean;
}

/** A fresh sending record: nothing sent, a new nonce (so a new no-duplicate key). */
function newDelivery(message?: OutgoingEmail): EmailDelivery {
  return { v: 1, nonce: randomUUID(), ...(message ? { message } : {}), state: "unsent" };
}

/**
 * The email queue's Retry, as a row update (`routes/admin.ts`): the sending
 * record goes back to unsent under a fresh nonce, keeping its frozen message,
 * and is marked as a person's choice to send, so the handler sends it even
 * when it would otherwise hold it back (Q14: 2). The row goes back
 * `recovering`, requiring email's protocol, in the same update: a person
 * approved one more send by this release, never a send by an earlier release
 * that keeps no record and would leave the approval standing (PR #1026 round 1).
 */
export function emailRetryReset() {
  return {
    status: "recovering" as const,
    recoveryProtocol: EMAIL_RECOVERY_PROTOCOL,
    payload: sql`jsonb_set(
      ${asyncJobsTable.payload},
      '{delivery}',
      (COALESCE(${asyncJobsTable.payload}->'delivery', '{}'::jsonb) - 'firstDispatchAt' - 'providerId')
        || jsonb_build_object('v', 1, 'nonce', ${randomUUID()}::text, 'state', 'unsent', 'resendApproved', true)
    )`,
  };
}

/** The recovery protocol the email handler implements (plan §A). */
export const EMAIL_RECOVERY_PROTOCOL = 1;

/** How long Resend keeps an idempotency key (its documentation: "kept in the system for 24 hours"). */
export const EMAIL_IDEMPOTENCY_WINDOW_MS = 24 * 3_600_000;

/** The no-duplicate key every attempt of one job sends with: the job id and the record's nonce. */
export function emailIdempotencyKey(jobId: number, nonce: string): string {
  return `overhype-email-${jobId}-${nonce}`;
}

/** Resolve the outgoing message from a job's payload and the current sender settings. */
async function resolveOutgoingMessage(ep: Pick<EmailJobPayload, "to" | "subject" | "text" | "html" | "replyTo" | "headers">): Promise<OutgoingEmail> {
  const [from, replyTo] = await Promise.all([getFromAddress(), resolveReplyTo(ep.replyTo)]);
  return {
    to: ep.to,
    from,
    ...(replyTo ? { replyTo } : {}),
    subject: ep.subject,
    text: ep.text,
    html: ep.html ?? textAsHtml(ep.text),
    ...(ep.headers && Object.keys(ep.headers).length > 0 ? { headers: ep.headers } : {}),
  };
}

/**
 * What the development log shows of an unsent email: never an invite's body (its link and
 * the invitee's name, #1600) or a verification email's (its link signs in, #2104).
 */
export function wouldHaveSentLogFields(payload: EmailPayload, from: unknown, replyTo: unknown): Record<string, unknown> {
  return {
    to: payload.to,
    from,
    replyTo,
    subject: payload.subject,
    ...(payload.kind === "seed_invite" || payload.kind === "email_verification" ? {} : { body: payload.text }),
  };
}

export async function sendEmail(
  payload: EmailPayload,
  dbOverride?: Pick<typeof defaultDb, "insert">,
  // Whether the outbox row is written under the test key. Defaults to "an
  // override was passed" (the original opt-in); a caller passing a
  // transaction for atomicity, not to exercise insertion, says false (#868).
  opts: { insertUnderTestKey?: boolean } = {},
): Promise<void> {
  if (!canQueueEmail()) {
    const from = await getFromAddress();
    const replyTo = await resolveReplyTo(payload.replyTo);
    logger.info(wouldHaveSentLogFields(payload, from, replyTo), "[email] Resend not configured — would have sent");
    return;
  }
  // If the resolved API key starts with "re_test_" this is a test run using a
  // dummy key (the test runner sets RESEND_API_KEY="re_test_dummy" while
  // clearing the real dev/prod vars).  Skip the outbox insert unless the
  // caller explicitly supplies a dbOverride — without this guard the shared
  // async_jobs would accumulate test rows that the running dev-server's
  // worker would attempt to deliver with the real API key.
  const insertUnderTestKey = opts.insertUnderTestKey ?? dbOverride !== undefined;
  if (!insertUnderTestKey && (getResendApiKey()?.startsWith("re_test_") ?? false)) {
    logger.info(
      { to: payload.to, subject: payload.subject },
      "[email] test key detected — outbox insert suppressed (pass dbOverride to exercise insertion in tests)",
    );
    return;
  }
  // Campaign tags on every first-party link, before the message is frozen
  // (plan, *Attribution*): one convention for every kind, HTML and text alike.
  const site = getSiteBaseUrl();
  const base = {
    to: payload.to,
    subject: payload.subject,
    text: tagEmailLinks(payload.text, payload.kind, site),
    html: payload.html == null ? null : tagEmailLinks(payload.html, payload.kind, site),
    ...(payload.replyTo ? { replyTo: payload.replyTo } : {}),
    ...(payload.headers ? { headers: payload.headers } : {}),
  };
  const jobPayload: EmailJobPayload = {
    ...base,
    kind: payload.kind,
    ...(payload.memberId ? { memberId: payload.memberId } : {}),
    ...(payload.ref ? { ref: payload.ref } : {}),
    // Frozen at enqueue (plan §E): a sender setting changed between attempts
    // cannot make a retry differ from the first send, which Resend would
    // refuse under the same key. The top-level fields stay for the email
    // queue page and for an earlier release still running beside this one.
    delivery: newDelivery(await resolveOutgoingMessage(base)),
  };
  await enqueueJob(
    {
      queue: "email",
      payload: jobPayload as unknown as Record<string, unknown>,
      // List email goes out in daily batches nobody is waiting on; it yields to
      // everything else, so a password reset is never queued behind a batch.
      priority: emailClassOf(payload.kind).class === "list" ? JOB_PRIORITY.background : JOB_PRIORITY.normal,
    },
    dbOverride,
  );
}

/**
 * Actually call the Resend API for a single email payload.
 * Never throws — returns { ok, error } instead.
 */
export async function deliverFromOutbox(
  row: Pick<EmailJobPayload, "to" | "subject" | "text" | "html">,
): Promise<SendOutcome> {
  if (resendAuthDisabled) return { ok: false, error: RESEND_DISABLED_ERROR };
  return sendMessage(await resolveOutgoingMessage(row));
}

interface SendOutcome {
  ok: boolean;
  error?: string;
  errorName?: string;
  providerId?: string;
  /** Set when Resend refused the request for its rate limit: how long it asked us to wait, in ms. */
  rateLimitedForMs?: number;
}

/** Resend's error name for its per-second request limit (HTTP 429). Its daily and monthly quotas are other names. */
const RESEND_RATE_LIMIT_ERROR = "rate_limit_exceeded";

/** The wait when a rate-limit refusal names none, or names one we cannot read: Resend's limit is per second. */
const RATE_LIMIT_DEFAULT_WAIT_MS = 1_000;
/** The longest `retry-after` taken at its word; a larger one is capped so a bad header cannot park mail for days. */
const RATE_LIMIT_MAX_WAIT_MS = 10 * 60_000;
/**
 * Spread added to each refused email's wait, up to one worker tick (5 s), so
 * emails refused in the same burst fall due on different ticks rather than
 * all again together (Issue #1469).
 */
const RATE_LIMIT_JITTER_MS = 5_000;

/** How long to wait after a rate-limit refusal: its `retry-after` in seconds, else a second; capped. */
export function rateLimitWaitMs(headers: Record<string, string> | null | undefined): number {
  const raw = headers?.["retry-after"]?.trim();
  const seconds = raw && /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  const ms = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : RATE_LIMIT_DEFAULT_WAIT_MS;
  return Math.min(ms, RATE_LIMIT_MAX_WAIT_MS);
}

/** Send one resolved message, with a no-duplicate key when given one. Never throws. */
async function sendMessage(message: OutgoingEmail, idempotencyKey?: string): Promise<SendOutcome> {
  if (resendAuthDisabled) return { ok: false, error: RESEND_DISABLED_ERROR };
  try {
    const { data, error, headers } = await transport!.send(message, idempotencyKey ? { idempotencyKey } : undefined);
    if (error) {
      if (isResendAuthError(error)) {
        resendAuthDisabled = true;
        // Use console.error rather than the pino logger here. The crash this
        // file is guarding against was triggered when a Resend 401 caused a
        // logger.error() write to a dead pino-pretty worker thread, so we
        // deliberately avoid the pino path on this fatal-config error.
        console.error(
          "[email] Resend rejected RESEND_API_KEY (HTTP 401 / authentication error). " +
          "Disabling email delivery for the rest of this process. " +
          "Rotate the key in environment secrets and restart the server. " +
          `Error: ${String(error.message)}`,
        );
      }
      const errorName = typeof error.name === "string" ? error.name : undefined;
      return {
        ok: false,
        error: String(error.message),
        errorName,
        ...(errorName === RESEND_RATE_LIMIT_ERROR ? { rateLimitedForMs: rateLimitWaitMs(headers) } : {}),
      };
    }
    return { ok: true, providerId: data?.id ?? undefined };
  } catch (err) {
    if (isResendAuthError(err)) {
      resendAuthDisabled = true;
      logger.error(
        { err },
        "[email] Resend rejected RESEND_API_KEY (HTTP 401 / authentication error). " +
        "Disabling email delivery for the rest of this process. " +
        "Rotate the key in environment secrets and restart the server.",
      );
    }
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Email job handler. Registered against the shared async-jobs worker for the
 * `"email"` queue. Preserves every email-specific behavior the old dedicated
 * worker had:
 *   - Resend 401 disables delivery process-wide.
 *   - Abandoned (max-retries) emails fire an admin alert email (unless the
 *     row IS the admin alert itself).
 */
export const emailJobHandler: JobHandler = {
  // The one answer to "can email be delivered now": a Resend key, or a
  // test-harness transport. The worker defers the row otherwise.
  unavailableReason(): string | null {
    return isEnabled() ? null : "Email delivery is not configured; leaving job pending";
  },

  async run(payload: unknown, row: ClaimedJobRow): Promise<HandlerResult> {
    const ep = payload as EmailJobPayload;
    if (!isEnabled()) {
      // The dev-fallback path: pretend success so the row terminates as done.
      logger.info({ to: ep.to, subject: ep.subject }, "[email] Resend not configured — skipping delivery");
      return { ok: true };
    }
    if (typeof row?.id !== "number") {
      // Called directly, not as a job (a harness probe): nothing to record against.
      const { ok, error } = await deliverFromOutbox(ep);
      return ok ? { ok: true } : { ok: false, error: error ?? "unknown" };
    }
    return runEmailJob(ep, row);
  },

  async onAbandon(row: AsyncJobRow): Promise<void> {
    const ep = row.payload as EmailJobPayload;
    // Don't recurse — never alert about a failed admin alert email.
    if (ep.kind === "admin_abandoned_email_alert") return;
    if (!CODE_SETTINGS.emailAdminAbandonedAlertsEnabled) return;
    // Lazy dynamic import to break the email <-> adminNotify circular
    // dependency (see import-block comment at top of file).
    void import("./adminNotify").then(({ notifyAdminsOfAbandonedEmail }) =>
      notifyAdminsOfAbandonedEmail({
        outboxId: row.id,
        to: ep.to,
        subject: ep.subject,
        lastError: row.lastError ?? "unknown",
      }),
    );
  },

  async retentionDaysOverride(): Promise<number | undefined> {
    return CODE_SETTINGS.emailOutboxRetentionDays;
  },
};

/**
 * Merge fields into the job's sending record, fenced: a run that lost its
 * claim writes nothing. `replace` drops whatever the record held first.
 */
async function writeDelivery(jobId: number, fields: Partial<EmailDelivery>, replace = false): Promise<void> {
  await fencedTransaction(defaultDb, (tx) => deliveryUpdate(tx, jobId, fields, replace));
}

export type DbExecutor = Pick<typeof defaultDb, "select" | "update">;

/**
 * The record carries the frozen message (an invite's link and greeting, a
 * reset link), so a failed write's database error, which quotes the bound
 * value, leaves without it (#1600; lib/safeDbError.ts) before it can become a
 * log line or the job's stored error.
 */
export async function deliveryUpdate(tx: DbExecutor, jobId: number, fields: Partial<EmailDelivery>, replace: boolean): Promise<void> {
  const base = replace ? sql`'{}'::jsonb` : sql`COALESCE(${asyncJobsTable.payload}->'delivery', '{}'::jsonb)`;
  try {
    await tx
      .update(asyncJobsTable)
      .set({ payload: sql`jsonb_set(${asyncJobsTable.payload}, '{delivery}', ${base} || ${JSON.stringify(fields)}::jsonb)` })
      .where(eq(asyncJobsTable.id, jobId));
  } catch (err) {
    throw withoutStatementText(`email job ${jobId} delivery record`, err);
  }
}

/**
 * The kinds a suspended account still receives (Issue #1212). Everything else
 * addressed to a suspended account is skipped at delivery, never sent and
 * never replayed (Q23: 1).
 * - The suspension notices (Q7, PR #1216) and the support form's
 *   acknowledgement (Phase 16 Q4:1): settled.
 * - Billing mail (Q21: 1): suspension leaves billing running.
 * - Account-lifecycle mail (Q22: 1): deletion runs regardless of suspension.
 */
export const SUSPENSION_PERMITTED_KINDS: ReadonlySet<string> = new Set([
  "account_suspended",
  "account_reinstated",
  "support_ack",
  "billing_payment_action",
  "billing_renewal_reminder",
  "billing_card_updated",
  "access_revoked",
  "account_deletion_scheduled",
  "account_deletion_cancelled",
  // Launch Phase 9, increment 2: a notice about a member's own content under
  // a report reaches them whatever their account state (plan, *Mail*).
  "report_owner_notice",
  // A legal reporter is told the outcome whatever their account state, as the
  // legal intake takes their report (Q10: 1; Codex, PR #1517 round 3).
  "report_outcome",
  // Sign in as a member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5): a
  // suspended member can be viewed, so they are asked, and told, all the same.
  "support_access_request",
  "support_access_approved",
]);

/**
 * The billing and access notices an earlier release queued with no kind, told
 * apart by their fixed subjects (the builders below, and `userNotify.ts`'s
 * `subjectFor`). Read only for a job with no kind, at delivery, so it covers
 * every way such a job can arrive: pending at boot, reclaimed, retried, or
 * queued by the outgoing release while two releases overlap (PR #1229 round 1).
 */
const LEGACY_KIND_BY_SUBJECT: readonly { kind: string; exact?: string; prefix?: string }[] = [
  { kind: "billing_payment_action", exact: "Action required: confirm your renewal — Overhype.me" },
  { kind: "billing_card_updated", exact: "Your card on file was updated — Overhype.me" },
  { kind: "billing_renewal_reminder", prefix: "Your Overhype.me renewal — " },
  { kind: "access_revoked", exact: "Your Overhype.me Legendary access has ended" },
  { kind: "access_revoked", exact: "Your Overhype.me Legendary access is paused" },
];

/** The kind a job is judged by: its own, else the billing or access kind its subject identifies. */
export function effectiveEmailKind(ep: Pick<EmailJobPayload, "kind" | "subject">): string | null {
  if (ep.kind) return ep.kind;
  const subject = ep.subject ?? "";
  return LEGACY_KIND_BY_SUBJECT.find((r) => r.exact !== undefined ? subject === r.exact : subject.startsWith(r.prefix!))?.kind ?? null;
}

/** The queue's skip outcome for mail held back from a suspended account (Queue Health reads `skipped`). */
export const RECIPIENT_SUSPENDED_SKIP = { skipped: true, reason: "recipient_suspended" } as const;

/** Why a job is held back at delivery: the suspension rule's reason, or a list email's (launch Phase 12). */
type HoldReason = typeof RECIPIENT_SUSPENDED_SKIP.reason | typeof SUPPRESSED_SKIP_REASON | ListSkipReason;

/** The address a job will actually send to: its frozen message's, else the payload's. */
function recipientOf(ep: EmailJobPayload): string {
  return ep.delivery?.message?.to ?? ep.to;
}

/**
 * Whether `address` belongs to a suspended account. `lock` reads the account
 * FOR SHARE, which conflicts with `suspendAccount`'s FOR UPDATE, so the answer
 * cannot change before the transaction that asked it commits (plan, Q24).
 * Exported for the overlap test.
 */
export async function recipientSuspended(executor: DbExecutor, address: string, lock = false): Promise<boolean> {
  // Every account at the address is read, suspended or not: FOR SHARE locks
  // only the rows returned, so filtering on suspension here would take no lock
  // on the very account a suspension is about to change.
  const q = executor
    .select({ suspendedAt: usersTable.suspendedAt })
    .from(usersTable)
    .where(sql`lower(${usersTable.email}) = lower(${address})`);
  const rows = lock ? await q.for("share") : await q;
  return rows.some((r) => r.suspendedAt !== null);
}

/**
 * Whether an `unsent` record (or none) can be trusted to mean nothing was
 * sent. This release records a possible send before it can happen, so the
 * record is complete whenever the previous claim came from a worker that
 * declares email's recovery. Any other previous claim — an earlier release's,
 * or a worker's from before leases — may have sent it with no key; with no
 * previous claim, it is trusted only if nothing at all happened to the row.
 */
function unsentIsTrustworthy(prior: EmailDelivery | undefined, row: ClaimedJobRow): boolean {
  if (prior?.resendApproved) return true;
  const previous = row.previousClaimRecoveryProtocol ?? null;
  if (previous !== null && previous >= EMAIL_RECOVERY_PROTOCOL) return true;
  return row.attempts === 0 && row.recoveryProtocol == null;
}

/** The email job proper (plan §E), for a run that holds a claim. */
async function runEmailJob(ep: EmailJobPayload, row: ClaimedJobRow): Promise<HandlerResult> {
  const prior = ep.delivery;

  if (prior?.state === "sent") {
    // Resend accepted it before the run that sent it could finish the job.
    logger.info({ id: row.id, providerId: prior.providerId }, "[email] already sent — finishing without sending again");
    return { ok: true, result: { providerId: prior.providerId ?? null } };
  }

  // Issue #1212: mail to a suspended account is held back, except the kinds it
  // still needs. Decided before the delivery-failure branches below, so a
  // held-back job is skipped rather than failed or retried, and its delivery
  // history is left as it was (Astra A1). Decided again, under lock, where
  // the send is authorised.
  //
  // Launch Phase 12: a list email goes only while its member's choice for the
  // topic is on and the frozen address is still theirs. The same rule's
  // second case, at the same two points, for the same reasons: skipped here,
  // never retried, and an admin Retry does not get round it.
  const recipient = recipientOf(ep);
  const kind = effectiveEmailKind(ep);
  const suppressible = !SUSPENSION_PERMITTED_KINDS.has(kind ?? "");
  const emailClass = emailClassOf(kind);
  const listTopic = emailClass.class === "list" ? emailClass.topic : null;
  const holdReason = async (executor: Parameters<typeof listDeliveryBlock>[0], lock: boolean): Promise<HoldReason | null> => {
    if (suppressible && await recipientSuspended(executor, recipient, lock)) return RECIPIENT_SUSPENDED_SKIP.reason;
    // Launch Phase 12, increment 4: a list or invite email to a bounced,
    // complained or (for an invite) blocked address. Account mail never asks.
    if (emailClass.class !== "account") {
      const suppressed = await suppressionBlock(executor, emailClass.class, recipient, lock);
      if (suppressed) return suppressed;
    }
    return listTopic ? listDeliveryBlock(executor, ep.memberId, listTopic, recipient, lock) : null;
  };
  const heldBack = (reason: HoldReason): HandlerResult => {
    logger.info({ id: row.id, kind: ep.kind ?? null, reason }, "[email] held back at delivery — skipped, not sent");
    return { ok: true, result: { skipped: true, reason } };
  };
  const early = await holdReason(defaultDb, false);
  if (early) return heldBack(early);

  if (prior?.state === "possibly_sent") {
    // A missing or unreadable time is NaN, which counts as outside the window.
    const withinKeyWindow = Date.now() - Date.parse(prior.firstDispatchAt ?? "") < EMAIL_IDEMPOTENCY_WINDOW_MS;
    if (!withinKeyWindow) {
      // Q14: 2 — the key no longer protects a resend.
      logger.warn({ id: row.id, firstDispatchAt: prior.firstDispatchAt }, "[email] possibly sent more than 24 h ago — marked failed rather than risk a duplicate");
      return terminalFailure(
        "email_duplicate_unprotected",
        "This email may already have been sent more than 24 hours ago, when duplicate protection lapsed; it was not sent again. Retry it from the email queue to send it anyway.",
      );
    }
  } else if (!unsentIsTrustworthy(prior, row)) {
    // Q14: 2 — an earlier release may have sent it with no key.
    logger.warn({ id: row.id, attempts: row.attempts }, "[email] may have been sent by an earlier release without duplicate protection — marked failed");
    return terminalFailure(
      "email_possibly_sent_without_key",
      "An earlier version of the server may already have sent this email without duplicate protection; it was not sent again. Retry it from the email queue to send it anyway.",
    );
  }

  // Nothing is sent and nothing recorded: the record stays `unsent`, and the
  // retry (this release's, as every email retry is) trusts it.
  if (resendAuthDisabled) return { ok: false, error: RESEND_DISABLED_ERROR };

  // Freeze the message and record the possible send BEFORE it can happen.
  const record: EmailDelivery = {
    ...(prior ?? newDelivery()),
    message: prior?.message ?? await resolveOutgoingMessage(ep),
    state: "possibly_sent",
    firstDispatchAt: prior?.firstDispatchAt ?? new Date().toISOString(),
    providerId: null,
    resendApproved: false,
  };
  // The send is authorised here. For held-back kinds the recipient's
  // suspension is read FOR SHARE in this same transaction (Q24: 1): a
  // suspension committed first skips the send; one waiting on this lock lands
  // after the authorisation, and this one attempt goes.
  // A list email's choice and address are read FOR SHARE here too: a change
  // committed first skips the send; one waiting on the lock lands after it.
  const withheld = await fencedTransaction(defaultDb, async (tx) => {
    const reason = await holdReason(tx, true);
    if (!reason) await deliveryUpdate(tx, row.id, record, true);
    return reason;
  });
  if (withheld) return heldBack(withheld);
  if (prior?.state === "possibly_sent") {
    logger.info({ id: row.id, firstDispatchAt: prior.firstDispatchAt }, "[email] resending with the same no-duplicate key after an interrupted or failed attempt");
  }

  const sent = await sendMessage(record.message!, emailIdempotencyKey(row.id, record.nonce));
  if (sent.ok) {
    // If this write is refused (the claim moved on), the successor resends with
    // the same key and Resend answers without sending again.
    await writeDelivery(row.id, { state: "sent", providerId: sent.providerId ?? null });
    return { ok: true, result: { providerId: sent.providerId ?? null } };
  }
  if (sent.rateLimitedForMs !== undefined) {
    // Issue #1469: Resend refused the request for its rate limit, before
    // accepting it, so this run sent nothing and used none of the email's
    // tries. The record goes back to what it was before this run: `unsent` if
    // nothing earlier may have been sent (so the job does not enter recovery or
    // the 24-hour window), or the earlier send's `possibly_sent` unchanged.
    // Same nonce and frozen message, so the next try sends under the same key.
    if (prior?.state !== "possibly_sent") {
      const { firstDispatchAt: _none, ...unsent } = record;
      await writeDelivery(row.id, { ...unsent, state: "unsent", resendApproved: prior?.resendApproved ?? false }, true);
    }
    const waitMs = sent.rateLimitedForMs + Math.floor(Math.random() * RATE_LIMIT_JITTER_MS);
    logger.info({ id: row.id, waitMs }, "[email] refused for Resend's rate limit — not sent, no try used; waiting");
    return notAttempted(`Resend rate limit: refused, not sent (${sent.error ?? "429"})`, waitMs);
  }
  if (sent.errorName === "invalid_idempotent_request") {
    // Same key, different message: cannot happen with a frozen message, and retrying cannot fix it.
    return terminalFailure("email_idempotency_conflict", sent.error ?? "Resend refused the no-duplicate key");
  }
  // It may have reached Resend; the queue's `retriesRecover` keeps the retry
  // with workers that resend under the key.
  return { ok: false, error: sent.error ?? "unknown" };
}

/**
 * Register the email handler with the shared async-jobs worker. Called once
 * from index.ts before `runAsyncJobsWorker()` starts.
 */
export function registerEmailHandler(): void {
  registerJobHandler("email", emailJobHandler, {
    // One send of seconds; 5 min ends only a wedged one (Q15). Any attempt, a
    // run ended at its limit included, may have reached Resend, so every retry
    // stays with workers that resend under the key (retriesRecover).
    executionLimitMs: 5 * 60_000,
    recoveryProtocol: EMAIL_RECOVERY_PROTOCOL,
    fastReclaim: true,
    retriesRecover: true,
  });
}

/**
 * Brand palette for transactional / notification emails. Single source of
 * truth so every template inherits the same warm amber-orange (matches the
 * site's `--primary: hsl(24 100% 50%)`) and the same surface tones for the
 * card, callout blocks, dividers and footer text.
 */
export const EMAIL_COLORS = {
  primary: BRAND_ORANGE,
  page: "#0d0d0e",
  card: "#161618",
  cardBorder: "#2a2a2a",
  callout: "#1f1f22",
  calloutAccentMuted: "#3a3a3a",
  divider: "#2a2a2a",
  body: "#aaaaaa",
  label: "#888888",
  footer: "#888888",
  heading: "#ffffff",
} as const;

/**
 * Wraps email body content in the Overhype.me branded shell.
 *
 * Typography: Oswald (headers) + Inter (body) loaded via Google Fonts.
 * Many clients (Outlook, Gmail) ignore web fonts, so the display stack falls
 * back through condensed system faces: Arial Narrow (Windows with Office, Mac),
 * Roboto Condensed (Android), then Helvetica Neue / Arial. Every font in the
 * stack has a real bold face. Never add a single-weight font such as Impact:
 * a bold request makes the client synthesise a fake bold that smears the
 * glyphs (Outlook on Windows, 2026-11-06). Guarded by
 * emailDisplayFontWeight.test.ts.
 *
 * STUB LOGO: The header currently renders the brand name as styled text.
 * Once a hosted logo image is available, replace the stub block with:
 *   <img src="https://overhype.me/images/logo.png" width="48" height="48" alt="Overhype.me" style="display:block;" />
 */
export function buildEmailShell(bodyContent: string, footerNote: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <!-- Dark-only palette: tell mail clients not to apply their own dark-mode
       transform, or they invert these already-dark colors into a light email. -->
  <meta name="color-scheme" content="dark" />
  <meta name="supported-color-schemes" content="dark" />
  <!--[if !mso]><!-->
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Oswald:wght@600;700&display=swap');
    :root { color-scheme: dark; supported-color-schemes: dark; }
  </style>
  <!--<![endif]-->
</head>
<body style="margin:0;padding:0;background-color:${EMAIL_COLORS.page};font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${EMAIL_COLORS.page}">
    <tr>
      <td align="center" style="padding:48px 16px 40px;">

        <!-- ═══════════════════════════════════════════
             STUB LOGO — single-color wordmark on rounded
             orange tile. Replace with a hosted <img> when ready.
             ═══════════════════════════════════════════ -->
        <table cellpadding="0" cellspacing="0" border="0" style="margin-bottom:28px;">
          <tr>
            <td bgcolor="${EMAIL_COLORS.primary}" style="padding:10px 22px 12px;border-radius:10px;">
              <span style="font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:22px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#ffffff;mso-font-alt:'Arial Narrow';">OVERHYPE.ME</span>
            </td>
          </tr>
        </table>

        <!-- ═══════════════════════════════════════════
             CARD
             ═══════════════════════════════════════════ -->
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;border-radius:16px;overflow:hidden;" bgcolor="${EMAIL_COLORS.card}">
          <!-- Top accent bar -->
          <tr>
            <td height="4" bgcolor="${EMAIL_COLORS.primary}" style="font-size:0;line-height:0;mso-line-height-rule:exactly;">&nbsp;</td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:36px 40px 40px;border-left:1px solid ${EMAIL_COLORS.cardBorder};border-right:1px solid ${EMAIL_COLORS.cardBorder};border-bottom:1px solid ${EMAIL_COLORS.cardBorder};border-bottom-left-radius:16px;border-bottom-right-radius:16px;">
              ${bodyContent}
            </td>
          </tr>
        </table>

        <!-- ═══════════════════════════════════════════
             FOOTER NOTE
             ═══════════════════════════════════════════ -->
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">
          <tr>
            <td style="padding:20px 4px 0;" align="center">
              <p style="margin:0;font-size:12px;color:${EMAIL_COLORS.footer};line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">
                ${footerNote}
              </p>
            </td>
          </tr>
        </table>

      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Renders the primary orange CTA button. Designed to mirror the homepage's
 * primary button: rounded corners, generous padding, near-full-width inside
 * the email card. Uses a VML rounded-rect for Outlook (which ignores CSS
 * border-radius) and a styled anchor for every other client.
 */
export function ctaButton(href: string, label: string): string {
  return `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 28px;">
  <tr>
    <td align="center">
      <!--[if mso]>
      <v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:52px;v-text-anchor:middle;width:440px;" arcsize="22%" stroke="f" fillcolor="${EMAIL_COLORS.primary}">
        <w:anchorlock/>
        <center style="color:#ffffff;font-family:'Arial Narrow',Arial,sans-serif;font-size:15px;font-weight:700;letter-spacing:2px;text-transform:uppercase;">${label}</center>
      </v:roundrect>
      <![endif]-->
      <!--[if !mso]><!-- -->
      <a href="${href}" target="_blank" style="display:block;width:100%;max-width:440px;background-color:${EMAIL_COLORS.primary};border-radius:12px;padding:16px 28px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:15px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#ffffff;text-decoration:none;text-align:center;box-sizing:border-box;mso-font-alt:'Arial Narrow';">${label}</a>
      <!--<![endif]-->
    </td>
  </tr>
</table>`;
}

/** Renders the small "Or copy this link" fallback block. */
export function linkFallback(url: string): string {
  return `<p style="margin:0 0 4px;font-size:11px;color:${EMAIL_COLORS.label};font-family:'Inter',-apple-system,sans-serif;">Or copy this link into your browser:</p>
<p style="margin:0 0 28px;font-size:11px;color:${EMAIL_COLORS.label};word-break:break-all;line-height:1.6;font-family:'Inter',-apple-system,sans-serif;">${url}</p>`;
}

/** Renders a hairline divider. */
export function divider(): string {
  return `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;"><tr><td height="1" bgcolor="${EMAIL_COLORS.divider}" style="font-size:0;line-height:0;mso-line-height-rule:exactly;">&nbsp;</td></tr></table>`;
}

export function buildEmailVerificationEmail(verifyUrl: string): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Verify your email — Overhype.me";

  const text = [
    "YOUR LEGEND BEGINS HERE.",
    "",
    "Before we add you to the database of greatness, we need to verify that",
    "you're actually you. (Or a reasonable facsimile. We're not picky.)",
    "",
    "Verify your email here — link valid for 24 hours:",
    verifyUrl,
    "",
    "The link signs you in, so keep it to yourself.",
    "",
    "Didn't sign up? Ignore this and carry on.",
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Your Legend<br/>Begins Here.</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">Before we add you to the database of greatness, we need to verify that you're actually you. (Or a reasonable facsimile. We're&nbsp;not&nbsp;picky.)</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">Hit the button. This link expires in <strong style="color:#ffffff;">24&nbsp;hours</strong>&nbsp;— unlike your legend, which is&nbsp;forever. It signs you in, so keep it to&nbsp;yourself.</p>
${ctaButton(verifyUrl, "Verify My Email")}
${linkFallback(verifyUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Didn't sign up? Someone may be trying to use your email address. Just ignore this and carry&nbsp;on.</p>`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because someone created an account with this email address on Overhype.me.",
  );

  return { subject, text, html };
}

export function buildEmailChangeVerificationEmail(pendingEmail: string, verifyUrl: string): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Confirm your new email address — Overhype.me";

  const text = [
    "CONFIRM YOUR NEW EMAIL.",
    "",
    `You requested to change your Overhype.me email address to: ${pendingEmail}`,
    "",
    "Confirm the change here — link valid for 24 hours:",
    verifyUrl,
    "",
    "Didn't request this? Ignore it. Your current email stays put.",
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Confirm Your<br/>New Email.</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">You requested to change your Overhype.me email address&nbsp;to:</p>
<p style="margin:0 0 28px;font-size:16px;font-weight:600;color:#ffffff;word-break:break-all;">${pendingEmail}</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">Click the button to lock it in. This link is valid for <strong style="color:#ffffff;">24&nbsp;hours</strong>.</p>
${ctaButton(verifyUrl, "Confirm New Email")}
${linkFallback(verifyUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Didn't request this change? Ignore it — your current email address will remain&nbsp;unchanged.</p>`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because an email change was requested on your Overhype.me account.",
  );

  return { subject, text, html };
}

/** The long date an account deletion email names, in UTC so it reads the same everywhere. */
function deletionDate(when: Date): string {
  return when.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

/**
 * Sent to the address an account has when a change to another address is
 * requested (Issue #1717), so an owner whose signed-in browser someone else is
 * using hears of it before the new address's link is opened.
 */
export function buildEmailChangeRequestedEmail(newEmail: string, profileUrl: string): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Your Overhype.me email is being changed";

  const text = [
    "YOUR EMAIL IS BEING CHANGED.",
    "",
    `Someone signed in to your Overhype.me account asked to change its email address to: ${newEmail}`,
    "",
    "Nothing changes until that address opens the link we sent it.",
    "",
    "If this was you, there's nothing to do.",
    "If it wasn't, sign in, change your password, and check your email address on your profile:",
    profileUrl,
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Your Email Is<br/>Being Changed.</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">Someone signed in to your Overhype.me account asked to change its email address&nbsp;to:</p>
<p style="margin:0 0 28px;font-size:16px;font-weight:600;color:#ffffff;word-break:break-all;">${escapeHtml(newEmail)}</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">Nothing changes until that address opens the link we sent it. If this was you, there&#39;s nothing to do. If it wasn&#39;t, sign in, change your password, and check your email address on your&nbsp;profile.</p>
${ctaButton(profileUrl, "Open My Profile")}
${linkFallback(profileUrl)}`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because a change of email address was requested on your Overhype.me account.",
  );

  return { subject, text, html };
}

/**
 * Sent when an account deletion is accepted (launch Phase 5, plan S14): what
 * happens on which date, and how to keep the account. Facts stay, credited to
 * a former member; the copy never promises that no copy remains (S15).
 */
export function buildAccountDeletionScheduledEmail(purgeAfter: Date, keepUrl: string): Pick<EmailPayload, "subject" | "text" | "html"> {
  const date = deletionDate(purgeAfter);
  const subject = "Your Overhype.me account is scheduled for deletion";
  const text = [
    "YOUR ACCOUNT IS SCHEDULED FOR DELETION.",
    "",
    `On ${date} your account, your Overhypes, photos and images are removed from Overhype.me for good.`,
    "Facts, comments and suggestions you submitted stay on the site, credited to a former member. Your reactions stay in the totals without your name.",
    "Until then you are signed out everywhere and your Overhypes, photos and images are hidden.",
    "",
    "Changed your mind? Sign in before that date and choose Keep my account:",
    keepUrl,
    "",
    "Didn't ask for this? Sign in and keep your account, then change your password.",
    "",
    "— The Overhype.me Team",
  ].join("\n");
  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Your Account Is<br/>Scheduled For Deletion</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">On <strong style="color:#ffffff;">${date}</strong> your account, your Overhypes, photos and images are removed from Overhype.me for&nbsp;good. Facts, comments and suggestions you submitted stay on the site, credited to a former&nbsp;member. Your reactions stay in the totals without your&nbsp;name.</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">Until then you are signed out everywhere and your Overhypes, photos and images are hidden. Changed your mind? Sign in before that date and keep your&nbsp;account.</p>
${ctaButton(keepUrl, "Keep My Account")}
${linkFallback(keepUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Didn't ask for this? Sign in, keep your account, then change your&nbsp;password.</p>`;
  const html = buildEmailShell(body, "You&#39;re receiving this because deletion was requested for your Overhype.me account.");
  return { subject, text, html };
}

/** Sent when a sign-up that was never finished is scheduled for deletion (David, answer 6): why, when, and how to keep it. */
export function buildUnfinishedAccountDeletionEmail(purgeAfter: Date, keepUrl: string): Pick<EmailPayload, "subject" | "text" | "html"> {
  const date = deletionDate(purgeAfter);
  const subject = "Your unfinished Overhype.me account will be deleted";
  const text = [
    "YOU NEVER FINISHED SETTING UP YOUR ACCOUNT.",
    "",
    "You started an Overhype.me account more than 30 days ago and never finished setting it up.",
    `On ${date} we delete it.`,
    "",
    "Want to keep it? Sign in before that date, choose Keep my account, then finish setting up:",
    keepUrl,
    "",
    "Didn't sign up? Ignore this email and the account goes on its own.",
    "",
    "— The Overhype.me Team",
  ].join("\n");
  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">You Never Finished<br/>Setting Up</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">You started an Overhype.me account more than 30 days ago and never finished setting it up. On <strong style="color:#ffffff;">${date}</strong> we delete&nbsp;it.</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">Want to keep it? Sign in before that date, keep your account, then finish setting&nbsp;up.</p>
${ctaButton(keepUrl, "Keep My Account")}
${linkFallback(keepUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Didn't sign up? Ignore this email and the account goes on its&nbsp;own.</p>`;
  const html = buildEmailShell(body, "You&#39;re receiving this because an Overhype.me account was started with this address and never finished.");
  return { subject, text, html };
}

/** Sent when a scheduled account deletion is cancelled: the account and its content are back. */
export function buildAccountDeletionCancelledEmail(siteUrl: string, opts: { unfinished?: boolean } = {}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Your Overhype.me account is staying";
  // An unfinished sign-up has nothing to bring back; it has set-up to finish.
  const onboardUrl = `${siteUrl.replace(/\/$/, "")}/onboard`;
  const line = opts.unfinished
    ? "The deletion is cancelled. Finish setting up your account to start using it."
    : "The deletion is cancelled. Your Overhypes, photos and images are back where they were.";
  const text = [
    "YOUR ACCOUNT IS STAYING.",
    "",
    line,
    opts.unfinished ? onboardUrl : siteUrl,
    "",
    "— The Overhype.me Team",
  ].join("\n");
  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Your Account<br/>Is Staying</h1>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">${line.replace(/ (\S+)\.$/, "&nbsp;$1.")}</p>
${opts.unfinished ? ctaButton(onboardUrl, "Finish Setting Up") : ctaButton(siteUrl, "Back To Overhype.me")}`;
  const html = buildEmailShell(body, "You&#39;re receiving this because a deletion of your Overhype.me account was cancelled.");
  return { subject, text, html };
}

/** "Hi Alex," or "Hi," when the account has no first name. */
function greetingLine(firstName: string | null | undefined): string {
  const name = firstName?.trim();
  return name ? `Hi ${name},` : "Hi,";
}

/** The longest note an admin can write to a member they suspend (Issue #1110). */
export const SUSPENSION_MEMBER_NOTE_MAX = 1000;

/**
 * Sent when an admin suspends an account (Issue #1110, Q7). Carries what
 * suspension means and, only when the admin wrote one, their note TO THE
 * MEMBER. The internal reason is deliberately not a parameter: it is
 * admin-only (Phase 5 plan item 8), so no call can put it in this email.
 */
export function buildAccountSuspendedEmail(siteUrl: string, opts: { memberNote?: string | null; firstName?: string | null } = {}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Your Overhype.me account is suspended";
  const supportUrl = `${siteUrl.replace(/\/$/, "")}/support?category=account`;
  const note = opts.memberNote?.trim() || null;
  const greeting = greetingLine(opts.firstName);
  const what = "An admin has suspended your Overhype.me account. While it is suspended you can't sign in, post, vote, comment or make Overhypes.";
  const untouched = "Suspension doesn't delete your content or cancel your membership, and recurring charges continue unless you cancel.";
  const help = `For help with the suspension or with cancelling, email ${SUPPORT_ADDRESS} or use our support form. You don't need to sign in to use it.`;
  const text = [
    "YOUR ACCOUNT IS SUSPENDED.",
    "",
    greeting,
    "",
    what,
    "",
    untouched,
    ...(note ? ["", "A note from the team:", note] : []),
    "",
    help,
    supportUrl,
    "",
    "— The Overhype.me Team",
  ].join("\n");
  const noteBlock = note
    ? `<p style="margin:0 0 8px;font-size:13px;color:#888888;letter-spacing:1px;text-transform:uppercase;">A note from the team</p>
<p style="margin:0 0 24px;padding:12px 16px;border-left:3px solid #ff3b30;font-size:15px;color:#ffffff;line-height:1.75;white-space:pre-wrap;">${escapeHtml(note)}</p>`
    : "";
  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Your Account<br/>Is Suspended</h1>
<p style="margin:0 0 16px;font-size:15px;color:#aaaaaa;line-height:1.75;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 16px;font-size:15px;color:#aaaaaa;line-height:1.75;">${what}</p>
<p style="margin:0 0 16px;font-size:15px;color:#aaaaaa;line-height:1.75;">${untouched}</p>
${noteBlock}
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">For help with the suspension or with cancelling, email <strong style="color:#ffffff;">${SUPPORT_ADDRESS}</strong> or use our support form. You don&#39;t need to sign in to use&nbsp;it.</p>
${ctaButton(supportUrl, "Contact Support")}
${linkFallback(supportUrl)}`;
  const html = buildEmailShell(body, "You&#39;re receiving this because your Overhype.me account was suspended.");
  return { subject, text, html };
}

/** Sent when an admin lifts a suspension (Issue #1110, Q7): the member can sign in again. */
export function buildAccountReinstatedEmail(siteUrl: string, opts: { firstName?: string | null } = {}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Your Overhype.me account is active again";
  const loginUrl = `${siteUrl.replace(/\/$/, "")}/login`;
  const greeting = greetingLine(opts.firstName);
  const line = "The suspension on your Overhype.me account has been lifted. You can sign in again.";
  const text = [
    "YOUR ACCOUNT IS ACTIVE AGAIN.",
    "",
    greeting,
    "",
    line,
    loginUrl,
    "",
    "— The Overhype.me Team",
  ].join("\n");
  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Your Account Is<br/>Active Again</h1>
<p style="margin:0 0 16px;font-size:15px;color:#aaaaaa;line-height:1.75;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">The suspension on your Overhype.me account has been lifted. You can sign in&nbsp;again.</p>
${ctaButton(loginUrl, "Sign In")}`;
  const html = buildEmailShell(body, "You&#39;re receiving this because the suspension on your Overhype.me account was lifted.");
  return { subject, text, html };
}

export function buildPasswordResetEmail(resetUrl: string): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Reset your password — Overhype.me";

  const text = [
    "FORGOT YOUR PASSWORD? IT HAPPENS TO THE BEST OF US.",
    "",
    "Click the link below to set a new password. This link is valid for 1 hour.",
    resetUrl,
    "",
    "Didn't request this? Ignore it. Your password won't change.",
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Forgot Your<br/>Password?</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">It happens to the best of us. Even legends have off&nbsp;days.</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">Click the button to set a new password. This link expires in <strong style="color:#ffffff;">1&nbsp;hour</strong>, so don't sit on&nbsp;it.</p>
${ctaButton(resetUrl, "Reset My Password")}
${linkFallback(resetUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Didn't request a password reset? Ignore this — your password will not&nbsp;change.</p>`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because a password reset was requested for your Overhype.me account.",
  );

  return { subject, text, html };
}

export function buildReviewApprovedEmail(opts: {
  username: string;
  submittedText: string;
  factId: number;
  adminNote?: string | null;
}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const factUrl = `${getSiteBaseUrl()}/facts/${opts.factId}`;
  const subject = "Your Overhype.me fact has been approved!";

  const text = [
    `IT'S OFFICIAL, ${opts.username.toUpperCase()}.`,
    "",
    "Your submitted fact has been reviewed and approved. The database grows stronger.",
    "",
    `"${opts.submittedText}"`,
    ...(opts.adminNote ? ["", `Admin note: ${opts.adminNote}`] : []),
    "",
    `View it here: ${factUrl}`,
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const adminNoteHtml = opts.adminNote
    ? `<p style="margin:0 0 28px;font-size:13px;color:#888888;line-height:1.7;border-left:3px solid #3a3a3a;padding-left:14px;"><strong style="color:#aaaaaa;">Note from the team:</strong> ${opts.adminNote}</p>`
    : "";

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">It&#39;s Official,<br/>${opts.username}.</h1>
<p style="margin:0 0 24px;font-size:15px;color:#aaaaaa;line-height:1.75;">Your submitted fact has been reviewed and approved. The database grows stronger.</p>
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 28px;">
  <tr>
    <td style="border-left:4px solid ${BRAND_ORANGE};padding:12px 16px;background:#1f1f22;border-radius:10px;">
      <p style="margin:0;font-size:15px;color:#dddddd;line-height:1.7;font-style:italic;">${opts.submittedText}</p>
    </td>
  </tr>
</table>
${adminNoteHtml}
${ctaButton(factUrl, "View Your Fact")}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Keep submitting. Every legend needs&nbsp;material.</p>`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because you submitted a fact on Overhype.me.",
  );

  return { subject, text, html };
}

const REJECTION_REASON_LABELS: Record<RejectionReason, string> = {
  duplicate: "Duplicate — this fact is too similar to one already in the database.",
  spam: "Spam — this submission doesn't meet our community guidelines.",
  offensive: "Offensive — this fact contains content that violates our standards.",
  lame: "Lame — this fact just didn't have the energy we're looking for.",
  visual: "Couldn't make it work visually — we couldn't turn this one into a picture that does it justice.",
};

export function buildReviewRejectedEmail(opts: {
  username: string;
  submittedText: string;
  adminNote?: string | null;
  rejectionReason?: string | null;
}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Update on your submitted Overhype.me fact";
  const reasonLabel = opts.rejectionReason ? REJECTION_REASON_LABELS[opts.rejectionReason as RejectionReason] ?? null : null;

  const text = [
    `HEY ${opts.username.toUpperCase()}, NOT EVERY LEGEND MAKES THE CUT.`,
    "",
    "After review, we weren't able to add this one to the database.",
    "",
    `"${opts.submittedText}"`,
    ...(reasonLabel ? ["", `Reason: ${reasonLabel}`] : []),
    ...(opts.adminNote ? ["", `Note from the team: ${opts.adminNote}`] : []),
    "",
    "Don't sweat it. Keep submitting — greatness takes practice.",
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const reasonHtml = reasonLabel
    ? `<p style="margin:0 0 20px;font-size:13px;color:#aaaaaa;line-height:1.7;"><strong style="color:#ffffff;">Reason:</strong> ${reasonLabel}</p>`
    : "";

  const adminNoteHtml = opts.adminNote
    ? `<p style="margin:0 0 28px;font-size:13px;color:#888888;line-height:1.7;border-left:3px solid #3a3a3a;padding-left:14px;"><strong style="color:#aaaaaa;">Note from the team:</strong> ${opts.adminNote}</p>`
    : "";

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Not Every Legend<br/>Makes the Cut.</h1>
<p style="margin:0 0 24px;font-size:15px;color:#aaaaaa;line-height:1.75;">Hey <strong style="color:#ffffff;">${opts.username}</strong> — after review, we weren&#39;t able to add this one to the&nbsp;database.</p>
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 28px;">
  <tr>
    <td style="border-left:4px solid #3a3a3a;padding:12px 16px;background:#1f1f22;border-radius:10px;">
      <p style="margin:0;font-size:15px;color:#888888;line-height:1.7;font-style:italic;">${opts.submittedText}</p>
    </td>
  </tr>
</table>
${reasonHtml}${adminNoteHtml}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Don&#39;t sweat it. Greatness takes practice. Keep&nbsp;submitting.</p>`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because you submitted a fact on Overhype.me.",
  );

  return { subject, text, html };
}

/** The share invite's "Don't send me these" line (launch Phase 12, increment 4), in the footer; nothing when no link was issued. */
function inviteBlockFooter(blockUrl: string | null): string {
  if (!blockUrl) return "";
  return `<br />Don&#39;t want these? <a href="${escapeHtml(blockUrl)}" style="color:${BRAND_ORANGE};text-decoration:none;">Don&#39;t send me these</a>`;
}

function inviteBlockText(blockUrl: string | null): string[] {
  return blockUrl ? ["", `Don't want these? Don't send me these: ${blockUrl}`] : [];
}

export function buildShareInviteEmail(
  recipientName: string | null,
  shareUrl: string,
  senderName: string | null,
  /** A personalised page (the default), or an Overhype or an AI Image, which is the same for everyone (launch Phase 6, increment 2). */
  kind: "page" | "overhype" | "ai_image" = "page",
  /** The recipient's "Don't send me these" link (launch Phase 12, increment 4), when one was issued. */
  blockUrl: string | null = null,
): Pick<EmailPayload, "subject" | "text" | "html"> {
  if (kind !== "page") return buildItemShareEmail(recipientName, shareUrl, senderName, kind, blockUrl);
  const name = recipientName ?? "you";
  const fromPhrase = senderName ? `${senderName} thinks` : "Someone thinks";
  const subject = `${fromPhrase} you deserve to be hyped`;

  const text = [
    `${fromPhrase.toUpperCase()} YOU'RE LEGENDARY.`,
    "",
    `They've set up a personalized experience just for you at Overhype.me —`,
    `a community-driven database of epic facts about real people.`,
    "",
    `Your personalised link (${name}'s edition):`,
    shareUrl,
    "",
    "— The Overhype.me Team",
    ...inviteBlockText(blockUrl),
  ].join("\n");

  const siteUrl = getSiteBaseUrl();

  const safeFrom = escapeHtml(fromPhrase);
  const safeName = escapeHtml(name);

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">${safeFrom} You&#39;re<br/>Legendary.</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">They&#39;ve set up a personalised Overhype.me experience just for <strong style="color:#ffffff;">${safeName}</strong> — a community-driven database of epic facts about real people.</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">Your link is already loaded with your name and pronouns. When you open it, you&#39;ll see the world through&nbsp;your&nbsp;lens.</p>
${ctaButton(shareUrl, "See My Facts")}
${linkFallback(shareUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Not sure what Overhype.me is? <a href="${siteUrl}" target="_blank" style="color:${BRAND_ORANGE};text-decoration:none;">Find out here.</a> If you didn&#39;t expect this, you can safely ignore&nbsp;it.</p>`;

  const html = buildEmailShell(
    body,
    `You&#39;re receiving this because someone shared Overhype.me with you.${inviteBlockFooter(blockUrl)}`,
  );

  return { subject, text, html };
}

/**
 * The Seed invite (launch Phase 13, increment 4; Q8: 1): one person, one
 * link, which works once. Class `invite`, so it carries the address's
 * "Don't send me these" link and a blocked address is never sent one.
 * Greets the person by the first name the admin gave (#1600, Q3: 1): every
 * send and resend has one.
 */
export function buildSeedInviteEmail(
  firstName: string,
  inviteUrl: string,
  expiryDays: number,
  blockUrl: string | null,
): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "You're invited to Overhype.me";
  const text = [
    `Hi ${firstName},`,
    "",
    "YOU'RE INVITED.",
    "",
    "Overhype.me is a community-built collection of impossible facts about real people,",
    "and the Overhypes that go with them. We're opening it to a small group first,",
    "and we'd like you in it.",
    "",
    "While you're in, we're asking three things:",
    "- submit at least three facts,",
    "- make and share at least one Overhype,",
    "- and tell us about anything that seems odd.",
    "",
    "Accept your invite:",
    inviteUrl,
    "",
    `This invite is just for you, works once, and expires in ${expiryDays} days.`,
    "If you didn't expect it, you can ignore it.",
    "",
    "— The Overhype.me Team",
    ...inviteBlockText(blockUrl),
  ].join("\n");

  const safeUrl = escapeHtml(inviteUrl);
  const body = `
<p style="margin:0 0 12px;font-size:15px;color:#ffffff;line-height:1.75;">Hi ${escapeHtml(firstName)},</p>
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">You&#39;re<br/>Invited.</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">Overhype.me is a community-built collection of impossible facts about real people, and the Overhypes that go with&nbsp;them.</p>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">We&#39;re opening it to a small group first, and we&#39;d like you in&nbsp;it.</p>
<p style="margin:0 0 6px;font-size:15px;color:#aaaaaa;line-height:1.75;">While you&#39;re in, we&#39;re asking three&nbsp;things:</p>
<ul style="margin:0 0 32px;padding-left:20px;font-size:15px;color:#aaaaaa;line-height:1.75;">
<li>submit at least three facts,</li>
<li>make and share at least one Overhype,</li>
<li>and tell us about anything that seems&nbsp;odd.</li>
</ul>
${ctaButton(safeUrl, "Accept My Invite")}
${linkFallback(safeUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">This invite is just for you, works once, and expires in ${expiryDays}&nbsp;days. If you didn&#39;t expect it, you can ignore&nbsp;it.</p>`;

  const html = buildEmailShell(
    body,
    `You&#39;re receiving this because the Overhype.me team invited you.${inviteBlockFooter(blockUrl)}`,
  );
  return { subject, text, html };
}

/** The invite for an Overhype or an AI Image: "X sent you an Overhype", one button to see it. */
function buildItemShareEmail(
  recipientName: string | null,
  shareUrl: string,
  senderName: string | null,
  kind: "overhype" | "ai_image",
  blockUrl: string | null,
): Pick<EmailPayload, "subject" | "text" | "html"> {
  const what = kind === "overhype" ? "an Overhype" : "an AI Image";
  const from = senderName ?? "Someone";
  const subject = `${from} sent you ${what} on Overhype.me`;
  const greeting = recipientName ? `Hi ${recipientName},` : "Hi,";
  const text = [
    greeting,
    "",
    `${from} sent you ${what} on Overhype.me, where legends are made up.`,
    "",
    "See it:",
    shareUrl,
    "",
    "— The Overhype.me Team",
    ...inviteBlockText(blockUrl),
  ].join("\n");
  const siteUrl = getSiteBaseUrl();
  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">${escapeHtml(from)} sent you ${what}.</h1>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">${escapeHtml(greeting)} it&#39;s waiting for you on Overhype.me, where legends are made&nbsp;up.</p>
${ctaButton(shareUrl, "See it")}
${linkFallback(shareUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">Not sure what Overhype.me is? <a href="${siteUrl}" target="_blank" style="color:${BRAND_ORANGE};text-decoration:none;">Find out here.</a> If you didn&#39;t expect this, you can safely ignore&nbsp;it.</p>`;
  const html = buildEmailShell(body, `You&#39;re receiving this because someone shared something on Overhype.me with you.${inviteBlockFooter(blockUrl)}`);
  return { subject, text, html };
}

function formatMoney(amountMinor: number, currency: string): string {
  const upperCurrency = currency.toUpperCase();
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: upperCurrency,
    }).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${upperCurrency}`;
  }
}

function formatDate(unixSeconds: number): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    }).format(new Date(unixSeconds * 1000));
  } catch {
    return new Date(unixSeconds * 1000).toISOString().slice(0, 10);
  }
}

/**
 * Sent when Stripe fires `invoice.payment_action_required`. The customer's bank
 * is asking for SCA / 3DS confirmation before the renewal can settle. Failure to
 * complete will lapse Legendary access at the next billing attempt.
 */
export function buildSCAActionRequiredEmail(opts: {
  hostedInvoiceUrl: string;
  amountMinor?: number | null;
  currency?: string | null;
}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Action required: confirm your renewal — Overhype.me";
  const amountLine =
    opts.amountMinor != null && opts.currency
      ? `Amount: ${formatMoney(opts.amountMinor, opts.currency)}`
      : "";

  const text = [
    "ACTION REQUIRED — CONFIRM YOUR RENEWAL.",
    "",
    "Your bank is asking us to verify your renewal payment (SCA/3DS).",
    "Until you confirm, your Legendary access is at risk of lapsing.",
    ...(amountLine ? ["", amountLine] : []),
    "",
    "Confirm here:",
    opts.hostedInvoiceUrl,
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const amountHtml =
    opts.amountMinor != null && opts.currency
      ? `<p style="margin:0 0 24px;font-size:15px;color:#aaaaaa;line-height:1.75;">Amount due: <strong style="color:#ffffff;">${formatMoney(opts.amountMinor, opts.currency)}</strong></p>`
      : "";

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Confirm Your<br/>Renewal.</h1>
<p style="margin:0 0 16px;font-size:15px;color:#aaaaaa;line-height:1.75;">Your bank is asking us to verify your renewal payment before it can settle (SCA / 3D Secure). Until you confirm, your <strong style="color:#ffffff;">Legendary</strong>&nbsp;access is at risk of&nbsp;lapsing.</p>
${amountHtml}
${ctaButton(opts.hostedInvoiceUrl, "Confirm Payment")}
${linkFallback(opts.hostedInvoiceUrl)}
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">You&#39;re receiving this because your bank requested additional verification on your Overhype.me renewal.</p>`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because your bank requested additional verification on your Overhype.me renewal.",
  );
  return { subject, text, html };
}

/**
 * Sent when Stripe fires `payment_method.automatically_updated` — the card
 * network handed Stripe a new expiration / number for the saved card.
 */
export function buildCardAutomaticallyUpdatedEmail(opts: {
  brand?: string | null;
  last4?: string | null;
}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "Your card on file was updated — Overhype.me";
  const cardLabel = opts.brand && opts.last4
    ? `${opts.brand.toUpperCase()} ending in ${opts.last4}`
    : opts.last4
      ? `card ending in ${opts.last4}`
      : "your card on file";

  const text = [
    "YOUR CARD ON FILE WAS UPDATED.",
    "",
    `Your card network sent us refreshed details for ${cardLabel}.`,
    "No action required — your Legendary renewals will continue uninterrupted.",
    "",
    "If you didn't expect this, manage billing from your profile.",
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const safeCard = cardLabel.replace(/</g, "&lt;");

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Card On File<br/>Updated.</h1>
<p style="margin:0 0 16px;font-size:15px;color:#aaaaaa;line-height:1.75;">Your card network sent us refreshed details for <strong style="color:#ffffff;">${safeCard}</strong>.</p>
<p style="margin:0 0 24px;font-size:15px;color:#aaaaaa;line-height:1.75;">No action required — your Legendary renewals will continue uninterrupted.</p>
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">If you didn&#39;t expect this update, manage billing from your Overhype.me profile.</p>`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because your saved Overhype.me payment method was updated by the card network.",
  );
  return { subject, text, html };
}

/**
 * Sent when Stripe fires `invoice.upcoming` (~7 days before renewal). Gives the
 * customer notice so they can update their card or cancel before the charge.
 */
export function buildRenewalReminderEmail(opts: {
  amountMinor: number;
  currency: string;
  /** Unix seconds for next charge attempt; null/undefined → omitted from copy */
  nextAttemptAt?: number | null;
  /** Plan label for the body copy (e.g. "monthly", "annual") */
  plan?: string | null;
}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const formattedAmount = formatMoney(opts.amountMinor, opts.currency);
  const dateLabel = opts.nextAttemptAt ? formatDate(opts.nextAttemptAt) : null;
  const planLabel = opts.plan ? `${opts.plan} ` : "";

  const subject = dateLabel
    ? `Your Overhype.me renewal — ${formattedAmount} on ${dateLabel}`
    : `Your Overhype.me renewal — ${formattedAmount}`;

  const text = [
    "RENEWAL COMING UP.",
    "",
    `Your ${planLabel}Legendary subscription renews for ${formattedAmount}${dateLabel ? ` on ${dateLabel}` : ""}.`,
    "If your card needs updating or you want to cancel, do it before the charge.",
    "",
    "Manage billing from your Overhype.me profile.",
    "",
    "— The Overhype.me Team",
  ].join("\n");

  const dateHtml = dateLabel
    ? `<p style="margin:0 0 6px;font-size:11px;color:#777777;font-family:'Inter',-apple-system,sans-serif;text-transform:uppercase;letter-spacing:1px;">Renewal date</p>
<p style="margin:0 0 18px;font-size:16px;font-weight:600;color:#ffffff;">${dateLabel}</p>`
    : "";

  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">Renewal<br/>Coming Up.</h1>
<p style="margin:0 0 24px;font-size:15px;color:#aaaaaa;line-height:1.75;">Your ${planLabel}<strong style="color:#ffffff;">Legendary</strong> subscription is about to&nbsp;renew.</p>
<table cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:0 0 28px;background:#1f1f22;border-radius:10px;">
  <tr>
    <td style="padding:14px 16px;border-left:4px solid ${BRAND_ORANGE};">
      <p style="margin:0 0 6px;font-size:11px;color:#777777;font-family:'Inter',-apple-system,sans-serif;text-transform:uppercase;letter-spacing:1px;">Amount</p>
      <p style="margin:0 0 ${dateLabel ? "18" : "0"}px;font-size:18px;font-weight:700;color:#ffffff;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;mso-font-alt:'Arial Narrow';">${formattedAmount}</p>
      ${dateHtml}
    </td>
  </tr>
</table>
<p style="margin:0 0 24px;font-size:15px;color:#aaaaaa;line-height:1.75;">If your card needs updating or you&#39;d like to cancel, manage billing from your Overhype.me profile before the charge runs.</p>
${divider()}
<p style="margin:0;font-size:12px;color:#888888;line-height:1.7;font-family:'Inter',-apple-system,sans-serif;">You&#39;re receiving this renewal reminder because you have an active Overhype.me Legendary subscription.</p>`;

  const html = buildEmailShell(
    body,
    "You&#39;re receiving this because you have an active Overhype.me Legendary subscription.",
  );
  return { subject, text, html };
}

// ---------------------------------------------------------------------------
// Support (launch Phase 16, increment 5): the request as the inbox receives
// it, and the acknowledgement its sender gets.
// ---------------------------------------------------------------------------

const SUPPORT_CATEGORY_LABEL: Record<string, string> = {
  account: "My account",
  billing: "Billing or membership",
  bug: "Something isn't working",
  content: "A fact, Overhype or comment",
  other: "Something else",
};

export function supportCategoryLabel(category: string): string {
  return SUPPORT_CATEGORY_LABEL[category] ?? category;
}

/** The request as it lands in the support inbox; its reply-to is the sender (set by the caller). */
export function buildSupportRequestEmail(req: {
  email: string;
  category: string;
  message: string;
  userId: string | null;
  accountState: string | null;
}): Pick<EmailPayload, "subject" | "text" | "html"> {
  const label = supportCategoryLabel(req.category);
  const firstLine = req.message.split(/\r\n|\r|\n/)[0]!.slice(0, 60);
  const subject = `[Support] ${label}: ${firstLine}`;
  const account = req.userId ? `${req.userId} (${req.accountState ?? "eligible"})` : "not signed in";
  const text = [
    `From: ${req.email}`,
    `About: ${label}`,
    `Account: ${account}`,
    "",
    req.message,
  ].join("\n");
  const html = `<p><strong>From:</strong> ${escapeHtml(req.email)}<br/><strong>About:</strong> ${escapeHtml(label)}<br/><strong>Account:</strong> ${escapeHtml(account)}</p><p style="white-space:pre-wrap">${escapeHtml(req.message)}</p>`;
  return { subject, text, html };
}

/** The acknowledgement the sender gets: what happens next, and that replying reaches a person. */
export function buildSupportAcknowledgementEmail(category: string): Pick<EmailPayload, "subject" | "text" | "html"> {
  const subject = "We got your message — Overhype.me";
  const label = supportCategoryLabel(category);
  const text = [
    "WE GOT YOUR MESSAGE.",
    "",
    `Thanks for writing to us about: ${label}.`,
    "A person reads every message, and we'll reply to this address.",
    `Anything to add? Reply to this email, or write to ${SUPPORT_ADDRESS}.`,
    "",
    "— The Overhype.me Team",
  ].join("\n");
  const body = `
<h1 style="margin:0 0 16px;font-family:'Oswald','Arial Narrow','Roboto Condensed','sans-serif-condensed','Helvetica Neue',Arial,sans-serif;font-size:28px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;line-height:1.2;mso-font-alt:'Arial Narrow';">We Got Your<br/>Message</h1>
<p style="margin:0 0 10px;font-size:15px;color:#aaaaaa;line-height:1.75;">Thanks for writing to us about <strong style="color:#ffffff;">${escapeHtml(label)}</strong>.</p>
<p style="margin:0 0 32px;font-size:15px;color:#aaaaaa;line-height:1.75;">A person reads every message, and we'll reply to this address. Anything to add? Reply to this email, or write to <strong style="color:#ffffff;">${SUPPORT_ADDRESS}</strong>.</p>`;
  const html = buildEmailShell(body, "You&#39;re receiving this because this address was used on the Overhype.me contact page.");
  return { subject, text, html };
}
