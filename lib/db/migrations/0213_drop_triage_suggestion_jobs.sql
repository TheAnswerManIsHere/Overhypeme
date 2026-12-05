-- Retire the AI's triage suggestion, part 2 of 2: delete its queue's jobs
-- (plan docs/plans/PLAN_REMOVE_TRIAGE_SUGGESTION.md, Issue #1607). The code
-- that queued `triage_suggestion` jobs (the duplicate check's result and the
-- wording edit at Triage) and the handler that ran them are removed in the
-- same change, so no job on it would ever run again. Runs after 0212 has
-- committed, so no old producer can queue another (0212's header).
--
-- Row-state matrix (counts are RAISEd as a NOTICE, by status):
--   async jobs on triage_suggestion -> deleted, whatever their status (a
--                                      pending one would never run; a done or
--                                      failed one is history of a removed job)
--   jobs on every other queue       -> untouched
--   none on the queue               -> no-op ("none")
--
-- Cost records are untouched: they keep their own kind and reference no job.
-- Deleting a row does not cancel a model call already sent; that call's cost
-- is still recorded under "triage_suggestion".
-- Rollback: the deleted rows are queue bookkeeping only; the code is a revert.
-- Idempotent: re-running deletes nothing.
DO $$
DECLARE
  v_jobs text;
BEGIN
  -- One pass: the rows deleted are the rows counted.
  WITH d AS (DELETE FROM async_jobs WHERE queue = 'triage_suggestion' RETURNING status)
  SELECT coalesce(string_agg(status || ' ' || n, ', ' ORDER BY status), 'none') INTO v_jobs
    FROM (SELECT status, count(*) AS n FROM d GROUP BY status) s;
  RAISE NOTICE '[0213] triage_suggestion jobs deleted: %', v_jobs;
END $$;
