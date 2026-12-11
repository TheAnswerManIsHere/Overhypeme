/**
 * @purpose End this record, pressed by an admin on a check item that says Stripe does not have a membership subscription or lifetime payment our record names: confirms the absence with Stripe once more, then sets the record's set-once ending, records one History entry, recomputes the member's tier and closes the items the ending supersedes, in one transaction.
 * @subsystem payments
 *
 * Issue #1820 (plan docs/plans/PLAN_SETTLE_MISSING_STRIPE_RECORD.md, approved
 * by David 2026-12-11). The server alone decides eligibility:
 *
 *  1. The item is read from the worklist by its id (nothing from the browser
 *     is trusted) and must be an open `unverifiable` item of the active mode's
 *     account whose object is the `provider_ref` of exactly one record of its
 *     member, of the active mode. The item's wording is never authority.
 *  2. That exact object is asked for again through the verified client.
 *     Present: refused, the repair applies. Any failure but Stripe's
 *     "no such object" (`isStripeResourceMissing`): refused, try again.
 *  3. One transaction, in the repository's lock order — the member's user
 *     row, then the record's row, then the object's check lock shared with
 *     recording (endedRecords.ts). The ending is set only while unset, so a
 *     retry or a second click finds it set and answers "already ended" with
 *     no second History entry.
 *
 * Ended is permanent (David, 2026-12-11, Q4: 1). No member email (Q2: 1).
 * The ending changes access only: it cancels nothing at Stripe, and findings
 * that report a separate billing problem stay open.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { membershipEntitlementsTable, stripeCheckItemsTable, usersTable, type StripeCheckKind } from "@workspace/db/schema";
import { isStripeResourceMissing, type StripeApi } from "../stripeApi";
import { recordMemberAction } from "../memberAudit";
import { recomputeMembership } from "../membershipSources";
import { readStripeLiveModeStrict } from "../stripeModeRead";
import { logger } from "../logger";
import { declaredAccountId, itemsOf } from "./state";
import { stripeCheckDeps, UNDECLARED } from "./run";
import { lockCheckObjects, SUPERSEDED_BY_ENDING } from "./endedRecords";
import { namesAbsentObject } from "./compare";

export type EndRecordResult =
  | { outcome: "ended" | "already_ended" }
  | { outcome: "refused" | "failed"; reason: string };

export interface EndRecordActor {
  adminId: string;
  /** What the record shows as who ended it (never a raw id). */
  adminLabel: string;
}

/** The longest reason kept; longer text is refused by the route. */
export const END_RECORD_REASON_MAX = 2000;

const KIND_WORDS = {
  stripe_subscription: "subscription",
  stripe_lifetime_payment: "lifetime payment",
} as const;

type EndableSource = {
  id: number;
  userId: string;
  sourceType: keyof typeof KIND_WORDS;
  providerRef: string;
  adminEndedAt: Date | null;
};

const modeOf = (live: boolean) => live
  ? sql`${membershipEntitlementsTable.livemode} IS TRUE`
  : sql`${membershipEntitlementsTable.livemode} IS NOT TRUE`;

/** The records of the member, of the mode, whose Stripe object is this one. */
async function sourcesNaming(userId: string, objectId: string, live: boolean): Promise<EndableSource[]> {
  const rows = await db.select({
    id: membershipEntitlementsTable.id,
    userId: membershipEntitlementsTable.userId,
    sourceType: membershipEntitlementsTable.sourceType,
    providerRef: membershipEntitlementsTable.providerRef,
    adminEndedAt: membershipEntitlementsTable.adminEndedAt,
  }).from(membershipEntitlementsTable).where(and(
    eq(membershipEntitlementsTable.userId, userId),
    eq(membershipEntitlementsTable.providerRef, objectId),
    inArray(membershipEntitlementsTable.sourceType, ["stripe_subscription", "stripe_lifetime_payment"]),
    modeOf(live),
  ));
  return rows as EndableSource[];
}

/**
 * Which items show End this record: open items of the active mode's account,
 * whose sentence says Stripe does not have the object (`namesAbsentObject`),
 * and whose object is, by the server's own binding, the record of exactly one
 * not-ended source of their member in the mode. A display flag only; the
 * fresh Stripe lookup at submit is the only authority.
 */
export async function endableItemIds(items: { id: number; accountId: string; livemode: boolean; userId: string | null; objectId: string; kind: string; sentence: string; status: string }[]): Promise<Set<number>> {
  const out = new Set<number>();
  if (items.length === 0) return out;
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  if (!accountId) return out;
  for (const i of items) {
    if (i.status !== "open" || i.accountId !== accountId || i.livemode !== live || !i.userId) continue;
    if (!namesAbsentObject(i.kind as StripeCheckKind, i.sentence)) continue;
    const sources = await sourcesNaming(i.userId, i.objectId, live);
    if (sources.length === 1 && sources[0]!.adminEndedAt === null) out.add(i.id);
  }
  return out;
}

/** End the record an item names (see the header). Null when the item does not exist in the active mode's account. */
export async function endRecordAsAdmin(itemId: number, actor: EndRecordActor, reason: string): Promise<EndRecordResult | null> {
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  if (!accountId) return { outcome: "refused", reason: UNDECLARED };
  const [item] = await db.select().from(stripeCheckItemsTable)
    .where(and(eq(stripeCheckItemsTable.id, itemId), itemsOf(accountId, live))).limit(1);
  if (!item) return null;
  if (!item.userId) return { outcome: "refused", reason: "This item names no member, so there is no record of theirs to end." };
  const sources = await sourcesNaming(item.userId, item.objectId, live);
  if (sources.length !== 1) return { outcome: "refused", reason: "This item does not name exactly one membership record of this member." };
  const source = sources[0]!;
  // A retry or a second click: the first one ended it and closed the item.
  if (source.adminEndedAt !== null) return { outcome: "already_ended" };
  if (item.status !== "open") return { outcome: "refused", reason: "That item is not open any more. Reload the page." };
  if (item.kind !== "unverifiable") return { outcome: "refused", reason: "Only an item saying Stripe does not have the object can end a record." };

  // Step 2: ask Stripe for that exact object again.
  let client: StripeApi;
  try {
    const verified = await stripeCheckDeps().client();
    if (verified.liveMode !== live) return { outcome: "refused", reason: "The Stripe mode changed; reload the page." };
    client = verified.client;
  } catch (err) {
    logger.warn({ err }, "[stripeCheck] Stripe could not be reached to end a record");
    return { outcome: "failed", reason: "Stripe could not be reached; try again." };
  }
  try {
    if (source.sourceType === "stripe_subscription") await client.subscriptions.retrieve(source.providerRef);
    else await client.paymentIntents.retrieve(source.providerRef);
    return { outcome: "refused", reason: `Stripe has this ${KIND_WORDS[source.sourceType]}, so the record is not ended. Use Repair from Stripe instead.` };
  } catch (err) {
    if (!isStripeResourceMissing(err)) {
      logger.warn({ err, objectId: source.providerRef }, "[stripeCheck] Stripe lookup failed while ending a record");
      return { outcome: "failed", reason: "Stripe could not be reached; try again." };
    }
  }

  // Step 3: one transaction, in the lock order.
  return db.transaction(async (tx): Promise<EndRecordResult> => {
    if (await readStripeLiveModeStrict() !== live) return { outcome: "refused", reason: "The Stripe mode changed; reload the page." };
    await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, source.userId)).for("update");
    await tx.select({ id: membershipEntitlementsTable.id }).from(membershipEntitlementsTable)
      .where(eq(membershipEntitlementsTable.id, source.id)).for("update");
    await lockCheckObjects(tx, accountId, live, [source.providerRef]);
    const ended = await tx.update(membershipEntitlementsTable).set({
      adminEndedAt: sql`now()`,
      adminEndedByAdminId: actor.adminId,
      adminEndedByAdminLabel: actor.adminLabel,
      adminEndedReason: reason,
    }).where(and(eq(membershipEntitlementsTable.id, source.id), isNull(membershipEntitlementsTable.adminEndedAt)))
      .returning({ id: membershipEntitlementsTable.id });
    if (ended.length === 0) return { outcome: "already_ended" };
    await recordMemberAction(tx, {
      memberId: source.userId,
      actorId: actor.adminId,
      action: "member_membership_record_ended",
      detail: { recordKind: KIND_WORDS[source.sourceType], objectId: source.providerRef, reason },
    });
    await recomputeMembership(tx, source.userId);
    const now = new Date();
    await tx.update(stripeCheckItemsTable).set({ status: "resolved", resolvedAt: now, lastVerifiedAt: now }).where(and(
      itemsOf(accountId, live, true),
      eq(stripeCheckItemsTable.objectId, source.providerRef),
      inArray(stripeCheckItemsTable.kind, [...SUPERSEDED_BY_ENDING]),
    ));
    return { outcome: "ended" };
  });
}
