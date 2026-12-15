-- The Activity feed's recurring pass (launch Phase 17, plan 1, increment 6c; approved by David 2026-12-12 and
-- 2026-12-14, Amendment 1; Issue #1566). EXPAND only: one new table with one row, and three indexes.
--
-- The pass reads the permanent record after commit (the credit ledger through the member statement, the
-- picture settlement record, membership history) and writes one Activity entry per occurrence. This row is
-- how far it has read: each run reads from a little before `scanned_to` (an overlap, for a row whose
-- transaction committed after the previous run read past its time) up to the run's start, and moves
-- `scanned_to` only once every entry in that span is written. An interrupted run leaves it where it was, so
-- the next run writes what is missing; entries already written are skipped by their occurrence identity
-- (migration 0232's unique index).
--
-- Three indexes let each run read only its span (about 65 minutes) instead of the whole table:
-- credit_ledger by created_at, image_prompt_attempts by member_delivered_at (delivered member pictures only)
-- and membership_history by created_at. Plain CREATE INDEX: these tables are small before launch, and the
-- brief write lock is taken once.
--
-- The row is inserted at this migration's time, so the pass starts from when 6c ships: nothing earlier is
-- reported ("no backfill of history before the increment ships").
--
-- Row-state matrix: no existing row changes; the indexes are built over existing rows. Absent table -> created with its row. Present table
-- without the row -> row inserted. Present with the row -> untouched (a re-run never moves the watermark).
--
-- Recovery: an earlier release ignores the table. Dropping it is safe; the next release re-creates it from
-- the time of that migration, skipping what happened in between.

CREATE TABLE IF NOT EXISTS "activity_pass_state" (
  "id" smallint PRIMARY KEY CHECK ("id" = 1),
  "scanned_to" timestamp with time zone NOT NULL DEFAULT now()
);

INSERT INTO "activity_pass_state" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;

CREATE INDEX IF NOT EXISTS "IDX_credit_ledger_created_at" ON "credit_ledger" ("created_at");
CREATE INDEX IF NOT EXISTS "IDX_ipa_member_delivered_at" ON "image_prompt_attempts" ("member_delivered_at") WHERE "member_delivered_at" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_membership_history_created_at" ON "membership_history" ("created_at");
