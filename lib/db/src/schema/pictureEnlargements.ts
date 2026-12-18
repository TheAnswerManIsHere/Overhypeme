import { pgTable, bigserial, bigint, integer, varchar, text, uuid, numeric, jsonb, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";
import { userAiImagesTable } from "./userAiImages";
import { uploadImageMetadataTable } from "./memes";

/** Where a "Max it" run stands (migration 0239). */
export const ENLARGEMENT_STATES = ["queued", "running", "done", "failed"] as const;
export type EnlargementState = (typeof ENLARGEMENT_STATES)[number];
/** The states that hold a picture's one run and a place in the member's allowance (M2). */
export const ACTIVE_ENLARGEMENT_STATES: readonly EnlargementState[] = ["queued", "running", "done"];

/**
 * What a run enlarges (migration 0240; PLAN_PHASE17_MEME_MAXIT.md D1): a member's Overhype
 * (`image_id`), or one of their uploaded photos (`photo_path`, its stored object path). Fixed at
 * insert; the reference may only be cleared afterwards, by the source's purge.
 */
export const ENLARGEMENT_SOURCE_KINDS = ["overhype", "photo"] as const;
export type EnlargementSourceKind = (typeof ENLARGEMENT_SOURCE_KINDS)[number];

/** No enlargement, on any path, is made above this many pixels (Q108: 1; migration 0240's ceiling check). */
export const ENLARGEMENT_MAX_PIXELS = 36_000_000;

/** What a run recorded about how it was made (M4): the factor, the endpoints it may use, in order, and the output format. */
export interface EnlargementRecipe {
  factor?: number;
  endpoints?: string[];
  outputFormat?: string;
  /** SeedVR2 refused the picture and Bria made it (Amendment 2, Q91: 1). */
  fellBack?: boolean;
}

/**
 * One "Max it" run on a member's Overhype (migration 0239; launch Phase 17,
 * plan 3, increment 3; docs/plans/PLAN_PHASE17_LOOKS_MAXIT.md M1-M12) or, from
 * migration 0240, on an uploaded photo a meme was made from
 * (PLAN_PHASE17_MEME_MAXIT.md D1, D4): a photo run publishes one file, the
 * larger private original (`enlargedPath`).
 *
 * At most one queued, running or done run per picture (M2), and a done run is
 * final (Q85: 1). The row outlives its picture (`imageId` set null when the
 * picture is purged), so a permanently deleted maxed picture keeps its place in
 * the allowance. The two larger files are named here before they are uploaded
 * (M5): a run that fails or is stranded queues them for durable deletion, and a
 * done run's files are the picture's, handled wherever its files are (M6).
 */
export const pictureEnlargementsTable = pgTable("picture_enlargements", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  imageId: integer("image_id").references(() => userAiImagesTable.id, { onDelete: "set null" }),
  /** What the run enlarges (migration 0240): never changes. */
  sourceKind: varchar("source_kind", { length: 12 }).notNull().default("overhype").$type<EnlargementSourceKind>(),
  /** A photo run's uploaded photo, by its stored object path; cleared when the photo's row goes (its foreign key). */
  photoPath: text("photo_path").references(() => uploadImageMetadataTable.objectPath, { onDelete: "set null" }),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  /** The picture's drawing attempt; a plain value. */
  attemptId: bigint("attempt_id", { mode: "number" }),
  factId: integer("fact_id"),
  /** The press this run answers; a resend of it is the same run. */
  requestId: uuid("request_id").notNull(),
  state: varchar("state", { length: 12 }).notNull().default("queued").$type<EnlargementState>(),
  /** The allowance period it was reserved in (`day:YYYY-MM-DD` or `month:<legendary_since>:<index>`). */
  periodRef: text("period_ref").notNull(),
  factor: numeric("factor", { precision: 4, scale: 2, mode: "number" }).notNull(),
  recipe: jsonb("recipe").$type<EnlargementRecipe>().notNull().default({}),
  /** The endpoint whose result was published. */
  endpointId: text("endpoint_id"),
  sourceWidth: integer("source_width"),
  sourceHeight: integer("source_height"),
  outputWidth: integer("output_width"),
  outputHeight: integer("output_height"),
  /** The output size fixed when the original is first read (D3): the source's ratio, at most 3× a side, at most 36 MP. */
  intendedWidth: integer("intended_width"),
  intendedHeight: integer("intended_height"),
  /** The larger untouched original, named before it is stored. */
  enlargedPath: text("enlarged_path"),
  /** The larger marked copy: what the full-screen view and a download serve once `state` is done. */
  enlargedMarkedPath: text("enlarged_marked_path"),
  failureCode: varchar("failure_code", { length: 48 }),
  failureMessage: text("failure_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("UQ_picture_enlargements_active").on(t.imageId).where(sql`(((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying, 'done'::character varying])::text[])) AND (image_id IS NOT NULL))`),
  index("IDX_picture_enlargements_photo_path").on(t.photoPath).where(sql`photo_path IS NOT NULL`),
  uniqueIndex("UQ_picture_enlargements_active_photo").on(t.photoPath).where(sql`(((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying, 'done'::character varying])::text[])) AND (photo_path IS NOT NULL))`),
  uniqueIndex("UQ_picture_enlargements_request").on(t.userId, t.requestId),
  index("IDX_picture_enlargements_allowance").on(t.userId, t.periodRef).where(sql`state <> 'failed'`),
  index("IDX_picture_enlargements_open").on(t.updatedAt).where(sql`((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying])::text[]))`),
  index("IDX_picture_enlargements_image").on(t.imageId),
  index("IDX_picture_enlargements_enlarged_path").on(t.enlargedPath).where(sql`enlarged_path IS NOT NULL`),
  index("IDX_picture_enlargements_enlarged_marked_path").on(t.enlargedMarkedPath).where(sql`enlarged_marked_path IS NOT NULL`),
  check("picture_enlargements_state_check", sql`((state)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying, 'done'::character varying, 'failed'::character varying])::text[]))`),
  check("picture_enlargements_source_kind_check", sql`(source_kind = 'overhype' AND photo_path IS NULL) OR (source_kind = 'photo' AND image_id IS NULL)`),
  check("picture_enlargements_done_check", sql`state <> 'done' OR (enlarged_path IS NOT NULL AND finished_at IS NOT NULL AND (source_kind = 'photo' OR enlarged_marked_path IS NOT NULL))`),
  check("picture_enlargements_output_ceiling_check", sql`(output_width IS NULL OR output_height IS NULL OR output_width::bigint * output_height <= 36000000) AND (intended_width IS NULL OR intended_height IS NULL OR intended_width::bigint * intended_height <= 36000000)`),
]);

export type PictureEnlargement = typeof pictureEnlargementsTable.$inferSelect;
