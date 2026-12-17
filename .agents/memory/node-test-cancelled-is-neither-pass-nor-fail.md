# A `node --test` run reports cancelled tests apart from pass and fail

**The gotcha.** A `node --test` summary has a `# cancelled` line beside
`# pass` and `# fail`. A test that never settles (a promise left pending,
so the event loop empties) is `cancelledByParent`. It is counted under
`# cancelled`, not `# fail`, and every test after it in the same suite is
cancelled too. So `# fail 0` does not mean the suite passed.

**How it bit.** On PR #1979 — Stripe boundary: a caller arriving during a
running verification joins it, never refused (#1935), I checked 23 suites
with `grep -E "^# (pass|fail)"` and reported "0 failures" in the PR body.
`stripeModeToggle` had actually printed `# tests 30 # pass 27 # fail 0
# cancelled 3`: the fix had made one test wait forever. CI's `Test` job went
red and Astra's assessment found it. The local check had looked green.

**The rule.** When reading a suite's result, grep `^# (tests|pass|fail|cancelled)`
and treat it as green only when `pass` equals `tests` and `cancelled` is 0.
To see why something was cancelled, grep `not ok` with `failureType`. The
first test with `cancelledByParent` and "Promise resolution is still
pending" is the one that hung; the ones after it are collateral.
