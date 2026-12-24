# What each unit test here was seen to notice

Evidence for Issue #1971, beside [`BROWSER_TEST_PROOF.md`](BROWSER_TEST_PROOF.md).
Every test is run with the code it protects broken on purpose. A unit test is
cheap, so the bar is lower than a browser test's: it stays if it notices any
break that matters in the code it runs. The rule is KITT's
([`test-worth.md`](../engineering/test-worth.md)).

## Web components: what each unit test was seen to notice (2026-12-24)

Section W1 of the test proof (Issue #1971): `artifacts/overhype-me/src/components/**`,
162 test files. The bar for a unit test is that it notices a break that matters
in the code it runs.

**1,477 tests, before and after**: 3 removed, 3 added. Test time on one machine went
from 116 seconds to 110. All pass.

### How

An automatic screen made 2,911 small changes to the source, one at a time (a
condition turned round, a call or attribute taken out, an early return, a word
or number changed), ran the test file that reaches each, and stopped trying for
a test once it had noticed one. The scripts are in the comment "The automatic
screen for the web app's unit tests" on Issue #1971.

| | Tests |
|---|---|
| Noticed at least one change, by a check of its own failing | 1,375 |
| Not noticed by the screen, or only by the code crashing; broken by hand | 102 |

Two stricter passes followed:

- **Tests that only check something is absent** can pass because the page is
  broken. 37 had been counted because something *else* went missing. They were
  tried again until the absence check itself failed, or broken by hand.
- **Tests that wait a fixed time and then check nothing happened** were broken by
  hand where the screen had not made that check fail.

The tests `main` changed or gained in this section the same afternoon (PRs #2278
and #2279: `SignInMethods`, `MemeShareModal`, `shareChoices`) went through the
screen too, apart from these counts.

Every test still here noticed a break. One needs two breaks at once:
`useAutoSelectDefault` with no key, because the code is guarded twice.

### What could not fail, and what was done

| Test | Why it could not fail | Now |
|---|---|---|
| Help navigation guard, the four "detects a bypass" tests | They ran a second copy of the analysis kept in the test: 4 holes made in the real guard, none noticed | One analysis for the page and the broken copies; 7 holes tried, all noticed. Three tests added |
| Help popover inside the review window | It pressed Escape, which nothing there turns into closing the window | It taps the backdrop, and fails when that reaches the window |
| Face cut-out, an old placement draws as before | It compared the code with itself: an arrow tip moved on every old placement passed all of the file | Held to numbers |
| Drawing screen, the bar never falls behind | No frame was ever older than the screen's render, the one case the clamp is for | A frame arrives late |
| Upgrade offer promises no AI memes; gag panel shows no "of 3" | The words were matched with word boundaries, and a page's lines run together in its text ("AI memes200 memes a day") | Matched without them |

### Removed

| Test | Why | Held by |
|---|---|---|
| The identity mirror, signed out | Noticed nothing, with the signed-in check removed too: no account means no name | The nameless account's test |
| Leaving the drawing screen during the reveal | It waited 3 seconds; since the 10-second countdown, nothing could happen that soon | `continueCountdown.test.tsx`, which notices the same fault |
| A fresh signed-out meme builder sends nothing | It has no photo, so it sends nothing even with the sign-in check removed | The two tests beside it, which notice that fault |

No change the screen made was noticed by a removed test alone.

**Kept, though it sees only one form of its fault**: the moderation hashtag
editor offers no AI suggestions. It looks for the old feature's exact words, and
a list worded otherwise would pass. It is a bug's regression test (David,
2026-11-24) and no other test notices that bug coming back.

### What this does not show

- One noticed change proves a test works. It does not prove every check inside
  it does.
- **Not tried**: absence checks inside tests that also check something present.
  About a dozen look for a name nothing writes any more (for example
  `reaction-open`, `ai-picture-elapsed`). Their tests are sound without them.
- Two tests that notice the same break were both left where they are cheap.
- Rules the browser alone applies, such as layout and real scrolling, are not in
  these tests.

## The small suites, and the server's last third (in progress) (2026-12-24)

Evidence for Issue #1971. Each test was run with the code it protects broken on
purpose. A unit test is cheap, so it stays if it notices any break that matters.

### The small suites: `scripts/__tests__`, `lib/**`, `cloudflare/**`

320 tests in 36 files became 319. Files with the `SYNCED FROM KITT` banner are
KITT's and were not looked at. Run one file after another they take about 35 seconds, before and after.

Every source file was changed in small ways, one at a time: a condition turned
round, a call taken out, a value or a branch of a pattern changed. A test that
noticed none was then given a fault by hand, where such changes cannot reach
(SQL, lists, workflow and script text).

| What was wrong | What was done |
|---|---|
| **Whether the child-safety audit ledger is really protected** (`ncmecAuditBoundaryStatus`): the answer is false on every test database, so no test in the file noticed when the owner of the table, of the guard function or of either schema was left out of it, nor a trigger or guard that no longer protects anything | One new test builds a protected ledger in a schema of its own, sees *true*, then undoes each part and sees *false*. It notices 10 faults nothing in the file did |
| "An unguarded pool hands out a client with no error listener" ran none of our code: it checked the `pg-pool` library | Removed. With our guard taken out, the tests beside it fail |
| "DISCLOSED names each provider once" noticed only a repeated entry, which changes nothing the check does | Removed. With the entry repeated, the other 13 tests pass, and the first entry still answers |

Seen to notice only by hand:

| Test | Fault |
|---|---|
| Every table is classified | a table left off the list; a table that does not exist |
| Only an explicit "not needed" skips the heavy CI jobs | the condition asking for "yes"; a failed classifier skipping |
| Every job narrows its package sources first | the step removed, in each of the four workflows |
| No browser test asserts a box exists | such a read added |
| The browser suite's own lanes are sound | a spec left off the list; evidence kept from an earlier attempt |
| Database settings are read from the catalog | the two read the wrong way round |
| The migration runner's entry points | the module running by itself; the command line passing with no database, or unable to apply |
