import { sql } from "drizzle-orm";
import { pgTable, serial, integer, text, smallint, varchar, jsonb, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";

/**
 * PROTOTYPE (Issue #2235; plan docs/plans/PLAN_REEL_PROMPT_BUILDER.md): the
 * takes of an Overhype Reel an admin directs on the dev site (migration 0251).
 * One row per paid render, written before anything is sent, so a render is
 * paid for once: `client_key` makes a double press the same take, `status`
 * is `sending` for exactly as long as the submission is unanswered, and
 * `request_id` is fal's receipt. A take never changes what it was asked for;
 * only its outcome, score and notes are written later.
 *
 * `fact_id` has no foreign key on purpose: a deleted fact's takes stay.
 */
export const reelTakesTable = pgTable(
  "reel_takes",
  {
    id: serial("id").primaryKey(),
    factId: integer("fact_id").notNull(),
    /** The video gag it is a take of (migration 0256). */
    gagId: integer("gag_id").notNull(),
    clientKey: varchar("client_key", { length: 64 }).notNull(),
    star: varchar("star", { length: 20 }).notNull(),
    /** The parts as directed (`ReelDirection` in @workspace/api-zod/reelDirection). */
    direction: jsonb("direction").notNull(),
    prompt: text("prompt").notNull(),
    seconds: smallint("seconds").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("saved").$type<"saved" | "sending" | "rendering" | "done" | "failed" | "unresolved">(),
    requestId: varchar("request_id", { length: 128 }),
    videoPath: text("video_path"),
    error: text("error"),
    score: smallint("score"),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("UQ_reel_takes_client_key").on(t.clientKey),
    index("IDX_reel_takes_fact").on(t.factId, t.id),
    index("IDX_reel_takes_gag").on(t.gagId, t.id),
    check("reel_takes_status_check", sql`(${t.status})::text = ANY ((ARRAY['saved'::character varying, 'sending'::character varying, 'rendering'::character varying, 'done'::character varying, 'failed'::character varying, 'unresolved'::character varying])::text[])`),
    check("reel_takes_score_check", sql`${t.score} IS NULL OR (${t.score} >= 1 AND ${t.score} <= 5)`),
  ],
);

export type ReelTake = typeof reelTakesTable.$inferSelect;
