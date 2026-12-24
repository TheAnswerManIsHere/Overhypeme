# Adding a table, route, queue or screen: the registries that must also learn of it

**The gotcha.** Several of this repo's guards keep a fixed list, and a new
thing is a failure until it is on that list. The failure usually appears
only in the full suite or in CI, not in the file you are editing. Each line
below cost at least one red run in the 2026-11-21 → 11-29 window (harvest
notes on #1295, #849, #1331, #1346, #887, #1244, #850, #1018).

| You add | Also update |
|---|---|
| a table | `lib/db` `tableClassification.ts`; the legacy fixture's `testing/legacyFixture/allowlist.ts`; `retentionSchedule.ts`; `privacyRetention.ts` when the Privacy page groups it |
| a `users` column | `testing/legacyFixture/allowlist.ts` (classify it `drop` when it can hold an admin's judgement about a real person) |
| a migration that drops a table | `RETIRED_TABLES` in `retirementLosses.ts` (only the Repl's rehearsal checks this; CI does not) |
| a field on the compiled image prompt | `testing/legacyFixture/shapes.ts`, which stops on unknown keys |
| a state-changing route | `middlewares/readOnlyGate.ts` (`phase16.readOnlyMode.test.ts`) |
| an `/admin/*` route | the table in `routes.admin.auth.test.ts` |
| an admin nav item | `helpMap.ts` and the two e2e sidebar lists |
| a job queue | `RESUMES_FROM_CHECKPOINTS` (`jobQueuesResume.test.ts`) and its `register…` call in `src/index.ts` above `runAsyncJobsWorker()` (`jobHandlersRegistered.guard.test.ts`) |
| a kind of AI call | `aiDouble/recorder.ts`, then a top-up acceptance recording in the same PR. A call kind the recorder does not know stalls the recording run: the journey times out after 900 s with no error. |
| an e2e spec under `e2e:screens` | the suite list of one of its two halves, `e2e:screens:pages` or `e2e:screens:member` (each a CI shard; add to the shorter), which names its suites one by one |
| a Manual edit | `generate:help` ([`manual-edits-need-help-regeneration.md`](manual-edits-need-help-regeneration.md)) |
| a deletion of a file the docs cite | `check-docs-accuracy` fails until the citations go |

The content-visibility rule is also a class guard: an "is it deleted?" read
uses `liveContent(table)`, never a hand-written `isNull(deletedAt)`.
