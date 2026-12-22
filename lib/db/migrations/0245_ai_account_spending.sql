-- AI spending by account, increment 1 (docs/plans/PLAN_AI_SPEND_ALERT.md,
-- approved by David 2026-12-21; Issue #2071). EXPAND only: three new, empty
-- tables and one nullable column. Nothing is backfilled, so account
-- figures start partway through the day of the deploy.
--
-- ai_account_costs: which account caused a submission, written beside its
--   ai_cost_records row. Kept 35 days; an account's rows go with the account.
-- ai_spend_alerts: one row per alert, account and UTC day, so each rings once.
-- ai_deleted_account_returns: one anonymous amount per UTC day.
-- image_prompt_attempts.purged_spend: set as an account is deleted, on a bought
--   picture whose cost is not recorded yet. Null on every existing row.
--
-- Row-state matrix: no existing row. Re-run: every statement is IF NOT EXISTS,
-- since Replit's publish may create these tables before this runs.
-- Rollback: the previous release never reads these tables; they can stay.
CREATE TABLE IF NOT EXISTS "ai_account_costs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ai_account_costs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" varchar NOT NULL,
	"day" date NOT NULL,
	"attempt_id" bigint,
	"cost_usd" numeric(12, 6) NOT NULL,
	"funding" varchar(8) NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_account_costs_funding_check" CHECK (("funding")::text = ANY (ARRAY[('paid'::character varying)::text, ('unpaid'::character varying)::text])),
	CONSTRAINT "ai_account_costs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_spend_alerts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ai_spend_alerts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"day" date NOT NULL,
	"kind" varchar(20) NOT NULL,
	"user_id" varchar,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_spend_alerts_once" UNIQUE("day","kind","user_id"),
	CONSTRAINT "ai_spend_alerts_shape_check" CHECK ((("kind")::text = 'site_warning'::text) = ("user_id" IS NULL)),
	CONSTRAINT "ai_spend_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_deleted_account_returns" (
	"day" date PRIMARY KEY NOT NULL,
	"cost_usd" numeric(14, 6) NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_ai_account_costs_user_day" ON "ai_account_costs" USING btree ("user_id","day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_ai_account_costs_day" ON "ai_account_costs" USING btree ("day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IDX_ai_spend_alerts_user" ON "ai_spend_alerts" USING btree ("user_id") WHERE "user_id" IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "UQ_ai_spend_alerts_site" ON "ai_spend_alerts" USING btree ("day","kind") WHERE "user_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "image_prompt_attempts" ADD COLUMN IF NOT EXISTS "purged_spend" varchar(8);
