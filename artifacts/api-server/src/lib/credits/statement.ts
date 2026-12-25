/**
 * @purpose A member's own credit statement (Issue #1461, plan PLAN_MEMBER_CREDIT_HISTORY.md): their balance and their newest changes as plain lines, each with the balance after it, derived from the ledger and never stored. One statement reads the balance and the lines, so what the card shows is always one reading of the ledger (scope C3).
 * @subsystem membership
 *
 * The rules (plan, Proposed Design):
 *   - a line is the rows one change wrote, `(kind, ref)`, except that a picture's spend and return (ref
 *     `picture:<attempt id>`) are one line, dated at the request (David, Q3: 1);
 *   - the four deficit kinds are not lines (David, Q2: 1). Each repayment is written as a pair that nets to
 *     zero, so the running sum of the lines still ends at the ledger's sum;
 *   - only the rows the active Stripe mode shows are read (`./mode.ts`, launch Phase 10 increment 2). That can
 *     hide one half of a repayment pair — a free credit that covered a test-mode debt, seen in live — and then
 *     the visible half does move the balance shown: it is a line of its own, in its own words
 *     (`CREDIT_COVER_LINE_KINDS`), so every real change to the balance shown is explained and the lines still
 *     end at the balance. A pair with both halves visible nets to zero and stays hidden;
 *   - "balance after" is the running sum of the lines as shown, in order, over the whole history (David, Q6: 1);
 *   - the newest `limit` lines are cut only after all of that; there is no ceiling on `limit` (scope C5);
 *   - an AI Image's line carries its page's slug only when its owner could open that page (#1491, Q8: 1):
 *     the member's own AI Image for that exact attempt (`UQ_uai_attempt`: one at most), by the shared
 *     `aiImageOpenableByOwner`. A link never changes a line's state, amount or order; `delivered`
 *     stays the attempt's own record, deleted copies included;
 *   - with a filter (plan PLAN_SEARCH_AND_FILTER.md §3), lines are kept by the words the card shows for them
 *     (`memberCreditLineWords`, by the shared rule) only after all of the above, so a kept line shows the same
 *     balance after it as unfiltered and the account balance is unchanged; the `limit` then counts kept lines;
 *   - each line carries the facts recorded when it happened (Issue #1921, `./lineFacts.ts`): its purchase's plan
 *     or pack count, and why a take-back or give-back moved. They are read in one batch before the filter, so
 *     the search matches exactly the words shown;
 *   - an AI Image whose attempt is gone (permanent fact deletion refuses an unsettled one, so it settled) and
 *     whose Hy was not returned was generated: it reads as delivered, with no link (plan, C6).
 */
import { sql } from "drizzle-orm";
import { db, type CreditLedgerKind } from "@workspace/db";
import {
  CREDIT_BOOKKEEPING_KINDS,
  CREDIT_COVER_LINE_KINDS,
  CREDIT_PICTURE_KINDS,
  type CreditKind,
  type CreditLineFacts,
  type MemberCreditLine,
  type MemberCreditLineKind,
  type MemberCreditStatement,
  type MemberPictureCreditState,
  matchesAllWords,
  memberCreditLineWords,
  queryWords,
} from "@workspace/api-zod";
import type { Executor } from "../visualConceptOwner";
import { aiImageOpenableByOwner } from "../overhypeVisibility";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../memberPictures/settlement";
import { resolveCreditMode, visibleInMode } from "./mode";
import { creditLineFacts } from "./lineFacts";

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
  attempt_exists: boolean;
  slug: string | null;
}

export async function memberCreditStatement(
  userId: string, limit: number, executor: Executor = db, live?: boolean, q?: string,
): Promise<MemberCreditStatement> {
  // A filter reads every line, since a match can be anywhere in the history.
  const filtered = queryWords(q).length > 0;
  const mode = await resolveCreditMode(live, executor);
  const list = (kinds: readonly string[]) => sql.join(kinds.map((k) => sql`${k}`), sql`, `);
  const picture = list(CREDIT_PICTURE_KINDS);
  const [, pictureReturn] = CREDIT_PICTURE_KINDS;
  // A repayment pair is (repay, settle) or (repay_return, settle_return) under one ref; each pair is labelled
  // by its cover line, so a pair whose halves are both visible sums to zero and is dropped below.
  const [repay, settle, repayReturn, settleReturn] = CREDIT_BOOKKEEPING_KINDS;
  const [coverRepay, coverReturn] = CREDIT_COVER_LINE_KINDS;
  const visible = visibleInMode(mode, "c");
  const result = await executor.execute(sql`
    WITH grouped AS (
      SELECT
        CASE
          WHEN c.kind IN (${picture}) THEN 'picture'
          WHEN c.kind IN (${repay}, ${settle}) THEN ${coverRepay}
          WHEN c.kind IN (${repayReturn}, ${settleReturn}) THEN ${coverReturn}
          ELSE c.kind
        END AS kind,
        c.ref,
        min(c.id) AS id,
        sum(c.credits)::int AS credits,
        min(c.created_at) AS created_at,
        bool_or(c.kind = ${pictureReturn}) AS returned
      FROM credit_ledger c
      WHERE c.user_id = ${userId} AND ${visible}
      GROUP BY 1, c.ref
      HAVING NOT (bool_and(c.kind IN (${repay}, ${settle}, ${repayReturn}, ${settleReturn})) AND sum(c.credits) = 0)
    ),
    ordered AS (
      SELECT g.*, (sum(g.credits) OVER (ORDER BY g.id ROWS UNBOUNDED PRECEDING))::int AS balance_after
      FROM grouped g
    ),
    newest AS (
      SELECT * FROM ordered ORDER BY id DESC LIMIT ${filtered ? null : limit + 1}
    )
    SELECT
      (SELECT COALESCE(sum(c.credits), 0)::int FROM credit_ledger c WHERE c.user_id = ${userId} AND ${visible}) AS balance,
      COALESCE((
        SELECT json_agg(json_build_object(
          'id', n.id, 'kind', n.kind, 'credits', n.credits, 'balance_after', n.balance_after,
          'created_at', n.created_at, 'returned', n.returned,
          -- Delivered is the attempt's own record, as settlement.ts's isDelivered reads it: never the member's copy alone.
          'delivered', (a.generated_image_object_path IS NOT NULL OR EXISTS (SELECT 1 FROM user_ai_images u WHERE u.attempt_id = a.id)),
          'attempt_exists', a.id IS NOT NULL,
          -- Only a page its owner could open (the shared rule beside itemAccess): never a link to "not found".
          'slug', CASE WHEN ${aiImageOpenableByOwner()} THEN user_ai_images.permalink_slug END
        ) ORDER BY n.id DESC)
        FROM newest n
        LEFT JOIN image_prompt_attempts a
          ON n.kind = 'picture' AND a.id = NULLIF(substring(n.ref FROM '^picture:([0-9]+)$'), '')::bigint AND a.user_id = ${userId}
        LEFT JOIN user_ai_images
          ON user_ai_images.attempt_id = a.id AND user_ai_images.user_id = ${userId} AND user_ai_images.image_type = ${MEMBER_PICTURE_IMAGE_TYPE}
      ), '[]'::json) AS lines
  `);
  const row = result.rows[0] as { balance: number; lines: RawLine[] };
  const facts = await creditLineFacts(userId, row.lines.filter((r) => FACT_KINDS.has(r.kind)).map((r) => r.id), executor);
  const lines = row.lines.map((r) => toLine(r, facts.get(r.id) ?? null));
  const kept = filtered ? lines.filter((line) => matchesAllWords(q, [memberCreditLineWords(line)])) : lines;
  // One line past the page says whether older lines remain.
  return { balance: row.balance, lines: kept.slice(0, limit), hasOlder: kept.length > limit, matches: filtered ? kept.length : null };
}

/** The line kinds that concern a purchase, and so carry its facts. */
const FACT_KINDS = new Set<string>(["pack_grant", "membership_grant", "reversal", "reversal_release"]);

function pictureState(r: RawLine): MemberPictureCreditState {
  // An attempt that no longer exists settled before its fact was deleted; with no return, it was generated.
  return r.returned ? "returned" : r.delivered || !r.attempt_exists ? "delivered" : "in_progress";
}

function toLine(r: RawLine, facts: CreditLineFacts | null): MemberCreditLine {
  return {
    id: r.id,
    kind: r.kind as MemberCreditLineKind,
    credits: r.credits,
    balanceAfter: r.balance_after,
    createdAt: new Date(r.created_at).toISOString(),
    picture: r.kind === "picture" ? { state: pictureState(r), slug: r.slug } : null,
    facts,
  };
}
