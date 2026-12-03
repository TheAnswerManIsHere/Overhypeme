/**
 * @purpose A member's own credit statement (Issue #1461, plan PLAN_MEMBER_CREDIT_HISTORY.md): their balance and their newest changes as plain lines, each with the balance after it, derived from the ledger and never stored. One statement reads the balance and the lines, so what the card shows is always one reading of the ledger (scope C3).
 * @subsystem membership
 *
 * The rules (plan, Proposed Design):
 *   - a line is the rows one change wrote, `(kind, ref)`, except that a picture's spend and return (ref
 *     `picture:<attempt id>`) are one line, dated at the request (David, Q3: 1);
 *   - the four deficit kinds are not lines (David, Q2: 1). Each repayment is written as a pair that nets to
 *     zero, so the running sum of the lines still ends at the ledger's sum;
 *   - "balance after" is the running sum of the lines as shown, in order, over the whole history (David, Q6: 1);
 *   - the newest `limit` lines are cut only after all of that; there is no ceiling on `limit` (scope C5);
 *   - an Overhype's line carries its page's slug only when its owner could open that page (#1491, Q8: 1):
 *     the member's own Overhype for that exact attempt (`UQ_uai_attempt`: one at most), by the shared
 *     `overhypeOpenableByOwner`. A link never changes a line's state, amount or order; `delivered`
 *     stays the attempt's own record, deleted copies included.
 */
import { sql } from "drizzle-orm";
import { factPublicRaw } from "../reports/restrictions";
import { db, type CreditLedgerKind } from "@workspace/db";
import {
  CREDIT_BOOKKEEPING_KINDS,
  CREDIT_PICTURE_KINDS,
  type CreditKind,
  type MemberCreditLine,
  type MemberCreditLineKind,
  type MemberCreditStatement,
  type MemberPictureCreditState,
} from "@workspace/api-zod";
import type { Executor } from "../visualConceptOwner";
import { overhypeOpenableByOwner } from "../memeVisibility";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../memberPictures/settlement";

// The words list in api-zod and the ledger's kinds are one list: a kind added
// to either without the other does not compile.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type CreditKindsMatch = Same<CreditKind, CreditLedgerKind> extends true ? true : never;
const kindsMatch: CreditKindsMatch = true;

interface RawLine {
  id: number;
  kind: string;
  credits: number;
  balance_after: number;
  created_at: string;
  returned: boolean;
  delivered: boolean;
  slug: string | null;
}

export async function memberCreditStatement(userId: string, limit: number, executor: Executor = db): Promise<MemberCreditStatement> {
  const list = (kinds: readonly string[]) => sql.join(kinds.map((k) => sql`${k}`), sql`, `);
  const bookkeeping = list(CREDIT_BOOKKEEPING_KINDS);
  const picture = list(CREDIT_PICTURE_KINDS);
  const [, pictureReturn] = CREDIT_PICTURE_KINDS;
  const result = await executor.execute(sql`
    WITH grouped AS (
      SELECT
        CASE WHEN c.kind IN (${picture}) THEN 'picture' ELSE c.kind END AS kind,
        c.ref,
        min(c.id) AS id,
        sum(c.credits)::int AS credits,
        min(c.created_at) AS created_at,
        bool_or(c.kind = ${pictureReturn}) AS returned
      FROM credit_ledger c
      WHERE c.user_id = ${userId} AND c.kind NOT IN (${bookkeeping})
      GROUP BY 1, c.ref
    ),
    ordered AS (
      SELECT g.*, (sum(g.credits) OVER (ORDER BY g.id ROWS UNBOUNDED PRECEDING))::int AS balance_after
      FROM grouped g
    ),
    newest AS (
      SELECT * FROM ordered ORDER BY id DESC LIMIT ${limit + 1}
    )
    SELECT
      (SELECT COALESCE(sum(credits), 0)::int FROM credit_ledger WHERE user_id = ${userId}) AS balance,
      COALESCE((
        SELECT json_agg(json_build_object(
          'id', n.id, 'kind', n.kind, 'credits', n.credits, 'balance_after', n.balance_after,
          'created_at', n.created_at, 'returned', n.returned,
          -- Delivered is the attempt's own record, as settlement.ts's isDelivered reads it: never the member's copy alone.
          'delivered', (a.generated_image_object_path IS NOT NULL OR EXISTS (SELECT 1 FROM user_ai_images u WHERE u.attempt_id = a.id)),
          -- Only a page its owner could open (the shared rule beside itemAccess): never a link to "not found".
          'slug', CASE WHEN ${overhypeOpenableByOwner(factPublicRaw("f"))} THEN user_ai_images.permalink_slug END
        ) ORDER BY n.id DESC)
        FROM newest n
        LEFT JOIN image_prompt_attempts a
          ON n.kind = 'picture' AND a.id = NULLIF(substring(n.ref FROM '^picture:([0-9]+)$'), '')::bigint AND a.user_id = ${userId}
        LEFT JOIN user_ai_images
          ON user_ai_images.attempt_id = a.id AND user_ai_images.user_id = ${userId} AND user_ai_images.image_type = ${MEMBER_PICTURE_IMAGE_TYPE}
        LEFT JOIN facts f ON f.id = user_ai_images.fact_id
      ), '[]'::json) AS lines
  `);
  const row = result.rows[0] as { balance: number; lines: RawLine[] };
  // One line past the page says whether older lines remain.
  return { balance: row.balance, lines: row.lines.slice(0, limit).map(toLine), hasOlder: row.lines.length > limit };
}

function pictureState(r: RawLine): MemberPictureCreditState {
  return r.returned ? "returned" : r.delivered ? "delivered" : "in_progress";
}

function toLine(r: RawLine): MemberCreditLine {
  return {
    id: r.id,
    kind: r.kind as MemberCreditLineKind,
    credits: r.credits,
    balanceAfter: r.balance_after,
    createdAt: new Date(r.created_at).toISOString(),
    picture: r.kind === "picture" ? { state: pictureState(r), slug: r.slug } : null,
  };
}
