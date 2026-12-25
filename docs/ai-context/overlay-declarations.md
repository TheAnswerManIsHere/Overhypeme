# Overlay declarations — what the shared rules ask this repo

The vendored contract under `.agents/core/` is written for any product. Where a
rule needs a fact about *this* product, it defers to "the overlay" rather than
naming Overhype's modules itself. **This file is where those answers live**, and
both `CLAUDE.md` and `AGENTS.md` route here — one document rather than a copy in
each, because two hand-maintained lists of one thing drift.

**None of these fail loudly when missing.** Every one degrades into less
ceremony or weaker review, silently. That is why they are written here rather
than discovered when something goes wrong.

Each answer below was carried over from the text Overhype already carried before
the KITT cutover, so nothing about how this repo is reviewed changed on the
day the contract arrived.

---

## Sensitive subsystems

**Asked by:** `claude-core.md` (the feature-building ceremony, and the Replit
direct-push sweep), `agent-working-rules.md`, `working-modes.md` (the artifact
tier table under *Feature mode*, and Q1 under *Bugfix mode*), `code-review.md`.
Those rules name the universal classes themselves and say what each routing
changes; this section names only Overhype's own subsystems, and which of the
two routings each one takes.
**If unanswered:** these subsystems stop routing; the universal classes are
unaffected.

**Sensitive** — the tier table's "any subsystem the overlay marks sensitive"
row, and Q1:

- **The visual pipeline** — planner, compiler, render policy, Visual Concept.
  See [`visual-pipeline.md`](./visual-pipeline.md).

**Q1 only** — named for bugfix routing, not for the tier table's
sensitive row:

- **The tokenizer, the grammar, and `render-fact`**
  (`artifacts/overhype-me/src/lib/render-fact.ts`).
- **Enrichment and moderation source-of-truth** — `facts.*` and the one
  taxonomy write-shape, `taxonomyColumns` (the override layers went in
  increment 2.1a of `PLAN_FACT_LIFECYCLE_REBUILD.md`). See
  [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md) and
  [`moderation-workflow.md`](./moderation-workflow.md).

That split is how each was routed before the KITT cutover: the old
`CLAUDE.md` gave the specialist review to the visual pipeline alone among
these, and the old `working-modes.md` named the other two in Q1.

## Modules that generate API-validation schemas

**Asked by:** `working-modes.md`, which says how these are routed and how they
differ from the database schema.
**If unanswered:** an agent cannot tell which directories that rule means.

**`lib/api-zod/` and `lib/api-spec/`.** The database schema is `lib/db/`.

The trap in these directories is the codegen allowlist:
`lib/api-zod/src/index.ts` is rewritten from the list in
`lib/api-spec/patch-generated.mjs` on every codegen run, so a hand-edit to the
index alone is silently reverted. That incident is
[`known-failure-patterns.md`](./known-failure-patterns.md)'s codegen-revert
pattern.

## The reference implementation for async status

**Asked by:** `async-ui-status.md`.
**If unanswered:** an agent re-derives a solved UI instead of copying the one
that already works.

**The gag-fold panel** — `GagFoldPanel.tsx` on the frontend (the Facts page's
Utilities tab), with its report route `GET /admin/gag-fold`.

It is the worked example of the two-altitude rule that remains: a count per
state and a list per item with its reason and its job's state, both live.
**Copy it rather than re-deriving the pattern.** It was built in the pattern
of the Taxonomy Health panel (`useTaxonomyHealthActions.ts`), which went with
that page in increment 2.1a of `PLAN_FACT_LIFECYCLE_REBUILD.md`; the old panel
is recoverable from git history. The gag-fold panel leaves once Issue #982's
fold has run on the live database, and this entry then names its successor.

Its transport is the `async_jobs` queue polled by job id, and the same helpers
are what a new async surface should reuse rather than inventing a second status
channel.

## Shared modules a reviewer should know

**Asked by:** `code-review.md`.
**If unanswered:** reuse stops being a review criterion, so reimplementation
goes unflagged.

A reviewer should ask whether a change reuses these rather than reimplementing
them:

- **`taxonomyColumns`** — the one shape a fact's stored taxonomy is
  written in, projections included.
- **`render-fact`** — fact rendering.
- **`compileForSubjectRenderMode`** — the visual-pipeline compile path.
- **`GagFoldPanel`** — the async status pattern above.

Alongside the conventions, rather than modules: the generated API hooks on the
frontend, the Drizzle schema conventions, the async job queue, and the engines
catalogue.

---

## Feature phases

**Asked by:** `working-modes.md` *The prototype phase, per feature*; the
`prototype` skill; the entry routing in `.agents/core/claude-core.md` *Two
modes*.
**If unanswered:** every feature is treated as production phase, so a
prototype gets the full loop — the one declaration that fails toward *more*
ceremony, never less.

Every feature not listed below is in production phase and takes the full
ceremony. David declares a phase in words, and the declaration is recorded here
by its own one-line registry PR before the first version's planning loop
opens, as one row:

| Feature | Phase | Last changed | Regime / branch | Prototype directory |
| --- | --- | --- | --- | --- |
| Facts page on a phone: the hero card (#1673) | production | 2026-12-07 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/facts/hero/` (hardened by `docs/plans/PLAN_FACTS_HERO_HARDENING.md`) |
| Welcome screen: a first-time visitor's landing (#1731) | production | 2026-12-22 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/welcome/` (hardened by `docs/plans/PLAN_WELCOME_SCREEN_HARDENING.md`) |
| Example pictures: the face covered as "your face here", cut-out vs pixelated (#1733) | production | 2026-12-09 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/facts/example-mask/` |
| Drawing screen: playful GPU progress animations, Claude vs Astra bake-off (#2046) | production | 2026-12-23 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/ai-picture/show/` (hardened by `docs/plans/PLAN_DRAWING_SHOW_LIVE.md`; the lab that held the bake-off is gone) |
| Purchase celebration: a full-screen moment for going Legendary and for a Hypium pack (#2186) | production | 2026-12-23 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/checkout/` (`celebration/`; the lab that settled it is gone, its answers in `docs/plans/PLAN_PURCHASE_CELEBRATION.md`) |
| One fact at a time in the fact lists outside the Facts page (#2202) | production | 2026-12-23 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/facts/hero/` (hardened by `docs/plans/PLAN_FACT_LIST_ONE_AT_A_TIME_LIVE.md`) |
| Virtual outfits: the star of an Overhype wears an outfit we designed (#2281) | production | 2026-12-25 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/ai-picture/outfits/` (hardened by `docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md`) |
| Reel prompt builder: David directs an Overhype Reel in six parts and renders it on Muse Video 2 (#2235) | prototype | 2026-12-25 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/admin/reels/questions.json`, with `LEDGER.md` beside it |
| Fact gag workspace: one full-screen screen for a fact's picture gags and video gags, in Facts and Moderation, replacing the picture-gag editor there and the Reels page (#2235) | prototype | 2026-12-25 | `main` (pre-launch, nothing downstream) | `artifacts/overhype-me/src/components/admin/reels/questions.json`, with `LEDGER.md` beside it |

Overhype.me has users downstream of `main` once it launches (#628), so a
prototype declared after launch takes the **branch regime** —
`prototype/<feature>`, its own environment and database — and needs the
*Tester tier* declaration below before it starts.

---

## Tester tier

**Asked by:** `working-modes.md` *The prototype phase, per feature*; the
`prototype` skill.
**If unanswered:** no branch-regime prototype may start — the tier is built
through the normal pipeline first, so a missing declaration holds the
prototype rather than running it with a feedback rail nobody can see.

**Not yet declared.** Overhype.me has no tester tier and no branch-regime
prototype. When the first one is declared, this section names the user tier,
the configuration setting that switches it on, and the CI workflow's `push`
trigger on `prototype/**` (a branch that opens no PR fires no pull-request
run).

---

## UAT capture

What the `uat` skill's `capture` lane runs here, where the shots are kept,
and what a paid render may spend (#631 increment 8; plan
`docs/plans/PLAN_PHASE2_INC8_CAPTURE.md`, D5–D7). A `capture` step's
`**Check:**` names which shot answers it; this section says how the shot is
produced.

- **Local capture** (the product's own pixels, AI doubles, no vendor key).
  From `artifacts/api-server`, the acceptance server in serve mode on a
  marked test database:
  `pnpm exec tsx scripts/acceptance-run.ts --mode serve --variant fixture --port 8090 --origin http://localhost:5180`.
  From `artifacts/overhype-me`, its own Vite:
  `PORT=5180 BASE_PATH=/ API_PROXY_TARGET=http://localhost:8090 pnpm exec vite --port 5180`.
  Then the capture set, into a fresh directory:
  `E2E_BASE_URL=http://localhost:5180 UAT_CAPTURE_DIR=<fresh dir> pnpm --filter @workspace/overhype-me run e2e:capture`.
  CI's E2E Smoke job runs the same set on every PR, which proves each shot
  can still be produced; the reading is Claude's at run time.
- **Real-render capture** (a real AI render; on the Repl only, never in CI),
  from `artifacts/api-server`, through the connector as an ops run:
  `node --import tsx/esm scripts/acceptance-run.ts --mode capture --doc <UAT doc stem> --allowance 3 --out <empty dir>`,
  one UAT doc per run, as `/uat` runs one doc; the doc's shots are the
  ones its steps cite. **No UAT declares a real-render capture now**: the
  last, PR229 step 6's, went with that retired step and the script was
  accepted and deleted (Issue #562), so every run refuses until a check that
  needs a real render adds its journey (`captureJourneys.ts`, `JOURNEYS`) and
  its shots (`captureShots.ts`, `CAPTURE_DOCS`) together.
- **A paid run proceeds under the fleet's paid-run rule (`uat-doc-format.md`, *Lanes*): `--allowance` is its ceiling, set before it starts; a run or task of $1 or more reads the fleet ledger first and is logged on it; and a run whose worst case is $10 or more, a task past $10, or a run that would take the month past $100 across every product stops and asks David first**. CI never starts one (every paid mode refuses `CI`), and a run is started only because a check needs it, never in a loop. A run that stops asks, naming the doc, the paid calls and the worst-case cost. The judgement steps on an AI render can instead be answered from
  an image David generates himself in the app, with no capture run at all.
- **Paid-render allowance: `--allowance`, required, per run.** It is a
  guard against runaway spend, not an approval: the recorder holds four
  attempts' price for each fal render, so the allowance is a worst-case
  ceiling, and it refuses any call that would exceed it; a run's actual
  spend is in its ledger. An allowance of $10 or more is a run whose worst
  case reaches the fleet's $10 stop, so it asks David first (the bullet
  above); `--allowance 3` is the usual size of one doc's run.
- **Evidence store: the `uat-evidence` branch**, never merged and only
  appended to, one directory per run, `<UAT doc stem>/<commit under test>/<run date>/`,
  holding the shots and their `manifest.jsonl` (one record per file: shot,
  doc, step, commit, sha256). The run record links each image at the
  evidence commit. Shots show a throwaway test database and committed
  fixtures only.
- **How a shot reaches the store.** A local shot: Claude reads it and runs
  the disclosure check, then commits it from the container. A real-render
  shot: the Repl commits and pushes it, authenticated with its
  `GITHUB_PAT` secret, and Claude fetches and reads it, so it is published
  before Claude reads it. That is allowed only while this repo's disclosure
  gating is off (pre-launch, David, 2026-10-12). When gating comes back on,
  a real-render shot reaches Claude first as base64 text through the
  connector's file reader, is read and checked, and only then is committed.

## Acceptance lock

The Shell (KITT #370): every production-phase feature's agreed intent becomes
user-driving tests that merge before its build and are locked once merged.
The rule is `planning-contract.md`, section 9. The gate,
`scripts/review-gate.mjs` with `scripts/acceptance-lock.mjs`, reads this
section from the base branch.

- Acceptance lock: enabled
- Product paths: `artifacts/**`, `lib/**`
- Acceptance fixture: `artifacts/overhype-me/e2e/acceptance/fixture.ts`
- Evidence workflow: `Build`
- Evidence artifact: `acceptance-results`
- Lock drift: disjoint
- Execution paths: `.github/workflows/build.yml`, `scripts/classify-ci-paths.mjs`, `scripts/acceptance-lock.mjs`, `artifacts/overhype-me/e2e/lanes.json`, `artifacts/overhype-me/e2e/lanes.mjs`, `artifacts/overhype-me/e2e/run-job.mjs`, `artifacts/overhype-me/playwright.config.ts`

How it runs here:

- **The `acceptance` job** is the `E2E Smoke (acceptance)` shard in
  `build.yml`, so the required `E2E Smoke` aggregator covers it. It runs
  `pnpm --filter @workspace/overhype-me run e2e:acceptance` against the dev
  stack. Each lane's Playwright JSON report goes up as an artifact of its
  shard's, and once every shard has passed the `E2E Smoke` job joins them into
  the `acceptance-results` artifact, which the gate reads.
- **Acceptance specs live in `artifacts/overhype-me/e2e/acceptance/`**, in
  `e2e/lanes.json` under the job `acceptance` (the dev stack),
  `acceptance-drawing-show` (the dev stack too, for the drawing show's tests,
  which draw every WebGL frame on the CPU),
  `acceptance-spend` (the acceptance launcher's server, whose AI answers and
  prices a spec scripts and whose alerts it reads back), `acceptance-purchase`
  (the same launcher on a database made for the fake Stripe, with an account
  that takes payments, webhooks a spec can hold back, and captured mail),
  `acceptance-celebration` (the purchase job's server again, for the purchase
  celebration's tests, which draw every WebGL frame on the CPU),
  `acceptance-buttons` (the production-mode stack on a runner of its own, for
  the main buttons' tests, which open each page at up to seven screen sizes),
  `acceptance-hosting` (no stack: each test starts the app's own container image
  in its roles, with Docker, on a database of its own; Issue #2386) or
  `acceptance-auth` (the production-mode stack, whose captured mail gives a
  spec the real emailed links, and whose database is `E2E_DATABASE_URL`, so a
  spec can make a real sign-in old), and import `test` and `obligation` from the
  fixture. The drawing show's job runs on three shards of its
  own (`acceptance-drawing-show-1` to `-3`), and two each run the spending job
  (`acceptance-spend-1` and `-2`), the purchase job (`acceptance-purchase-1`
  and `-2`) and the celebration job (`acceptance-celebration-1` and `-2`), each half with its own server and database; the main buttons' job and the hosting job have one each; `acceptance` and
  `acceptance-auth` run in the acceptance shard. All report into the one
  artifact, each test once. The production-mode stack keeps its real limits: ten sign-ups
  an hour from one address, nine of them used by the email-change specs, so a
  later feature's specs there cannot each sign up a new member. They sign in as
  a seeded account copy instead; `newestEmailChangeLink.spec.ts` changes the
  addresses of free copies 0 to 3, so nothing else in that job signs in as
  those. A spec about unverified accounts prepares its own in that database, as
  `verifyLinkSignsIn.spec.ts` does, and reads only the seeded password's hash,
  from a paid copy. A spec that
  needs any other stack (the enforced-CSP site) first gets that stack
  added to the shard.
- **One browser test per distinct behaviour the user sees.** Permutations of
  data, limits and copy go in request-level tests through the same fixture,
  where the item can be observed there.
- **The canary** (`e2e/acceptance/canary.spec.ts`) is permanent. It keeps
  the job non-empty, and carries the lock hash, while no feature has a
  manifest. It maps to no plan item.
- **The job runs whenever the gate can owe evidence.** Every product path,
  every execution path and `.agents/acceptance/**` is heavy in
  `scripts/classify-ci-paths.mjs`. A PR the classifier calls docs-only
  touches none of them, so the gate asks it for no evidence.
- **`Lock drift: disjoint` is safe here because every push to `main` runs every
  locked test**, unless the merged PR's own full run already tested that exact
  tree (`scripts/ci-reuse.mjs`); a docs-only PR never counts as one. So an
  unrelated changed locked test that a PR did not run is run right after the
  merge (David, Q5, 2026-12-23), and an unmet one opens the issue labelled
  `acceptance-lock: default branch`. That issue is separate from `main is red`,
  which closes on green jobs. A change that lets a push to `main` skip the
  acceptance jobs for any other reason must take this line out first.

## Adding a further declaration

**A new question gets a new section here, never a new file**, and a matching row
in KITT's consuming-repos document. KITT gained the first four
one at a time, and each was installed separately or not at all — one document
with a growing list is the shape that cannot repeat that.

**Product truth is not declared here.** Where this repo's brief, direction,
roadmap, architecture map, glossary, subsystem docs and `decisions.md` live is
routed from `CLAUDE.md` and `AGENTS.md` directly — those are documents this repo
already owns, not facts it has to declare.
