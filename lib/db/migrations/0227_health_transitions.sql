-- The health-transition record (launch Phase 18, increment 2; plan
-- docs/plans/PLAN_PHASE18_SEED.md, approved by David 2026-12-07; Issue #1705).
-- EXPAND only: one new table. No backfill: empty is the correct starting
-- state, read as "healthy, nothing recorded yet".
--
-- health_transitions: one row each time the overall operational-health
-- verdict (lib/operationalHealth.ts) changes, or the set of parts that failed
-- changes while it stays unhealthy: when, the verdict, and each failed or
-- unjudgeable part with its reason, in `failed_parts`. Appended by the
-- evaluation that saw the change; never updated. Admin -> Operations lists the
-- last 30 days; the retention-windows job deletes rows older than that.
--
-- Row states:
--   - every existing row of every existing table: untouched.
--   - a re-run: IF NOT EXISTS on the table and index; a no-op.
--   - the previous release: never reads or writes the table.
--
-- Rollback (by hand; the runner has no down step): redeploy the previous
-- release and drop the table. No earlier code reads it.

CREATE TABLE IF NOT EXISTS "health_transitions" (
  "id" bigserial PRIMARY KEY,
  "recorded_at" timestamp with time zone NOT NULL DEFAULT now(),
  -- 'healthy', 'unhealthy' or 'unjudgeable', typed in code. No CHECK: an
  -- IN-list's printed form changes when a dump is restored, and production
  -- receives its structure by Replit's copy, so the structure check would
  -- report it as a difference on every run.
  "verdict" varchar(16) NOT NULL,
  "failed_parts" jsonb NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS "IDX_health_transitions_recorded_at" ON "health_transitions" ("recorded_at");
