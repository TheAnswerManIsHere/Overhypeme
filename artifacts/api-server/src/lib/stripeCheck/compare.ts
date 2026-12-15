/**
 * @purpose The comparison at the heart of the automatic check against Stripe: reads every paid record we hold and every object of ours Stripe holds, in the active mode, and returns each mismatch as one object and one plain sentence, writing nothing.
 * @subsystem payments
 *
 * Launch Phase 10, increment 4 (plan `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`,
 * section E; Issue #1494). Two directions:
 *
 *  1. **Ours → Stripe.** Every Stripe-backed membership source and every credit
 *     purchase of the active mode is re-read through the webhook's own
 *     preparers (`prepareSubscriptionRefresh`, `readLifetimeRefund`,
 *     `preparePackReconcile`) and compared with what a repair would write,
 *     whatever its state and whenever it was bought — except a source an
 *     admin ended because Stripe did not have its object (Issue #1820),
 *     which is settled and compared no more.
 *  2. **Stripe → ours.** Every subscription of ours Stripe holds (every
 *     status) must have its local source if it has not ended, every paid
 *     invoice of it its credit grant (`prepareMembershipGrant` decides whether
 *     it grants any), every dispute on a membership payment its local record,
 *     and every completed checkout of ours created inside the window its
 *     source or purchase. The window bounds that last search only.
 *
 * **It writes nothing.** Each preparer takes the object's lease, as the webhook
 * would, so the read is not torn by a delivery in flight; the lease is released
 * at once and nothing is applied. No hint is passed to the verifiers, so no
 * customer is linked either.
 *
 * **"Clean" needs a complete read.** A truncated list, an object that could
 * not be read, or Stripe being unavailable makes the outcome incomplete, and
 * the caller never resolves anything or moves coverage on one.
 *
 * **Ownership has three cases** (plan E). An object carrying a `userId` our
 * server wrote, for which no account exists, belongs to a deleted account: it
 * is passed over and only counted. One carrying no id whose customer binds to
 * nobody has no establishable owner, which is a finding that needs a person.
 * The id is used for that classification alone; binding a payment to a member
 * stays the verifiers' job.
 *
 * **A member scope** (`CheckInput.member`, plan PLAN_ADMIN_USERS_SUPPORT.md,
 * *Re-check this member against Stripe*) narrows both directions to one
 * member: our records are theirs only, and Stripe is read through their own
 * customer (its subscriptions, their invoices and disputes, and its completed
 * checkouts), so a payment with no local record is still found. An object read
 * that way whose owner is a different member is neither examined nor a
 * finding: it is listed in `foreign`, for the caller to report, and nothing
 * about it is repaired or resolved by this read.
 */
import type Stripe from "stripe";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  creditPurchasesTable,
  entitlementSourceDisputesTable,
  membershipEntitlementsTable,
  usersTable,
  isTerminalDisputeStatus,
  type StripeCheckAction,
  type StripeCheckKind,
} from "@workspace/db/schema";
import { isStripeResourceMissing, type StripeApi } from "../stripeApi";
import { asId as idOf, listAllPages } from "../entitlementVerification";
import {
  prepareOneTimeCheckout,
  prepareSubscriptionRefresh,
  readLifetimeRefund,
  releasePrepared,
  subscriptionIdForInvoice,
  type Prepared,
} from "../membershipRefresh";
import { qualifySource } from "../membershipState";
import { nextGraceEpisode } from "../membershipSources";
import { isPackSession, preparePackGrant, preparePackReconcile, releasePackPrepared, type PackPrepared } from "../credits/pack";
import { isAppSubscription, paymentIntentForInvoice, prepareMembershipGrant } from "../credits/membership";
import { takebackFor, takenBack } from "../credits/reversals";
import { BILLABLE_SUBSCRIPTION_STATUSES } from "../billableSubscriptions";
import { STRIPE_APP_TAG } from "../stripeAppTag";
import { logger } from "../logger";
import { modeFilter } from "./state";

/**
 * The words every "this Stripe account does not have it" finding carries
 * (`Run.lookUp`, its only writer). The panel reads them to know that a link
 * to the object itself would open Stripe's "not found" page (Issue #1622).
 */
export const ABSENT_FROM_ACCOUNT = "which this Stripe account does not have";

/** Whether a stored finding says Stripe does not have its object (see `ABSENT_FROM_ACCOUNT`). */
export function namesAbsentObject(kind: StripeCheckKind, sentence: string): boolean {
  return kind === "unverifiable" && sentence.includes(ABSENT_FROM_ACCOUNT);
}

/** What each kind of finding takes to put right (plan E, *Findings*). */
const ACTION_OF: Record<StripeCheckKind, StripeCheckAction> = {
  access_kept: "repair",
  access_missing: "repair",
  record_differs: "repair",
  payment_unrecorded: "repair",
  credits_missing: "repair",
  credits_not_taken_back: "repair",
  credits_owed_back: "repair",
  dispute_unrecorded: "repair",
  dispute_differs: "repair",
  two_billable_subscriptions: "another_action",
  no_owner: "another_action",
  unverifiable: "another_action",
  unreadable: "reread",
  catalogue_differs: "another_action",
};

export interface Finding {
  /** The Stripe object the finding is about. */
  objectId: string;
  kind: StripeCheckKind;
  action: StripeCheckAction;
  /** The member it concerns; null when no owner could be established. */
  userId: string | null;
  /** One plain sentence. */
  sentence: string;
  /** Every id a missed event about this finding could name (for "explained"). */
  relatedIds: string[];
}

export interface CheckOutcome {
  complete: boolean;
  /** Why the read was incomplete, in words; empty when complete. */
  incomplete: string[];
  findings: Finding[];
  /** Every object this run read successfully, whatever it found. */
  examined: Set<string>;
  passedOverDeleted: number;
  /** Under a member scope: objects read through the member's customer that belong to a different member. */
  foreign: string[];
}

/** One member to check, and the Stripe customer their objects are read through (null: none is linked). */
export interface MemberScope {
  userId: string;
  customerId: string | null;
}

export interface CheckInput {
  stripe: StripeApi;
  live: boolean;
  /** The start of the window searched for unrecorded checkouts. */
  windowFrom: Date;
  windowTo: Date;
  /** Told the count of objects read so far, every so often, for the panel's progress. */
  progress?: (examined: number) => void;
  /** The job's stop signal: the comparison stops between objects once it fires. */
  signal?: AbortSignal;
  /** Check this one member only (see the header). */
  member?: MemberScope;
}

const ENDED_SUBSCRIPTION_STATUSES = new Set(["canceled", "incomplete_expired"]);
const day = (d: Date | number): string => new Date(typeof d === "number" ? d * 1000 : d).toISOString().slice(0, 10);

/** Plain words for a verifier's or a preparer's refusal. */
function reasonInWords(code: string): string {
  switch (code) {
    case "retrieval_failed": return "Stripe did not answer";
    case "incomplete_enumeration": return "Stripe's list could not be read to the end";
    case "source_busy": return "another update of it was in progress";
    case "grace_anchor_ambiguous": return "its first failed payment could not be found";
    case "user_mismatch": return "the paying customer belongs to a different account";
    case "user_unresolvable": return "no account is linked to the paying customer";
    case "no_customer": return "it has no customer";
    case "wrong_mode": return "it is in the other Stripe mode";
    case "payment_not_complete": return "its payment is not complete";
    case "terms_mismatch": return "what was paid does not match the terms frozen at checkout";
    default: return code.replace(/_/g, " ");
  }
}

/** A preparer's refusal that means "could not read", not "read and refused". */
const UNREADABLE_CODES = new Set(["retrieval_failed", "incomplete_enumeration", "source_busy", "grace_anchor_ambiguous", "invoice_mismatch"]);

/** A set that reports its size every 25 additions, for the panel's progress. */
class ProgressSet extends Set<string> {
  onGrow: ((n: number) => void) | null = null;
  override add(v: string): this {
    const before = this.size;
    super.add(v);
    if (this.onGrow && this.size !== before && this.size % 25 === 0) this.onGrow(this.size);
    return this;
  }
}

type Owner = { kind: "member"; userId: string } | { kind: "deleted" } | { kind: "none" };

/**
 * Collects findings and keeps the run's bookkeeping in one place, so a read
 * that fails is always both an `unreadable` finding and a reason the outcome
 * is incomplete — never one without the other.
 */
class Run {
  findings: Finding[] = [];
  incomplete: string[] = [];
  examined = new ProgressSet();
  passedOverDeleted = 0;
  /** Objects our records name that this Stripe account does not have (never read further). */
  absent = new Set<string>();
  signal: AbortSignal | undefined;
  /** The member a scoped run checks; undefined for the account-wide run. */
  member: MemberScope | undefined;
  /** A scoped run whose member has no Stripe customer: there is nothing of theirs to list. */
  get noCustomer(): boolean { return this.member !== undefined && !this.member.customerId; }
  foreign: string[] = [];
  /**
   * Under a member scope, an owner that is a different member: the object is
   * listed as foreign and the caller skips it. Never true account-wide.
   */
  notThisMember(owner: Owner, objectId: string): boolean {
    if (this.member === undefined || owner.kind !== "member" || owner.userId === this.member.userId) return false;
    if (!this.foreign.includes(objectId)) this.foreign.push(objectId);
    return true;
  }
  /** Throws once the run has been stopped (its job lost): checked between objects. */
  checkStop(): void {
    this.signal?.throwIfAborted();
  }
  private userExists = new Map<string, boolean>();
  private userOfCustomer = new Map<string, string | null>();

  add(kind: StripeCheckKind, objectId: string, userId: string | null, sentence: string, related: string[] = []): void {
    this.findings.push({ objectId, kind, action: ACTION_OF[kind], userId, sentence, relatedIds: [...new Set([objectId, ...related])] });
  }

  unreadable(objectId: string, userId: string | null, what: string, why: string, related: string[] = []): void {
    this.incomplete.push(`${what} ${objectId}: ${why}`);
    this.add("unreadable", objectId, userId, `Stripe could not be read for ${what} ${objectId}: ${why}.`, related);
  }

  /**
   * Reads an object our records name, by `probe`, and says which of three
   * answers came back: it is there, Stripe says this account does not have it,
   * or the read failed. "Absent" is a finding a person settles — the record may
   * come from an earlier Stripe account, or the object was deleted — and the
   * object was read in full: no later read can answer differently, so it is
   * never a reason the run is incomplete. "Failed" is left to the caller, which
   * records it unreadable: a caller never treats it as "there".
   */
  async lookUp(objectId: string, userId: string | null, what: string, probe: () => Promise<unknown>, gives?: boolean): Promise<"present" | "absent" | "failed"> {
    try { await probe(); return "present"; } catch (err) {
      if (!isStripeResourceMissing(err)) return "failed";
    }
    this.absent.add(objectId);
    this.examined.add(objectId);
    const access = gives === undefined ? "" : gives ? " Our record still gives this member access." : " Our record gives no access from it.";
    this.add("unverifiable", objectId, userId,
      `Our record names ${what} ${objectId}, ${ABSENT_FROM_ACCOUNT}: it may come from an earlier Stripe account, or have been deleted.${access} Look it up in Stripe's dashboard and decide what the record should say.`);
    return "absent";
  }

  /** After another read of the object failed: true when Stripe says this account does not have it (recorded as above). */
  async isAbsent(objectId: string, userId: string | null, what: string, probe: () => Promise<unknown>, gives?: boolean): Promise<boolean> {
    return (await this.lookUp(objectId, userId, what, probe, gives)) === "absent";
  }

  async owner(metaUserId: string | null | undefined, customerId: string | null): Promise<Owner> {
    if (metaUserId) {
      let exists = this.userExists.get(metaUserId);
      if (exists === undefined) {
        const [row] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, metaUserId)).limit(1);
        exists = !!row;
        this.userExists.set(metaUserId, exists);
      }
      return exists ? { kind: "member", userId: metaUserId } : { kind: "deleted" };
    }
    if (!customerId) return { kind: "none" };
    let bound = this.userOfCustomer.get(customerId);
    if (bound === undefined) {
      const [row] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.stripeCustomerId, customerId)).limit(1);
      bound = row?.id ?? null;
      this.userOfCustomer.set(customerId, bound);
    }
    return bound ? { kind: "member", userId: bound } : { kind: "none" };
  }
}


type SourceRow = {
  userId: string;
  sourceType: "stripe_subscription" | "stripe_lifetime_payment";
  providerRef: string | null;
  isMembershipProduct: boolean | null;
  lifecycleStatus: string;
  plan: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean | null;
  id: number;
  disputeLossRevokedAt: Date | null;
  /** Set when an admin ended this record because Stripe no longer had its object (Issue #1820). */
  adminEndedAt: Date | null;
  graceStartedAt: Date | null;
  graceExpiresAt: Date | null;
};

/**
 * Whether a subscription source gives access at `asOf`, under the membership
 * policy itself (`qualifySource`: the allowlist, an open dispute's hold, a lost
 * chargeback, the lifecycle and its grace deadline) — never a second copy of it.
 */
function qualifies(row: SourceRow, state: { lifecycleStatus: string; isMembershipProduct: boolean | null; graceExpiresAt: Date | null }, held: boolean, asOf: Date): boolean {
  return qualifySource({
    id: row.id, sourceType: row.sourceType, providerRef: row.providerRef,
    isMembershipProduct: state.isMembershipProduct, lifecycleStatus: state.lifecycleStatus,
    graceExpiresAt: state.graceExpiresAt, disputeLossRevokedAt: row.disputeLossRevokedAt, adminEndedAt: row.adminEndedAt, hasOpenDispute: held,
  }, asOf).qualifies;
}

// ─── Direction 1: ours → Stripe ─────────────────────────────────────────────

function absentSubscription(run: Run, stripe: StripeApi, row: SourceRow, held: boolean): Promise<boolean> {
  return run.isAbsent(row.providerRef!, row.userId, "membership subscription", () => stripe.subscriptions.retrieve(row.providerRef!), qualifies(row, row, held, new Date()));
}

async function checkSubscriptionSource(run: Run, stripe: StripeApi, row: SourceRow, held: boolean): Promise<void> {
  const id = row.providerRef!;
  let prepared: Prepared;
  try {
    prepared = await prepareSubscriptionRefresh(stripe, id);
  } catch (err) {
    logger.warn({ err, subscriptionId: id }, "[stripeCheck] subscription could not be read");
    if (!await absentSubscription(run, stripe, row, held)) run.unreadable(id, row.userId, "membership subscription", "Stripe did not answer");
    return;
  }
  try {
    if (prepared.kind !== "subscription") {
      const reason = prepared.kind === "noop" ? prepared.reason : prepared.kind;
      if (reason === "retrieval_failed" && await absentSubscription(run, stripe, row, held)) return;
      if (UNREADABLE_CODES.has(reason)) run.unreadable(id, row.userId, "membership subscription", reasonInWords(reason));
      else {
        run.examined.add(id);
        run.add("unverifiable", id, row.userId, `This membership subscription could not be verified: ${reasonInWords(reason)}. Look it up in Stripe's dashboard.`);
      }
      return;
    }
    run.examined.add(id);
    const v = prepared.verified;
    // What a refresh would write, the grace episode included (the writer's own rule), judged at one instant.
    const grace = nextGraceEpisode(v.lifecycleStatus, row.graceStartedAt, prepared.graceStartedAt);
    const now = new Date();
    const ours = qualifies(row, row, held, now);
    const theirs = qualifies(row, { lifecycleStatus: v.lifecycleStatus, isMembershipProduct: v.isMembershipProduct, graceExpiresAt: grace.graceExpiresAt }, held, now);
    const graceDiffers = (grace.graceStartedAt?.getTime() ?? null) !== (row.graceStartedAt?.getTime() ?? null);
    const graceWords = graceDiffers
      ? `; its grace period ${row.graceExpiresAt ? `ends ${day(row.graceExpiresAt)}` : "is not running"} here, and a refresh from Stripe ${grace.graceExpiresAt ? `would end it ${day(grace.graceExpiresAt)}` : "would clear it"}`
      : "";
    if (ours && !theirs) {
      run.add("access_kept", id, row.userId,
        `Stripe says this membership no longer gives access (status ${v.lifecycleStatus}${v.isMembershipProduct ? "" : ", not a membership product"}${graceWords}), but our record still does (status ${row.lifecycleStatus}).`);
    } else if (!ours && theirs) {
      run.add("access_missing", id, row.userId,
        `Stripe says this membership gives access (status ${v.lifecycleStatus}${graceWords}), but our record does not (status ${row.lifecycleStatus}).`);
    } else if (
      v.lifecycleStatus !== row.lifecycleStatus
      || (v.currentPeriodEnd?.getTime() ?? null) !== (row.currentPeriodEnd?.getTime() ?? null)
      || v.cancelAtPeriodEnd !== (row.cancelAtPeriodEnd ?? false)
      || v.isMembershipProduct !== row.isMembershipProduct
      || v.plan !== row.plan
      || graceDiffers
    ) {
      run.add("record_differs", id, row.userId,
        `Our record of this membership differs from Stripe's (status ${row.lifecycleStatus} here, ${v.lifecycleStatus} in Stripe; renews ${row.currentPeriodEnd ? day(row.currentPeriodEnd) : "never"} here, ${v.currentPeriodEnd ? day(v.currentPeriodEnd) : "never"} in Stripe${graceWords}); access today is the same either way.`);
    }
  } finally {
    await releasePrepared(prepared);
  }
}

/**
 * Whether Stripe has an ended lifetime record's payment (Issue #1820). Absent
 * is the settled state and records nothing; a failed read makes the run
 * incomplete, as any read we could not finish does, but records no finding:
 * the ending already answered what our record says about the payment.
 */
async function endedPaymentIsPresent(run: Run, stripe: StripeApi, pi: string): Promise<boolean> {
  try {
    await stripe.paymentIntents.retrieve(pi);
    return true;
  } catch (err) {
    if (!isStripeResourceMissing(err)) run.incomplete.push(`ended lifetime payment ${pi}: Stripe did not answer`);
    return false;
  }
}

/** False when the payment was not read (absent from this Stripe account, or unreadable), so its disputes are not listed. */
async function checkLifetimeSource(run: Run, stripe: StripeApi, row: SourceRow, held: boolean): Promise<boolean> {
  const pi = row.providerRef!;
  // Read first: Stripe answers a payment it does not have with an empty list
  // of charges, which would read as "paid, not refunded". Access is the
  // membership policy's answer, an open dispute's hold and a lost chargeback included.
  const found = await run.lookUp(pi, row.userId, "lifetime payment", () => stripe.paymentIntents.retrieve(pi), qualifies(row, row, held, new Date()));
  if (found === "absent") return false;
  if (found === "failed") { run.unreadable(pi, row.userId, "lifetime payment", "Stripe did not answer"); return false; }
  let read: { verified: boolean; refunded: boolean };
  try {
    read = await readLifetimeRefund(stripe, pi);
  } catch {
    read = { verified: false, refunded: false };
  }
  if (!read.verified) { run.unreadable(pi, row.userId, "lifetime payment", "its charges could not all be read"); return true; }
  run.examined.add(pi);
  if (read.refunded && row.lifecycleStatus === "active") {
    run.add("access_kept", pi, row.userId, "Stripe says this lifetime purchase was refunded in full, but our record still treats it as paid.");
  } else if (!read.refunded && row.lifecycleStatus === "refunded") {
    // A refund cannot be undone, so no repair from Stripe could restore this.
    run.add("unverifiable", pi, row.userId, "Our record says this lifetime purchase was refunded, but Stripe shows no full refund. Look it up in Stripe's dashboard.");
  }
  return true;
}

async function checkCreditPurchase(
  run: Run,
  stripe: StripeApi,
  p: { userId: string; kind: string; providerRef: string; lotId: number; credits: number; amountCents: number; invoiceId: string | null; checkoutSessionId: string | null; disputeOpen: boolean; refundedCents: number; disputedCents: number },
): Promise<void> {
  const what = p.kind === "pack" ? "Hypium pack payment" : "membership invoice payment";
  let prepared: PackPrepared | { kind: "not_pack" };
  try {
    prepared = await preparePackReconcile(stripe, p.providerRef);
  } catch (err) {
    logger.warn({ err, paymentIntentId: p.providerRef }, "[stripeCheck] credit purchase could not be read");
    if (!await run.isAbsent(p.providerRef, p.userId, what, () => stripe.paymentIntents.retrieve(p.providerRef))) run.unreadable(p.providerRef, p.userId, what, "Stripe did not answer");
    return;
  }
  try {
    if (prepared.kind !== "credit_pack") {
      const reason = prepared.kind === "noop" ? prepared.reason : "not_pack";
      // A payment Stripe does not have fails its retrieve, or its refund and dispute lists (404).
      if ((reason === "retrieval_failed" || reason === "incomplete_enumeration") && await run.isAbsent(p.providerRef, p.userId, what, () => stripe.paymentIntents.retrieve(p.providerRef))) return;
      run.unreadable(p.providerRef, p.userId, what, reasonInWords(reason));
      return;
    }
    run.examined.add(p.providerRef);
    const target = takebackFor(p, prepared.money.refundedCents + prepared.money.disputedCents);
    const taken = await takenBack(p.providerRef, p.lotId, db);
    const related = [p.invoiceId, p.checkoutSessionId].filter((x): x is string => !!x);
    if (target > taken) {
      run.add("credits_not_taken_back", p.providerRef, p.userId,
        `${target - taken} of the ${p.credits} Hy from this ${p.kind === "pack" ? "Hypium pack" : "membership payment"} should have been taken back for a refund or dispute, and were not.`, related);
    } else if (target < taken) {
      run.add("credits_owed_back", p.providerRef, p.userId,
        `${taken - target} Hy taken back from this ${p.kind === "pack" ? "Hypium pack" : "membership payment"} are owed back: Stripe no longer counts a refund or dispute against it.`, related);
    }
    // The refunded and disputed amounts the purchase stores (what admin
    // Credits suggests for a refund) — compared only when the credits agree,
    // so one mismatch is one finding.
    else if (prepared.money.refundedCents !== p.refundedCents || prepared.money.disputedCents !== p.disputedCents) {
      run.add("record_differs", p.providerRef, p.userId,
        `Our record of this ${p.kind === "pack" ? "Hypium pack" : "membership payment"}'s refunds and disputes is out of date (${p.refundedCents + p.disputedCents} cents returned here, ${prepared.money.refundedCents + prepared.money.disputedCents} in Stripe); its Hy are right.`, related);
    }
    // Whether a dispute is open is its own fact, apart from the credits: an
    // open dispute holds the account's deletion, and a lost one moves the same
    // credits as an open one, so the takeback above cannot see it change.
    if (prepared.money.disputeOpen !== p.disputeOpen) {
      run.add("dispute_differs", p.providerRef, p.userId, prepared.money.disputeOpen
        ? `Stripe has an open dispute on this ${p.kind === "pack" ? "Hypium pack" : "membership payment"}, but our record has none, so it is not holding the account's deletion.`
        : `Our record says a dispute on this ${p.kind === "pack" ? "Hypium pack" : "membership payment"} is still open, but Stripe has closed it; until this is put right it holds the account's deletion.`, related);
    }
  } finally {
    await releasePackPrepared(prepared);
  }
}

/** Every dispute Stripe holds on a membership payment, compared with our dispute records. */
async function checkDisputesOn(run: Run, stripe: StripeApi, paymentIntentId: string, userId: string, recorded: Map<string, string>): Promise<boolean> {
  const listed = await listAllPages<Stripe.Dispute>((p) => stripe.disputes.list({ payment_intent: paymentIntentId, ...p }));
  if (!listed.complete) { run.unreadable(paymentIntentId, userId, "payment's disputes", "Stripe's list could not be read to the end"); return false; }
  // Read in full: the payment itself is verified, so an earlier "could not be
  // read" item on it can resolve — even when no other read is keyed on it (a
  // membership invoice that granted no credits).
  run.examined.add(paymentIntentId);
  for (const d of listed.items) {
    run.examined.add(d.id);
    const ours = recorded.get(d.id);
    if (ours === undefined) {
      run.add("dispute_unrecorded", d.id, userId,
        `Stripe has a dispute on this membership payment (${d.status.replace(/_/g, " ")}) that we have no record of; ${isTerminalDisputeStatus(d.status) ? "it is closed" : "while it is open it holds the membership"}.`, [paymentIntentId]);
    } else if (ours !== d.status) {
      run.add("dispute_differs", d.id, userId,
        `Stripe says this dispute is ${d.status.replace(/_/g, " ")}; our record says ${ours.replace(/_/g, " ")}.`, [paymentIntentId]);
    }
  }
  return true;
}

// ─── Direction 2: Stripe → ours ─────────────────────────────────────────────

/** The PaymentIntent that paid an invoice, or null when none did; undefined when it could not be read in full. */
async function paymentIntentOfInvoice(stripe: StripeApi, invoiceId: string): Promise<string | null | undefined> {
  try { return await paymentIntentForInvoice(stripe, invoiceId); } catch { return undefined; }
}

/**
 * One completed checkout: is the source or purchase its webhook would have
 * written here? Also used to re-verify an open item by its id once its
 * checkout has left every window.
 */
async function checkCheckoutSession(run: Run, stripe: StripeApi, session: Stripe.Checkout.Session, recorded: RecordedPayments): Promise<void> {
  const sid = session.id;
  if (session.metadata?.[STRIPE_APP_TAG.key] !== STRIPE_APP_TAG.value) return;
  // A subscription checkout is checked through its subscription (direction 2).
  if (session.mode !== "payment" || session.status !== "complete" || session.payment_status !== "paid") { run.examined.add(sid); return; }
  const owner = await run.owner(session.metadata?.userId, idOf(session.customer as string | { id: string } | null));
  if (owner.kind === "deleted") { run.passedOverDeleted += 1; run.examined.add(sid); return; }
  if (run.notThisMember(owner, sid)) return;
  const pi = idOf(session.payment_intent as string | { id: string } | null);
  const pack = isPackSession(session);
  if (pi && (pack ? recorded.purchaseByIntent.has(pi) : recorded.lifetimeIntents.has(pi))) { run.examined.add(sid); return; }
  if (recorded.purchaseBySession.has(sid)) { run.examined.add(sid); return; }
  if (owner.kind === "none") {
    run.examined.add(sid);
    run.add("no_owner", sid, null, `A paid checkout of ${day(session.created)} is tagged as ours, but no account owns it. Find its customer in Stripe's dashboard.`, pi ? [pi] : []);
    return;
  }
  const what = pack ? "Hypium pack checkout" : "one-time checkout";
  if (pack) {
    let prepared: PackPrepared;
    try { prepared = await preparePackGrant(stripe, sid, { expectedUserId: owner.userId }); } catch { run.unreadable(sid, owner.userId, what, "Stripe did not answer", pi ? [pi] : []); return; }
    try {
      if (prepared.kind === "credit_pack" && prepared.grant) {
        run.examined.add(sid);
        run.add("payment_unrecorded", sid, owner.userId,
          `A Hypium pack purchase of ${prepared.grant.credits} Hy was paid for on ${day(session.created)}, and we have no record of it.`, [prepared.paymentIntentId]);
      } else if (prepared.kind === "noop") {
        notGranted(run, sid, owner.userId, what, prepared.reason, session, pi);
      }
    } finally { await releasePackPrepared(prepared); }
    return;
  }
  let prepared: Prepared;
  try { prepared = await prepareOneTimeCheckout(stripe, sid, { expectedUserId: owner.userId }); } catch { run.unreadable(sid, owner.userId, what, "Stripe did not answer", pi ? [pi] : []); return; }
  try {
    if (prepared.kind === "lifetime_purchase") {
      run.examined.add(sid);
      run.add("payment_unrecorded", sid, owner.userId,
        `A lifetime membership was paid for on ${day(session.created)}, and we have no record of it.`, [prepared.verified.providerRef]);
    } else if (prepared.kind === "noop") {
      if (prepared.reason === "not_membership_product") run.examined.add(sid);
      else notGranted(run, sid, owner.userId, what, prepared.reason, session, pi);
    }
  } finally { await releasePrepared(prepared); }
}

function notGranted(run: Run, sid: string, userId: string, what: string, reason: string, session: Stripe.Checkout.Session, pi: string | null): void {
  if (UNREADABLE_CODES.has(reason)) { run.unreadable(sid, userId, what, reasonInWords(reason), pi ? [pi] : []); return; }
  run.examined.add(sid);
  if (reason === "user_unresolvable") {
    // The webhook links the customer on a first purchase (the session's own
    // userId is its hint), so this is a purchase it would have recorded.
    run.add("payment_unrecorded", sid, userId, `A ${what.replace(" checkout", "")} was paid for on ${day(session.created)}, and we have no record of it; its customer is not linked to the account yet.`, pi ? [pi] : []);
    return;
  }
  run.add("unverifiable", sid, userId, `A paid ${what} of ${day(session.created)} could not be verified: ${reasonInWords(reason)}. Look it up in Stripe's dashboard.`, pi ? [pi] : []);
}

interface RecordedPayments {
  purchaseByIntent: Set<string>;
  purchaseBySession: Set<string>;
  lifetimeIntents: Set<string>;
}

async function checkSubscriptionsAndInvoices(
  run: Run,
  stripe: StripeApi,
  local: { subscriptions: Map<string, SourceRow>; purchaseByInvoice: Set<string>; disputes: Map<string, string> },
): Promise<void> {
  // A member with no customer has no subscription of theirs to list; their recorded ones are still read below.
  const customer = run.member?.customerId;
  const listed = run.noCustomer
    ? { complete: true as const, items: [] as Stripe.Subscription[] }
    : await listAllPages<Stripe.Subscription>((p) => stripe.subscriptions.list({ status: "all", ...(customer ? { customer } : {}), ...p }));
  if (!listed.complete) {
    run.incomplete.push(`the list of subscriptions could not be read to the end (${listed.reason})`);
    return;
  }
  const billableByOwner = new Map<string, Stripe.Subscription[]>();
  const ours = new Map<string, { sub: Stripe.Subscription; userId: string }>();
  for (const sub of listed.items) {
    const localRow = local.subscriptions.get(sub.id);
    if (!localRow && !isAppSubscription(sub)) continue;
    let userId: string;
    if (localRow) { userId = localRow.userId; run.examined.add(sub.id); }
    else {
      const owner = await run.owner(sub.metadata?.userId, idOf(sub.customer as string | { id: string }));
      // Another member's object, read through this member's customer, is not this read's to examine.
      if (run.notThisMember(owner, sub.id)) continue;
      run.examined.add(sub.id);
      if (owner.kind === "deleted") { run.passedOverDeleted += 1; continue; }
      if (owner.kind === "none") {
        run.add("no_owner", sub.id, null, `A subscription tagged as ours (status ${sub.status}) has no account that owns it. Find its customer in Stripe's dashboard.`);
        continue;
      }
      userId = owner.userId;
      if (!ENDED_SUBSCRIPTION_STATUSES.has(sub.status)) {
        run.add("payment_unrecorded", sub.id, userId,
          `Stripe has a membership subscription for this member (status ${sub.status}, started ${day(sub.created)}) that we have no record of.`);
      }
    }
    ours.set(sub.id, { sub, userId });
    if ((BILLABLE_SUBSCRIPTION_STATUSES as readonly string[]).includes(sub.status)) {
      const list = billableByOwner.get(userId) ?? [];
      list.push(sub);
      billableByOwner.set(userId, list);
    }
  }
  for (const [userId, subs] of billableByOwner) {
    if (subs.length < 2) continue;
    const newest = [...subs].sort((a, b) => b.created - a.created)[0]!;
    run.add("two_billable_subscriptions", newest.id, userId,
      `This member has ${subs.length} membership subscriptions that can each bill (${subs.map((s) => s.id).join(", ")}). Cancel the extra one in Stripe's dashboard.`,
      subs.map((s) => s.id));
  }
  // Local sources Stripe's list did not return are still read for their invoices
  // — except one an admin ended: Stripe did not have it, and asking for its
  // invoices would only fail the run on a 404 (Issue #1820).
  for (const [id, row] of local.subscriptions) {
    if (!ours.has(id) && !run.absent.has(id) && row.adminEndedAt === null) ours.set(id, { sub: { id, metadata: {} } as unknown as Stripe.Subscription, userId: row.userId });
  }

  for (const { sub, userId } of ours.values()) {
    run.checkStop();
    const invoices = await listAllPages<Stripe.Invoice>((p) => stripe.invoices.list({ subscription: sub.id, status: "paid", ...p }));
    if (!invoices.complete) { run.unreadable(sub.id, userId, "subscription's invoices", "Stripe's list could not be read to the end"); continue; }
    for (const invoice of invoices.items) {
      const iid = invoice.id!;
      if (invoice.status !== "paid" || invoice.amount_paid <= 0) { run.examined.add(iid); continue; }
      const pi = await paymentIntentOfInvoice(stripe, iid);
      if (pi === undefined) { run.unreadable(iid, userId, "invoice", "its payments could not all be read"); continue; }
      if (pi && !(await checkDisputesOn(run, stripe, pi, userId, local.disputes))) continue;
      if (local.purchaseByInvoice.has(iid)) { run.examined.add(iid); continue; }
      let prepared: PackPrepared;
      try { prepared = await prepareMembershipGrant(stripe, iid, sub, userId); } catch { run.unreadable(iid, userId, "invoice", "Stripe did not answer"); continue; }
      try {
        if (prepared.kind === "credit_pack" && prepared.grant) {
          run.examined.add(iid);
          run.add("credits_missing", iid, userId,
            `The membership invoice paid on ${day(invoice.status_transitions?.paid_at ?? invoice.created)} should have granted ${prepared.grant.credits} Hy, and none were granted.`,
            [sub.id, prepared.paymentIntentId]);
        } else if (prepared.kind === "noop") {
          if (UNREADABLE_CODES.has(prepared.reason)) run.unreadable(iid, userId, "invoice", reasonInWords(prepared.reason), [sub.id]);
          else run.examined.add(iid);
        }
      } finally { await releasePackPrepared(prepared); }
    }
  }
}

// ─── The whole comparison ───────────────────────────────────────────────────

/** The local records the comparison reads, all of the active mode. */
async function readLocal(live: boolean, userId?: string) {
  const sources = await db.select({
    userId: membershipEntitlementsTable.userId,
    sourceType: membershipEntitlementsTable.sourceType,
    providerRef: membershipEntitlementsTable.providerRef,
    isMembershipProduct: membershipEntitlementsTable.isMembershipProduct,
    lifecycleStatus: membershipEntitlementsTable.lifecycleStatus,
    plan: membershipEntitlementsTable.plan,
    currentPeriodEnd: membershipEntitlementsTable.currentPeriodEnd,
    cancelAtPeriodEnd: membershipEntitlementsTable.cancelAtPeriodEnd,
    id: membershipEntitlementsTable.id,
    disputeLossRevokedAt: membershipEntitlementsTable.disputeLossRevokedAt,
    adminEndedAt: membershipEntitlementsTable.adminEndedAt,
    graceStartedAt: membershipEntitlementsTable.graceStartedAt,
    graceExpiresAt: membershipEntitlementsTable.graceExpiresAt,
  }).from(membershipEntitlementsTable).where(and(
    inArray(membershipEntitlementsTable.sourceType, ["stripe_subscription", "stripe_lifetime_payment"]),
    isNotNull(membershipEntitlementsTable.providerRef),
    modeFilter(live),
    ...(userId ? [eq(membershipEntitlementsTable.userId, userId)] : []),
  ));
  const purchases = await db.select({
    userId: creditPurchasesTable.userId,
    kind: creditPurchasesTable.kind,
    providerRef: creditPurchasesTable.providerRef,
    lotId: creditPurchasesTable.lotId,
    credits: creditPurchasesTable.credits,
    amountCents: creditPurchasesTable.amountCents,
    invoiceId: creditPurchasesTable.invoiceId,
    checkoutSessionId: creditPurchasesTable.checkoutSessionId,
    disputeOpen: creditPurchasesTable.disputeOpen,
    refundedCents: creditPurchasesTable.refundedCents,
    disputedCents: creditPurchasesTable.disputedCents,
  }).from(creditPurchasesTable).where(and(eq(creditPurchasesTable.livemode, live), ...(userId ? [eq(creditPurchasesTable.userId, userId)] : [])));
  const disputes = await db.select({ id: entitlementSourceDisputesTable.stripeDisputeId, status: entitlementSourceDisputesTable.status, sourceId: entitlementSourceDisputesTable.sourceId, isTerminal: entitlementSourceDisputesTable.isTerminal })
    .from(entitlementSourceDisputesTable)
    .innerJoin(membershipEntitlementsTable, eq(membershipEntitlementsTable.id, entitlementSourceDisputesTable.sourceId))
    .where(and(modeFilter(live), ...(userId ? [eq(membershipEntitlementsTable.userId, userId)] : [])));
  return {
    sources: sources as SourceRow[],
    purchases,
    disputes: new Map(disputes.map((d) => [d.id, d.status as string])),
    /** Sources an open dispute holds (the policy's access hold). */
    held: new Set(disputes.filter((d) => !d.isTerminal).map((d) => d.sourceId)),
  };
}

/** Completed checkouts created inside the window (of one customer, when given); incomplete when the list is. */
async function listWindowSessions(stripe: StripeApi, from: Date, to: Date, customer?: string) {
  return listAllPages<Stripe.Checkout.Session>((p) => stripe.checkout.sessions.list({
    created: { gte: Math.floor(from.getTime() / 1000), lte: Math.floor(to.getTime() / 1000) },
    status: "complete",
    ...(customer ? { customer } : {}),
    ...p,
  }));
}

function recordedPaymentsOf(local: Awaited<ReturnType<typeof readLocal>>): RecordedPayments {
  return {
    purchaseByIntent: new Set(local.purchases.map((p) => p.providerRef)),
    purchaseBySession: new Set(local.purchases.map((p) => p.checkoutSessionId).filter((x): x is string => !!x)),
    lifetimeIntents: new Set(local.sources.filter((s) => s.sourceType === "stripe_lifetime_payment").map((s) => s.providerRef!)),
  };
}

/**
 * Run the comparison in both directions for the active mode. Writes nothing.
 * `recheck` names open items found by an earlier run whose object no longer
 * falls in any list this run reads (a checkout older than the window), so
 * they are read again by their id.
 */
export async function checkAgainstStripe(input: CheckInput, recheck: string[] = []): Promise<CheckOutcome> {
  const run = new Run();
  run.examined.onGrow = input.progress ?? null;
  run.signal = input.signal;
  run.member = input.member;
  const { stripe, live, member } = input;
  const local = await readLocal(live, member?.userId);
  const recorded = recordedPaymentsOf(local);

  // Direction 1: ours → Stripe.
  for (const row of local.sources) {
    run.checkStop();
    // An admin ended this record because Stripe did not have its object
    // (Issue #1820): its entitlement is settled and permanent, so nothing
    // about its access is compared. It stays in `local`, so Stripe → ours
    // still recognises its subscription or its checkout as recorded.
    if (row.adminEndedAt !== null) {
      // Its disputes are another matter: an open one holds the member's
      // deletion whatever the access. A lifetime payment's are read only
      // here, so if Stripe has the payment again they are reconciled as ever;
      // while Stripe still does not, there is nothing to read and nothing to say.
      if (row.sourceType === "stripe_lifetime_payment" && await endedPaymentIsPresent(run, stripe, row.providerRef!)) {
        await checkDisputesOn(run, stripe, row.providerRef!, row.userId, local.disputes);
      }
      continue;
    }
    if (row.sourceType === "stripe_subscription") await checkSubscriptionSource(run, stripe, row, local.held.has(row.id));
    else {
      if (await checkLifetimeSource(run, stripe, row, local.held.has(row.id))) await checkDisputesOn(run, stripe, row.providerRef!, row.userId, local.disputes);
    }
  }
  for (const p of local.purchases) { run.checkStop(); await checkCreditPurchase(run, stripe, p); }

  // Direction 2: Stripe → ours.
  await checkSubscriptionsAndInvoices(run, stripe, {
    subscriptions: new Map(local.sources.filter((s) => s.sourceType === "stripe_subscription").map((s) => [s.providerRef!, s])),
    purchaseByInvoice: new Set(local.purchases.map((p) => p.invoiceId).filter((x): x is string => !!x)),
    disputes: local.disputes,
  });
  // A member with no customer has no checkout of theirs to list.
  if (!run.noCustomer) {
    const sessions = await listWindowSessions(stripe, input.windowFrom, input.windowTo, member?.customerId ?? undefined);
    if (!sessions.complete) run.incomplete.push(`the list of completed checkouts could not be read to the end (${sessions.reason})`);
    else for (const s of sessions.items) { run.checkStop(); await checkCheckoutSession(run, stripe, s, recorded); }
  }

  // Open items that left every list: read again by their id.
  for (const sid of recheck) {
    run.checkStop();
    if (run.examined.has(sid) || !sid.startsWith("cs_")) continue;
    let session: Stripe.Checkout.Session;
    try { session = await stripe.checkout.sessions.retrieve(sid); } catch (err) {
      // An item's checkout Stripe no longer has: nothing is left to compare, so the item resolves.
      if (isStripeResourceMissing(err)) { run.examined.add(sid); continue; }
      run.unreadable(sid, null, "checkout", "Stripe did not answer");
      continue;
    }
    await checkCheckoutSession(run, stripe, session, recorded);
    // Another member's checkout is not this read's to examine, so its item is not resolved by it.
    if (!run.foreign.includes(sid)) run.examined.add(sid);
  }

  return {
    complete: run.incomplete.length === 0,
    incomplete: run.incomplete,
    findings: run.findings,
    examined: run.examined,
    passedOverDeleted: run.passedOverDeleted,
    foreign: run.foreign,
  };
}

