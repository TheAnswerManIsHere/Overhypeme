-- Fact of the Day's send record (launch Phase 12, increment 2; plan
-- docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, approved by David 2026-12-02,
-- Issue #1466). EXPAND only: one new table. The previous release neither reads
-- nor writes it.
--
-- One row per New York send day, written in the same transaction that queues
-- that day's emails (jobs/factOfTheDay.ts, runDailyFactOfTheDay). Two readers:
--   - the fact picker, which leaves out every fact sent in the previous 30 days
--     (and, when every active fact was, takes the least recently sent; Q7: 1);
--   - the once-a-day guard, whose primary key makes a second batch for the same
--     New York day fail and roll back whole, beside the task completion mark.
--
-- fact_id is SET NULL when a fact is deleted: the day stays sent, only which
-- fact it was is lost. No personal data: no member, no address.
--
-- Row states: none exist before this release (no backfill; the first batch
-- after deploy writes the first row). A day with no active fact writes no row.
-- Idempotent: IF NOT EXISTS throughout. Recovery: restore the previous code and
-- leave the table in place; the previous release ignores it.

CREATE TABLE IF NOT EXISTS "fact_of_the_day_sends" (
  "send_day" date PRIMARY KEY,
  "fact_id" integer REFERENCES "facts"("id") ON DELETE SET NULL,
  "queued" integer NOT NULL,
  "skipped" integer NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "idx_fact_of_the_day_sends_fact" ON "fact_of_the_day_sends" ("fact_id", "send_day");
