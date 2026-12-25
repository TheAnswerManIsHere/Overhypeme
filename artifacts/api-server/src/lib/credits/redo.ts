/**
 * @purpose The redo (launch Phase 17, plan 2, increment 3, section C; PLAN_PHASE17_HYPIUM_PRICES.md; David's Q64: 2, Q66: 2, Q69: 2): once each membership month a Legendary member returns one of their AI Images and gets 1 Hy back. The one home of its eligibility rule, its membership month, and its grant, which the ledger's one writer rule admits here as a lot of its own.
 * @subsystem membership
 *
 * The allowance is the ledger: a redo is one `redo_grant` row whose ref names
 * the member's membership month, so `(kind, ref, lot)` makes a second redo in
 * the month, a double click or a concurrent request a no-op (migration 0236).
 * The returned AI Image stays as it is, links and all (Q69: 2): the grant is
 * the whole of the return, and the picture's own spend is never touched.
 *
 * The month follows the start of the member's uninterrupted Legendary
 * membership (`users.legendary_since`, written by the single tier writer), so
 * a change of source that keeps them Legendary neither moves it nor restores
 * a used redo; a lapse and a rejoin start anew. Months turn on that day of
 * each month in UTC, on the last day of a shorter month.
 */
import { and, eq, inArray } from "drizzle-orm";
import { liveContent } from "../contentVisibility";
import { creditLedgerTable, db, membershipEntitlementsTable, usersTable, userAiImagesTable } from "@workspace/db";
import { creditBalance } from "./ledger";
import { readCreditMode } from "./mode";
import { settleDeficits } from "./reversals";
import { lockAccountForSpend } from "./pictures";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../memberPictures/settlement";
import { deriveEffectiveMembership, effectiveTierForRow } from "../membershipState";
import { loadSourceSnapshots, recomputeMembership } from "../membershipSources";
import type { Executor } from "../visualConceptOwner";

/** What one redo gives back. */
export const REDO_CREDITS = 1;
/** The longest request id a member's client may send (the column's width). */
export const REDO_REQUEST_ID_MAX = 64;

/** A member's current membership month: when it began and when the next one does. */
export interface MembershipMonth {
  /** Months since the membership began; 0 for the first. */
  index: number;
  start: Date;
  next: Date;
}

/**
 * The day `monthsAfter` months on from `since`, on `since`'s day of the month
 * in UTC (the last day of a shorter month), at midnight UTC. The membership's
 * first month begins at `since` itself.
 */
function monthBoundary(since: Date, monthsAfter: number): Date {
  const y = since.getUTCFullYear();
  const m = since.getUTCMonth() + monthsAfter;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(since.getUTCDate(), lastDay)));
}

/** The membership month `now` falls in, for a membership that began at `since`. */
export function membershipMonthAt(since: Date, now: Date): MembershipMonth {
  // A first estimate from the calendar, then stepped so `start <= now < next`.
  let index = Math.max(0, (now.getUTCFullYear() - since.getUTCFullYear()) * 12 + now.getUTCMonth() - since.getUTCMonth());
  while (index > 0 && monthBoundary(since, index).getTime() > now.getTime()) index--;
  while (monthBoundary(since, index + 1).getTime() <= now.getTime()) index++;
  return { index, start: index === 0 ? since : monthBoundary(since, index), next: monthBoundary(since, index + 1) };
}

/** The ledger ref of a membership month's redo: one per membership, per month. */
export const redoRef = (userId: string, since: Date, index: number): string => `redo:${userId}:${since.toISOString()}:${index}`;

/** Why a member cannot return a picture now. */
export type RedoRefusal =
  | "not_legendary"
  | "suspended"
  | "used"
  | "not_found"
  | "before_month"
  | "request_reused";

/** The member's redo this month, as every surface reports it. */
export interface RedoAllowance {
  /** Legendary now, by the membership rules. */
  legendary: boolean;
  /** This month's redo is still to use. */
  available: boolean;
  /** When the current membership month began; null when not Legendary. */
  monthStart: Date | null;
  /** When the next redo arrives (the next membership month); null when not Legendary. */
  nextAt: Date | null;
}

/** A picture's redo, for its own page and menus. */
export interface RedoEligibility extends RedoAllowance {
  /** The member may return this picture now. */
  eligible: boolean;
  /** Why not, when not eligible. */
  reason: RedoRefusal | null;
}

interface MemberState { tier: string; validUntil: Date | null; legendarySince: Date | null; suspended: boolean }

async function readMember(userId: string, executor: Executor): Promise<MemberState | null> {
  const [u] = await executor.select({
    tier: usersTable.membershipTier,
    validUntil: usersTable.membershipValidUntil,
    legendarySince: usersTable.legendarySince,
    suspendedAt: usersTable.suspendedAt,
  }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return u ? { tier: u.tier, validUntil: u.validUntil, legendarySince: u.legendarySince, suspended: u.suspendedAt !== null } : null;
}

async function usedThisMonth(userId: string, since: Date, month: MembershipMonth, executor: Executor): Promise<boolean> {
  const rows = await executor.select({ id: creditLedgerTable.id }).from(creditLedgerTable)
    .where(and(eq(creditLedgerTable.kind, "redo_grant"), eq(creditLedgerTable.ref, redoRef(userId, since, month.index)))).limit(1);
  return rows.length > 0;
}

/**
 * The member's allowance as of `now`. A Legendary member whose start is not
 * recorded yet (a row the earlier release wrote) reads as starting now, which
 * is what the first return records.
 */
async function allowanceOf(userId: string, member: MemberState, now: Date, executor: Executor): Promise<{ allowance: RedoAllowance; since: Date | null; month: MembershipMonth | null }> {
  const legendary = effectiveTierForRow({ membershipTier: member.tier, membershipValidUntil: member.validUntil }, now) === "legendary";
  if (!legendary) return { allowance: { legendary, available: false, monthStart: null, nextAt: null }, since: null, month: null };
  const since = member.legendarySince ?? now;
  const month = membershipMonthAt(since, now);
  const used = member.legendarySince ? await usedThisMonth(userId, since, month, executor) : false;
  return { allowance: { legendary, available: !used && !member.suspended, monthStart: month.start, nextAt: month.next }, since, month };
}

/** The member's redo this month: Profile's membership section reads it. */
export async function redoAllowance(userId: string, executor: Executor = db, now = new Date()): Promise<RedoAllowance> {
  const member = await readMember(userId, executor);
  if (!member) return { legendary: false, available: false, monthStart: null, nextAt: null };
  return (await allowanceOf(userId, member, now, executor)).allowance;
}

interface PictureRow { id: number; userId: string; createdAt: Date }

async function readPicture(imageId: number, executor: Executor): Promise<PictureRow | null> {
  const [p] = await executor.select({ id: userAiImagesTable.id, userId: userAiImagesTable.userId, createdAt: userAiImagesTable.createdAt })
    .from(userAiImagesTable)
    .where(and(eq(userAiImagesTable.id, imageId), eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE), liveContent(userAiImagesTable)))
    .limit(1);
  return p ?? null;
}

/** The one statement of the rule, over what has been read. Order is the order of the reasons a member reads. */
function decide(picture: PictureRow | null, userId: string, allowance: RedoAllowance, member: MemberState): RedoRefusal | null {
  if (!picture || picture.userId !== userId) return "not_found";
  if (member.suspended) return "suspended";
  if (!allowance.legendary) return "not_legendary";
  if (!allowance.available) return "used";
  if (allowance.monthStart && picture.createdAt.getTime() < allowance.monthStart.getTime()) return "before_month";
  return null;
}

/**
 * Whether `userId` may return this AI Image now, and the allowance beside it.
 * The picture must be theirs, delivered and not deleted, and delivered within
 * their current membership month; they must be Legendary, not suspended, and
 * not have used this month's redo. Any balance qualifies, a negative one too.
 */
export async function redoEligibility(userId: string, imageId: number, executor: Executor = db, now = new Date()): Promise<RedoEligibility> {
  const [member, picture] = await Promise.all([readMember(userId, executor), readPicture(imageId, executor)]);
  if (!member) return { legendary: false, available: false, monthStart: null, nextAt: null, eligible: false, reason: "not_found" };
  const { allowance } = await allowanceOf(userId, member, now, executor);
  const reason = decide(picture, userId, allowance, member);
  return { ...allowance, eligible: reason === null, reason };
}

export class RedoRefusedError extends Error {
  constructor(readonly reason: RedoRefusal, readonly nextAt: Date | null) {
    super(`redo refused: ${reason}`);
    this.name = "RedoRefusedError";
  }
}

/**
 * The lot's funding and Stripe mode, fixed at the grant (C4): paid, in its
 * mode, when a bought membership source qualifies the member now; unpaid and
 * neutral when only a complimentary one does. Read inside the grant's
 * transaction, from the same derivation the tier writer uses.
 */
async function lotFundingNow(userId: string, tx: Executor, now: Date): Promise<{ paid: boolean; livemode: boolean | null }> {
  const sources = await loadSourceSnapshots(tx as never, userId);
  const { qualifyingSourceIds } = deriveEffectiveMembership(sources, now);
  if (qualifyingSourceIds.length === 0) return { paid: false, livemode: null };
  const rows = await tx.select({ sourceType: membershipEntitlementsTable.sourceType, livemode: membershipEntitlementsTable.livemode })
    .from(membershipEntitlementsTable).where(inArray(membershipEntitlementsTable.id, qualifyingSourceIds));
  const bought = rows.find((r) => r.sourceType !== "admin_grant" && r.livemode !== null);
  return bought ? { paid: true, livemode: bought.livemode } : { paid: false, livemode: null };
}

export interface RedoResult {
  /** True when this call granted the Hy; false when it answers a retry of a return already made. */
  applied: boolean;
  /** The member's balance after it, in the active mode. */
  balance: number;
  /** When the next redo arrives. */
  nextAt: Date | null;
}

/**
 * Return `imageId` for 1 Hy. Under the account lock, so a concurrent spend,
 * grant or redo is serialised with it. A request id this member already used
 * for this picture answers with the original success, whenever it is retried,
 * the picture's purge included: the caller passes `imageId: null` when the
 * address no longer names a picture of the member's own, and a known request
 * id is answered before any picture is needed (C3; Codex, PR #1951 round 2).
 * For another picture of their own it is refused. Everything else is decided here, on the
 * server, from stored records (`decide`). The grant settles any deficit at
 * once, as every grant writer does.
 */
/**
 * A Legendary member with no recorded start (a row the earlier release wrote): the single tier writer
 * records it, in its own transaction, so a refusal that follows does not roll it back (C2). Every
 * allowance counted by the membership month (the redo, "Max it") calls this before it counts.
 */
export async function ensureLegendaryStart(userId: string, now = new Date()): Promise<void> {
  const member = await readMember(userId, db);
  if (member && !member.legendarySince && effectiveTierForRow({ membershipTier: member.tier, membershipValidUntil: member.validUntil }, now) === "legendary") {
    await db.transaction((tx) => recomputeMembership(tx, userId, { asOf: now }));
  }
}

export async function returnForRedo(input: { userId: string; imageId: number | null; requestId: string }, now = new Date()): Promise<RedoResult> {
  await ensureLegendaryStart(input.userId, now);
  return db.transaction(async (tx) => {
    await lockAccountForSpend(input.userId, tx);
    const live = await readCreditMode(tx);

    const member = await readMember(input.userId, tx);
    if (!member) throw new RedoRefusedError("not_found", null);
    const { allowance, since, month } = await allowanceOf(input.userId, member, now, tx);

    const [earlier] = await tx.select({ imageId: creditLedgerTable.redoImageId }).from(creditLedgerTable)
      .where(and(eq(creditLedgerTable.userId, input.userId), eq(creditLedgerTable.redoRequestId, input.requestId))).limit(1);
    if (earlier) {
      if (input.imageId !== null && earlier.imageId !== input.imageId) throw new RedoRefusedError("request_reused", null);
      return { applied: false, balance: await creditBalance(input.userId, tx, live), nextAt: allowance.nextAt };
    }

    const picture = input.imageId === null ? null : await readPicture(input.imageId, tx);
    const reason = decide(picture, input.userId, allowance, member);
    if (reason || !picture || !since || !month) throw new RedoRefusedError(reason ?? "not_legendary", allowance.nextAt);

    const funding = await lotFundingNow(input.userId, tx, now);
    const written = await tx.insert(creditLedgerTable).values({
      userId: input.userId,
      kind: "redo_grant",
      credits: REDO_CREDITS,
      ref: redoRef(input.userId, since, month.index),
      redoImageId: picture.id,
      redoRequestId: input.requestId,
      lotPaid: funding.paid,
      lotLivemode: funding.livemode,
    }).onConflictDoNothing().returning({ id: creditLedgerTable.id });
    // Under the account lock the month's row cannot appear between the check and here; this is the backstop.
    if (written.length === 0) throw new RedoRefusedError("used", allowance.nextAt);
    await settleDeficits(input.userId, tx, live);
    return { applied: true, balance: await creditBalance(input.userId, tx, live), nextAt: allowance.nextAt };
  });
}
