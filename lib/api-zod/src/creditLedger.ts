/**
 * An account's credits in words (Issue #1461, plan docs/plans/PLAN_MEMBER_CREDIT_HISTORY.md):
 * the one list of words for every kind of credit-ledger row, read by the admin
 * Users page and the member's own Credits card, and the shape of the member's
 * statement. The kinds mirror `CREDIT_LEDGER_KINDS` in `@workspace/db`; the
 * api-server asserts at compile time that the two lists are the same, and the
 * words below are a total map, so a kind added without words does not build.
 *
 * A line's words come from one function, `creditLineWords` (Issue #1921, plan
 * PLAN_CREDIT_HISTORY_WORDS.md): its kind and the facts recorded when it
 * happened — which plan or how many packs a purchase was, and why Hypium was
 * taken back or given back. Every surface shows those words, and the history's
 * search filters with them. The words say only what the records establish:
 * with no cause on record a take-back says "refunded or disputed", and a
 * give-back never claims a closed dispute (Q6, Q7, Q9, Q10).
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
  "membership_grant", "picture_removed_return", "redo_grant",
] as const;
export type CreditKind = (typeof CREDIT_KINDS)[number];

/**
 * What was bought (Issue #1921; David, 2026-12-15: "if a new item is added to the price sheet, we can't merge it
 * until we make sure we have an appropriate message"). The purchase kinds mirror `CREDIT_PURCHASE_KINDS` and the
 * plans the membership periods of `CREDIT_MEMBERSHIP_PERIODS` in `@workspace/db`; the api-server asserts at
 * compile time that the lists are the same, and the words below are total maps over them, so a kind or a plan
 * added without words does not build.
 */
export const CREDIT_LINE_PURCHASES = ["pack", "membership"] as const;
export type CreditLinePurchase = (typeof CREDIT_LINE_PURCHASES)[number];
export const CREDIT_LINE_PLANS = ["monthly", "annual"] as const;
export type CreditLinePlan = (typeof CREDIT_LINE_PLANS)[number];
/** Why a take-back or give-back moved; mirrors `CREDIT_MOVEMENT_CAUSES` in `@workspace/db`. */
export const CREDIT_LINE_CAUSES = ["refund", "dispute", "both", "refund_failed", "dispute_closed", "unknown"] as const;
export type CreditLineCause = (typeof CREDIT_LINE_CAUSES)[number];

/** Each plan by name, and the words of the Hypium its payment brings (Q5). */
export const CREDIT_PLAN_WORDS: Record<CreditLinePlan, { name: string; grant: string }> = {
  monthly: { name: "Legendary Monthly", grant: `Legendary Monthly ${HYPIUM} from this month's membership payment` },
  annual: { name: "Legendary Annual", grant: `Legendary Annual ${HYPIUM} from this year's membership payment` },
};

/**
 * The facts a line names, member-safe: which purchase it concerns, its plan or pack count, and the cause of a
 * take-back or give-back. Null fields are facts not on record: a membership whose plan is unknown or mixed, a
 * movement whose cause was not captured.
 */
export const creditLineFactsSchema = z.object({
  purchase: z.enum(CREDIT_LINE_PURCHASES).nullable(),
  plan: z.enum(CREDIT_LINE_PLANS).nullable(),
  packs: z.number().int().positive().nullable(),
  cause: z.enum(CREDIT_LINE_CAUSES).nullable(),
}).strict();
export type CreditLineFacts = z.infer<typeof creditLineFactsSchema>;
export const NO_CREDIT_LINE_FACTS: CreditLineFacts = { purchase: null, plan: null, packs: null, cause: null };

const packsWords = (n: number) => (n === 1 ? `1 ${HYPIUM_PACK}` : `${n} ${HYPIUM_PACK}s`);

/** What each kind of purchase is called in a line, and the words of its own grant. A total map: a new kind does not build without them. */
export const CREDIT_PURCHASE_WORDS: Record<CreditLinePurchase, { grant: (f: CreditLineFacts) => string; payment: (f: CreditLineFacts) => string }> = {
  // Before multi-pack checkout every pack purchase is one pack (credits/pack.ts admits quantity one), so an unfilled count reads as one.
  pack: {
    grant: (f) => `You bought ${packsWords(f.packs ?? 1)}`,
    payment: (f) => `your payment for your ${(f.packs ?? 1) === 1 ? HYPIUM_PACK : `${HYPIUM_PACK}s`}`,
  },
  // A plan not on record (not yet filled, or a payment covering several): Q9's words, possibly for good.
  membership: {
    grant: (f) => (f.plan ? CREDIT_PLAN_WORDS[f.plan].grant : `Legendary ${HYPIUM} from a membership payment`),
    payment: (f) => (f.plan ? `your payment for ${CREDIT_PLAN_WORDS[f.plan].name}` : "your Legendary payment"),
  },
};

const paymentOf = (f: CreditLineFacts) => (f.purchase ? CREDIT_PURCHASE_WORDS[f.purchase].payment(f) : "your payment");

/** A take-back's words by its cause (Q6 per take-back, Q10): one cause named only when one moved it. */
const TAKE_BACK_WORDS: Record<CreditLineCause, (payment: string) => string> = {
  refund: (p) => `Taken back because ${p} was refunded`,
  dispute: (p) => `Taken back because ${p} was disputed`,
  both: (p) => `Taken back because ${p} was refunded or disputed`,
  unknown: (p) => `Taken back because ${p} was refunded or disputed`,
  // Never a take-back's cause; worded as the records-cannot-attribute case.
  refund_failed: (p) => `Taken back because ${p} was refunded or disputed`,
  dispute_closed: (p) => `Taken back because ${p} was refunded or disputed`,
};

/** A give-back's words by its cause (Q7): the dispute words only with a closed dispute on record. */
const GIVE_BACK_WORDS: Record<CreditLineCause, (payment: string) => string> = {
  dispute_closed: (p) => `Given back after the dispute on ${p} was closed`,
  refund_failed: (p) => `Given back because the refund for ${p} didn't go through`,
  refund: (p) => `We returned ${HYPIUM} previously taken back for ${p}`,
  dispute: (p) => `We returned ${HYPIUM} previously taken back for ${p}`,
  both: (p) => `We returned ${HYPIUM} previously taken back for ${p}`,
  unknown: (p) => `We returned ${HYPIUM} previously taken back for ${p}`,
};

/** A member's AI Image, as one statement line: its spend and any return together (David, 2026-12-02, Q3); "AI Image", not "Picture" (#1491). */
export const MEMBER_PICTURE_STATES = ["in_progress", "delivered", "returned"] as const;
export type MemberPictureCreditState = (typeof MEMBER_PICTURE_STATES)[number];

export const MEMBER_PICTURE_WORDS: Record<MemberPictureCreditState, string> = {
  in_progress: "You started an AI Image; it's still being made",
  delivered: "You generated an AI Image",
  returned: `Your AI Image couldn't be made, so we returned the ${hy(1)} it cost`,
};

/** Every kind's words, given the line's facts (Q5). A total map: a ledger kind added without words does not build. */
const KIND_WORDS: Record<CreditKind, (f: CreditLineFacts) => string> = {
  free_grant: () => `Free ${HYPIUM} for verifying your account`,
  pack_grant: (f) => CREDIT_PURCHASE_WORDS.pack.grant(f),
  membership_grant: (f) => CREDIT_PURCHASE_WORDS.membership.grant(f),
  admin_grant: () => `Overhype.me support added ${HYPIUM} to your account`,
  admin_debit: () => `Overhype.me support removed ${HYPIUM} from your account`,
  // Only the admin view shows a spend alone (the member's line groups it with any return), and a spend alone
  // does not say whether the AI Image was made: never called a generation there.
  picture_spend: () => `You spent ${hy(1)} on an AI Image`,
  picture_return: () => MEMBER_PICTURE_WORDS.returned,
  picture_removed_return: () => `We removed your AI Image and returned the ${hy(1)} it cost`,
  // Phase 17 plan 2, C7: a Legendary member's monthly redo.
  redo_grant: () => `Redo — ${hy(1)} back for a returned AI Image`,
  reversal: (f) => TAKE_BACK_WORDS[f.cause ?? "unknown"](paymentOf(f)),
  reversal_release: (f) => GIVE_BACK_WORDS[f.cause ?? "unknown"](paymentOf(f)),
  // The two cover lines a member can see, and (admin only) the bookkeeping halves, each naming its direction.
  deficit_repay: () => "Used to pay off a balance that had gone below zero",
  deficit_repay_return: () => "Given back: no longer needed to pay off a balance below zero",
  deficit_settle: () => "Received to pay off this purchase's balance below zero",
  deficit_settle_return: () => "Handed back: this purchase's balance below zero no longer needed paying off",
};

/**
 * The one function every surface's words come from (Issue #1921): a ledger kind, or a statement line's kind
 * (`picture` with its state), and the facts recorded for it. An unknown kind reads as itself.
 */
export function creditLineWords(kind: string, facts: CreditLineFacts | null = null, picture: MemberPictureCreditState | null = null): string {
  if (kind === "picture") return MEMBER_PICTURE_WORDS[picture ?? "in_progress"];
  const words = (KIND_WORDS as Record<string, ((f: CreditLineFacts) => string) | undefined>)[kind];
  return words ? words(facts ?? NO_CREDIT_LINE_FACTS) : kind;
}

/** Every ledger kind's words with no facts on record, for a reader that has only the kind. */
export const CREDIT_KIND_WORDS = Object.fromEntries(CREDIT_KINDS.map((k) => [k, creditLineWords(k)])) as Record<CreditKind, string>;

/** A kind's words with no facts on record: what a line reads before its purchase is filled in. */
export function creditKindWords(kind: string): string {
  return creditLineWords(kind);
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

/** An AI Image's two ledger kinds (stored as `picture_*`), which a member's statement shows as one line. */
export const CREDIT_PICTURE_KINDS = ["picture_spend", "picture_return"] as const;


/**
 * The line a repayment's visible half is shown as, when the other half is
 * hidden by the Stripe mode: the cover moved from a credit (`deficit_repay`),
 * or given back to it (`deficit_repay_return`). Never shown when both halves are.
 */
export const CREDIT_COVER_LINE_KINDS = ["deficit_repay", "deficit_repay_return"] as const;

/** The kinds a member's statement line can be: every kind but bookkeeping, with a picture's two as one, and a repayment's visible half. */
export const MEMBER_CREDIT_LINE_KINDS = [
  "free_grant", "pack_grant", "membership_grant", "admin_grant", "admin_debit", "reversal", "reversal_release", "picture",
  // A removed AI Image's returned credit: its own line, dated at removal, never grouped with the spend.
  "picture_removed_return",
  // A Legendary member's monthly redo (Phase 17 plan 2, C7): its own line, dated at the return.
  "redo_grant",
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
  // `slug` is the member's own AI Image page (`/i/:slug`), present only when they could open it; never the fact (#1491, Q8: 1).
  picture: z.object({ state: z.enum(MEMBER_PICTURE_STATES), slug: z.string().nullable() }).nullable(),
  // What the line names (Issue #1921): member-safe facts only; never a payment id.
  facts: creditLineFactsSchema.nullable(),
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

/** The words for one statement line, by the one function. */
export function memberCreditLineWords(line: Pick<MemberCreditLine, "kind" | "picture" | "facts">): string {
  return creditLineWords(line.kind, line.facts, line.picture?.state ?? null);
}

/** How many lines the card shows first, and how many more each "Show more" asks for (David, 2026-12-02, Q1). */
export const MEMBER_CREDIT_PAGE = 10;
