/**
 * An account's credits in words (Issue #1461, plan docs/plans/PLAN_MEMBER_CREDIT_HISTORY.md):
 * the one list of words for every kind of credit-ledger row, read by the admin
 * Users page and the member's own Credits card, and the shape of the member's
 * statement. The kinds mirror `CREDIT_LEDGER_KINDS` in `@workspace/db`; the
 * api-server asserts at compile time that the two lists are the same, and the
 * words below are a total map, so a kind added without words does not build.
 *
 * The words say only what the ledger records establish: a `reversal` carries a
 * refund and a dispute together, so it never names one cause, and a
 * `reversal_release` is not claimed to be a won dispute (scope C2).
 */
import { z } from "zod";

/**
 * The currency's name, in one place for the server's words and the site's (Phase 17 plan 2, increment 1;
 * PLAN_PHASE17_HYPIUM_PRICES.md, A1): "Hypium" as a mass noun, "Hy" after a number ("10 Hy", "1 Hy"),
 * never "Hypiums" or "a Hypium"; the pack is a "Hypium pack". Internal names keep "credit". The site's
 * `lib/creditWord.ts` re-exports these.
 */
export const HYPIUM = "Hypium";
export const HY = "Hy";
export const HYPIUM_PACK = "Hypium pack";
/** An amount of the currency, as a person reads it: "10 Hy", "1 Hy", "-3 Hy". */
export function hy(n: number): string {
  return `${n} ${HY}`;
}

export const CREDIT_KINDS = [
  "free_grant", "admin_grant", "admin_debit", "picture_spend", "picture_return",
  "pack_grant", "reversal", "reversal_release", "deficit_repay", "deficit_settle", "deficit_repay_return", "deficit_settle_return",
  "membership_grant", "picture_removed_return",
] as const;
export type CreditKind = (typeof CREDIT_KINDS)[number];

/** Every ledger kind in plain words. The admin view shows these for its raw entries. */
export const CREDIT_KIND_WORDS: Record<CreditKind, string> = {
  free_grant: `Free ${HYPIUM} for verifying your account`,
  pack_grant: HYPIUM_PACK,
  membership_grant: `Legendary ${HYPIUM}`,
  admin_grant: "Added by Overhype support",
  admin_debit: "Removed by Overhype support",
  picture_spend: "Overhype",
  picture_return: `${HYPIUM} returned for an Overhype`,
  picture_removed_return: `${HYPIUM} returned: Overhype removed`,
  reversal: "Taken back after a refund or payment dispute",
  reversal_release: "Restored after a payment dispute",
  deficit_repay: "Moved to cover a balance below zero",
  deficit_settle: "Balance below zero covered",
  deficit_repay_return: "Cover for a balance below zero given back",
  deficit_settle_return: "Cover for a balance below zero undone",
};

export function creditKindWords(kind: string): string {
  return (CREDIT_KIND_WORDS as Record<string, string>)[kind] ?? kind;
}

/**
 * The kinds a member's statement never shows as such: bookkeeping that never
 * moves the balance (David, 2026-12-02, Q2). Each repayment is a pair that nets
 * to zero; when the Stripe mode hides one half of a pair (launch Phase 10,
 * increment 2: a free credit that covered a test-mode debt, seen in live), the
 * visible half does move the balance shown, and is a line in its own words
 * (`CREDIT_COVER_LINE_KINDS`).
 */
export const CREDIT_BOOKKEEPING_KINDS = ["deficit_repay", "deficit_settle", "deficit_repay_return", "deficit_settle_return"] as const;

/** An Overhype's two ledger kinds (stored as `picture_*`), which a member's statement shows as one line. */
export const CREDIT_PICTURE_KINDS = ["picture_spend", "picture_return"] as const;

/** A member's Overhype, as one statement line: its spend and any return together (David, 2026-12-02, Q3); "Overhype", not "Picture" (#1491). */
export const MEMBER_PICTURE_STATES = ["in_progress", "delivered", "returned"] as const;
export type MemberPictureCreditState = (typeof MEMBER_PICTURE_STATES)[number];

export const MEMBER_PICTURE_WORDS: Record<MemberPictureCreditState, string> = {
  in_progress: "Overhype in progress",
  delivered: "Overhype",
  returned: `Overhype didn't render — ${HYPIUM} returned`,
};

/**
 * The line a repayment's visible half is shown as, when the other half is
 * hidden by the Stripe mode: the cover moved from a credit (`deficit_repay`),
 * or given back to it (`deficit_repay_return`). Never shown when both halves are.
 */
export const CREDIT_COVER_LINE_KINDS = ["deficit_repay", "deficit_repay_return"] as const;

/** The kinds a member's statement line can be: every kind but bookkeeping, with a picture's two as one, and a repayment's visible half. */
export const MEMBER_CREDIT_LINE_KINDS = [
  "free_grant", "pack_grant", "membership_grant", "admin_grant", "admin_debit", "reversal", "reversal_release", "picture",
  // A removed Overhype's returned credit: its own line, dated at removal, never grouped with the spend.
  "picture_removed_return",
  ...CREDIT_COVER_LINE_KINDS,
] as const;
export type MemberCreditLineKind = (typeof MEMBER_CREDIT_LINE_KINDS)[number];
// Every ledger kind but bookkeeping and the picture pair is a member line kind, as are the two cover lines: a kind added without being placed does not compile.
type ExpectedLineKind =
  | Exclude<CreditKind, (typeof CREDIT_BOOKKEEPING_KINDS)[number] | (typeof CREDIT_PICTURE_KINDS)[number]>
  | "picture"
  | (typeof CREDIT_COVER_LINE_KINDS)[number];
const lineKindsComplete: [ExpectedLineKind] extends [MemberCreditLineKind] ? ([MemberCreditLineKind] extends [ExpectedLineKind] ? true : never) : never = true;
void lineKindsComplete;

/** Only member-safe fields: never a ledger ref (a pack's is a payment id), a note, an actor or a lot. */
export const memberCreditLineSchema = z.object({
  id: z.number().int(),
  kind: z.enum(MEMBER_CREDIT_LINE_KINDS),
  credits: z.number().int(),
  balanceAfter: z.number().int(),
  createdAt: z.string(),
  // `slug` is the member's own Overhype page (`/o/:slug`), present only when they could open it; never the fact (#1491, Q8: 1).
  picture: z.object({ state: z.enum(MEMBER_PICTURE_STATES), slug: z.string().nullable() }).nullable(),
}).strict();
export type MemberCreditLine = z.infer<typeof memberCreditLineSchema>;

export const memberCreditStatementSchema = z.object({
  balance: z.number().int(),
  lines: z.array(memberCreditLineSchema),
  hasOlder: z.boolean(),
  // With a filter, how many lines in the whole history match it; null with none (plan PLAN_SEARCH_AND_FILTER.md §3).
  matches: z.number().int().nullable(),
}).strict();
export type MemberCreditStatement = z.infer<typeof memberCreditStatementSchema>;

/** The words for one statement line. */
export function memberCreditLineWords(line: Pick<MemberCreditLine, "kind" | "picture">): string {
  if (line.kind === "picture") return MEMBER_PICTURE_WORDS[line.picture?.state ?? "in_progress"];
  return CREDIT_KIND_WORDS[line.kind];
}

/** How many lines the card shows first, and how many more each "Show more" asks for (David, 2026-12-02, Q1). */
export const MEMBER_CREDIT_PAGE = 10;
