import { sql } from "drizzle-orm";
import { pgTable, serial, integer, text, varchar, jsonb, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";

/**
 * PROTOTYPE (Issue #2235): the announcer's readings of a fact for one video
 * gag (migration 0258). Dev site only. One row per paid reading, written
 * before it is asked for; `client_key` makes a double press the same reading.
 */
export const reelReadingsTable = pgTable(
  "reel_readings",
  {
    id: serial("id").primaryKey(),
    gagId: integer("gag_id").notNull(),
    clientKey: varchar("client_key", { length: 64 }).notNull(),
    /** The marks it was read with, and the script the voice was sent. */
    marks: jsonb("marks").notNull(),
    script: text("script").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("asking").$type<"asking" | "done" | "failed">(),
    /** Each spoken word and its seconds. */
    words: jsonb("words").notNull().default([]),
    audioPath: text("audio_path"),
    requestId: varchar("request_id", { length: 128 }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("UQ_reel_readings_client_key").on(t.clientKey),
    index("IDX_reel_readings_gag").on(t.gagId, t.id),
    check("reel_readings_status_check", sql`(${t.status})::text = ANY ((ARRAY['asking'::character varying, 'done'::character varying, 'failed'::character varying])::text[])`),
  ],
);

export type ReelReadingRow = typeof reelReadingsTable.$inferSelect;
