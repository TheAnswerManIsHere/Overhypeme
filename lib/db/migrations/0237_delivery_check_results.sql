-- The delivery checks' current results (Operations watch, Phase 1; PLAN_OPS_CANARY.md, approved by David
-- 2026-12-17; Issue #1982). EXPAND only: one new table, read and written only by lib/deliveryChecks/. The
-- previous release never touches it.
--
-- One row per check: the hourly signed Stripe heartbeat in this environment and, in production, the outside
-- probe of the development payment address. Current state only; the incident history is Sentry's.
--
-- Row-state matrix: no existing rows and no backfill. An absent row means the check has never run here, and is
-- shown so on Operations. A row the check could not update keeps its last state; the check's alert is raised
-- before and independently of that write, so a lost write never silences an alert.
--
-- Idempotent: IF NOT EXISTS throughout, and the CHECK is added only when missing.
CREATE TABLE IF NOT EXISTS "delivery_check_results" (
  "check_id" varchar(64) PRIMARY KEY NOT NULL,
  "status" varchar(24) DEFAULT 'never' NOT NULL,
  "reason" text,
  "failing" boolean DEFAULT false NOT NULL,
  "failing_since" timestamp with time zone,
  "last_attempt_id" text,
  "last_attempt_at" timestamp with time zone,
  "outstanding_attempt_id" text,
  "outstanding_emitted_at" timestamp with time zone,
  "last_pass_at" timestamp with time zone,
  "last_pass_attempt_id" text,
  "last_judged_at" timestamp with time zone,
  "last_failed_attempt_id" text,
  "last_alerted_attempt_id" text,
  "uncheckable_since" timestamp with time zone,
  "long_alerted_ref" text,
  "stripe_account_id" varchar(64),
  "livemode" boolean,
  "canary_customer_id" varchar(255),
  "isolation_checked_at" timestamp with time zone,
  "isolation_detail" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'delivery_check_results_status_check') THEN
    ALTER TABLE "delivery_check_results" ADD CONSTRAINT "delivery_check_results_status_check"
      CHECK ("status" IN ('never', 'pending', 'passing', 'failing', 'not_running', 'interrupted', 'asleep'));
  END IF;
END $$;
