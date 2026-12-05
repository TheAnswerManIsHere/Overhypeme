/**
 * @purpose The one statement of "a billing dispute is still open for this member": on any of their membership sources, or on a credit pack they bought. The account purge waits on it (lib/accountDeletion.ts), and Admin → Users raises it as the member's Open dispute flag (lib/adminMemberView.ts), so the two can never disagree about the same member.
 * @subsystem payments
 *
 * A pack has no entitlement source; its purchase row carries its last
 * reconciled dispute state (launch Phase 7, increment 4; plan §1).
 */
import { sql, type SQL } from "drizzle-orm";

/** True while a dispute is open for `userId`: a member id, or a column such as the outer row's `"users"."id"`. */
export function openDisputeSql(userId: string | SQL): SQL {
  return sql`(EXISTS (
    SELECT 1 FROM entitlement_source_disputes d
    JOIN membership_entitlements e ON e.id = d.source_id
    WHERE e.user_id = ${userId} AND NOT d.is_terminal
  ) OR EXISTS (
    SELECT 1 FROM credit_purchases p WHERE p.user_id = ${userId} AND p.dispute_open
  ))`;
}
