-- "That's me" reports on a Someone Else Overhype (plan
-- docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4, product intents
-- 9 and 10; Q45, Q46, Q51: 1; Issue #1650). EXPAND only: one CHECK widened,
-- two new tables, no backfill (no report has been upheld under these rules).
--
-- content_restrictions.cause gains 'same_photo': an Overhype, or a meme made
-- from one, that the same uploader made from the same photo file as a
-- Someone Else picture whose "that's me" report was upheld (Q51: 1). The
-- CHECK is re-created with Phase 9's four causes unchanged plus this one.
--
-- someone_else_account_restrictions: Someone Else switched off for one
-- account because a "that's me" report about their picture was upheld
-- (Q46: 1). One unlifted row per account at most; lifted by David's audited
-- restore, never automatically. It dies with the account (nothing to restrict).
--
-- someone_else_refused_photos: one row per (photo file, upheld report) that
-- refuses the file for Someone Else from any account (intent 10). The file is
-- its stored SHA-256, never a path or an image. A file is refused while any
-- row for it exists; reversing one upheld report deletes only that report's
-- row, so another upheld report still refuses the file (PR #1656, round 1).
--
-- Two indexes for the reads this adds: the memes built on an Overhype (read
-- at every "that's me" report and at uphold), and the holds one report
-- placed (a report's hand-over to another open urgent report now moves all
-- of them, its known copies included).
--
-- Row states: none exist before this migration, so there is nothing to
-- reconcile; each statement is idempotent (IF EXISTS / IF NOT EXISTS).

ALTER TABLE "content_restrictions" DROP CONSTRAINT IF EXISTS "content_restrictions_cause_chk";
ALTER TABLE "content_restrictions" ADD CONSTRAINT "content_restrictions_cause_chk"
  CHECK (((cause)::text = ANY (ARRAY[('report'::character varying)::text, ('member_threshold'::character varying)::text, ('known_copy'::character varying)::text, ('child_safety'::character varying)::text, ('same_photo'::character varying)::text])));

CREATE TABLE IF NOT EXISTS "someone_else_account_restrictions" (
  "id" bigserial PRIMARY KEY,
  "user_id" varchar NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "report_id" bigint REFERENCES "content_reports"("id") ON DELETE SET NULL,
  "placed_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "placed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "lifted_at" timestamp with time zone,
  "lifted_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "lift_reason" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_someone_else_account_restrictions_active"
  ON "someone_else_account_restrictions" ("user_id") WHERE lifted_at IS NULL;

CREATE TABLE IF NOT EXISTS "someone_else_refused_photos" (
  "sha256" varchar(64) NOT NULL,
  "report_id" bigint NOT NULL REFERENCES "content_reports"("id") ON DELETE CASCADE,
  "refused_by" varchar REFERENCES "users"("id") ON DELETE SET NULL,
  "refused_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("sha256", "report_id")
);

CREATE INDEX IF NOT EXISTS "IDX_memes_image_source_ai_image"
  ON "memes" ((image_source->>'aiImageId')) WHERE image_source->>'aiImageId' IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_content_restrictions_report_active"
  ON "content_restrictions" ("report_id") WHERE lifted_at IS NULL;
