import { sql } from "drizzle-orm";
import { check, index, pgTable, serial, timestamp, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth";

/**
 * @purpose Every handle a member let go of (0202, launch Phase 6 increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): the only source for an old handle's redirect, for the 30-day hold that keeps it unclaimable, and for the two-changes-per-14-days limit.
 * @subsystem accounts-auth
 *
 * One row per release. `changed`: the member renamed; until `held_until` the
 * old handle redirects to the account's current one and nobody can claim it,
 * and the row counts against the member's two changes. `admin`: an admin
 * reassigned the account (the audit record of who and when); the old handle
 * is held but redirects nowhere, since it was taken away, and it never counts
 * against the member. `purged`: the account is gone (user_id is null); held,
 * redirecting nowhere. After `held_until` a row is inert history: the handle
 * is free. A claim reads `users.handle` and the unexpired rows together under
 * one lock (lib/handles.ts), so no two can win the same handle.
 */
export const handleHistoryTable = pgTable(
  "handle_history",
  {
    id: serial("id").primaryKey(),
    handle: varchar("handle", { length: 20 }).notNull(),
    /** The account that held it; null once that account is purged, so the row redirects nowhere. */
    userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
    kind: varchar("kind", { length: 16 }).notNull(),
    /** The admin who reassigned (kind `admin`); null otherwise or once that admin is gone. */
    actorId: varchar("actor_id").references(() => usersTable.id, { onDelete: "set null" }),
    releasedAt: timestamp("released_at", { withTimezone: true }).notNull().defaultNow(),
    heldUntil: timestamp("held_until", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("IDX_handle_history_handle").on(t.handle, t.heldUntil),
    index("IDX_handle_history_user").on(t.userId, t.releasedAt),
    check("handle_history_kind_check", sql`${t.kind} IN ('changed','admin','purged')`),
  ],
);

export type HandleHistoryRow = typeof handleHistoryTable.$inferSelect;
export type HandleReleaseKind = "changed" | "admin" | "purged";
