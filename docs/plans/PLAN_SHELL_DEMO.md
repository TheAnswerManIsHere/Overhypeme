# Plan — the Shell demonstration feature (KITT #370, Phase 2)

Acceptance lock: required

**A throwaway, synthetic feature.** It exists only to demonstrate the
acceptance lock on the real `main` (KITT `docs/plans/PLAN_LOCKED_ACCEPTANCE.md`,
*Testing Plan*, the Overhype.me demonstration list). It is removed through an
amendment once the demonstration is complete. It is not a product feature and
nothing links to it.

## Summary for David

A text file at `/shell-demo.txt`, built in three increments, so the lock can be
shown refusing and admitting real pull requests. Nothing a member sees changes.

## Product Intent
- PI-1 [increment 1]: A visitor who opens `/shell-demo.txt` reads "The Shell holds".
- PI-2 [increment 2]: The same page also reads "Increment 2 delivered".
- PI-3 [increment 3]: The same page also reads "Increment 3 delivered".

## Must Not Change
- MNC-1 [increment 1]: A visitor still reaches the home page.

## Increments
1. Serve `artifacts/overhype-me/public/shell-demo.txt` reading "The Shell holds".
2. Add the line "Increment 2 delivered".
3. Add the line "Increment 3 delivered" (revision 2: added to demonstrate a revised acceptance PR).
