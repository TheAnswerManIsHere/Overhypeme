/**
 * @purpose The hourly Stripe heartbeat: change a note on one dedicated canary customer so Stripe sends this site a real signed event, then pass only when that very event arrived as a delivery — never on a replay, an earlier success or an unread answer.
 * @subsystem operations
 *
 * Operations watch, Phase 1 (Issue #1982; plan `PLAN_OPS_CANARY.md`, "Row 1,
 * the heartbeat"). One run, every time the scheduler calls it:
 *
 *  1. **Judge the outstanding attempt**, if there is one. Before the delivery
 *     threshold only a pass can be concluded; at the threshold anything short
 *     of a pass fails. A development attempt whose process restarted (the app
 *     slept) without the evidence is "interrupted, not judged". Production
 *     judges across a restart, and an outcome it cannot establish fails.
 *  2. **Start this hour's attempt**, if none was started this hour: refuse in
 *     live mode (the one non-pass that rings nothing), establish isolation
 *     (every destination that could receive the event is this deployment's
 *     own endpoint), make sure the canary customer exists, and write the
 *     attempt's marker with an idempotency key derived from the attempt, so
 *     every instance and retry in one hour makes at most one event.
 *
 * A failed attempt raises this environment's alert before anything is
 * written, and is suppressed only when the record shows the previous hour's
 * attempt failed and was alerted. A genuine pass re-arms the alert. Nothing
 * here touches a member, a sale, an entitlement or Hypium: the customer has
 * no member id, and `customer.updated` has no domain handler
 * (`webhookHandlers.ts` audits it `ignored_unhandled`).
 */
import { and, eq } from "drizzle-orm";
import type Stripe from "stripe";
import { db as defaultDb } from "@workspace/db";
import { stripeWebhookAuditTable } from "@workspace/db/schema";
import { logger } from "../logger";
import { reportOperationalAlert, type AlertSource } from "../operationalAlerts";
import { STRIPE_APP_TAG } from "../stripeAppTag";
import type { StripeApi } from "../stripeApi";
import { envName, plainReason, sandboxName } from "./reasons";
import { readCheckRecord, writeCheckRecord, type DeliveryCheckPatch, type DeliveryCheckResult } from "./record";
import {
  CANARY_ATTEMPT_KEY,
  CANARY_MARKER_KEY,
  DELIVERY_THRESHOLD_MS,
  EARLY_LOOK_MS,
  attemptIdFor,
  attemptIdempotencyKey,
  deliveryCheck,
  deliveryEnvironment,
  hourOf,
  hourStart,
  isolationEstablishedFor,
  previousAttemptId,
  type DeliveryEnvironment,
} from "./table";

const CHECK = "stripe_heartbeat" as const;
/** Pages of `customer.updated` events read when looking for one attempt's event. */
const EVENT_PAGES = 5;

export type HeartbeatStripe = Pick<StripeApi, "accounts" | "customers" | "events" | "webhookEndpoints" | "v2">;

/** What a delivery left in the audit for one event id. */
export type Completion = "delivered" | "replay_only" | "none";

export interface HeartbeatDeps {
  now: () => Date;
  environment: DeliveryEnvironment;
  /** When this process started: a development attempt emitted before it was interrupted by sleep. */
  processStartedAt: Date;
  /** The verified client and the mode it was verified for, returned together (`getVerifiedStripeClient`). */
  stripe: () => Promise<{ client: HeartbeatStripe; liveMode: boolean }>;
  /** The account the client must belong to in that mode. */
  expectedAccountId: (liveMode: boolean) => string | undefined;
  /** This deployment's own endpoint in that mode, checked as start-up checks it; its id, or why it is not usable. */
  ownEndpoint: (client: HeartbeatStripe, liveMode: boolean) => Promise<{ ok: true; endpointId: string; url: string } | { ok: false; detail: string }>;
  isolationEstablished: (accountId: string) => boolean;
  read: () => Promise<DeliveryCheckResult | null>;
  write: (patch: DeliveryCheckPatch) => Promise<boolean>;
  /** What the webhook audit holds for one event. Throws when it cannot be read. */
  completion: (eventId: string) => Promise<Completion>;
  report: (source: AlertSource, detail: Record<string, string | number | boolean | null>) => void;
}

export type HeartbeatOutcome =
  | { kind: "passed"; attemptId: string }
  | { kind: "failed"; attemptId: string; reason: string; alerted: boolean }
  | { kind: "pending"; attemptId: string }
  | { kind: "interrupted"; attemptId: string }
  | { kind: "not_running"; reason: string }
  | { kind: "nothing_due" };

/** A reason not to send, with what the record should keep about it (written by `fail()`, after the report). */
class Refusal extends Error {
  constructor(message: string, readonly patch: DeliveryCheckPatch = {}) {
    super(message);
  }
}

/** Every webhook-originated completion state: a replayed event's rows begin "admin replay" (`webhookHandlers.ts`, `auditEvent`). */
const COMPLETED_STATES = ["processed", "ignored_unhandled", "ignored_duplicate"];

export async function auditCompletion(eventId: string, dbInstance: Pick<typeof defaultDb, "select"> = defaultDb): Promise<Completion> {
  const rows = await dbInstance
    .select({ state: stripeWebhookAuditTable.state, detail: stripeWebhookAuditTable.detail })
    .from(stripeWebhookAuditTable)
    .where(and(eq(stripeWebhookAuditTable.eventId, eventId)));
  const completed = rows.filter((r) => COMPLETED_STATES.includes(r.state));
  if (completed.some((r) => !(r.detail ?? "").startsWith("admin replay"))) return "delivered";
  return completed.length > 0 ? "replay_only" : "none";
}

/** In-process memory of attempts already reported, so a follow-up run in this process never rings twice for one attempt. */
const reportedHere = new Set<string>();
export function __forgetReportedForTests(): void {
  reportedHere.clear();
}

export async function runHeartbeat(deps: HeartbeatDeps): Promise<{ outcome: HeartbeatOutcome; followUpMs?: number }> {
  const now = deps.now();
  let record: DeliveryCheckResult | null = null;
  let recordReadable = true;
  try {
    record = await deps.read();
  } catch (err) {
    recordReadable = false;
    logger.error({ err }, "[deliveryChecks] the heartbeat's record could not be read");
  }
  const source = deliveryCheck(CHECK).failureSource(deps.environment)!;
  const env = envName(deps.environment);
  const sandbox = sandboxName(deps.environment);
  const serverLog = `The ${deps.environment} server log has the error (search "[deliveryChecks]").`;
  const stripeOrKey = `If it repeats, check Stripe's status page and the Stripe key this environment uses for ${sandbox}.`;
  /** Writes, and keeps this run's view of the record in step with what it wrote, whether or not the write landed. */
  const save = async (patch: DeliveryCheckPatch): Promise<boolean> => {
    record = { ...(record ?? ({ checkId: CHECK } as DeliveryCheckResult)), ...patch };
    return deps.write(patch);
  };

  const fail = async (attemptId: string, reason: string, extra: DeliveryCheckPatch = {}): Promise<HeartbeatOutcome> => {
    const prev = previousAttemptId(attemptId);
    // Suppressed only when the record establishes an unbroken episode: last
    // hour's attempt failed and was alerted. Anything uncertain rings.
    const continues = recordReadable && !!record?.failing && !!prev && record.lastAlertedAttemptId === prev;
    let alerted = false;
    if (!continues && !reportedHere.has(attemptId)) {
      deps.report(source, { attempt: attemptId, reason });
      reportedHere.add(attemptId);
      alerted = true;
    }
    await save({
      ...extra,
      status: "failing",
      reason,
      failing: true,
      failingSince: record?.failing && record.failingSince ? record.failingSince : now,
      lastFailedAttemptId: attemptId,
      lastAlertedAttemptId: attemptId,
      lastJudgedAt: now,
      outstandingAttemptId: null,
      outstandingEmittedAt: null,
    });
    return { kind: "failed", attemptId, reason, alerted };
  };

  // An unreadable record leaves the outstanding attempt, if any, lost: its
  // outcome cannot be established, so this hour's attempt fails at once.
  if (!recordReadable) {
    const attemptId = attemptIdFor(deps.environment, now);
    return {
      outcome: await fail(
        attemptId,
        plainReason(
          `${env}'s hourly Stripe check could not read its own saved result, so it could not tell whether its last test event arrived.`,
          `${serverLog} Once the database answers again, the next hour's check clears this.`,
        ),
      ),
    };
  }

  // ── 1. Judge the outstanding attempt ──────────────────────────────────────
  let judged: HeartbeatOutcome | null = null;
  if (record?.outstandingAttemptId && record.outstandingEmittedAt) {
    const attemptId = record.outstandingAttemptId;
    const emittedAt = new Date(record.outstandingEmittedAt);
    const age = now.getTime() - emittedAt.getTime();
    const evidence = await findEvidence(deps, record, attemptId, { env, sandbox, serverLog, stripeOrKey });
    if (evidence.kind === "delivered") {
      reportedHere.delete(attemptId);
      await save({
        status: "passing",
        reason: `${env}: Stripe delivered this hour's test event to this site as a signed delivery, and it was processed.`,
        failing: false,
        failingSince: null,
        lastPassAt: now,
        lastPassAttemptId: attemptId,
        lastJudgedAt: now,
        lastAlertedAttemptId: null,
        outstandingAttemptId: null,
        outstandingEmittedAt: null,
      });
      judged = { kind: "passed", attemptId };
    } else if (age < DELIVERY_THRESHOLD_MS) {
      return { outcome: { kind: "pending", attemptId }, followUpMs: Math.max(DELIVERY_THRESHOLD_MS - age, 30_000) };
    } else if (deps.environment === "development" && deps.processStartedAt.getTime() > emittedAt.getTime()) {
      // The app stopped (slept) while its attempt was in flight, and the
      // evidence it kept is not enough: not judged, and no failure cleared.
      await save({
        status: "interrupted",
        reason: `${env}: the app went to sleep before this hour's test event could be judged, so this hour is not counted either way. Nothing to do; the check runs again in the next hour the app is awake.`,
        outstandingAttemptId: null,
        outstandingEmittedAt: null,
      });
      judged = { kind: "interrupted", attemptId };
    } else {
      judged = await fail(attemptId, evidence.reason);
    }
  }

  // ── 2. Start this hour's attempt ──────────────────────────────────────────
  // At most one per scheduled hour: the hour is the attempt's identity, so a
  // judged attempt from this hour waits for the next.
  const current = record as DeliveryCheckResult | null;
  if (current?.lastAttemptAt && hourOf(new Date(current.lastAttemptAt)) === hourOf(now)) {
    return { outcome: judged ?? { kind: "nothing_due" } };
  }
  const attemptId = attemptIdFor(deps.environment, now);
  try {
    const { client, liveMode } = await deps.stripe().catch((err: unknown) => {
      throw new Refusal(plainReason(`${env}'s hourly Stripe check could not reach Stripe, so it sent no test event this hour.`, stripeOrKey, errorText(err)));
    });
    if (liveMode) {
      // Q2: 1 (David, 2026-12-17): live mode stays off until it is proven
      // isolated. Not a failure, and it clears none.
      const reason = `${env}'s hourly Stripe check is off in live mode: it sends its test event only in test mode until a live check is proven safe. Nothing to do.`;
      await save({ status: "not_running", reason, lastAttemptId: attemptId, lastAttemptAt: now, lastJudgedAt: now, livemode: true });
      return { outcome: { kind: "not_running", reason } };
    }
    const accountId = await establishIsolation(deps, client, liveMode, { env, sandbox, stripeOrKey });
    const customerId = await ensureCanaryCustomer(deps, client, record, accountId, liveMode, { env, sandbox });
    await client.customers
      .update(
        customerId,
        { metadata: { [CANARY_ATTEMPT_KEY]: attemptId } },
        { idempotencyKey: attemptIdempotencyKey(attemptId, accountId, liveMode) },
      )
      .catch((err: unknown) => {
        throw new Refusal(
          plainReason(
            `${env}'s hourly Stripe check could not send its test event: Stripe refused this hour's change to the check's test customer.`,
            `Stripe's message is in the details; if it repeats, the request is in the Stripe Dashboard (Developers → Logs) for ${sandbox}.`,
            errorText(err),
          ),
        );
      });
    const recorded = await save({
      status: "pending",
      reason: `${env}: this hour's test event was sent; waiting for Stripe to deliver it (judged within 15 minutes).`,
      lastAttemptId: attemptId,
      lastAttemptAt: now,
      outstandingAttemptId: attemptId,
      outstandingEmittedAt: now,
      stripeAccountId: accountId,
      livemode: liveMode,
      canaryCustomerId: customerId,
    });
    if (!recorded) {
      // Sent but not recorded: the next run could not find it to judge, and a
      // later hour's attempt would pass over it. Unjudgeable now is a failure.
      const reason = plainReason(
        `${env}'s hourly Stripe check sent its test event but could not save that it did, so it cannot judge whether the event arrived.`,
        `${serverLog} The next hour's check starts fresh.`,
      );
      return { outcome: await fail(attemptId, reason, { lastAttemptId: attemptId, lastAttemptAt: now }) };
    }
    return { outcome: { kind: "pending", attemptId }, followUpMs: EARLY_LOOK_MS };
  } catch (err) {
    const reason =
      err instanceof Refusal
        ? err.message
        : plainReason(`${env}'s hourly Stripe check hit an unexpected error and sent no test event this hour.`, serverLog, errorText(err));
    if (!(err instanceof Refusal)) logger.error({ err }, "[deliveryChecks] the heartbeat failed unexpectedly");
    return { outcome: await fail(attemptId, reason, { lastAttemptId: attemptId, lastAttemptAt: now, ...(err instanceof Refusal ? err.patch : {}) }) };
  }
}

// ─── Evidence ───────────────────────────────────────────────────────────────

type Evidence = { kind: "delivered" } | { kind: "missing"; reason: string };

/** The run's names for the environment, its sandbox and where to look, shared by every reason it writes. */
interface Words {
  env: string;
  sandbox: string;
  serverLog: string;
  stripeOrKey: string;
}

/** The attempt's own event, and whether it arrived as a delivery. Anything unread is "missing", with the reason. */
async function findEvidence(deps: HeartbeatDeps, record: DeliveryCheckResult, attemptId: string, w: Words): Promise<Evidence> {
  const { env, sandbox, serverLog, stripeOrKey } = w;
  const missing = (what: string, next: string, details?: string): Evidence => ({ kind: "missing", reason: plainReason(what, next, details) });
  const inStripe = `Open the event in the Stripe Dashboard (Developers → Events) for ${sandbox}: its delivery attempts show whether Stripe sent it and what this site answered.`;
  const customerId = record.canaryCustomerId;
  if (!customerId) {
    return missing(
      `${env}'s hourly Stripe check lost track of its test customer, so it could not look for this hour's test event.`,
      `The next hour's check finds the customer again; if this repeats, ${serverLog.charAt(0).toLowerCase()}${serverLog.slice(1)}`,
    );
  }
  let event: Stripe.Event | null;
  try {
    const { client } = await deps.stripe();
    event = await findAttemptEvent(client, customerId, attemptId, hourStart(new Date(record.outstandingEmittedAt!)));
  } catch (err) {
    return missing(`${env}'s hourly Stripe check could not read Stripe's event list, so it could not tell whether this hour's test event arrived.`, stripeOrKey, errorText(err));
  }
  if (!event) {
    return missing(
      `${env}: Stripe raised no event when the check changed its test customer this hour, so there was nothing to deliver.`,
      `Look in the Stripe Dashboard (Developers → Events) for ${sandbox} for this hour's "customer.updated" event; if it is missing there too, Stripe did not raise one, and the next hour tries again.`,
    );
  }
  let completion: Completion;
  try {
    completion = await deps.completion(event.id);
  } catch (err) {
    return missing(
      `${env}'s hourly Stripe check could not read this site's record of received webhooks, so it could not tell whether this hour's test event arrived.`,
      serverLog,
      errorText(err),
    );
  }
  if (completion === "delivered") return { kind: "delivered" };
  if (completion === "replay_only") {
    return missing(`${env}: Stripe never delivered this hour's test event to this site; it arrived only as an admin's replay.`, inStripe, `event ${event.id}`);
  }
  const replit = deps.environment === "development" ? " For development, also check the Repl's Networking settings (Private preview)." : "";
  return missing(`${env}: Stripe's test event for this hour did not arrive at this site within 15 minutes.`, `${inStripe}${replit}`, `event ${event.id}`);
}

/** The `customer.updated` event whose snapshot carries this attempt's marker on the canary customer. */
async function findAttemptEvent(client: Pick<StripeApi, "events">, customerId: string, attemptId: string, since: Date): Promise<Stripe.Event | null> {
  let startingAfter: string | undefined;
  for (let page = 0; page < EVENT_PAGES; page++) {
    const result = await client.events.list({
      type: "customer.updated",
      created: { gte: Math.floor(since.getTime() / 1000) - 60 },
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const e of result.data) {
      const obj = e.data.object as { id?: string; metadata?: Record<string, string> };
      if (e.type === "customer.updated" && obj.id === customerId && obj.metadata?.[CANARY_ATTEMPT_KEY] === attemptId) return e;
    }
    if (!result.has_more || result.data.length === 0) return null;
    startingAfter = result.data[result.data.length - 1]!.id;
  }
  throw new Error("too many events to search");
}

// ─── Isolation ──────────────────────────────────────────────────────────────

/**
 * Before anything is created or sent: this is the expected account, it is not
 * controlled by a Connect platform, a person has established that no
 * installed app can read its events, and every enabled destination in both of
 * Stripe's lists is this deployment's own endpoint. Returns the account id;
 * throws a Refusal naming what failed. Read fresh every time: an earlier
 * success is never a reason to skip it.
 */
async function establishIsolation(
  deps: HeartbeatDeps,
  client: HeartbeatStripe,
  liveMode: boolean,
  w: Pick<Words, "env" | "sandbox" | "stripeOrKey">,
): Promise<string> {
  const { env, sandbox, stripeOrKey } = w;
  // The refusal is reported before anything is written: its diagnostic rides
  // on the failure's own save (no database write gates an alert). The reason
  // is the plain one (Issue #1997); the diagnostic keeps the technical one.
  const refuse = async (technical: string, what: string, next: string, details?: string): Promise<never> => {
    throw new Refusal(plainReason(`${env}'s hourly Stripe check did not send its test event: ${what}`, next, details), {
      isolationCheckedAt: deps.now(),
      isolationDetail: `refused: ${technical}`,
    });
  };
  const webhooks = `the Stripe Dashboard (Developers → Webhooks) for ${sandbox}`;
  let account: Stripe.Account;
  try {
    account = await client.accounts.retrieve(null);
  } catch (err) {
    return refuse(`the Stripe account could not be read (${errorText(err)})`, "it could not read which Stripe account its key belongs to.", stripeOrKey, errorText(err));
  }
  const expected = deps.expectedAccountId(liveMode);
  if (!expected || account.id !== expected) {
    return refuse(
      `the Stripe key belongs to ${account.id}, not the account this environment declares`,
      `the Stripe key this environment uses belongs to a different account than ${sandbox}, so the event could go somewhere unexpected.`,
      `Check that this environment's Stripe test key is the key for ${sandbox}.`,
      `the key's account is ${account.id}; expected ${expected ?? "none declared"}`,
    );
  }
  const controller = (account as { controller?: { type?: string } }).controller;
  if (controller?.type === "application") {
    return refuse(
      `${account.id} is controlled by a Connect platform, which can receive its events`,
      `${sandbox} is controlled by a Connect platform, which would receive the event too.`,
      "Look at the account's Connect settings in the Stripe Dashboard; the check will not run on an account a platform controls.",
      `account ${account.id}`,
    );
  }
  if (!deps.isolationEstablished(account.id)) {
    return refuse(
      `nobody has yet confirmed that no installed Stripe app can read ${account.id}'s events (its Installed apps page)`,
      `nobody has yet confirmed that no installed Stripe app can read ${sandbox}'s events.`,
      "Someone has to read the account's Installed apps page in the Stripe Dashboard and, if it is clear, add the account to the confirmed list in code (deliveryChecks/table.ts, ISOLATION_ESTABLISHED).",
      `account ${account.id}`,
    );
  }

  let own: Awaited<ReturnType<HeartbeatDeps["ownEndpoint"]>>;
  try {
    own = await deps.ownEndpoint(client, liveMode);
  } catch (err) {
    return refuse(
      `this site's own webhook endpoint could not be read (${errorText(err)})`,
      `it could not read this site's own webhook endpoint in ${sandbox}.`,
      stripeOrKey,
      errorText(err),
    );
  }
  if (!own.ok) {
    return refuse(
      own.detail,
      `this site's own webhook endpoint in ${sandbox} is not set up the way the site needs.`,
      `Fix it in ${webhooks}, or in this environment's Stripe settings, as the details say.`,
      own.detail,
    );
  }

  // Every enabled destination other than this site's own, by id. Stripe lists
  // a webhook endpoint in both lists (Issue #1997), so one destination is one
  // entry, described by its address when the endpoint list gives one.
  const others = new Map<string, string>();
  const tooMany = () =>
    refuse(
      "the destination lists are too long to read in full",
      `${sandbox} has more webhook destinations than the check can read in full, so it cannot be sure only this site would receive the event.`,
      `Remove the destinations no longer used, in ${webhooks}.`,
    );
  try {
    let startingAfter: string | undefined;
    for (let page = 0; ; page++) {
      if (page >= 10) return tooMany();
      const result = await client.webhookEndpoints.list({ limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) });
      for (const e of result.data) {
        if (e.id !== own.endpointId && e.status === "enabled") others.set(e.id, e.url);
        if (e.id === own.endpointId && e.url !== own.url) {
          return refuse(
            `endpoint ${e.id} now points at ${e.url}`,
            `this site's own webhook endpoint in ${sandbox} now sends to a different address.`,
            `Point it back at this site in ${webhooks}.`,
            `${e.id} sends to ${e.url}; this site is ${own.url}`,
          );
        }
      }
      if (!result.has_more || result.data.length === 0) break;
      startingAfter = result.data[result.data.length - 1]!.id;
    }
    let pageUrl: string | null = null;
    for (let page = 0; ; page++) {
      if (page >= 10) return tooMany();
      const result = (await client.v2.core.eventDestinations.list(pageUrl ? ({ page: pageUrl } as never) : undefined)) as unknown as {
        data: Array<{ id: string; status?: string; type?: string }>;
        next_page_url?: string | null;
      };
      for (const d of result.data) {
        if (d.id !== own.endpointId && d.status !== "disabled" && !others.has(d.id)) others.set(d.id, d.type ?? "destination");
      }
      if (!result.next_page_url) break;
      pageUrl = new URL(result.next_page_url, "https://api.stripe.com").searchParams.get("page");
      if (!pageUrl) {
        return refuse(
          "the event destination list could not be paged",
          `it could not page through ${sandbox}'s list of event destinations, so it cannot be sure only this site would receive the event.`,
          "If it repeats, the check's paging needs a look in code (deliveryChecks/heartbeat.ts).",
        );
      }
    }
  } catch (err) {
    if (err instanceof Refusal) throw err;
    return refuse(
      `Stripe's destination lists could not be read in full (${errorText(err)})`,
      `it could not read ${sandbox}'s list of webhook destinations in full, so it cannot be sure only this site would receive the event.`,
      stripeOrKey,
      errorText(err),
    );
  }
  if (others.size > 0) {
    const listed = [...others].map(([id, what]) => `${id} (${what})`).join(", ");
    const one = others.size === 1;
    return refuse(
      `another destination can receive this account's events: ${listed}`,
      `${sandbox} has ${one ? "another webhook destination" : `${others.size} other webhook destinations`} besides this site's own, which would receive the event too.`,
      `Remove or disable ${one ? "it" : "them"} in ${webhooks}; the check tries again at the top of the next hour. ` +
        `If ${one ? "it is" : "they are"} meant to stay, the check has to be changed in code to allow ${one ? "it" : "them"}.`,
      `${one ? "destination" : "destinations"} ${listed}`,
    );
  }
  await deps.write({ isolationCheckedAt: deps.now(), isolationDetail: `isolated: only ${own.endpointId} receives ${account.id}'s events` });
  return account.id;
}

// ─── The canary customer ────────────────────────────────────────────────────

/**
 * The one dedicated canary customer for this account and mode. Its stored id
 * when the record has one for this account; otherwise found by its marker
 * (after a lost write more than a day old, when Stripe's search has long
 * caught up), otherwise created with an idempotency key that, within a day,
 * returns the same customer to a retry whose search has not yet caught up.
 */
async function ensureCanaryCustomer(
  deps: HeartbeatDeps,
  client: HeartbeatStripe,
  record: DeliveryCheckResult | null,
  accountId: string,
  liveMode: boolean,
  w: Pick<Words, "env" | "sandbox">,
): Promise<string> {
  if (record?.canaryCustomerId && record.stripeAccountId === accountId && record.livemode === liveMode) return record.canaryCustomerId;
  const marker = canaryMarker(deps.environment);
  try {
    const found = await client.customers.search({ query: `metadata['${CANARY_MARKER_KEY}']:'${marker}'`, limit: 10 });
    const oldest = [...found.data].sort((a, b) => a.created - b.created)[0];
    if (oldest) {
      await deps.write({ canaryCustomerId: oldest.id, stripeAccountId: accountId, livemode: liveMode });
      return oldest.id;
    }
    const created = await client.customers.create(
      {
        description: "Overhype.me delivery check: never a member, never charged (PLAN_OPS_CANARY.md)",
        metadata: { [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value, [CANARY_MARKER_KEY]: marker },
      },
      { idempotencyKey: `overhype-canary-customer:${liveMode ? "live" : "test"}:${accountId}:${marker}` },
    );
    await deps.write({ canaryCustomerId: created.id, stripeAccountId: accountId, livemode: liveMode });
    return created.id;
  } catch (err) {
    throw new Refusal(
      plainReason(
        `${w.env}'s hourly Stripe check did not send its test event: it could not find or make its test customer in ${w.sandbox}.`,
        `Stripe's message is in the details; if it repeats, the request is in the Stripe Dashboard (Developers → Logs) for ${w.sandbox}.`,
        errorText(err),
      ),
    );
  }
}

/** The marker value: one canary customer per environment on its account. */
export function canaryMarker(env: DeliveryEnvironment): string {
  return env;
}

function errorText(err: unknown): string {
  const e = err as { message?: unknown; code?: unknown } | null;
  const text = typeof e?.message === "string" ? e.message : String(err);
  return text.length > 160 ? `${text.slice(0, 157)}…` : text;
}

// ─── Production wiring ──────────────────────────────────────────────────────

const processStartedAt = new Date();

/** The heartbeat as the scheduler runs it, on the real client, record and alert route. */
export async function scheduledHeartbeat(): Promise<{ followUpMs?: number }> {
  const [{ getVerifiedStripeClient, getStripeSync }, { stripeDriver }, { checkOperatorWebhookEndpoint }, { getSiteBaseUrl }] = await Promise.all([
    import("../stripeClient"),
    import("../stripeDriver"),
    import("../stripeWebhookEndpoint"),
    import("../siteUrl"),
  ]);
  const { followUpMs } = await runHeartbeat({
    now: () => new Date(),
    environment: deliveryEnvironment(),
    processStartedAt,
    stripe: getVerifiedStripeClient,
    expectedAccountId: (liveMode) => stripeDriver().expectedAccountId(liveMode),
    ownEndpoint: async (client, liveMode) => {
      const driver = stripeDriver();
      const url = `${getSiteBaseUrl()}/api/stripe/webhook`;
      const check = await checkOperatorWebhookEndpoint({
        stripe: client,
        url,
        secretConfigured: driver.webhookSecret(liveMode) !== null,
        endpointId: driver.webhookEndpointId(liveMode),
        settings: driver.settingNames(liveMode),
        requiredEvents: (await getStripeSync()).getSupportedEventTypes(),
      });
      return check.ok ? { ok: true, endpointId: check.endpointId, url } : { ok: false, detail: check.detail };
    },
    isolationEstablished: isolationEstablishedFor,
    read: () => readCheckRecord(CHECK),
    write: (patch) => writeCheckRecord(CHECK, patch),
    completion: (eventId) => auditCompletion(eventId),
    report: (source, detail) => reportOperationalAlert(source, detail),
  });
  return followUpMs === undefined ? {} : { followUpMs };
}
