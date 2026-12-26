-- PROTOTYPE (Issue #2235; docs/plans/PLAN_FACT_GAG_WORKSPACE.md, approved by
-- David 2026-12-25). A fact's video gags, saved with the fact: one new table,
-- and each existing take filed under the first one of its fact, with its words
-- from the newest take. No take's words, clip, score or notes change.
-- Re-run: the table and column are IF NOT EXISTS, and only a take not yet
-- filed is filed, so a gag edited since is never written over.
-- Rollback: the previous release never reads the table. It could not add a take
-- while "gag_id" is required, and only the dev site ever adds one.
CREATE TABLE IF NOT EXISTS "reel_gags" (
	"id" serial PRIMARY KEY NOT NULL,
	"fact_id" integer NOT NULL,
	"star" varchar(20) DEFAULT 'male' NOT NULL,
	"direction" jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"chosen_take_id" integer,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_reel_gags_fact" ON "reel_gags" USING btree ("fact_id","id");
--> statement-breakpoint
ALTER TABLE "reel_takes" ADD COLUMN IF NOT EXISTS "gag_id" integer;
--> statement-breakpoint
INSERT INTO "reel_gags" ("fact_id", "star", "direction")
SELECT DISTINCT ON (t."fact_id") t."fact_id", t."star", t."direction"
FROM "reel_takes" t
WHERE t."gag_id" IS NULL AND NOT EXISTS (SELECT 1 FROM "reel_gags" g WHERE g."fact_id" = t."fact_id")
ORDER BY t."fact_id", t."id" DESC;
--> statement-breakpoint
UPDATE "reel_takes" t
SET "gag_id" = (SELECT min(g."id") FROM "reel_gags" g WHERE g."fact_id" = t."fact_id")
WHERE t."gag_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "reel_takes" ALTER COLUMN "gag_id" SET NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_reel_takes_gag" ON "reel_takes" USING btree ("gag_id","id");
