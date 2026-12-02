-- A job's claim priority (launch Phase 12, increment 2's volume measurement;
-- plan docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md, *Fact of the Day*, "Volume":
-- "a priority for account mail is designed then, as its own reviewed change").
-- EXPAND only: one column with a constant default, which Postgres adds without
-- rewriting the table.
--
-- Workers claim the highest priority first, then oldest-due first, as before.
-- Every existing row, and every row the previous release writes during a
-- publish, is 0 (normal), so for them nothing changes. List email (Fact of the
-- Day) is enqueued below 0, so account mail queued behind a large batch is
-- claimed at the next tick instead of after the batch drains.
--
-- Idempotent (IF NOT EXISTS). Recovery: restore the previous code and leave
-- the column; the previous release neither reads nor writes it.

ALTER TABLE "async_jobs" ADD COLUMN IF NOT EXISTS "priority" smallint NOT NULL DEFAULT 0;
