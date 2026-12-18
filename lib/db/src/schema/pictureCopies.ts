import { pgTable, bigserial, bigint, integer, varchar, text, uuid, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** The closed set of named copy sizes (plan PLAN_SCREEN_SIZE_COPIES.md, Settled Decisions; migration 0240). */
export const COPY_SIZES = ["avatar", "thumb", "tile", "screen", "og"] as const;
export type CopySize = (typeof COPY_SIZES)[number];

/** Where one attempt to make a copy stands (migration 0240). */
export const COPY_ATTEMPT_STATES = ["pending", "published", "abandoned"] as const;
export type CopyAttemptState = (typeof COPY_ATTEMPT_STATES)[number];

/**
 * A published screen-size copy of a stored picture, one per (source path,
 * size) (migration 0240; Issue #2017). Derived data: it can be destroyed and
 * made again from its source, and nothing reads it to decide anything about
 * the picture. A copy is a representation of its source, never a member
 * object of its own: every access, privacy, deletion, takedown, report-hold
 * and child-safety decision about it is its source's.
 *
 * `objectPath` null records that the source is already within the size's
 * bound, so the size serves the source itself and is never outstanding work.
 * A row is never edited.
 */
export const pictureCopiesTable = pgTable("picture_copies", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sourceObjectPath: text("source_object_path").notNull(),
  size: varchar("size", { length: 8 }).notNull().$type<CopySize>(),
  objectPath: text("object_path"),
  /** The attempt that made it (null for a within-bound row). */
  attemptId: bigint("attempt_id", { mode: "number" }),
  provenanceId: bigint("provenance_id", { mode: "number" }),
  sha256: varchar("sha256", { length: 64 }),
  mime: varchar("mime", { length: 32 }),
  byteSize: integer("byte_size"),
  width: integer("width"),
  height: integer("height"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("UQ_picture_copies_source_size").on(t.sourceObjectPath, t.size),
  uniqueIndex("UQ_picture_copies_object_path").on(t.objectPath).where(sql`object_path IS NOT NULL`),
  index("IDX_picture_copies_sha256").on(t.sha256).where(sql`sha256 IS NOT NULL`),
  check("picture_copies_size_check", sql`((size)::text = ANY ((ARRAY['avatar'::character varying, 'thumb'::character varying, 'tile'::character varying, 'screen'::character varying, 'og'::character varying])::text[]))`),
  check("picture_copies_file_check", sql`object_path IS NULL OR (sha256 IS NOT NULL AND provenance_id IS NOT NULL AND width IS NOT NULL AND height IS NOT NULL)`),
]);

export type PictureCopy = typeof pictureCopiesTable.$inferSelect;

/**
 * One attempt to make one copy, named before its file is stored (migration
 * 0240). A `pending` row is the durable obligation to clean up its path if it
 * never publishes; it names no foreign key, so it outlives its source.
 * `abandoned` rows keep their identity until `dischargedAt` records that
 * storage was checked and holds no late file at their path.
 */
export const pictureCopyAttemptsTable = pgTable("picture_copy_attempts", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  sourceObjectPath: text("source_object_path").notNull(),
  size: varchar("size", { length: 8 }).notNull().$type<CopySize>(),
  objectPath: text("object_path").notNull(),
  state: varchar("state", { length: 12 }).notNull().default("pending").$type<CopyAttemptState>(),
  ownerToken: uuid("owner_token").notNull(),
  failure: text("failure"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  abandonedAt: timestamp("abandoned_at", { withTimezone: true }),
  dischargedAt: timestamp("discharged_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("UQ_picture_copy_attempts_object_path").on(t.objectPath),
  index("IDX_picture_copy_attempts_source").on(t.sourceObjectPath),
  index("IDX_picture_copy_attempts_open").on(t.updatedAt).where(sql`state = 'pending' OR (state = 'abandoned' AND discharged_at IS NULL)`),
  check("picture_copy_attempts_state_check", sql`((state)::text = ANY ((ARRAY['pending'::character varying, 'published'::character varying, 'abandoned'::character varying])::text[]))`),
  check("picture_copy_attempts_size_check", sql`((size)::text = ANY ((ARRAY['avatar'::character varying, 'thumb'::character varying, 'tile'::character varying, 'screen'::character varying, 'og'::character varying])::text[]))`),
]);

export type PictureCopyAttempt = typeof pictureCopyAttemptsTable.$inferSelect;

/**
 * Per source kind, when automatic copy work may reach pictures stored before the release that started making
 * that kind's copies (migration 0240). Until `startedAt` is set by the backfill's write pass (run only after
 * its dry-run report has been given to David), every producer covers only pictures stored since `coversSince`.
 */
export const pictureCopyConversionTable = pgTable("picture_copy_conversion", {
  kind: varchar("kind", { length: 16 }).primaryKey(),
  coversSince: timestamp("covers_since", { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp("started_at", { withTimezone: true }),
  startedBy: text("started_by"),
});
