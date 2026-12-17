# Plan — CI speed and cost (Issue #1971)

## Summary for David

**Problem.** A push now waits about 12 minutes for CI, and at today's unoptimised usage CI would cost about $849 a month once the repository is private.

**What you get.**
- Faster CI on the GitHub infrastructure we already use, with nothing new for you to maintain: browser tests run several at a time, the server tests are sped up, the Rendering checks run nightly, and editing a PR description no longer restarts CI.
- A weekly speed-and-cost line on Issue #1971, and after one full week a measured answer to "how fast, and what would it cost private".
- Every test still runs before every merge, proven by a test-by-test before/after comparison.

**What it leaves out.** Any new infrastructure. Where CI runs, and the security checks after going private, are decided after the measured week. Managed runner services are considered before any machine of our own.

**Questions for David.** None open. Answered 2026-12-17:
- **Q5:** yes. The post-merge re-run is skipped only when the full suite passed on identical code and nothing is currently failing on `main`.
- **Q7:** the 5- and 6-minute figures are aims, not pass/fail limits. *"Just do the best you can. You can't squeeze blood from a stone."* Results are reported as measured, slow runs listed.

**How you'll check it.** Nothing to click. Each step posts its measured numbers on Issue #1971.

**Costs and risks that are yours.** The targets may not be fully met on GitHub's standard machines, and the private-repository bill may land above $100 a month. Both come back to you with real numbers after the measured week; nothing is built to chase them before then.

## Problem

Measured on 2026-12-14 and 2026-12-15 from GitHub's run and job records (Issue #1971; Astra reproduced the Build figures, round 1):

- Build wall-clock per push: median 11.8 min, p90 14.2 min (97 runs).
- 9,633 billable minutes in two days: Build on PR pushes 3,830 (39.8%); Build on pushes to `main` 2,468 (25.6%); Rendering on `main` 1,537 (16.0%); Acceptance 682 (7.1%); Project sync 287 and Review gate 274 (one-minute jobs); CodeQL 461. About $849 a month at $0.006 a minute after Pro's $18.
- Of Build's minutes, the browser shards are 3,015 on PRs and 1,956 on `main`; Test 298 and 184; Frontend Test 233 and 128.
- The per-push checks alone already miss five minutes: Test executes in a median 272 s (p90 332 s), and run creation to Test's completion is median 337 s, p90 485 s, over five minutes in 27 of 44 PR runs (Astra, round 1).
- In the slowest browser shard, `a11yGuard` and `a11yKeyboard` take about 220 s each and `routeLoadSmoke` about 86 s, after 79 s of setup; `factsPhone.spec.ts` takes about 245 s on another shard (PR #1930's jobs). `playwright.config.ts` lines 11–12: `fullyParallel: false`, `workers: 1`.

## Direction

David, 2026-12-17: *"CI takes way too long as it is, and our development speed is abysmally slow, so I feel like we need to figure out how to cut CI time as dramatically as possible, not only for cost but also for time to deployment."* The repository goes private before Seed once CI's bill is known and under control (`decisions.md` 2026-12-16; `launch-definition.md` row 13).

## Product Intent

1. A push to a PR gets CI feedback in 5 minutes or less.
2. The full check required before merge takes 6 minutes or less.
3. CI's cost once private is cut as far as the existing GitHub infrastructure allows, and measured. The earlier "under $100 a month" line is a reference point, not a requirement that justifies new infrastructure (David, Q8: 1, 2026-12-17).

Items 1 and 2 are aims, pursued as far as GitHub's runners allow and reported as measured (David, Q7). Nothing is built to close a remaining gap under this plan.

## Must Not Change

- Every test still runs before a merge. None is removed, skipped, quarantined or weakened to reach a number.
- `Build`, `Test`, `Frontend Test`, `E2E Smoke` and `Review gate` stay required. A skipped required check never stands in for a passing one on a change that needed it.
- The provably-docs-only exemption and its fail-safe stay (`decisions.md` 2026-08-07). The exemption requires `run-heavy=false` explicitly, in all three heavy jobs' conditions (`build.yml:440,568,620`) and the aggregate (line 989); an absent output runs everything.
- Rendering keeps its three engines, its gallery and its manual dispatch. `Review gate` stays independent of any test-readiness signal.

## Settled Decisions

- The repository goes private before Seed, after CI minutes are cut and re-measured, a spending budget is set, and the post-switch proof merges (Q1: 2, Q2: 1; `decisions.md` 2026-12-16). That switch is not this plan's done condition.
- The three security checks' fate is decided before the private switch (same entry), after this plan's measured week.
- Push-to-`main` runs always run to completion (`decisions.md` 2026-08-07); Q5 asks David to narrow that.

## Source-of-Truth Analysis

- What runs and when: `.github/workflows/build.yml` (triggers lines 11–17 include `edited`; the PR concurrency group cancels in progress, lines 33–35; classifier lines 63–110; Postgres published on fixed host ports for Test and the shards, lines 447–467 and 657–673; the six hand-listed shards, lines 635–651; the `E2E Smoke` aggregate, lines 976–998, with no unit test today), `rendering.yml`, `acceptance.yml` (needs network and mount namespaces, `iptables` and `strace`, and must fail as an environment error without them: `docs/tests/TESTING.md:644–660`), `codeql.yml`, `dependency-review.yml`, `scripts/main-health.mjs` (treats skipped jobs as unknown, lines 19–37).
- The ruleset `Protect Main` requires the five contexts from GitHub Actions, squash merges, strict up-to-date off (Astra, round 1).
- Shared state in the browser suite: the read-only switch (`readOnlyMode.spec.ts`, `readOnlyDisabledActions.spec.ts`); seeded FREE/PAID accounts used by 30+ specs, some editing the profile; the sign-in throttle of 30 attempts per address per 15 minutes (`signInThrottle.ts:12–13`); the admin config row `routeLoadSmoke.spec.ts` changes and restores; the one canonical dev admin (`localAuth.ts:958–1015` signs in `DEV_ADMIN_EMAIL` only); `captureKit.ts`'s unlocked manifest read-modify-write (lines 51–73); the serial journeys `oauthJourney` and `loopJourney` (the latter with conditional skips).
- Isolation precedent: `artifacts/api-server/scripts/run-tests-sharded.sh` clones a template database per shard, with a shard-count override (lines 58–74).

## Proposed Design

### Phase 1 — Measure, and the cuts that test nothing less

1. **Metrics** (`scripts/ci-metrics.mjs`) implementing *Testing Plan*'s definitions. A weekly scheduled run on GitHub's hosted runners posts one line to Issue #1971. The baseline is posted first.
2. **Drop the `edited` trigger** from `build.yml`. Its own comment calls it "merely harmless", and editing a PR body today cancels and restarts the run.
3. **Rendering nightly** on `main`, plus the existing manual dispatch. It is advisory and never required.
4. **Q5 (approved).**
   - A successful full Build records the tree it actually checked out (the test-merge commit's tree), as a run artifact.
   - A push-to-`main` Build skips the heavy jobs only when all of these hold: the merged PR's last full green run recorded exactly `main`'s new tree; no `main is red` issue is open; and every lookup succeeded.
   - In every other case it runs everything.
   - `main-health.mjs` learns the deliberate skip as a pass with its evidence, never as unknown. A reused result never closes a `main is red` issue; only a full green run on the newest commit does, proven in Main health's existing tests.

### Phase 2 — Make each part faster

**2a. Parallel browser tests, with nothing shared that would collide.**
1. **Per-worker ordinary accounts.** Seed N copies of the FREE and PAID accounts; a helper picks one by Playwright's `parallelIndex`. That also splits the sign-in throttle, which counts per address.
2. **The dev admin stays one account**, under its existing login contract. Specs that change admin-owned or server-wide state (the read-only switch, the admin config row, admin notification preferences, real moderation actions, and any the sweep finds) run in a serial lane: a Playwright project that runs alone on its stack. Read-only admin specs stay parallel.
3. **Capture** writes one manifest file per worker, merged at the end. Its shared sign-in state file (`captureKit.ts:82–100`, used by five capture specs) is either kept serial or made per worker with matching accounts seeded on the acceptance server. The serial `describe` blocks keep their order.
4. **The sweep and its guard.** Every spec is classified once as parallel-safe or serial-lane, with the reason, in a checked-in list. CI's selection of what each job runs is derived from that same list, and a guard fails when a spec is in neither lane or in no job. `photoUpload.spec.ts` carries its existing purpose as its classification: it runs in the separate storage-double environment (`docs/tests/TESTING.md:472–486`), never in these jobs.
5. **Rebalance off the critical path.** The inventory-driven accessibility scans split into concurrent groups. `routeLoadSmoke` (keeping its four-second reload observation) and the long single files (`factsPhone`) move so no runner's sum exceeds the target. Workers are set from the runner's CPU count. Exact counts and allocation are settled by measurement.
6. **Proof of no lost coverage.** Compare test identities and multiplicities per suite and execution environment, CSP repetitions included, from `--list` before and after. Then check from the real run's results that no test was unexpectedly skipped. Ten consecutive green runs with retries off follow, before merge.

**2b. The per-push suites.** Measure Test and Frontend Test setup, database preparation and execution. Then raise `run-tests-sharded.sh`'s shard count to the cores available and trim setup: cached migrations template, one install. The separate database suite and the per-shard database isolation contracts stay as they are.

### Decided after the measured week, not in this plan

David, Q8: 1 (2026-12-17): no new infrastructure now. He is one person running all of this, and supported, proven infrastructure is worth more to him than a lower bill. After Phases 1–2 and one full measured week, a follow-up decision goes to him with the numbers, considering in this order: staying on GitHub's runners at the measured bill; a managed drop-in runner service (a `runs-on` change, nothing of ours to maintain; unable to verify: whether such services work with a personal GitHub account, their documentation would settle it); and last, a machine of our own. The security checks that stop at the private switch (`decisions.md` 2026-12-16) are decided then too, sized small: a leaked-key scanner plus the dependency checks we already have, unless David wants more.

The earlier versions' designs for a self-hosted machine, an on-demand full run and the security replacements, with Astra's reviews of them, are in the loop's record (`.agents/reviews/ci-speed/`, summarised on Issue #1971) and are not part of this plan.

## Data Model and Migration Impact

None. Test databases only.

## Admin/User UX Impact

None to the product. To David: faster merges and a weekly line on Issue #1971.

## Security, Permissions, and Validation

No permission changes. Removing the `edited` trigger and rescheduling Rendering change no access.

## Testing Plan

- **Push feedback:** from the GitHub run created for that push until every check promised on that push has finished, the fast browser subset included where present.
- **Full gate:** from its request on the candidate revision until all required test results for that revision are available. When the full suite runs on every push, the push is its start.
- Queue time and execution time are reported separately, with p50, p90, maximum and every breach. Superseded and cancelled runs are reported separately and their cost kept. `Review gate` is verified independently on the candidate head.
- **Cost:** a monthly total at the observed workload, including fixed charges and remaining hosted usage. A hardware simulation, a private-repository forecast and an actual private-repository measurement are labelled as such.
- Work expected to stay on standard private GitHub runners is measured once on a 2-CPU runner, with Acceptance's hosted fallback priced, before any forecast relies on it.
- Each phase posts these on Issue #1971 before the next starts.
- Phase 2a's identity comparison, skip check and ten green runs.

## Implementation Steps

One PR per group, in order:
1. Phase 1: metrics and baseline, `edited`, Rendering nightly, and Q5.
2. Phase 2a (parallel browser tests), then 2b (the per-push suites).
3. One full measured week, then the numbers and the follow-up decision to David.

## Risks and Mitigations

- **Flaky parallel tests:** the sweep and guard, the serial lane, ten green runs, no retries.
- **Q5 hides an intermittent failure:** its condition, and the full run while `main` is red.
- **Targets not met on GitHub's runners:** reported with the measured gap; no infrastructure is added under this plan.

## Questions for David

None open. Answered by David, 2026-12-17: Q5 yes, as conditioned; Q7, best effort (the time figures are aims, reported as measured, never a pass/fail gate); Q8: 1, no new infrastructure now, which retired Q4 and deferred Q6.

## Definition of Done

Phases 1–2 merged; test identities equal to the baseline with no unexpected skips; one full week of measurements published on Issue #1971 against the two time aims (p50, p90, maximum, slow runs listed), with the projected private-repository bill on standard 2-CPU runners (one representative 2-CPU measurement taken, the forecast labelled as a forecast); and the follow-up decision put to David. The private switch remains row 13's and the 2026-12-16 decision's.
