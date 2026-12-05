/**
 * @purpose The member audit trail (plan PLAN_ADMIN_USERS_SUPPORT.md, "History recording"): recordMemberAction writes one admin_actions row naming the member as its subject inside the change's own transaction, and throws if it cannot, so an admin change to a member never commits without its record; memberChanges builds an edit's before-and-after detail, never with a secret; scrubMemberActionsAtPurge, run by the account purge, clears the subject and every personal value of a departing member's rows, keeping who acted, what kind of action and when.
 * @subsystem accounts-auth
 *
 * The rule: a domain history that durably names the operation, the actor, the
 * time and the change (membership_history, credit_ledger with its actor,
 * handle_history) is reused and not repeated here; every other admin change
 * to a member writes one row here. One row per operator operation.
 */
import { adminActionsTable } from "@workspace/db";
import type { AdminAction } from "@workspace/api-zod";
import { eq, sql } from "drizzle-orm";
import type { DbTransaction as Tx } from "./auth";
import { recordAdminAction } from "./adminActions";

/** One changed field: its value before and after. */
export interface FieldChange {
  from: unknown;
  to: unknown;
}

/**
 * Detail of a member action. `changes` holds each changed field's before and
 * after values; anything else is context (a flag, a count), never a secret.
 */
export type MemberActionDetail = { changes?: Record<string, FieldChange> } & Record<string, unknown>;

/** Fields whose values are never written to the trail, only that they changed. */
const SECRET_FIELDS = new Set(["passwordHash", "onboardingDraft"]);

/**
 * The fields of `next` whose values differ from `before`, each with its
 * before and after values. A secret field is recorded as changed, with no
 * values. Dates compare by instant; null and undefined are equal.
 */
export function memberChanges(before: Record<string, unknown>, next: Record<string, unknown>): Record<string, FieldChange> {
  const out: Record<string, FieldChange> = {};
  for (const [key, to] of Object.entries(next)) {
    const from = before[key];
    if (sameValue(from, to)) continue;
    out[key] = SECRET_FIELDS.has(key) ? { from: null, to: null } : { from: plain(from), to: plain(to) };
  }
  return out;
}

function plain(v: unknown): unknown {
  return v instanceof Date ? v.toISOString() : v ?? null;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(plain(a)) === JSON.stringify(plain(b));
}

/**
 * Records one admin action on a member, through the trail's one writer
 * (lib/adminActions.ts), in the caller's transaction: it throws on failure,
 * which fails the change. Requiring the transaction keeps a member's record
 * off the after-commit, log-and-swallow path.
 */
export async function recordMemberAction(
  tx: Tx,
  input: { memberId: string; actorId: string | null | undefined; action: AdminAction; detail?: MemberActionDetail },
): Promise<void> {
  await recordAdminAction({ memberId: input.memberId }, input.actorId, input.action, input.detail ?? {}, tx);
}

/**
 * At the account purge, in its transaction (lib/accountDeletion.ts): every
 * row about the member loses the member and its personal values. What stays
 * is who acted, the kind of action, when, the names of the fields an edit
 * changed, and the report a decision about their content belongs to (the
 * report keeps its own record of the decision; increment 4 names the member on
 * those entries). Idempotent: a re-run finds no row naming the member.
 */
export async function scrubMemberActionsAtPurge(tx: Tx, memberId: string): Promise<number> {
  const rows = await tx
    .update(adminActionsTable)
    .set({
      subjectMemberId: null,
      detail: sql`jsonb_build_object(
        'fields', COALESCE((SELECT jsonb_agg(k ORDER BY k) FROM jsonb_object_keys(
          CASE WHEN jsonb_typeof(${adminActionsTable.detail}->'changes') = 'object' THEN ${adminActionsTable.detail}->'changes' ELSE '{}'::jsonb END
        ) AS k), '[]'::jsonb),
        'memberPurged', true
      ) || CASE WHEN ${adminActionsTable.detail} ? 'reportId' THEN jsonb_build_object('reportId', ${adminActionsTable.detail}->'reportId') ELSE '{}'::jsonb END`,
    })
    .where(eq(adminActionsTable.subjectMemberId, memberId))
    .returning({ id: adminActionsTable.id });
  return rows.length;
}
