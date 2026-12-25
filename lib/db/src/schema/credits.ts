import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, pgTable, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

/**
 * An account's credits (launch Phase 7, plan PLAN_PHASE7_IMAGE_OFFERING.md §1;
 * migration 0172). One row per change; the balance is the sum of an account's
 * rows, derived by `artifacts/api-server/src/lib/credits/ledger.ts`, the only
 * writer in application code (`scripts/check-credit-ledger-writer.mjs`).
 *
 * A grant row is a LOT (`lotId` null, positive credits). A row that draws on a
 * lot or restores it names the lot, so a lot's unspent count is its credits
 * plus the rows that name it. `(kind, ref, lot)` is unique, so a retried write
 * is a no-op. Append-only by trigger: no UPDATE, and no DELETE except the
 * cascade from the account's own deletion. The free credit is written by a
 * trigger on `users` the first time an account is verified. The kinds and
 * their shape are the migration's `credit_ledger_lot_shape_check`.
 */
/**
 * `picture_spend` draws one credit for a member's AI picture from a lot, and
 * `picture_return` restores it to the same lot; both carry ref
 * `picture:<attempt id>` (migration 0173, plan §2).
 */
/**
 * `picture_removed_return` (migration 0231; Phase 17 plan 1, Amendment 1, C): a delivered AI Image's credit
 * returned to the lot it was spent from, once, when a decision removes the picture itself. Same ref as the
 * spend, so `(kind, ref, lot)` makes it once per spend. A kind of its own, because migration 0173 refuses a
 * `picture_return` for a delivered picture, and a line of its own on the statement, dated at removal.
 */
/**
 * `redo_grant` (migration 0236; Phase 17 plan 2, increment 3, C): a Legendary member's monthly redo, a lot of
 * 1 Hy granted when they return an AI Image, ref `redo:<user id>:<membership month start>`, so `(kind, ref,
 * lot)` makes it once per membership month. Only this kind carries the four redo columns: the returned
 * AI Image, the member's request id, and the lot's funding and Stripe mode, fixed at the grant
 * (`credit_ledger_redo_shape_check`).
 */
/**
 * The credit pack (migration 0184, plan §1 and §4): `pack_grant` is a lot, ref
 * the PaymentIntent. `reversal` takes credits back from the purchase's own lot
 * (possibly below zero: a deficit) and `reversal_release` gives them back,
 * both ref `<PaymentIntent>#<n>`. A deficit is paid by a `deficit_repay` from
 * another lot and a `deficit_settle` on the lot in deficit, always as a pair;
 * `deficit_repay_return` and `deficit_settle_return` undo a pair. The four
 * carry ref `deficit:<lot in deficit>#<n>`.
 */
export const CREDIT_LEDGER_KINDS = [
  "free_grant", "admin_grant", "admin_debit", "picture_spend", "picture_return",
  "pack_grant", "reversal", "reversal_release", "deficit_repay", "deficit_settle", "deficit_repay_return", "deficit_settle_return",
  "membership_grant", "picture_removed_return", "redo_grant",
] as const;
/** The kinds that are lots: a grant, with no lot of its own. */
export const CREDIT_LOT_KINDS = ["free_grant", "admin_grant", "pack_grant", "membership_grant", "redo_grant"] as const;
export type CreditLedgerKind = (typeof CREDIT_LEDGER_KINDS)[number];

export const creditLedgerTable = pgTable("credit_ledger", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 32 }).$type<CreditLedgerKind>().notNull(),
  credits: integer("credits").notNull(),
  ref: varchar("ref", { length: 128 }).notNull(),
  lotId: bigint("lot_id", { mode: "number" }),
  note: text("note"),
  /** Who it was, with no foreign key: an admin's own deletion changes no ledger row; `actorLabel` is what is shown. */
  actorId: varchar("actor_id"),
  actorLabel: text("actor_label"),
  /** A redo's returned AI Image (`user_ai_images.id`), no foreign key: it outlives the picture. Redo only. */
  redoImageId: bigint("redo_image_id", { mode: "number" }),
  /** A redo's request id, so a retry is answered with the original success. Redo only. */
  redoRequestId: varchar("redo_request_id", { length: 64 }),
  /** A redo lot's funding, fixed at the grant: true when a bought membership qualified the member. Redo only. */
  lotPaid: boolean("lot_paid"),
  /** A redo lot's Stripe mode, fixed at the grant; null is neutral in both modes. Redo only. */
  lotLivemode: boolean("lot_livemode"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("credit_ledger_redo_shape_check", sql`((${t.kind} = 'redo_grant' AND ${t.redoImageId} IS NOT NULL AND ${t.redoRequestId} IS NOT NULL AND ${t.lotPaid} IS NOT NULL) OR (${t.kind} <> 'redo_grant' AND ${t.redoImageId} IS NULL AND ${t.redoRequestId} IS NULL AND ${t.lotPaid} IS NULL AND ${t.lotLivemode} IS NULL))`),
  uniqueIndex("UQ_credit_ledger_redo_request").on(t.userId, t.redoRequestId).where(sql`${t.redoRequestId} IS NOT NULL`),
  foreignKey({ columns: [t.lotId], foreignColumns: [t.id], name: "credit_ledger_lot_id_credit_ledger_id_fk" }),
  uniqueIndex("UQ_credit_ledger_kind_ref_lot").on(t.kind, t.ref, sql`(COALESCE(${t.lotId}, 0))`),
  index("IDX_credit_ledger_user").on(t.userId, t.id),
  index("IDX_credit_ledger_lot").on(t.lotId).where(sql`${t.lotId} IS NOT NULL`),
  // The Activity pass reads one span of the ledger at a time (migration 0233).
  index("IDX_credit_ledger_created_at").on(t.createdAt),
]);

/**
 * A paid purchase of credits (migration 0184; plan §1 and §4): its terms,
 * frozen when checkout was created, the lot it granted, and the last
 * reconciliation's reading of its refunds and disputes. Written only by
 * `artifacts/api-server/src/lib/credits/`. `disputeOpen` holds the account's
 * deletion, as an open membership dispute does.
 */
export const CREDIT_PURCHASE_KINDS = ["pack", "membership"] as const;
export type CreditPurchaseKind = (typeof CREDIT_PURCHASE_KINDS)[number];

/**
 * What a membership payment was for (migration 0235; Issue #1921): the billing
 * period of the invoice lines that decided its grant, or `mixed` when those
 * lines bill different periods. Null on a membership purchase means not yet
 * examined (written before 0235 and not yet filled); always null on a pack.
 */
export const CREDIT_MEMBERSHIP_PERIODS = ["month", "year", "mixed"] as const;
export type CreditMembershipPeriod = (typeof CREDIT_MEMBERSHIP_PERIODS)[number];

export const creditPurchasesTable = pgTable("credit_purchases", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 16 }).$type<CreditPurchaseKind>().notNull(),
  /** The PaymentIntent that paid for it. */
  providerRef: varchar("provider_ref", { length: 255 }).notNull(),
  checkoutSessionId: varchar("checkout_session_id", { length: 255 }),
  /** The invoice that granted a membership's credits (launch Phase 7, increment 5); null for a pack. */
  invoiceId: varchar("invoice_id", { length: 255 }),
  priceId: varchar("price_id", { length: 255 }),
  credits: integer("credits").notNull(),
  amountCents: integer("amount_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  livemode: boolean("livemode").notNull(),
  lotId: bigint("lot_id", { mode: "number" }).notNull().references(() => creditLedgerTable.id, { onDelete: "cascade" }),
  refundedCents: integer("refunded_cents").notNull().default(0),
  disputedCents: integer("disputed_cents").notNull().default(0),
  disputeOpen: boolean("dispute_open").notNull().default(false),
  reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
  /** A membership's billing period, recorded at grant (`CREDIT_MEMBERSHIP_PERIODS`); null on a pack, and on a membership not yet examined. */
  membershipPeriod: varchar("membership_period", { length: 8 }).$type<CreditMembershipPeriod>(),
  /** How many packs a pack purchase was, recorded at grant; null on a membership, and on a pack not yet filled (migration 0235). */
  packCount: integer("pack_count"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("credit_purchases_membership_period_check", sql`${t.membershipPeriod} IS NULL OR (${t.kind} = 'membership' AND ${t.membershipPeriod} IN ('month', 'year', 'mixed'))`),
  check("credit_purchases_pack_count_check", sql`${t.packCount} IS NULL OR (${t.kind} = 'pack' AND ${t.packCount} > 0)`),
  uniqueIndex("UQ_credit_purchases_provider_ref").on(t.providerRef),
  uniqueIndex("UQ_credit_purchases_lot").on(t.lotId),
  uniqueIndex("UQ_credit_purchases_invoice").on(t.invoiceId).where(sql`${t.invoiceId} IS NOT NULL`),
  index("IDX_credit_purchases_user").on(t.userId),
  index("IDX_credit_purchases_dispute_open").on(t.userId).where(sql`${t.disputeOpen}`),
]);

/**
 * Why a take-back or a give-back moved (migration 0235; Issue #1921, Q6, Q7,
 * Q10): what changed between a purchase's stored reading of its refunds and
 * disputes and the new one, captured by the reconciliation that wrote the
 * `reversal` or `reversal_release` row, in the same transaction. `unknown` is
 * a cause the records cannot attribute. One row per explained ledger row,
 * never overwritten (the fill pass inserts `ON CONFLICT DO NOTHING`); the
 * ledger itself is untouched. Written only by `artifacts/api-server/src/lib/credits/`.
 */
export const CREDIT_MOVEMENT_CAUSES = ["refund", "dispute", "both", "refund_failed", "dispute_closed", "unknown"] as const;
export type CreditMovementCause = (typeof CREDIT_MOVEMENT_CAUSES)[number];
/** The ledger kinds a cause explains. */
export const CREDIT_CAUSED_KINDS = ["reversal", "reversal_release"] as const;

export const creditMovementCausesTable = pgTable("credit_movement_causes", {
  ledgerId: bigint("ledger_id", { mode: "number" }).primaryKey().references(() => creditLedgerTable.id, { onDelete: "cascade" }),
  cause: varchar("cause", { length: 16 }).$type<CreditMovementCause>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("credit_movement_causes_cause_check", sql`${t.cause} IN ('refund', 'dispute', 'both', 'refund_failed', 'dispute_closed', 'unknown')`),
]);
