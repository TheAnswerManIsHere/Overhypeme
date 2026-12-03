-- A share is recorded for a fact, a meme or an Overhype, by any of eight ways
-- (launch Phase 6, increment 2; plan docs/plans/PLAN_PHASE6_THE_LOOP.md,
-- Proposed Design 2 and Data Model and Migration Impact, approved by David
-- 2026-11-30; Issue #1482). EXPAND only.
--
-- What changes on share_intents:
--   - item_kind: 'meme' | 'overhype' | 'fact', NOT NULL DEFAULT 'meme'. The
--     previous release inserts meme rows without naming it, and the default
--     makes each of them a meme row, which is what it is.
--   - meme_id loses NOT NULL; overhype_id (a user_ai_images row) and fact_id
--     are added, nullable, each cascading on its parent's deletion as meme_id
--     already does.
--   - share_intents_target_check: exactly the column the kind names is set.
--   - share_intents_platform_check: the eight ways (copy_link, web_share,
--     twitter, facebook, whatsapp, telegram, linkedin, email). 0052 created a
--     four-value check under this name; the schema never declared it, so
--     drizzle-kit push stripped it from the long-lived databases (0112's
--     header tells that story) and the baseline has none. It is rebuilt here
--     with the wider list. The previous release writes only the first four's
--     subset (copy_link, web_share, twitter, email), so it satisfies it.
--
-- Row states:
--   - existing rows (all meme rows; meme_id NOT NULL until now): item_kind
--     takes 'meme' from the default, satisfy the target check, and keep their
--     platform. No row is rewritten.
--   - a row whose platform is outside the eight (none expected: the route has
--     always refused any other value; unable to verify on production, the
--     NOTICE below settles it): never rewritten; the platform check is then
--     added NOT VALID so it holds for every new write, and the NOTICE counts
--     them.
--   - rows the previous release writes during a rollout: meme rows with the
--     default kind, valid under both checks.
--   - a re-run: every step finds its work done and changes nothing.
--
-- Rollback: the previous release reads and writes only meme rows and ignores
-- the new columns; leave them in place. No data is lost either way.

ALTER TABLE "share_intents" ADD COLUMN IF NOT EXISTS "item_kind" varchar(10) NOT NULL DEFAULT 'meme';
--> statement-breakpoint
ALTER TABLE "share_intents" ADD COLUMN IF NOT EXISTS "overhype_id" integer;
--> statement-breakpoint
ALTER TABLE "share_intents" ADD COLUMN IF NOT EXISTS "fact_id" integer;
--> statement-breakpoint
ALTER TABLE "share_intents" ALTER COLUMN "meme_id" DROP NOT NULL;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'share_intents_overhype_id_user_ai_images_id_fk' AND conrelid = 'share_intents'::regclass) THEN
    ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_overhype_id_user_ai_images_id_fk"
      FOREIGN KEY ("overhype_id") REFERENCES "user_ai_images"("id") ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'share_intents_fact_id_facts_id_fk' AND conrelid = 'share_intents'::regclass) THEN
    ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_fact_id_facts_id_fk"
      FOREIGN KEY ("fact_id") REFERENCES "facts"("id") ON DELETE CASCADE;
  END IF;
END $$;
--> statement-breakpoint
DO $$
DECLARE
  bad bigint;
  total bigint;
BEGIN
  SELECT count(*) INTO total FROM share_intents;

  -- Exactly the column the kind names. Every existing row is a meme row with a
  -- meme, so this is added validated; it is rebuilt on a re-run, which is safe
  -- because the expression does not change.
  ALTER TABLE "share_intents" DROP CONSTRAINT IF EXISTS "share_intents_target_check";
  ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_target_check" CHECK (
    ("item_kind" = 'meme' AND "meme_id" IS NOT NULL AND "overhype_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'overhype' AND "overhype_id" IS NOT NULL AND "meme_id" IS NULL AND "fact_id" IS NULL)
    OR ("item_kind" = 'fact' AND "fact_id" IS NOT NULL AND "meme_id" IS NULL AND "overhype_id" IS NULL)
  );

  SELECT count(*) INTO bad FROM share_intents
    WHERE NOT ("platform" IN ('copy_link','web_share','twitter','facebook','whatsapp','telegram','linkedin','email'));
  -- Written in the form pg_dump prints it (as 0156 and 0159 do), so a
  -- database built here and one restored from a dump compare equal.
  ALTER TABLE "share_intents" DROP CONSTRAINT IF EXISTS "share_intents_platform_check";
  IF bad = 0 THEN
    ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_platform_check"
      CHECK (((platform)::text = ANY (ARRAY[('copy_link'::character varying)::text, ('web_share'::character varying)::text, ('twitter'::character varying)::text, ('facebook'::character varying)::text, ('whatsapp'::character varying)::text, ('telegram'::character varying)::text, ('linkedin'::character varying)::text, ('email'::character varying)::text])));
  ELSE
    ALTER TABLE "share_intents" ADD CONSTRAINT "share_intents_platform_check"
      CHECK (((platform)::text = ANY (ARRAY[('copy_link'::character varying)::text, ('web_share'::character varying)::text, ('twitter'::character varying)::text, ('facebook'::character varying)::text, ('whatsapp'::character varying)::text, ('telegram'::character varying)::text, ('linkedin'::character varying)::text, ('email'::character varying)::text]))) NOT VALID;
  END IF;

  RAISE NOTICE '[0196] share_intents: % rows, all meme rows; rows outside the eight platforms (kept, check NOT VALID if any): %', total, bad;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_share_intents_overhype_created" ON "share_intents" ("overhype_id", "created_at") WHERE "overhype_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_share_intents_fact_created" ON "share_intents" ("fact_id", "created_at") WHERE "fact_id" IS NOT NULL;
