# Postgres traps this schema has hit: trigger order, catalog scope, error wrapping

From the 2026-11-21 → 11-29 harvest notes (#1326, #1306, #1295, #1018,
#1244, #628). Each one passed locally and failed somewhere else.

- **Foreign-key triggers fire in name order, and the names carry constraint
  OIDs as text.** When a row is reached by two cascade paths and one of them
  does not cascade, whether the delete succeeds depends on OID order. That
  order differs between dev, production and the test templates, and once a
  cluster passes OID 99,999 new triggers sort first. A local pass proves
  nothing. Delete the dependent branch first, explicitly. To test it, re-add
  the constraint in a rolled-back transaction to force the bad order
  (`deleteFactRow`, #1327).
- **`pg_constraint` is database-wide.** A `WHERE conname = …` existence guard
  can match a same-named constraint in another schema (the test runner's
  clones) and skip creating the real one. Scope it with
  `conrelid = 'table'::regclass`.
- **A migration's own counting guard uses `current_schema()`, never
  `'public'`.** The tests run in `heliumdb_test`.
- **Write a CHECK constraint in `pg_dump`'s printed form**
  (`((col)::text = ANY (ARRAY[…]))`, as 0156 and 0159 do). Otherwise the
  dump/restore round trip in `phase3.productionAdopt.test.ts` sees a
  difference.
- **Drizzle wraps pg errors.** `code` and `constraint` are on `.cause`
  (`DrizzleQueryError`). Two payment checks read the top level and never
  fired (#1264, #1267). Tests built on hand-made pg errors hide this; test
  against the real database.
- **`FOR SHARE` locks only the rows the query returns.** Filtering the
  locking query takes no lock on the rows the filter drops.
- **SQL three-valued logic:** `NOT (a OR b)` is NULL when `a` is false and
  `b` is NULL, so a `WHERE` drops the row. Make the predicate definite
  *before* the negation, choosing the default by meaning:
  `NOT COALESCE(a OR b, false)` treats an unknown as "not current", so
  `(false, NULL)` reads stale and `(true, NULL)` reads current. Wrapping the
  negated expression instead (`COALESCE(NOT (a OR b), false)`) keeps the bug
  (the `renderIsCurrent` halves in `factAttention.ts`, Issue #1368).
- **`REASSIGN OWNED` and `DROP OWNED` act only on the current database.**
  Check `pg_shdepend` for anything elsewhere.
- **A cascade bypasses any count kept by explicit writes.** Before adding a
  hard delete, list the stored counts outside the row (`hashtags.fact_count`).
