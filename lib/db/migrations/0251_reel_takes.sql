-- PROTOTYPE (Issue #2235; docs/plans/PLAN_REEL_PROMPT_BUILDER.md, approved by
-- David 2026-12-25). EXPAND only: one new, empty table for the takes of an
-- Overhype Reel an admin directs on the dev site. No existing row changes.
-- Re-run: every statement is IF NOT EXISTS, since Replit's publish may create
-- the table before this runs. Rollback: the previous release never reads it.
CREATE TABLE IF NOT EXISTS "reel_takes" (
	"id" serial PRIMARY KEY NOT NULL,
	"fact_id" integer NOT NULL,
	"client_key" varchar(64) NOT NULL,
	"star" varchar(20) NOT NULL,
	"direction" jsonb NOT NULL,
	"prompt" text NOT NULL,
	"seconds" smallint NOT NULL,
	"status" varchar(16) DEFAULT 'saved' NOT NULL,
	"request_id" varchar(128),
	"video_path" text,
	"error" text,
	"score" smallint,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reel_takes_status_check" CHECK (("status")::text = ANY ((ARRAY['saved'::character varying, 'sending'::character varying, 'rendering'::character varying, 'done'::character varying, 'failed'::character varying, 'unresolved'::character varying])::text[])),
	CONSTRAINT "reel_takes_score_check" CHECK ("score" IS NULL OR ("score" >= 1 AND "score" <= 5))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_reel_takes_client_key" ON "reel_takes" USING btree ("client_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_reel_takes_fact" ON "reel_takes" USING btree ("fact_id","id");
