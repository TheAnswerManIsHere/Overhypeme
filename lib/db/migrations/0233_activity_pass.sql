-- The Activity feed's recurring pass (launch Phase 17, plan 1, increment 6c; approved by David 2026-12-12 and
-- 2026-12-14, Amendment 1; Issue #1566). EXPAND only: one new table with one row.
--
-- The pass reads the permanent record after commit (the credit ledger through the member statement, the
-- picture settlement record, membership history) and writes one Activity entry per occurrence. This row is
-- how far it has read: each run reads from a little before `scanned_to` (an overlap, for a row whose
-- transaction committed after the previous run read past its time) up to the run's start, and moves
-- `scanned_to` only once every entry in that span is written. An interrupted run leaves it where it was, so
-- the next run writes what is missing; entries already written are skipped by their occurrence identity
-- (migration 0232's unique index).
--
-- The row is inserted at this migration's time, so the pass starts from when 6c ships: nothing earlier is
-- reported ("no backfill of history before the increment ships").
--
-- Row-state matrix: no existing table or row changes. Absent table -> created with its row. Present table
-- without the row -> row inserted. Present with the row -> untouched (a re-run never moves the watermark).
--
-- Recovery: an earlier release ignores the table. Dropping it is safe; the next release re-creates it from
-- the time of that migration, skipping what happened in between.

CREATE TABLE IF NOT EXISTS "activity_pass_state" (
  "id" smallint PRIMARY KEY CHECK ("id" = 1),
  "scanned_to" timestamp with time zone NOT NULL DEFAULT now()
);

INSERT INTO "activity_pass_state" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
