/**
 * @purpose Add, change, end and remove the costs an admin enters on the Costs page, and set a vendor's share, each validated with explicit bounds and written to the change log in the same transaction
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 3 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Entered costs*, *A shared tool*, *Security, Permissions, and Validation*;
 * Issue #1460).
 *
 * - A vendor must be in the inventory and in use. On fal, OpenAI and Stripe,
 *   whose bills are read, an entry can only be an allocation: it divides the
 *   bill and never adds to it (*Each expense counts once*).
 * - Amounts are US dollars, 0 to 1,000,000, to the cent. A bill covers at
 *   most 366 days.
 * - A share is a percentage from the first day of a month, this month or a
 *   later one, so it never rewrites an earlier month. Setting one twice for
 *   the same month replaces that month's.
 * - Nothing is hard-deleted. Ending sets the last day; removing a mistaken
 *   entry hides it. Every write records who, when, and before and after.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@workspace/db";
import {
  COST_CATEGORIES,
  VENDOR_COST_ENTRY_TYPES,
  VENDOR_COST_PERIODS,
  costLedgerChangesTable,
  vendorCostEntriesTable,
  vendorCostSharesTable,
  type VendorCostEntry,
} from "@workspace/db/schema";
import { vendorById } from "./inventory";
import { DAY_MS, ISO_DAY, spanDays, utcDay } from "./record";

const MAX_AMOUNT_USD = 1_000_000;
const MAX_BILL_DAYS = 366;
/** The earliest day an entry may start: before the platform existed nothing is owed. */
const EARLIEST_DAY = "2024-01-01";
/** How far ahead an entry may start or end, or a share begin. */
const MAX_AHEAD_DAYS = 2 * 366;

/** A refusal the page shows as it is. */
export class CostEntryError extends Error {
  constructor(message: string, readonly status: 400 | 404 = 400) {
    super(message);
    this.name = "CostEntryError";
  }
}

const isoDay = z.string().regex(ISO_DAY, "Dates must be YYYY-MM-DD.").refine((d) => !Number.isNaN(Date.parse(d)) && utcDay(new Date(Date.parse(d))) === d, "That date does not exist.");
const amount = z.number({ error: "The amount must be a number of dollars." }).finite()
  .min(0, "The amount cannot be negative.").max(MAX_AMOUNT_USD, `The amount is at most $${MAX_AMOUNT_USD.toLocaleString("en-US")}.`);
const label = z.string().trim().min(1, "Say what the cost covers.").max(120, "Keep what it covers to 120 characters.");

export const newEntrySchema = z.object({
  vendor: z.string().max(32),
  entryType: z.enum(VENDOR_COST_ENTRY_TYPES),
  category: z.enum(COST_CATEGORIES).optional(),
  label,
  amountUsd: amount,
  period: z.enum(VENDOR_COST_PERIODS).nullish(),
  startDay: isoDay,
  endDay: isoDay.nullish(),
}).strict();

export const changeEntrySchema = z.object({
  category: z.enum(COST_CATEGORIES).optional(),
  label: label.optional(),
  amountUsd: amount.optional(),
  period: z.enum(VENDOR_COST_PERIODS).optional(),
  startDay: isoDay.optional(),
  endDay: isoDay.nullish(),
}).strict();

export const endEntrySchema = z.object({ endDay: isoDay }).strict();

export const shareSchema = z.object({
  vendor: z.string().max(32),
  percent: z.number({ error: "The share must be a number." }).finite().min(0, "A share is 0 to 100%.").max(100, "A share is 0 to 100%."),
  /** The first month it applies to, YYYY-MM. */
  fromMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "The month must be YYYY-MM."),
}).strict();

/** Parse a request body, or throw the first problem as a refusal the page shows. */
export function parseOrRefuse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new CostEntryError(r.error.issues[0]?.message ?? "That was not understood.");
  return r.data;
}

/** A dollar amount rounded to the cent. */
export const cents = (n: number) => Math.round(n * 100) / 100;

type EntryShape = Pick<VendorCostEntry, "vendor" | "entryType" | "period" | "startDay" | "endDay">;

/** The rules an entry's whole shape must meet, whichever write produced it. */
function checkShape(e: EntryShape, now: Date): void {
  const vendor = vendorById(e.vendor);
  if (!vendor) throw new CostEntryError("That vendor is not in the inventory.");
  if (vendor.unused) throw new CostEntryError(`${vendor.name} is not used by the platform, so it has no cost to enter.`);
  if (vendor.source !== "entered" && e.entryType !== "allocation") {
    throw new CostEntryError(`${vendor.name}'s bill is read, so an entry on it can only divide that bill (an allocation), never add to it.`);
  }
  if (e.entryType === "bill") {
    if (!e.endDay) throw new CostEntryError("A bill needs the last day it covers.");
    if (e.period) throw new CostEntryError("A bill has no period; it covers its own days.");
  } else if (!e.period) throw new CostEntryError("Say whether the amount is per month or per year.");
  const latest = utcDay(new Date(now.getTime() + MAX_AHEAD_DAYS * DAY_MS));
  if (e.startDay < EARLIEST_DAY || e.startDay > latest) throw new CostEntryError(`The start must be between ${EARLIEST_DAY} and ${latest}.`);
  if (e.endDay) {
    if (e.endDay < e.startDay) throw new CostEntryError("The last day is before the first.");
    if (e.endDay > latest) throw new CostEntryError(`The last day must be no later than ${latest}.`);
    if (e.entryType === "bill" && spanDays(e.startDay, e.endDay) > MAX_BILL_DAYS) throw new CostEntryError(`A bill covers at most ${MAX_BILL_DAYS} days.`);
  }
}

/** The values the change log keeps for an entry. */
function snapshot(e: VendorCostEntry) {
  return { entryType: e.entryType, category: e.category, label: e.label, amountUsd: e.amountUsd, period: e.period, startDay: e.startDay, endDay: e.endDay, removed: e.removedAt != null };
}

async function liveEntry(tx: Pick<typeof db, "select">, id: number): Promise<VendorCostEntry> {
  const [row] = await tx.select().from(vendorCostEntriesTable).where(and(eq(vendorCostEntriesTable.id, id), isNull(vendorCostEntriesTable.removedAt))).for("update");
  if (!row) throw new CostEntryError("That cost no longer exists.", 404);
  return row;
}

export async function addEntry(input: z.infer<typeof newEntrySchema>, actorId: string | null, now = new Date()): Promise<VendorCostEntry> {
  const vendor = vendorById(input.vendor);
  const shape = { vendor: input.vendor, entryType: input.entryType, period: input.entryType === "bill" ? null : input.period ?? null, startDay: input.startDay, endDay: input.endDay ?? null };
  checkShape(shape, now);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(vendorCostEntriesTable).values({
      ...shape,
      category: input.category ?? vendor!.category,
      label: input.label,
      amountUsd: cents(input.amountUsd).toFixed(2),
      createdBy: actorId,
      createdAt: now,
      updatedAt: now,
    }).returning();
    await tx.insert(costLedgerChangesTable).values({ at: now, actorId, action: "entry_added", vendor: row!.vendor, entryId: row!.id, before: null, after: snapshot(row!) });
    return row!;
  });
}

export async function changeEntry(id: number, input: z.infer<typeof changeEntrySchema>, actorId: string | null, now = new Date()): Promise<VendorCostEntry> {
  return db.transaction(async (tx) => {
    const before = await liveEntry(tx, id);
    const next = {
      ...before,
      ...(input.category ? { category: input.category } : {}),
      ...(input.label ? { label: input.label } : {}),
      ...(input.amountUsd != null ? { amountUsd: cents(input.amountUsd).toFixed(2) } : {}),
      ...(input.period && before.entryType !== "bill" ? { period: input.period } : {}),
      ...(input.startDay ? { startDay: input.startDay } : {}),
      ...(input.endDay !== undefined ? { endDay: input.endDay } : {}),
    };
    if (input.period && before.entryType === "bill") throw new CostEntryError("A bill has no period; it covers its own days.");
    checkShape(next, now);
    const [after] = await tx.update(vendorCostEntriesTable).set({
      category: next.category, label: next.label, amountUsd: next.amountUsd, period: next.period, startDay: next.startDay, endDay: next.endDay, updatedAt: now,
    }).where(eq(vendorCostEntriesTable.id, id)).returning();
    await tx.insert(costLedgerChangesTable).values({ at: now, actorId, action: "entry_changed", vendor: before.vendor, entryId: id, before: snapshot(before), after: snapshot(after!) });
    return after!;
  });
}

/** End a recurring entry or allocation: it counts through `endDay` and not after. */
export async function endEntry(id: number, endDay: string, actorId: string | null, now = new Date()): Promise<VendorCostEntry> {
  return db.transaction(async (tx) => {
    const before = await liveEntry(tx, id);
    if (before.entryType === "bill") throw new CostEntryError("A bill covers fixed days; change them instead of ending it.");
    checkShape({ ...before, endDay }, now);
    const [after] = await tx.update(vendorCostEntriesTable).set({ endDay, updatedAt: now }).where(eq(vendorCostEntriesTable.id, id)).returning();
    await tx.insert(costLedgerChangesTable).values({ at: now, actorId, action: "entry_ended", vendor: before.vendor, entryId: id, before: snapshot(before), after: snapshot(after!) });
    return after!;
  });
}

/** Remove an entry made by mistake: it stops counting on every day, and the change log keeps it. */
export async function removeEntry(id: number, actorId: string | null, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const before = await liveEntry(tx, id);
    const [after] = await tx.update(vendorCostEntriesTable).set({ removedAt: now, updatedAt: now }).where(eq(vendorCostEntriesTable.id, id)).returning();
    await tx.insert(costLedgerChangesTable).values({ at: now, actorId, action: "entry_removed", vendor: before.vendor, entryId: id, before: snapshot(before), after: snapshot(after!) });
  });
}

/** Set a vendor's share from the first day of `fromMonth` on, this month or later. */
export async function setShare(input: z.infer<typeof shareSchema>, actorId: string | null, now = new Date()): Promise<{ vendor: string; fromDay: string; percent: number }> {
  const vendor = vendorById(input.vendor);
  if (!vendor) throw new CostEntryError("That vendor is not in the inventory.");
  if (vendor.unused) throw new CostEntryError(`${vendor.name} is not used by the platform, so it has no share to set.`);
  const fromDay = `${input.fromMonth}-01`;
  const thisMonth = `${utcDay(now).slice(0, 7)}-01`;
  if (fromDay < thisMonth) throw new CostEntryError("A share applies from this month on; it never rewrites an earlier month.");
  const latest = utcDay(new Date(now.getTime() + MAX_AHEAD_DAYS * DAY_MS));
  if (fromDay > latest) throw new CostEntryError(`A share can start no later than ${latest.slice(0, 7)}.`);
  const percent = cents(input.percent);
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(vendorCostSharesTable)
      .where(and(eq(vendorCostSharesTable.vendor, input.vendor), eq(vendorCostSharesTable.fromDay, fromDay))).for("update");
    await tx.insert(vendorCostSharesTable).values({ vendor: input.vendor, fromDay, percent: percent.toFixed(2), setBy: actorId, setAt: now })
      .onConflictDoUpdate({ target: [vendorCostSharesTable.vendor, vendorCostSharesTable.fromDay], set: { percent: sql`excluded.percent`, setBy: actorId, setAt: now } });
    await tx.insert(costLedgerChangesTable).values({
      at: now, actorId, action: "share_set", vendor: input.vendor, entryId: null,
      before: before ? { fromDay, percent: before.percent } : null, after: { fromDay, percent: percent.toFixed(2) },
    });
  });
  return { vendor: input.vendor, fromDay, percent };
}
