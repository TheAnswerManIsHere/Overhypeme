# Plan: make the browser tests cheaper without running fewer of them

Acceptance lock: not required (CI tooling; no product behaviour changes)

## Summary for David

1. **Problem.** Browser tests are most of CI's cost. You agreed to tiers: critical ones on every push, a feature's own when it changes, the rest overnight. I replayed last week's real pushes against today's test times, and the tiers save little, because most changes touch shared code and must run everything.
2. **What you get.** Every PR still runs every check that guards the product. Two changes make that cheaper. Journeys that run twice for no added proof run once. And browser tests that don't need the slow development server move to the built site, which is what visitors get: five journeys that run on both take 35 to 43% of the time there. One group moves first and is timed; the rest follow only if it pays. A publish needs a complete green run of exactly what is being published. New features justify each browser test they add.
3. **What it leaves out.** The tiers, a new nightly run (every test already runs on every PR), any change to the lock on agreed tests, the go/no-go report and the load test.
4. **Questions for David.** Q3 below.
5. **Answered on my recommendation.** The rule for new tests applies to Overhype.me only, not your other products: it follows from this being an Overhype.me problem.
6. **How you'll check it.** Nothing to click. I post the before and after times a week later.
7. **Costs and risks that are yours.** No test is dropped or delayed, but fewer run on the development server, so a fault that shows only there could be missed. Visitors never get that server.

**Q3: Drop the tiers and make the tests cheaper instead?**

| Last week's pushes, replayed | Machine time | Wait after the last push on a busy day: typical / slowest quarter |
|---|---|---|
| As now | 879 h | 12.5 min / over 20.8 min |
| 1. Same tests, cheaper | 820 h (7% less) | 10.9 min / over 18.4 min |
| 2. The tiers you agreed | 847 h (4% less) | 11.7 min / over 18.8 min |

These are modelled, not measured. On an ordinary day all three give about 9 minutes. Removing the duplicates alone, which I measured, saves 3%; the rest of option 1's saving depends on that first timed move. Option 2 also needs the lock's own checker changed and lets some breaks through until the next morning. **Recommendation: 1.**

## Problem

Issue #1971. Browser jobs are about 103 of a full Build's 117 runner-minutes. Locked acceptance tests went from 1.4 to 24.4 runner-minutes in five days.

## Direction

CI that is fast and proportionate before launch, without removing anything a production system should have (David, 2026-12-23).

## Product Intent

- PI-1 [increment 1] No browser journey runs twice on a PR unless the two runs prove different things.
- PI-2 [increment 2] Browser specs that do not depend on the development server run against the built site, where a timed pilot shows a worthwhile net saving. If it does not, they stay, and that completes the item.
- PI-3 [increment 1] The publish steps require a complete green Build on `main` for the exact commit being published.
- PI-4 [increment 1] Every new browser behaviour, an addition to an existing spec included, has a stated reason a cheaper test cannot prove it.

## Must Not Change

- MNC-1 Every test identity that runs on a PR today still runs on every PR, at least once.
- MNC-2 The acceptance lock, its gate, its evidence and the locked tests' stacks are untouched.
- MNC-3 The required checks, what runs on `main`, result reuse and the `main is red` issue are untouched.

## Settled Decisions

- **Not built, each replayed.** Selection by feature (847 h; 861 h with locked tests always run). Holding browser tests until review is clean (716 to 729 h), until Build or all cheap checks pass (816, 782 h), or 3 or 6 minutes (844, 813 h): each made the ordinary median last-push wait longer, from 9.2 to between 10.8 and 16.8 min. Testing only the newest of several merges on `main` saves another 31 h, at the price of versions that get no browser run and a second workflow to keep honest; not worth it now.
- **Screenshot suites stay on PRs.** They also check privacy, withheld content and downloaded images.
- **No nightly run is added.** Everything already runs on every PR, and on `main` unless an identical tree passed.
- **The replay.** 401 PR runs and 101 `main` runs that ran the browser suites, 2026-12-16 to 12-23, at their real start times, with the median job times of nine recent full Builds, 40 job slots, first come first served, cancelled by the next push. It ignores other repositories' jobs. 879 h is this model at today's test load; 517 h was observed, with fewer tests for most of the week.
- **The inputs for option 1**, from one full Build's logs. Copies, seconds of test on the dev server against the built site: `identityFlow` 328 / 128, `aiPictureFlow` 230 / 81, `publicScreens` 115 / 48, `adminScreens` 102 / 42, `builderWideLayout` 90 / 39. Runner-minutes removed: 5.4 from copies; about 5 estimated from the built site, after leaving out the specs that need the dev server (about 487 seconds of test) and adding a build to each shard that moves. Copies alone: 849 h.
- **Revisit** selection by feature if the locked acceptance suites pass 60 runner-minutes on a PR.
- Now: increments 1 and 2. Never here: weakening the lock. Tier: internal.

## Proposed Design

**Copies (PI-1).** Nine specs lose their dev-server or unenforced copy and keep the enforced-CSP one: `adminScreens`, `aiPictureFlow`, `builderWideLayout`, `identityFlow`, `publicScreens`, `authJourney`, `authJourneyEmailList`, `oauthJourney`, `analyticsOutbound`. Before each is removed, its two runs are compared for anything that differs by environment; one that does keeps both. `routeLoadSmoke` keeps both: it caught a Vite-only failure. `adminBillingSync` keeps both unless its fake-Stripe setup proves identical. Only `e2e/lanes.json` changes, and a job left empty (`auth`, perhaps `billing`) goes with its workflow step, package command and testing guidance; the production-mode stack `loop` uses stays.

**Built site (PI-2).** The pilot is the accessibility group of `smoke` (`a11yKeyboard`, `a11yGuard`, `a11yAdminJourneys`, `a11yFoundation`): large, parallel, and with no known dependency on source modules. It runs against the enforced-CSP site the `enforced-csp` shard already builds, through `E2E_BASE_URL`, with that shard's check of the CSP report log. The whole job is timed, build and startup included. If it saves at least a quarter, the eligible specs of `surfaces`, `screens-pages` and `screens-member` follow.

Specs that import source modules or intercept their requests stay on Vite, grouped on an existing dev stack, with the reason in `lanes.json`: `pricingEntryPoints`, `memberHelp`, `feedbackWidgetPlacement` (and any other user of `helpers/sentryFeedback.ts`), `profilePhotoCrop`, `uploadConversion`. The full list comes from searching every spec and helper for `/src/` and `/@` paths before anything moves. `routeLoadSmoke`, `devColdLoad`, `facts-phone`, the photo suite of PR #2204 and every acceptance shard keep their stacks. For each moved spec, a request it delays or fails must be seen to match.

**Publish (PI-3).** One step in `docs/engineering/deploy-and-rollback.md`: read the Build on `main` for the commit the clean Repl checkout holds, or the run it reused. Without a complete green one, no publish is recommended.

**New tests (PI-4).** In `docs/tests/TESTING.md`, enforced by `check-e2e-lanes.mjs`: a spec added to `lanes.json` carries `browserBecause`, one sentence, or says it makes requests only. Existing specs are exempt by a fixed list of files. An addition inside an existing file is review's to check; one reason can cover related cases. For locked items, `overlay-declarations.md` says one browser test per distinct behaviour the user sees, and request-level tests through the same fixture for permutations of data, limits and copy where the item is observable there.

## Testing Plan

- The list of test identities run on the PR before and after each increment, compared by script: nothing missing and nothing newly skipped (MNC-1). The acceptance artifact still reconciles every mapped test.
- `check-e2e-lanes` tests: a new spec without its sentence fails; an old one passes.
- A deliberately broken journey fails on the built site in one moved shard.
- A week after increment 2: last-push waits and runner-minutes per full Build, before and after, on Issue #1971.

## Implementation Steps

1. Increment 1, one PR, after PR #2204 merges.
2. Increment 2, one PR.

## Risks and Mitigations

- **A failure only the dev server shows goes unseen.** Visitors never get the dev server; `routeLoadSmoke` and `devColdLoad` still cover it for David's use.
- **The policy breaks a stub.** The five journeys above already run under it.

## Questions for David

Q3, as in the Summary.

## Definition of Done

Every PI item true on `main` (PI-2 by either outcome of its pilot), every MNC item re-checked, and the one-week figures posted.
