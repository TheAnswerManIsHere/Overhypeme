# Plan: automated cross-browser rendering checks (Phase 1)

Workstream: #1839. Scope agreed by David in session chat, 2026-12-11 ("approved").

## Summary for David

1. **Problem.** Our automated browser checks run only in Chrome's engine, so a page that breaks only in Safari or Firefox gets past them. The iPad date-field overlap is one that already did.
2. **What you get.** Every pull request that touches the website runs a new check that opens eight key pages (home as a first-time visitor, a fact, the Facts list, search, the meme builder, profile settings, pricing, sign-in) in the Chrome, Safari and Firefox engines. It runs at five screen sizes: iPhone-sized, Android-sized, iPad-sized, a common laptop and a larger desktop. Every page is checked with ordinary content; where a page shows a name, text or pictures that can change, it is checked again with a long name, long text and real-shaped pictures. On every page it checks for sideways scroll, buttons or fields sitting on top of each other, and key text or controls cut off, hidden under a bar, or unreachable by scrolling. A failure names the page, browser engine, screen size and the exact element. This catches the common kinds of layout break on the content it tries; it can't promise to catch every possible one. Every run leaves one gallery: a single web page of labelled screenshots of every page, engine and size, each marked pass or fail. The check reports but doesn't block merges yet.
3. **What it leaves out.** Real iPhones, Macs, Android phones and in-app browsers (Phase 2, your call later); phones and tablets held sideways; admin screens; and every page beyond the eight.
4. **Questions for David.** None.
5. **How you'll check it.** On the pull request, open the "Rendering gallery" check's run page: it shows a pass/fail table, and has one gallery file to download, open and scroll. A test page with deliberately broken layouts shows each problem being caught.
6. **Costs and risks that are yours.** None. It runs free on GitHub, and no paid service is involved. Making it a blocking check later is a separate change you'll see.

## Problem

David has tested by hand only in iOS/iPadOS Safari and in Chrome on Windows 11. Every browser suite runs in Chromium only: `artifacts/overhype-me/playwright.config.ts` declares one project, `name: "chromium"`, and `.github/workflows/build.yml` runs `playwright install --with-deps chromium`. A WebKit-only layout fault has already reached David: the date-input overlap in the admin member sheet, found in the UAT of #1627, passed a Chromium geometry check. That screen is admin, outside this plan's pages; it is the motivation, not a covered case.

## Direction

Launch readiness (#628), whose stages run Seed → Soft → Full US → Full Global. This increment makes it true that, on the pages US visitors meet first, the defined layout rules are checked in all three rendering engines the market uses, on the PR that changes the frontend, against representative ordinary and long content. That catches the common kinds of layout break; it does not prove correctness for every possible content value.

## Product Intent

1. Every PR that changes the frontend is checked automatically for visible layout breakage in all three rendering engines that cover the market: Blink (Chrome, Edge, Opera, Brave, Samsung Internet), WebKit (Safari, and every browser on iPhone and iPad) and Gecko (Firefox).
2. The checks run at the screen classes that matter: phone (iPhone- and Android-sized, with touch), tablet (iPad-sized) and desktop.
3. "Renders properly" means layout rules that hold whatever the content is: nothing spills past the page width (no horizontal scroll), interactive controls don't overlap each other, no key content sits off-screen or is cut off. A rule failure names the page, engine, screen size and element.
4. Each run leaves a screenshot of every checked page in every engine and size, which David or I can glance at without running anything.
5. Coverage is the key public and member pages first (home as a first-time visitor, a fact page, the Facts list, search, the meme builder, profile settings, pricing, sign-in), chosen from real routes.
6. Priority (StatCounter, US, 2026): Tier 1 is iPhone Safari, Android Chrome and Windows Chrome/Edge; Tier 2 is Mac Safari, iPad Safari and desktop Firefox. Opera, Brave and Samsung Internet are Blink and are covered by Chromium, not tested separately.

## Must Not Change

- The existing required checks (Build, Test, Frontend Test, E2E Smoke) keep their names, meaning and what they test. Existing suites keep running in Chromium as now.
- No change to product code beyond what a failing new check proves broken. A real rendering bug the checks find is filed and fixed in its own bugfix PR, not folded in.
- No paid service, no new credential.

## Settled Decisions

- **Free tools only for Phase 1** (David, Q2: 3). The engines are Playwright 1.59.1's Chromium, WebKit and Firefox builds (`node -p "require('@playwright/test/package.json').version"` printed `1.59.1`), run on GitHub Actions `ubuntu-24.04` runners; the repository is public (`gh api repos/theanswermanishere/overhypeme --jq .visibility` printed `public`). This container holds only Chromium builds under `/opt/pw-browsers`, so WebKit and Firefox runs are CI's.
- **Playwright WebKit is not real iOS Safari.** It is a patched WebKit build on Linux: it catches WebKit layout faults, not iOS-only behaviour (native form-control drawing, browser toolbars, viewport resizing on scroll, system fonts). Every result and gallery label says "engine check on Linux, not a real device". That gap is Phase 2's question.
- **Layout rules lead; pixel comparison against stored baselines is not used here**, since dynamic content would make baselines churn.
- **Pages reuse the accessibility guard's inventory** (`artifacts/overhype-me/e2e/a11y/inventory.ts`) and its opener (`e2e/a11y/open.ts`): each entry already carries its account, its stubbed data and a `ready` assertion that its intended surface rendered. The suite adds a rendering state adapter per page with a stronger readiness assertion (Proposed Design, *Content states*), so a login redirect, an empty result, a loading shell or content that never arrived fails as "not reached", never passes as coverage. The eight pages are the entries `home-first-visit`, `fact`, `top-facts` (`/goat`), `search`, `meme-builder`, `profile`, `pricing`, `login`.
- **The new suite cannot be picked up by any existing command, by construction**: its files are named `*.render.ts`, and the existing config's testMatch is Playwright's default (`*.spec.*` / `*.test.*`; the config sets no `testMatch`, per `grep -n testMatch playwright.config.ts` returning nothing). It has its own config file. The existing config and `build.yml`'s existing jobs are not edited.
- **Affected-surface inventory.** This adds a suite; it reshapes no pattern. The class "places that choose which browsers a suite runs in" is found by `git grep -n "browserName\|playwright install" -- artifacts .github`, run before implementation and recorded in the PR; the plan's claim is that the only additions are the new config and the new job.
- **Advisory, by construction:** the new CI job is not in the `main` ruleset's required list and is not in `E2E Smoke`'s `needs`, so its result cannot block a merge. Making it required is a ruleset change, which only happens through a reviewed PR, and is *next*.
- Now: the engines and sizes, the rule suite, the gallery, the advisory job. Next: required check; more pages; pixel baselines for a few stable pages if the gallery shows they would help; extracting the stack-boot steps shared with `E2E Smoke` into one composite action. Next, David's call: Phase 2 real devices. Never: Opera, Brave, Samsung Internet as separate targets; Internet Explorer.
- Ceremony: internal tooling, standard review loop, `internal` tier.

## Proposed Design

### The matrix

Three engines by five sizes, every cell run:

| Size id | Viewport (CSS px) | Device scale | Touch | Mobile mode | Stands for |
|---|---|---|---|---|---|
| `phone-ios` | 390 × 844 | 3 | yes | Chromium, WebKit: yes; Firefox: no | iPhone 14/15/16 class |
| `phone-android` | 412 × 915 | 2.625 | yes | Chromium, WebKit: yes; Firefox: no | Pixel / Galaxy class |
| `tablet` | 820 × 1180 | 2 | yes | no (iPadOS requests desktop sites) | iPad Air / 10th gen, portrait |
| `laptop` | 1366 × 768 | 1 | no | no | the commonest Windows laptop screen |
| `desktop` | 1440 × 900 | 2 | no | no | Mac laptop / large monitor |

Firefox in Playwright 1.59.1 refuses `isMobile: true`, so its phone cells run at phone dimensions with touch but without mobile mode; its label says so. Each project is built from these values, never by spreading a named device descriptor across engines. Portrait only, as a Phase 1 selection. The builder and the welcome screen do have sideways-screen layouts of their own, so landscape phone and tablet are a known gap, and *next*.

### Content states

Each page is checked in two states:

- **ordinary**: the inventory entry's own data and the seeded name "David Franklin".
- **long**: a 32-character name with no natural break point except one space, a fact text near the longest the submit form accepts, and pictures in real proportions in place of the inventory's 1 × 1 `PIXEL`.

The inventory's routes, accounts and common preparation are reused, and the inventory file is unchanged. Each page gets a **rendering state adapter** in the suite, because the inventory alone does not produce these states (Astra, round 1, C4):

| Page | Where its name comes from | Where its pictures come from | Shapes exercised |
|---|---|---|---|
| home (first visit) | typed into the welcome panel's name field, not submitted, the surface not left | the hero-pictures read (`/api/facts/hero-pictures`), stubbed | portrait 1080 × 1350 |
| Facts list (`/goat`) | the seeded visitor identity | the hero-pictures read, stubbed | portrait, landscape 1920 × 1080, square 1080 × 1080, across the cards |
| fact | the seeded visitor identity | the hero-pictures read (`FactDetail.tsx` calls `useHeroPictures`), stubbed | landscape |
| search | the seeded visitor identity | the meme result thumbnails, stubbed | landscape, drawn into square tiles (crop behaviour) |
| meme builder | the account's own name, set in the stubbed account/profile response (the account identity overrides the browser's, so a browser-only name would not show) | the member's uploads read (`/api/users/me/uploads`), stubbed with one photo, selected so the preview is populated | portrait |
| profile settings | the account's name, as for the builder | none | none |
| pricing, sign-in | none (no name shown) | none | none |

Each adapter has its own **readiness assertion**, stronger than the inventory's: the long name and long text it set are visible on screen; each picture it stubbed has loaded at its intended natural size; the builder's preview shows the chosen photo. The welcome page's readiness waits for its fact and picture, not only for the wrapper, which renders before they arrive. A cell is measured only after its adapter's readiness holds. Pages with no name or pictures run their long state with long text only where they show any text the suite can set; otherwise they run ordinary only, and the page list says so. "Long" has to demonstrably change what is rendered, or the cell doesn't exist.

### The rules

Run on the page as rendered, after `ready` and the opener's `settle`, at scroll position zero, reading geometry in the page through one evaluate. Each rule reports every violation with the page, the state, the engine, the size, a readable element description (role, accessible name or test id, and a short CSS path) and the measured numbers.

- **R1. No page-wide horizontal overflow.** The document's scroll width does not exceed the viewport width by more than 1 px.
- **R2. No interactive controls overlap.** Over every visible interactive control (button, link, input, select, textarea, anything with a button, link, tab or checkbox role), no two whose boxes intersect by more than 2 px on both axes, where neither contains the other and neither is a descendant of the other. A control drawn wider than its slot and over its neighbour (the date-input shape) fails here. Fixed and sticky elements are included, because at scroll zero a fixed bar over a control is a real overlap.
- **R3. Key content is not clipped.** For each page's *key elements* (declared per page: its main visible heading, its primary action, and its main content block, such as the fact text, the search results' first item, the builder's Make my meme button, or the sign-in form's fields and submit), the element's box lies within every ancestor that clips (any `overflow` other than `visible`). The one exception is an ancestor that is a scroll container (`overflow: auto` or `scroll` on that axis): there the element only has to fit within the container's scrollable extent, and R5 then proves it can actually be used. A key element must also lie horizontally within the viewport.
- **R4. No silently cut-off text.** Any visible element whose computed `overflow` hides content on an axis and whose content exceeds its box by more than 1 px on that axis fails, unless the truncation is declared on purpose: `text-overflow: ellipsis` (single line) or `-webkit-line-clamp` (multi-line). Scroll containers are not "hiding".
- **R5. Key controls are usable where they sit.** Each page declares which key controls must be visible at first view (for example, the sign-in submit at phone size); for those, the existing hit test (`expectInViewUncovered` in `e2e/helpers/viewport.ts`) applies at scroll zero: inside the viewport, and the topmost element at its top and bottom edge. Every other key control is **brought into view through its own scroll containers** (scrolled into view, innermost container first, the way a person would), then checked there: not clipped, and not covered by anything, a fixed footer or action bar included. Being inside a scrollable extent is not enough; a control that stays under a fixed bar at the container's full scroll fails. Larger key content blocks (a long fact, a results list) may need scrolling to read, and need not fit in one viewport. This is a bounded check of the declared key controls only, not a crawl of the page. After R5 the page is scrolled back to the top.

**Visual content only.** R3 and R4 skip content that's hidden from sight but kept for screen readers (the visually-hidden pattern: a 1 px clipped box), since it is meant to be clipped. The builder's main heading is one such case, so its visible heading is declared as the key heading. **Composite controls are declared, not inferred.** Where a control deliberately sits inside another's box (the sign-in form's password-reveal button inside the password field), the page list declares that pair. R2 accepts only declared pairs; it does not wave through any control that geometrically contains another, because that would also hide an unrelated control covering another completely.

**Exceptions** are declared per page, per rule, per element, with a written reason, in the suite's own page-list file; an exception names an element, never a whole rule or page. Two known ones: the Facts page's horizontally scrolling tab and tag rails, and the builder's independently scrolling controls pane, are scroll containers, so R3 and R4 already accept them without an exception. The fault fixtures below prove that.

### Proof the rules work: the fault fixtures

A rule-only spec that needs no stack: static HTML pages set with `page.setContent`, run in every engine at the phone and desktop sizes.

- **Must fail, each with the right rule and element named:** a block wider than the viewport (R1); two buttons overlapping (R2); an `input type=date` given a width larger than its flex slot beside a button (R2); a button fully covering an unrelated button, with no declared pair (R2); a heading inside an `overflow: hidden` box shorter than it (R3, R4); a key button pushed outside a clipping parent (R3); a key element outside the viewport horizontally (R3); a scrolling pane whose last key control stays under a fixed footer at full scroll (R5).
- **Must pass:** a horizontally scrolling rail of chips wider than the viewport inside `overflow-x: auto`; a single-line label truncated with an ellipsis; a three-line clamp; a page five viewports tall; a fixed bottom bar over nothing but page background; a side pane scrolling on its own; the same pane as the R5 failure with enough bottom clearance; a visually-hidden heading; a reveal button inside a password field, declared as a composite pair.

The rule code is shared by both specs, so the fixtures test exactly what the page suite runs.

### Failures don't stop the run, and the gallery is always complete

Each page × state × engine × size is its own test, so one failure never skips the rest. Within a test, the screenshot is taken **before** any rule is asserted, and the rules are soft assertions, so a failing cell still leaves its picture and every violation. A cell whose page could not be reached (sign-in failed, `ready` timed out) records "not reached: <reason>" and takes a screenshot of what was on screen.

Screenshots are full-page PNGs at the cell's device scale, written to `rendering-gallery/<engine>/<size>/<page>--<state>.png`, with each cell's result beside it. The gallery job (below) writes one combined `rendering-gallery/index.html`: one section per page, a grid of engine by size, each image labelled with engine, size, state and a pass, fail or not-reached badge, with the violation text beneath any failure. The top of the page lists every expected cell missing from the run by name, and carries the "engine check on Linux, not a real device" note. The page needs no server: relative image paths, no scripts.

### The CI job

A new job in `.github/workflows/build.yml`, named `Rendering (<engine>)`, one runner per engine (three, in parallel):

- It runs when the existing `changes` classifier says the heavy suites are needed, under the same condition `e2e-shard` uses, so any shared-library, dependency or config change triggers it as well as frontend changes.
- It boots the dev stack and seeds the E2E accounts with the same steps `e2e-shard` uses, copied into the new job (extraction into a shared action is *next*), then installs only its own engine with `playwright install --with-deps <engine>` and runs the rendering config filtered to that engine's projects.
- `fail-fast: false`; each engine's screenshots and results are uploaded as an intermediate artifact `rendering-<engine>` with `if: always()`.
- A final job, `Rendering gallery`, needs the three engine jobs and runs `if: always()` whenever they were meant to run. It downloads the three artifacts, writes the one combined `index.html` (all engines on one page, as the gallery section describes), uploads it with the screenshots as the single artifact `rendering-gallery`, and writes the pass, fail and not-reached count table per page, engine and size to its job summary. The summary is readable on the run page without downloading anything; an engine job that produced no artifact is listed there as missing.
- None of these jobs are listed in `E2E Smoke`'s `needs` or in the ruleset's required checks.

A local run uses the same config: `pnpm --filter @workspace/overhype-me exec playwright test -c playwright.rendering.config.ts`, with the dev stack up; in this container only the Chromium projects can run, via the existing `E2E_CHROMIUM_PATH` escape hatch.

Time: 8 pages × 2 states × 5 sizes = 80 cells per engine; at a few seconds per cell after the shared sign-in, each engine's runner is bounded by the stack boot (minutes) plus well under ten minutes of checks. A job over 30 minutes is a defect to fix, not a budget to accept, and the job's `timeout-minutes` is 30.

## Testing Plan

- **The rules are proven by the fault fixtures**, in all three engines: every must-fail fixture fails with its named rule and element, and every must-pass fixture produces no violation. That is the general invariant (the rules distinguish broken layouts from deliberate scrolling, truncation and long pages), not one example.
- **Coverage is proven by the adapters' readiness checks**: a cell counts only when its adapter's readiness held, showing the content state it claims (the long name and text visible, each picture loaded at its intended size).
- **The gallery is proven on a real run**: the first CI run of the PR, plus one deliberately broken commit on the branch (a fixture-style fault injected into one real page, then reverted) whose run shows the failure in the job summary and the gallery, with every other cell still present.
- **Must-not-change is proven by the required checks**: Build, Test, Frontend Test and E2E Smoke pass on the PR with their job definitions unchanged, and `playwright test --list` under the existing config lists the same tests before and after (the counts recorded in the PR).
- Commands: `pnpm --filter @workspace/overhype-me exec playwright test -c playwright.rendering.config.ts` (all), with `--project` to choose engine and size.
- No UAT section: nothing a user sees changes. David's look at the gallery is the "How you'll check it" line, not a UAT script.

## Implementation Steps

1. The rule code and the fault fixtures; green in Chromium locally.
2. The rendering config with the fifteen projects, and the page list (eight inventory ids, key elements, first-view declarations, exceptions); the page suite with both content states; green in Chromium locally against the dev stack.
3. The gallery writer and job-summary writer.
4. The CI job; first run on the PR shows all three engines.
5. Triage the first run: each violation is either a real fault (filed as its own bugfix issue, the cell left failing, since the job is advisory) or a rule defect (fixed in the rule, with a fixture added that reproduces it). No exception is added to make a real fault pass.
6. The deliberate-fault commit and its revert, for the gallery proof.

## Risks and Mitigations

- **Rules too strict, so noise.** Mitigated by the must-pass fixtures, by first-run triage that fixes the rule and adds a fixture rather than adding exceptions, and by the job being advisory.
- **Rules too loose, so false confidence.** Mitigated by the must-fail fixtures, including the date-input shape, and by labels that say what is not covered (real devices, iOS-only behaviour).
- **Flaky cells from animation or late images.** The opener's `settle` already waits for finite animations; the suite also waits for every image in the viewport to finish loading before measuring.
- **Copied stack-boot steps drift from `e2e-shard`'s.** A drift shows up as the rendering job failing to boot, which is loud; extraction is *next*.
- **The first run finds real faults.** Expected and wanted. Each becomes a bugfix issue; none is fixed in this PR (Must Not Change).

## Definition of Done

- The PR's CI shows `Rendering (chromium)`, `Rendering (webkit)`, `Rendering (firefox)` and `Rendering gallery`, with the one combined gallery downloadable. Every intended cell shows its configured page and content state, its adapter's readiness held. A cell may stay failing only on a diagnosed product fault with its own issue linked. A setup, fixture, readiness or capture defect in the new suite is repaired before completion; recording its reason doesn't count as coverage.
- The fault fixtures pass in all three engines, as the Testing Plan says.
- The deliberate-fault run is linked from the PR body.
- Build, Test, Frontend Test and E2E Smoke are green, with unchanged definitions and the same listed test count.
- Every real fault found has its own issue, linked from #1839.
