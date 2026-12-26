-- PROTOTYPE (Issue #2235). The announcer and the captions of a fact's video
-- gag: one new table of paid readings, and one nullable column on the gag for
-- its marks, pacing and caption look. EXPAND only, no backfill.
-- Row-state matrix: every video gag made before this has a null "finish",
-- which the screen reads as nothing worked on yet.
-- Re-run: everything is IF NOT EXISTS.
-- Rollback: the previous release ignores both.
CREATE TABLE IF NOT EXISTS "reel_readings" (
	"id" serial PRIMARY KEY NOT NULL,
	"gag_id" integer NOT NULL,
	"client_key" varchar(64) NOT NULL,
	"marks" jsonb NOT NULL,
	"script" text NOT NULL,
	"status" varchar(16) DEFAULT 'asking' NOT NULL,
	"words" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"audio_path" text,
	"request_id" varchar(128),
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reel_readings_status_check" CHECK (("status")::text = ANY ((ARRAY['asking'::character varying, 'done'::character varying, 'failed'::character varying])::text[]))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_reel_readings_client_key" ON "reel_readings" USING btree ("client_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_reel_readings_gag" ON "reel_readings" USING btree ("gag_id","id");
--> statement-breakpoint
ALTER TABLE "reel_gags" ADD COLUMN IF NOT EXISTS "finish" jsonb;
