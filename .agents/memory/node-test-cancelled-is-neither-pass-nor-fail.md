# A `node --test` run reports cancelled tests apart from pass and fail

**The gotcha.** A `node --test` summary has `# cancelled`, `# skipped` and
`# todo` lines beside `# pass` and `# fail`. A test that never settles (a
promise left pending, so the event loop empties) is reported as
`cancelledByParent`. It is counted under `# cancelled`, not `# fail`, and
whatever was still unfinished in the process is cancelled with it: later
tests in its suite, later `describe` blocks, later files in a shard. So
`# fail 0` does not mean the suite passed.

**How it bit.** On PR #1979 — Stripe boundary: a caller arriving during a
running verification joins it, never refused (#1935), I checked 23 suites
with `grep -E "^# (pass|fail)"` and reported "0 failures" in the PR body.
`stripeModeToggle` had actually printed `# tests 30 # pass 27 # fail 0
# cancelled 3`: the fix had made one test wait forever. CI's `Test` job went
red and Astra's assessment found it. The local check had looked green.

**The rule.**
- **The runner's exit status comes first.** A nonzero exit is a failure to
  investigate, even when every count looks right. An error after the tests
  finish can produce perfect counts and exit status 1.
- **Then read every count:** `grep -E "# (tests|pass|fail|cancelled|skipped|todo) "`.
  The pattern is unanchored on purpose: the sharded runner
  (`run-tests-sharded.sh`) prefixes each line with `[shard k/N] `.
  `run-test.sh` output is unprefixed.
- **Green means exit 0, `fail` 0 and `cancelled` 0.** `pass` need not equal
  `tests`: skipped and todo tests count in `tests` but not in `pass`, and
  some suites skip on purpose (for example when a capability is missing in
  the environment). A skip is reported as a skip, never as a pass.
- **To find what hung**, grep `not ok` together with `failureType`. Start
  from the first `cancelledByParent` entry ("Promise resolution is still
  pending"), and check that test and the setup hooks enclosing it (`before`,
  `beforeEach`). A pending setup hook produces the same message on tests
  whose bodies never ran.
