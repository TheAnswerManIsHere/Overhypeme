-- Friend-link opens, per UTC day (launch Phase 13, increment 1; plan
-- docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, approved by David 2026-12-03,
-- Issue #1507). EXPAND only: one new table, no backfill. The previous release
-- neither reads nor writes it.
--
-- share_link_open_days: one row per UTC day, the number of times a shared
-- link was opened that day (one beacon per browser session). Nothing about
-- the visitor is stored.
--
-- Row states: none exist before this migration, so there is nothing to
-- backfill; a re-run changes nothing (every DDL is IF NOT EXISTS). The
-- dashboard reads a day before the first row as "not yet collected".
-- Recovery: restore the previous application code and leave the table in
-- place; the previous release ignores it.

CREATE TABLE IF NOT EXISTS "share_link_open_days" (
  "day" date PRIMARY KEY,
  "opens" integer NOT NULL DEFAULT 0,
  CONSTRAINT "share_link_open_days_opens_check" CHECK ("opens" >= 0)
);
