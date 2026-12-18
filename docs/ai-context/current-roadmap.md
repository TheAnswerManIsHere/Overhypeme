# Current Roadmap

> Short and current — near-term context, not a speculative roadmap. Keep it
> trimmed; when a slice ships, move it up to "recently merged." No invented
> deadlines. Items not verifiable from the repo are marked **Needs David
> confirmation**.
>
> *Snapshot date: 2026-10-07 (launch definition approved, #628). The
> "recently merged" section below is still the 2026-07-22 snapshot through
> PR #229; read `git log` for anything more recent.*

## Active area of focus

**Getting to launch.** The direction it serves is the approved
[product strategy](./product-strategy.md) (2026-11-11). Launch is defined in
[`launch-definition.md`](./launch-definition.md) and the phased programme that
makes it true is **#628** (21 phases: define; the scripted-verification build
as a prerequisite to everything product; data and environments; cut and
prune; account; the loop; the image offering; engine evaluation; community
and takedown; membership; spend controls; email; admin console; compliance;
security hardening; analytics and ops; UX polish; then Seed → Soft launch →
Full launch US → Full launch Global). Each phase is a sub-issue of #628 with
its own plan, PR(s) and UAT; the parent's Phases checklist is the live
state. A factory freeze holds during launch work, with one exception:
KITT work a launch phase needs and a second app would need identically;
`/maintenance` continues through the freeze. See
[`product-direction.md`](./product-direction.md).

## Recently merged or completed work

(From recent history — read `git log` for the live picture.)

- **2026-08-21 → 2026-10-11, harvested in one batch (2026-10-12):**
  - **Stripe account guard** (PR #577, workstream #571). A wrong account
    refuses to boot, and a Stripe outage degrades to "payments unavailable".
    See [`membership-entitlements.md`](./membership-entitlements.md#the-account-guard--no-operational-stripe-client-until-its-account-verifies).
    Three recorded gaps were never followed up; they are now in
    [`deferred-work.md`](../engineering/deferred-work.md).
  - **Membership panel reads the app DB before the Stripe mirror** (PRs
    #600, #602).
  - **Enrichment refresh crash and the false "Overridden" badge** (PRs #582,
    #585), and the unmountable account menu deleted (PR #576).
  - **UAT backlog drained into CI**: admin help and queue health (#563),
    three untested invariants (#567), admin permissions (#570).
  - **Launch programme #628**: Phase 1 defined launch (#630). Phase 2
    increments 1–3 shipped UAT lanes (#632), test accounts and the
    production-mode stack (#634), the test-database marker (#635, #636), and
    the local storage double with one selection rule for doubles (#637).
    Phase 2 continues on #631.

- **Review-round budget — a mechanical stopping rule for review loops**
  (2026-08-19, PR #503, workstream #501). **Retired in full: the budget, the
  guard, the receipts, the adjudicator and the tripwires described below were
  all removed by the cutover to the shared handbook (PR #618, merged
  2026-09-25), and the open items this entry ends on went with them. No count
  bounds a review loop now
  ([`claude-core.md`, *What the #89 cut removed from this section, and what replaced it*](../../.agents/core/claude-core.md#what-the-89-cut-removed-from-this-section-and-what-replaced-it)).
  The rest of this entry is history, left as written.** PR #488 ran 22 Codex rounds on a
  ~10-line change: every round locally rational, and no event ever presenting
  the aggregate. The judgment-shaped stopping devices went 0-for-15 there, so
  the stopping rule moved onto the action path. **Superseded 2026-08-20 (issue #541): the `internal` tier is DELETED** —
  internal artifacts declare no budget and get one automatic pass, no
  re-requested rounds. What survives: **product loops** declare a 5-round
  budget and the guard refuses the trigger post past it; a fresh-context Fable
  adjudicator rules **from round 3 onward, before any code is written for a
  round's findings** (David, 2026-08-22 — the write-gate rule: what it
  decides is whether to WRITE, and any commit written gets a mandatory
  review round), and owns extensions — since 2026-08-26 bounded by the
  two-tier tripwire: a 3-round self-serve leash past the budget, then the
  David gate, where a fresh Fable recommendation goes to David and only his
  grant (or endorsed stop) moves the loop, on every tier — sensitive
  (budget 5) and internal (budget 3) included, superseding sensitive's
  mandatory stop at 5 and internal's straight-to-David cap at 3; a product
  decision still goes to David immediately at any
  round. The ceremony is Claude Code's, since it posts the
  trigger and the guard is on its action path — it is not a rule for other
  agents' loops. Rounds are **counted fresh from a validated GitHub snapshot**,
  never stored: the first design's committed tally was a cache of state GitHub
  already holds and was deleted mid-loop after a round returned 12 findings,
  half of them against the tally's own repair machinery.
  **Six completed passes, 41 findings, 0 declines** — and the mechanism spent
  every stage of its own escalation path on its own PR, each escalation forced
  by the guard rather than chosen. Read the 2026-08-19 entry in
  [`decisions.md`](./decisions.md) and
  [`CLAUDE.md`](../../CLAUDE.md)'s *Every review loop declares a round budget*
  rather than rederiving it.
  **Superseded in part (2026-08-20, PR #531):** the working-tree read
  `extensionDurability` did (proving the receipt on disk matched git) was
  itself a cache-coherence check one layer down from the deleted round tally —
  found via #526's 10 post-merge findings on `main`. Deleted; budget and
  extension receipts are now read **only** from the branch's remote-tracking
  ref, never the working tree, and must be pushed (not merely committed) to
  grant anything. Two residual gaps in that read shipped deliberately and are
  tracked in #537, along with the direction judged correct (prove durability
  from the GitHub snapshot, not local git config). See the 2026-08-20 entry in
  [`decisions.md`](./decisions.md).
  **Open:** #514 (an automatic Codex review can be in flight while the pending
  count reads 0 — bounded at one round of overshoot; the honest fix reaches
  every PR in the repo); #537 (the durability-check gaps above); and #532 (the
  merge bar can require a pass the round budget has no room for). #532's own
  "revisit if" was **a third occurrence**, and #531's merge hit exactly that —
  resolved live via a fresh-context adjudication rather than a design pass, so
  #532 itself is still open and now overdue for the design pass it always
  called for.

- **Cost-ledger provenance — `is_estimated`, Releases A and B** (2026-08-18,
  PRs #497 and #498, workstream #473). The spend ceiling only binds on what the
  ledger records, and a generation gated on an *estimate* used to be checked,
  run, and then recorded nowhere — so through a fal pricing outage the
  enforcement SUM stopped growing while spend continued. Release A added the
  nullable column; Release B closed the pricing branches — a writer no longer
  skips because a price was missing — and made each one record **provenance**:
  a provider-resolved rate or an operator-configured estimate. (Not *every*
  omission was closed: `recordStage2Cost` had a known uncounted failure path,
  recorded with the 2026-08-18 skip-and-count decision and tracked in #511; it
  lived in the video pipeline and went with it in launch Phase 4, ledger
  [`docs/retired/README.md`](../retired/README.md).)
  Estimated rows count toward the ceiling exactly like provider-resolved ones —
  excluding them would
  have reopened the fail-open PR #474 closed. Two new CI guards join the
  existing one (`check-record-cost-unconditional`, `check-budget-gate-thunk`);
  the second exists because the eager-cost defect it catches occurred *twice*,
  in #474 and again in #498's own review.
  **Seven Codex rounds, 20 findings, all confirmed, none declined.** Read the
  three 2026-08-18 entries in [`decisions.md`](./decisions.md) and
  [`security-model.md`](./security-model.md)'s generation-spend section rather
  than rederiving any of it.
  **Next:** Release C — the operator-run preflight, then the classification
  backfill for rows written before this — after B deploys and old instances
  drain. **Also opened:** #507 (stage-1 PuLID double charge, pre-existing,
  over-counts; moot since video's deletion in launch Phase 4) and #508 (a timing-fragile `cliJobPoller` test).

- **The generation spend gate now runs even when pricing can't be resolved**
  (2026-08-16, PR #474). Found by the auth/entitlement/spend security pass:
  three of four spend call sites wrapped `checkBudget` in `if (priced)`, so a
  fal pricing miss skipped the ceiling entirely — enforcement disappearing at
  the moment something else was already failing. All sites now degrade to the
  engine's configured estimate and still gate, or deny when the authoritative
  cost can't be read; the fallback prefers the persisted `engines` row over the
  code seed (falling back to the seed for a model the table has no row for),
  honors a deliberate `0`, and resolves after the admin exemption. `scripts/check-budget-gate-unconditional.mjs` is the CI backstop.
  (Since 2026-11-14 there is no `engines` table: the estimate is the engine's
  code definition, and the persisted-row path is gone; [decisions.md](./decisions.md#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values).)
  Five Codex rounds, eight findings, all real. See
  [`security-model.md`](./security-model.md)'s generation-spend section and the
  two 2026-08-16 entries in [`decisions.md`](./decisions.md).
  **Owed from that pass, now delivered:** the `is_estimated` ledger column and
  the `recordCost` swallow it folds in — Releases A and B below. The
  twice-deferred `IP_HASH_SALT` boot assertion the pass also re-flagged is
  likewise done (PR #484).

- **The admin help system — the Manual, rendered in-console** (2026-08-16,
  PR #472, workstream #463). `docs/manual/` is now readable at `/admin/help`
  with per-chapter bookmarkable URLs, client-side search over a build-time
  index, and a `?` on each admin screen that deep-links into the section
  describing that screen. Content is a committed generated artifact — no
  backend, no API, no table — with its freshness gate in the always-on Build
  job because `docs/manual/**` is CI-inert, and generation that **fails** rather than
  degrading when the source drifts out of what it can faithfully render. Two
  decisions worth reading rather than rederiving: the CI-placement rule for
  any `docs/` → code generator, and the withdrawal of the "admin-only reading"
  claim as unenforceable ([`decisions.md`](./decisions.md)).

- **`/next` — the "what should we work on now" skill, plus the two
  tracking primitives it needed** (2026-08-15). Three coupled pieces:
  **phase-tracking** for multi-PR features (the parent-issue + phase
  sub-issue design settled 2026-08-05 and finally built — a parent's
  **Phases checklist** is now the durable record of what a feature still
  owes); **the backlog** (`queue:now`/`next`/`later` issues carrying no
  `stage:` label, so they stay out of `/status-all`'s active-work view)
  together with the mechanical **`Blocked by: #N`** marker; and **`/next`**
  itself, which ranks everything by *closest to done wins* with priority
  inheriting down each blocked chain. That inheritance rule is what makes
  the **UAT-descent stack** work: when UAT surfaces a bug that turns into a
  whole rebuild (PR #213 → the #405/#422 admin-permission arc is the worked
  example), the chain records the way back to the interrupted UAT step, and
  the deep rebuild correctly outranks starting anything new because
  finishing it is what unwinds the stack. `/maintenance` gains a
  backlog-hygiene pass — stale priorities, dangling markers, chains deeper
  than 2, cycles, unticked phase checkboxes — delivered as a numbered diff
  David approves. See
  [`workstream-tracking.md`](./workstream-tracking.md).

- **Sharded api-server test runner kept, diagnostics hardened (PR #427,
  2026-08-14).** Evaluated whether the runner's complexity was still
  justified now that the fast-inner-loop use case it was built for no longer
  applies — kept it (the DB-isolation and parallelism wins are real on their
  own), fixed the actual pain instead: per-shard log attribution and a
  signal-safe critical-section fix so a `SIGINT`/`SIGTERM` mid-run always
  cleans up every worker. The investigation also surfaced and fixed a
  previously-undiscovered `drizzle-kit push --force` bug silently dropping
  two undeclared Postgres sequences, which had been misattributed as test
  flakiness. See the
  [2026-08-14 decisions.md entry](./decisions.md#2026-08-14--keep-the-sharded-api-server-test-runner-fix-its-diagnostics-instead-of-removing-it).
- **Plan 1a — one resolver, one client contract, no admin lockout** (PR #425,
  workstream #405, merged 2026-08-14, from the plan reviewed on PR #421).
  Nearly every product-feature permission check now resolves through one
  function (`featureAccess.ts`'s `can(principal, key)`), reading the
  Feature Permission Grid — the exceptions that remain are named, each
  with its reason, in the guards' own allowlists (the admin-only engine
  catalogue filter this entry first recorded has since closed) — and a CI guard
  (`scripts/check-permission-chokepoint.mjs` + its frontend sibling) fails
  the build on the *habitual* forms of a new inline `tier`/`role`
  comparison outside it (a tripwire, not a proof against a deliberately
  obscure one — see the guard-scoping decision below). The grid's
  Admin column is live (a union with the account's own tier, never an
  override); the client is told its resolved entitlements instead of
  deriving them from `role`; and an admin cannot be locked out by any
  sequence of demotion, deletion, deactivation, or an email change,
  including concurrent ones — enforced by an advisory-lock population
  guard (`adminLockoutGuard.ts`). (Deactivation was retired in launch
  Phase 5; suspension and the acceptance of an account deletion take the
  same guard.) The "view as user" toggle is a separate,
  simpler case: it writes only session state, never touches the database,
  and `requireRole` checks the toggle-independent `realUserRole`, so
  console access is never actually at risk — a recovery control (in
  `AdminLayout` and on the profile page) is what closes the loop back to
  admin mode, not the population guard. See
  [`membership-entitlements.md`](./membership-entitlements.md) for the
  model. **8 review rounds**, the last four post-merge-readiness findings
  concentrated in pre-existing code the reviewer widened into rather than
  the diff itself — see the
  [2026-08-14 `decisions.md` entry](./decisions.md#2026-08-14--the-permission-chokepoint-guards-are-scoped-as-a-tripwire-against-habitual-mistakes-not-a-proof-against-adversarial-evasion)
  for the guard-scoping call that closed the loop, and
  [`known-failure-patterns.md`](./known-failure-patterns.md#a-guards-population-safety-lock-protects-the-count-but-not-the-decision-to-check-it-at-all)
  for the admin-lockout TOCTOU shape that recurred twice within the PR.
  Plan 1b (write-side enforcement of the grid, #422) was never built and is
  retired (2026-11-30): Launch Phase 13 moves the grid into code. Workstream
  #405 is closed; its UAT script's remaining steps are parked under #562.
- **Overhype.me Manual — one-time chapter backfill, closed out 2026-08-09.**
  David approved the plan 2026-07-30; the pass brought the manual from 3
  written chapters (moderation, taxonomy/enrichment, background work) to the
  full **12** in reading order (9 newly written), plus 6 new
  `docs/ai-context/` subsystem specs for the areas that had none to link
  into (`accounts-and-auth.md`, `admin-console.md`,
  `community-and-engagement.md`, `meme-and-video-studio.md`,
  `public-site-and-sharing.md`, `token-rendering-and-grammar.md`).
  [`docs/manual/README.md`](../manual/README.md)'s Contents table is the live
  record of what's written. Growth from here on is incremental only, via the
  `/document` ceremony at the end of each feature build — there is no
  further big-bang writing project.
- **Membership is derived from entitlements, not assigned per-event** (PR #287,
  from the plan reviewed on the closed-unmerged
  [PR #279](https://github.com/TheAnswerManIsHere/Overhypeme/pull/279), 32
  plan-review rounds). `users.membership_tier` stops being a value fifteen
  call sites wrote by hand — each with its own idea of which other sources to
  check first — and becomes a projection derived from durable
  `membership_entitlements` rows every time something about them changes. See
  [`membership-entitlements.md`](./membership-entitlements.md) for the model
  (three source types, the W1a trust boundary, per-source leases with
  fencing, grace episodes) and the manual's
  [Payments & Membership](../manual/10-payments-and-membership.md) chapter for
  the product-facing behavior. Comping a membership now writes an
  `admin_grant` entitlement — actor, reason, timestamp, revocation — never a
  fake payment and never a tier field; direct tier editing on an existing
  user's Admin → Users screen is gone, not merely hidden (the Add User
  modal that had a starting-tier picker was itself removed later:
  members sign up, PLAN_ADMIN_USERS_SUPPORT.md). **Scope was
  narrowed mid-build** (David,
  2026-07-30): reconciliation — the job that would repair a webhook Stripe
  never successfully delivers — did not converge after four review rounds and
  was pulled into its own deferred item rather than block the settled core.
  See
  [`decisions.md`](./decisions.md#2026-07-30--reconciliation-is-deferred-out-of-the-entitlement-model-pr-the-gap-is-accepted)
  and [`deferred-work.md`](../engineering/deferred-work.md#code-level-tech-debt).
  (Since built, and automatic: launch Phase 10's daily check against Stripe,
  `membership-entitlements.md`, *The daily check against Stripe*; `decisions.md`,
  2026-12-03.)
  **The build ran 11 further code-review rounds after the plan converged**
  (101 findings in that implementation loop alone — on top of the 166 the
  plan-review loop itself had already produced — every one fixed or
  explicitly recorded as a gap, none silently dropped); David stopped the loop after
  round 11 rather than chasing full convergence, a deliberate call recorded
  on the PR rather than an oversight. One gap surfaced in that final round —
  entitlement sources don't record which Stripe account (live vs. test) they
  came from — is filed as pre-launch hardening below rather than fixed inline,
  since it needs a migration and a backfill-semantics decision.
- **Manual tuning-language guard, following PR 1 of the manual backfill**
  (PR #298, a follow-up guard for PR #291's async-lane de-fork — #291 is PR 1
  of the backfill; #298 does not itself add a chapter). New
  `scripts/check-manual-tuning-language.mjs`, wired into the Build job, is
  part of the CI enforcement for `docs/manual/README.md`'s charter: a chapter
  may name what a component is and who it serves, but not how it's
  configured. The script is lexical and catches only the detectable value
  forms named in its own comments — a green run means no *detected*
  violation, not full compliance, so it narrows what review still has to
  catch rather than replacing it. Current detection coverage lives in the
  script's own comments, not here, so this stays true as the rules evolve.
  Six finding-bearing review rounds, with an unverified final fix — round 6's
  fix was never re-reviewed before merge (see
  [`loop-ledger.md`](../../.agents/metrics/loop-ledger.md) row 22), a genuine
  loop-closure gap, not a confirmed clean convergence; the
  generalized lesson from that loop — including a self-referential gap where a
  fix satisfied the guard by rewording a value instead of removing it — is in
  the new [`known-failure-patterns.md`](./known-failure-patterns.md#satisfying-a-lexical-guard-by-changing-a-values-form-not-its-meaning)
  entry. The manual backfill this guard follows on from is now closed out (see
  above); this guard remains the mechanical half of the review discipline
  PR #291 needed by hand, ongoing for every chapter David writes from here.
- **`/status` split into a per-session skill and a fleet-wide `/status-all`**
  (PR #336). `/status-all` is the original fleet skill, renamed, behavior
  unchanged. `/status` is new: one session's own workstream, the 5-state
  vocabulary (WORKING / WAITING ON YOU / WATCHING / STALLED / DONE), WATCHING
  only from a live GitHub check. **Ships as report-and-offer, not
  write-through** — the originally-approved write-through design didn't
  survive Codex plan review (PR #333, closed unmerged at round 6): the repo
  is public and PR bodies are attacker-controlled, so the write-target
  discovery rule could be steered by a forged fork PR, and GitHub's label API
  has no compare-and-swap, so an unattended write could race a stage change
  and erase it with no recovery. `/status` now reports what's stale and
  offers to fix it; David confirms before anything is written. See the
  2026-08-05 `decisions.md` entries (the report-and-offer supersession, and
  the superseded write-through design below it) and
  [`working-modes.md`](./working-modes.md#feature-mode-ceremony-scales-to-blast-radius-not-to-phrasing-david-2026-08-05)
  for the ceremony-tiering rule this loop's overrun prompted.
  **Superseded since:** from 2026-10-21 `/status` repairs stale tracking on
  its own recommendation instead of offering, and from 2026-10-23 it is a
  briefing for David (headline, plan and phase, progress, everything flagged
  since his last message, every open ask in full, what is next) with the five
  states retired from its output; KITT's `status` skill is the
  current behavior, and the report-and-offer design above is history.
- **CLAUDE.md cut roughly in half via skill migration + consolidation**
  (PR #300, #301). 81,099 → 41,683 chars (~20.3k → ~10.4k est. resident
  tokens per session) — about half the file was procedural ceremony that
  only matters at specific moments (the Codex plan-review loop, PR
  watching, the paired TEST_RUN/UAT docs, model-routing detail), now
  lazy-loaded as skills instead of resident every turn; trigger stubs for
  the rules that must fire without the skill loaded stay resident. A
  sentence-level audit confirmed no content was lost, only relocated or
  (per a separate consolidation pass) genuinely superseded. Also fixed:
  `check-docs-accuracy.mjs` didn't scan nested `CLAUDE.md` memory files
  (e.g. `lib/api-zod/CLAUDE.md`), so a broken link in one had shipped
  green; it now walks the whole repo for them. **Open gotcha, not yet a
  guard:** moving a section between `CLAUDE.md` and a skill leaves *prose*
  cross-references to the old heading (not markdown links) invisible to
  the link checker — this PR's review loop found and fixed seven of them
  one at a time across nine rounds before a systematic repo-wide sweep
  caught the rest in one pass — see
  [`prose-cross-refs-invisible-to-link-checker.md`](../../.agents/memory/prose-cross-refs-invisible-to-link-checker.md).
  The next migration of this shape should sweep first, not wait for review
  to find them piecemeal.
- **Global rate-limiter backstop for CodeQL's `js/missing-rate-limiting`**
  (PR #308, implementing the plan approved after PR #299's 16-round review).
  Mounts `express-rate-limit` API-wide (`app.use("/api", ...)`) as a coarse,
  per-instance, in-memory-backed ceiling — the first application-level rate
  limiting for approximately 18 (upper-bound estimate, revised across five
  review rounds — do not trust as final) of this API's 31 route
  files — without changing any existing narrow, DB-backed limiter. See
  [`security-model.md`](./security-model.md#authentication--sessions) and the
  2026-08-04 [`decisions.md`](./decisions.md) entry for why an in-memory
  store was chosen over a DB-backed one after a 14-round detour. Also fixed:
  the video/PuLID/AI-render/reference-image job pollers now classify a 429
  as retryable (status-429-only, never on `Retry-After` presence alone) so
  the new global 429 path can't terminate a still-running, already-paid-for
  generation job. Five pre-existing repo bugs the review loop surfaced along
  the way are deliberately deferred to separate `/bugfix` PRs, not folded in
  here. **Open next:** two CodeQL alerts re-fired on this PR's own
  restructuring of `app.ts` (a re-attribution false positive, not a real
  gap — see
  [`codeql-missing-rate-limiting-csrf-false-positive.md`](../../.agents/memory/codeql-missing-rate-limiting-csrf-false-positive.md))
  and need a repo-admin to dismiss them in the Security tab.
- **Workstream tracking: a GitHub Project board, label-driven, plus a
  `/status-all` skill** (PRs #318, #322, #323, #324 — workstream #317). Every
  unit of work now has a GitHub issue as its spine — except sensitive/
  disclosure-carve-out work, which stays a private draft Project item, never
  a public issue — carrying a **State of Play** block and
  `stage:`/`waiting:`/`mode:` labels that a CI Action
  mirrors onto a private Project board; `/status-all` reads those labels back
  and adds what the board can't compute — stall detection and a
  plain-language restatement of whatever a David-gate is actually asking.
  Solves the problem that ~10 concurrent sessions gave David no way to tell
  which needed him without opening each one. Labels are the source of truth
  and the board is a projection, because **no MCP or REST tool can read or
  write a Projects v2 item field** — the same constraint that keeps
  `/status-all` reading labels rather than the board. Label maintenance is owned
  by `plan-review-loop`, `bugfix`, `pr-watch`, and `pr-docs` at trigger
  points they already hit, not by a standing habit. (The one automated
  exception this entry used to name — the `test-run-completion.yml` Action
  (PR #334), the sole non-agent label writer — was retired 2026-08-15 with
  the TEST_RUN file pattern: `pr-watch`'s close-out sequence owns the
  `stage:test-run` transition now, per the 2026-08-15 `decisions.md`
  entry.) See
  [`workstream-tracking.md`](./workstream-tracking.md) and
  [`decisions.md`](./decisions.md#2026-08-05--workstream-tracking-runs-on-githubs-own-project-management-with-labels--not-the-board--as-the-source-of-truth).
- **`test-run-completion.yml` hardened to convergence; `/status` naming
  reconciled with a concurrently-landed rename; CI cuts superseded/
  docs-only runs** (PR #334, workstream #317, 20 review rounds). The
  TEST_RUN-completion Action introduced above went through the concurrent-
  label-mutation pattern's full hardening arc — see
  [`github-actions-concurrent-label-mutation-pattern.md`](../../.agents/memory/github-actions-concurrent-label-mutation-pattern.md)
  for the settled add-then-clean/revalidate/stale-intersection shape, not
  restated here. Mid-loop, `main` independently merged #336 (splitting the
  original `/status` skill into a new per-session `/status` plus a renamed
  `/status-all` fleet skill) while this branch had its own, different
  rename of the same skill in flight; reconciled by dropping this branch's
  rename and porting its fixes onto `.claude/skills/status-all/SKILL.md` —
  see [`workstream-tracking.md`](./workstream-tracking.md#status-and-status-all).
  Also shipped: CI now cancels superseded PR runs and skips the heavy test
  suites on provably docs-only PRs — see the
  [2026-08-07 `decisions.md` entry](./decisions.md#2026-08-07--ci-cancels-superseded-pr-runs-and-skips-the-heavy-suites-on-provably-docs-only-changes)
  and the two GitHub Actions gotchas it links from `.agents/memory/`.
  **Superseded 2026-08-15 — the "open next" this entry used to carry is
  moot:** the Action, `sync-test-run-completion.mjs`, and their tests were
  retired with the TEST_RUN file pattern (post-merge verification now lives
  in the PR body and runs through the Replit connector at close-out; see
  the 2026-08-15 `decisions.md` entry). The live-trigger verification this
  item was waiting on — exercising the deployed Action's `push`-to-`main`
  trigger, permissions, and board write — will never happen and no longer
  needs to; the untested-by-execution halves it flagged were deleted, not
  fixed. The concurrent-label-mutation *pattern* the hardening produced
  remains recorded in `.agents/memory/` as design history for any future
  Action that mutates labels.
- **Async-queue hardening, Phase 1: worker liveness heartbeats + the Queue
  Health surface** (PR #288, from the plan reviewed on the closed-unmerged
  PR #282). Claim/retry/dedupe/lane **scheduling** semantics are unchanged —
  this phase adds observability, not new queue behavior, though it does
  write new state (see below). Each lane's worker now publishes a heartbeat
  (`worker_lane_heartbeats`), and three new endpoints comprise the surface:
  an admin aggregate view and an unauthenticated `/api/health/queues`
  liveness probe both read the heartbeat — the aggregate view already
  reports a fleet-wide stall as JSON data (always behind a 200); the probe
  uniquely turns that same verdict into the HTTP status code itself, a
  meaningful 503 when the API process is alive but every worker has stopped
  scheduling a lane fleet-wide; a paginated
  per-item drill-down (all eleven queues, not just email) reads only
  `async_jobs`, not the heartbeat. One narrow, David-approved exception to
  "no finalize changes": `processClaimedJob` now persists the resolved
  retry ceiling at the moment a row finalizes to `failed` — the
  `abandoned_no_retry` classification itself stays derived on every read,
  never stored (see
  [`decisions.md`](./decisions.md#2026-07-30--queue-health-classification-persists-the-retry-ceiling-at-finalization-instead-of-re-deriving-it-live)).
  Also closed a real gap from the five-lane expansion (PR #256, which added
  the `pexels`/`ai_meme_backfill` lanes on top of PR #216's original
  fast/render/bulk split): the shared DB pool's
  `max` is now explicit and derived (20) instead of pg's implicit default
  (10), which had left zero spare connections once all five lanes were
  simultaneously busy. See
  [`architecture-map.md`](./architecture-map.md#worker-liveness-heartbeats--the-queue-health-surface-phase-1-pr-288)
  and the manual's [Background Work](../manual/12-background-work.md#worker-liveness-and-the-queue-health-surface)
  chapter. **Open next:** Phase 2 (two alert channels: in-app + an
  out-of-band webhook that doesn't depend on the DB-backed email queue) is
  scheduled inside launch Phase 16, as the vehicle for readiness row 8's
  stopped-or-wedged alert (#628 amendment v8, 2026-10-27); Phases 3–4 are
  not yet scheduled — Phase 3 (claim
  fencing so a rare duplicate paid call is preferred over ever losing work),
  Phase 4 (the enqueue primitive moves to `onConflictDoNothing`).
- **Loop ledger backfilled + a CI guard against future gaps** (PR #286, rows
  #285/#286 folded in later via PR #290). Between the ledger's creation
  (PR #270) and 2026-07-29 it had accrued 2 rows against 13 closed loops,
  with zero rows in the bugfix and feature/code cohorts — the
  append-when-a-loop-closes obligation had nowhere to fail, so it was
  silently skipped while every PR stayed green. Backfilled: #274, #282,
  #283, #284 (the ledger's first `bugfix`-cohort row), #285, and #286
  (this backfill's own PR). New ledger-coverage guard (since retired), wired
  into the Build job, originally failed CI when a loop that closed *before
  the current PR opened* had neither a row nor a recorded exemption — a
  loop closing while a PR was already in flight stayed unenforced until the
  next one opened. **Superseded 2026-08-02** (PR #304): rows now ship via a
  dedicated `[LEDGER]`-titled PR rather than folding into whichever PR opens
  next, so a regular PR's missing rows are a printed warning only, the
  `[LEDGER]` PR carries them as a hard gate, and a push-to-`main` audit
  closes the exact mid-flight gap described above — reporting pending debt
  on every run and failing only once it goes overdue. See
  the retired loop-ledger contract (deleted 2026-08-20; see the supersession note below) → *"A row ships
  in a dedicated `[LEDGER]` PR."* Also recorded in the same window: David
  enabled Codex
  "Exhaustive code review" (2026-07-29), now a dated boundary in the ledger.
  **Superseded again 2026-08-07** (plan-review PR #340): the markdown table
  is **frozen** at rows 1–46 and the `[LEDGER]` PR type is retired; new loops
  were recorded one JSON file per loop, sampled for blind adjudication, and
  delivered through a weekly digest.
  **Superseded finally 2026-08-20 (issue #541): the loop-record store, the
  blind-adjudication sampling, and the digest are DELETED.** Nothing records
  loops any more; process-health numbers (meta-vs-product share, rounds per
  loop) are counted fresh from the GitHub record at each `/maintenance` pass,
  and adjudicator verdicts are no longer among them, since the adjudicator
  was removed too
  ([`claude-core.md`, *Standing rituals*](../../.agents/core/claude-core.md#standing-rituals)). The frozen `loop-ledger.md` archive of rows 1–46
  remains as historical data. Coverage and permanence
  stopped being CI gates and became accepted, documented risks. Rationale,
  including why the sampling reversal does not reintroduce the bias defects
  that removed the original within-loop sample, is in
  [`decisions.md`](./decisions.md).
  **The row-by-row numbers, the self-inflicted-share trend, the cohort
  mechanics, and the pre/post-boundary analysis for the first 46 loops all
  live in
  [`.agents/metrics/loop-ledger.md`](../../.agents/metrics/loop-ledger.md)
  — read there, not here.** Duplicating that analysis into this file was
  the original design of this bullet and it went stale twice across PR
  #290's own review rounds (a trend claim, a cohort explanation, and a
  boundary claim each drifted from the canonical ledger before landing);
  this bullet is deliberately kept to a shipped-slice summary from here on.
  See also [`decisions.md`](./decisions.md#2026-07-29--codex-exhaustive-code-review-on-review-trigger-stays-on-pr-open--and-the-switch-is-a-dated-boundary-in-the-ledger)
  and the retired loop-ledger contract (deleted 2026-08-20; see the supersession note below). One thing
  surfaced here has since been fixed, and one is still open:
  **Fixed 2026-08-07** (same plan-review PR #340 as the freeze above):
  `classifyCohort` no longer routes any non-plan-review PR carrying a
  markdown file to `prose/contract` by bare presence — it now weighs
  changed-line counts, so a code-majority mixed PR lands in `feature/code`
  (see `cohortWeights` in the loop-metrics script); presence alone only
  decides when one side is entirely absent. **Resolved 2026-08-15, not by
  deciding this specific case but by retiring the cap it questioned:**
  #279 ran 32 rounds, about 12 past the ~20-round soft cap meant to
  trigger a check-in, with no record of whether one happened (see the
  frozen ledger's row 6) — the open question was whether the cap needed a
  firmer trigger. It doesn't, because the cap itself is gone:
  `working-modes.md`'s stopping rule replaced round-count caps with the
  bucket-mix/tripwire/criticality rubric, so there is no threshold left to
  miss triggering. (That rubric was itself deleted on 2026-08-20; what
  decides a loop's length now is
  [`claude-core.md`, *What the #89 cut removed from this section, and what replaced it*](../../.agents/core/claude-core.md#what-the-89-cut-removed-from-this-section-and-what-replaced-it).)
- **The loop ledger: every AI-agent review loop gets a permanent, falsifiable
  row** (PR #270). **Superseded 2026-08-07** (see the bullet above): loops no
  longer append to this table, and adjudication no longer covers every
  loop's full population — a deterministic **sample of loops** is
  adjudicated instead (each still over its own full finding population).
  The paragraph below is the historical record of what PR #270 built, not
  the current contract; the retired loop-ledger contract (deleted 2026-08-20; see the supersession note below)
  and [`decisions.md`](./decisions.md) are current. Both Claude Code and
  Codex used to append a row — mechanical columns machine-derived, judgment
  columns hand-entered and marked as such — every time a review loop closed,
  adjudicated over the **full** finding population (not a sample; see
  `decisions.md` for why the original within-loop sample was removed). The
  PR's own 16-round, 34-finding loop produced its own row as the pipeline's
  first real acceptance test. See
  [`decisions.md`](./decisions.md#2026-07-27--the-loop-ledger-every-review-loop-gets-a-permanent-falsifiable-row--adjudicated-over-the-full-population-not-a-sample)
  and the retired loop-ledger contract (deleted 2026-08-20; see the supersession note below).
  **Open next step:** the ledger's designated acceptance test — a blind
  adjudication replay of PR #268's 40 findings, checked against its existing
  retrospective classification — hasn't run yet. Several other process
  controls (from the plan that produced this ledger) are parked, unbuilt, on
  the closed-unmerged PR #269; David's call was to resume them one at a time,
  informed by the ledger's own data (the `pre-open preflight` column is
  empty precisely because no control measures it yet), after that replay
  validates the rubric — not before, and not as one combined effort.
- **TEST_RUN checklist contract** (PR #263, #264). New
  [`docs/tests/test-run-contract.md`](../tests/test-run-contract.md)
  restructures per-PR TEST_RUN checklists around what only Replit's live
  environment can verify (migration state, post-merge repo-health gates,
  live-config behavior, scoped tests), demotes the full sharded suite to an
  explicit shared-infra-touched verdict instead of a default step, and
  requires every api-server test command route through its wrapper script
  (`run-test.sh` targeted, `run-tests-sharded.sh` full suite) rather than a
  raw `node`/`tsx` invocation that bypasses the production-DB guard. Applied to
  the 6 still-live checklists. See
  [`decisions.md`](./decisions.md#2026-07-26--test_run-checklists-are-scoped-to-what-only-replits-live-environment-can-verify).
- **Pricing page showed only one upgrade plan** (PR #255). Root cause: the
  page classified a whole Stripe *product* into monthly/annual/lifetime by
  its name (or defaulted to only its cheapest price), which collapses onto
  one bucket when a single product carries multiple price points — Stripe's
  natural "one product, several prices" dashboard setup. Fixed by classifying
  each price independently by its own `recurring` field, and (per Codex
  review on the same PR) filtering to `overhype_membership`-tagged products
  first so a future non-membership SKU can't get advertised as a Legendary
  plan. See
  [`decisions.md`](./decisions.md#2026-07-25--stripe-plan-selection-classifies-by-each-prices-own-recurring-field-and-only-from-membership-tagged-products)
  and
  [`known-failure-patterns.md`](./known-failure-patterns.md#stripe-plan-selection-classify-by-price-identity-not-product-identity).
  **Correction (2026-07-28):** this fix did not fully resolve the symptom —
  David reported it recurring, and diagnosis found an unrelated cause (a
  silently-failed Stripe sync with no visible failure state). See the newer
  decision and failure-pattern entries in "In-progress slices" below.
- **Bulk media backfill on a durable queue** (PR #256). The three
  bulk-backfill routes run through a new durable async queue (`fact_pexels` /
  `fact_ai_meme_backfill` lanes) instead of blocking the request. A bounded
  repeated-failure circuit breaker protects bulk-send-back from an unbounded
  retry loop on a persistently-failing fact. New Bulk Media Backfill admin
  panel. (The same PR's rule for linked facts was retired with the link
  itself on 2026-11-15, [`decisions.md`](./decisions.md#2026-11-15--variants-are-retired-every-fact-stands-alone-and-the-existing-ones-are-deleted).) See
  [`architecture-map.md`](./architecture-map.md#async-jobs-and-queues).
- **Engineering deferred-work backlog + a 9-CVE dependency patch sweep**
  (PR #245, #246). New process infrastructure: a single durable backlog for
  deferred engineering/security/maintenance work
  ([`deferred-work.md`](./../engineering/deferred-work.md)), wired into the
  weekly `/maintenance` skill. Its first real use found that three "safe
  patch" dependency bumps parked in the blocked Dependabot PR #243 actually
  fixed 9 disclosed CVEs — including a SQL injection in `drizzle-orm`, the
  production ORM — and shipped them immediately rather than waiting on the
  unrelated `sharp` blocker. See
  [`decisions.md`](./decisions.md#2026-07-24--deferred-engineering-work-gets-one-durable-backlog-split-from-the-product-roadmap).
- **Fact lifecycle closed: one entrance, one exit** (PR #242 — Codex review
  converged after 11 rounds, CI green except one open policy call below; **not
  yet merged**). `facts.is_active` now defaults `false`; `activateFact` is the
  sole `is_active` false→true writer, backstopped by a DB CHECK requiring a
  non-empty Visual Concept; every ingestion path (manual submit, bulk import)
  funnels through `createTriageReview` into Stage-1 triage;
  the admin Active toggle is deactivate-only, and a new
  `resubmit-for-moderation` route puts a deactivated fact back through the same
  review pipeline under its existing id. See
  [`decisions.md`](./decisions.md#2026-07-23--fact-lifecycle-closed-one-entrance-one-exit--activation-is-moderation-only-and-deactivation-is-reversible-through-moderation-not-a-direct-toggle),
  [`moderation-workflow.md`](./moderation-workflow.md), and
  [`3-moderation.md`](../manual/3-moderation.md).
- **Speech & thought bubble controls.** Explicit moderator-authored speech/
  thought balloons compile as a new required, dedupe-exempt prompt section
  with their own dedicated 900-char budget pool (ceiling raised 6000→6900 to
  fund it); the candidate Visual-concept generator proposes bubbles when a
  fact contains literal quoted speech, with atomic pick-then-save and a
  server-shared saveability proof; one shared `BubbleEditor` on both admin
  surfaces (PR #229). See
  [`visual-pipeline.md`](./visual-pipeline.md#speech--thought-bubbles-moderator-control-compiler-owned-language)
  and
  [`decisions.md`](./decisions.md#2026-07-22--speech--thought-bubbles-a-dedicated-900-char-budget-pool-funded-by-raising-the-prompt-ceiling-not-by-shrinking-an-existing-reserve).
- **NB2 prompt restructure + render-pipeline hardening.** Compiled prompt
  restructured into a labeled contract with the moderator Visual Concept
  verbatim + leading, single-channel style, and literal-vs-visual supporting
  text (PR #222); render identity + look-style frozen once at click time
  instead of re-resolved live by the worker, with the image-prompt identity
  reduced to a short prompt-safe name (PR #223); async render failures split
  into terminal (fail-fast, typed `error_code`) vs retryable, the moderator
  prompt budget measured through the real compiler instead of estimated
  (engine ceiling raised 4000→6000 chars), the compiler's silent
  required-content truncation retired in favor of a terminal
  `required_budget_overflow`, and the built-in style catalogue trimmed to a
  canonical ≤180-char set (PR #224). See
  [`visual-pipeline.md`](./visual-pipeline.md#frozen-render-inputs-identity--style-reproducibility)
  and
  [`decisions.md`](./decisions.md#2026-07--nb2-render-pipeline-hardened-terminal-async-failures-a-measured-prompt-budget-6000-char-ceiling).
- **Security review + remediation (findings C1–C10)** — a full security pass and
  fix arc: auth hardening (login/register rate limits, password-reset session
  invalidation, min-8 password — #210), video/object IDOR (#212), private memes
  made owner-only + uncacheable (#213), Stripe membership price allowlist enforced
  at the grant layer (#214), application security headers (#215), removal of a
  committed prod DB dump + gitignore + Dependabot (#217), admin input validation
  incl. a path-traversal fix (#218), and the dev-admin-login backdoor hardened
  fail-closed (#221). The durable posture lives in
  [`security-model.md`](./security-model.md).
- **Async-jobs worker split into fast/render/bulk lanes** — fixed head-of-line
  blocking where a pure-DB admin action or a moderator-watched test render
  could queue for 30s+ behind unrelated slow/bulk work; each lane now has its
  own timer, re-entrancy guard, and concurrency bound (PR #216). See
  [`decisions.md`](./decisions.md#2026-07--split-the-async-jobs-worker-into-fastrenderbulk-lanes)
  and [`architecture-map.md`](./architecture-map.md#async-jobs-and-queues).
- **Auto-tokenize admin Visual-Concept authoring** — moderators write plain
  English in the Visual Strategy Override; Save auto-tokenizes (reusing the
  fact-submission tokenizer) and shows the result before persisting; a role
  binding's `entity` is a plain label, never a token, enforced client-side and
  by a schema backstop (PR #206). See
  [`token-rendering-and-grammar.md`](./token-rendering-and-grammar.md) and
  [`visual-pipeline.md`](./visual-pipeline.md#visual-strategy-override-authoring-auto-tokenize-on-save).
- **Visual Concept leads the compiled prompt** — the compiler now leads every
  render mode with the moderator's Visual Concept (CORE SCENE); the old
  `REFERENCE INTERPRETATION` section (which could double a subject's name) is
  retired, replaced by the additive `ROLE DETAILS` section (PR #192, #198).
  See [`visual-pipeline.md`](./visual-pipeline.md#prompt-compiler).
- **`subjectFactCompatibility` never blocks rendering** — a "poor"
  subject/fact-compatibility rating stays advisory-only in every render mode;
  it no longer hard-blocks a generation (PR #189).
- **Three-step moderation (Visual Concept gate)** — split the bundled visual-review
  step into an explicit **Visual Concept** gate (`concept_review`) before any render
  spend, then **Test Renders** (`production_review`); renders force-fire on gag
  approval (PR #179). See [`moderation-workflow.md`](./moderation-workflow.md).
- **Candidate Visual Concepts** — backend + frontend 3-card picker (PRs #163, #166)
  and lowercase-token acceptance in the Visual Concept field (#167).
- **Versioned enrichment / stale-fact refresh — full arc shipped.** Core +
  send-back UI + version history + candidate editing (PRs #160, #164); manual
  ProcessingSignature/engine-revision staleness tracking + Taxonomy Health
  lens (PR #168); bulk send-back — fan the single-fact primitive out via the
  async queue, initiation only, never auto-promotes (PR #205). See
  [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md).
- **Faster moderation** — removed the slow approval preflight; instant approve,
  live "test renders" pills, reject-in-visual-review (PRs #162, #165).
- **Tokenizer grammar correctness batch** — `{NAME_POSSESSIVE}` rendering,
  sibilant `-sses` verb fix, `{NAME}`-subject object-separated coordination
  reach, retiring the never-valid "They's" render (+ backfill), and a single
  deterministic grammar pass (`applyDeterministicGrammar`) shared by every
  fact-writing route (PR #188). See
  [`token-rendering-and-grammar.md`](./token-rendering-and-grammar.md).
- **Frontier-model visual planner + moderator-authored Visual Concept** (PR #157).
- **Enrichment field-doc popovers** + generated `ADMIN_FIELD_REFERENCE.md` (#153),
  moderation override tracking (#155), AI-suggested hashtags on submission (#150),
  tokenizer conjugation fixes (#151).

## In-progress slices

- **NCMEC CyberTipline reporting** (PR #293, merged 2026-08-07; PR #349,
  merged 2026-08-08) — real automated submission to NCMEC for reportable
  moderation hits, replacing today's stub (`submitNcmecReport()` writes a DB
  row + admin email; it has never contacted NCMEC). **Phases 1–3 of 8
  shipped**: the schema/migration, the ISPWS HTTP client + XML builders, and
  `isSubmittable`/`classifyWaitingState` — the single eligibility predicate
  and the one ordered waiting-state classifier both the future worker and the
  `/admin/safety` counts will share. None of the three shipped phases can
  file a report yet — both filing switches are seeded off — and phase 3 has
  **zero callers**, same as phase 2's client. Phase 1 is already live in
  existing paths (`submitNcmecReport()` writes `ncmec_reports`,
  `quarantineImage()` invokes that stub, and migration `0097`'s
  `ncmec_reports_link_quarantine_trg` runs against those inserts today — the
  append-only triggers on `ncmec_safety_audit_log` are separate
  infrastructure for later phases; the stub never writes to that table. The
  reserved-config guard is a separate protection: it runs in
  `PATCH /admin/config/:key`, not on report inserts, rejecting writes to the
  five filing-capable NCMEC keys regardless of whether a report was ever
  filed).
  **The plan's backlog-audit ceremony was dropped in phase 3**, not deferred:
  the platform has never gone live, so every existing row is a test artifact
  and there's no backlog to review — the activation runbook (not yet
  written) deletes pre-activation rows instead of auditing them. Phase 3
  therefore ships seven waiting states, not the plan's eight; see the
  2026-08-08 `decisions.md` entry. Phases 4–8 (provenance capture in
  `quarantine.ts`, the submission worker + reconciler, admin routes, the
  `/admin/safety` page, alerting, and the production-activation gate) remain.
  See [`architecture-map.md`](./architecture-map.md#admin-and-moderation-surfaces),
  the 2026-08-07 `decisions.md` entry for what changed mid-PR #293 (the
  audit-ledger privilege-boundary scope cut), and the 2026-08-08 entry for
  the backlog-audit drop.
- The **"Slice 2A" visual-concept** line of work (candidate concepts) is the most
  recent active thread. **Needs David confirmation** on what's next in that slice.
- **Stripe billing legibility + multi-plan support** — plan drafted 2026-07-28,
  not yet through Codex plan-review. Phase 1 (admin-only): always render the
  sync's persisted per-resource failure state (see
  [`known-failure-patterns.md`](./known-failure-patterns.md#persisted-syncjob-failure-invisible-after-reload)),
  show which Stripe account is connected, and flag untagged/unsellable
  products. Phase 2 (customer-facing): replace `selectPlanPrices`'s fixed
  Monthly/Annual/Forever slots — which silently drop a duplicate price or an
  unusual cadence like quarterly — with a function that renders every
  membership price in the catalog. See
  [`decisions.md`](./decisions.md#2026-07-28--the-lifetime-only-upgrade-bugs-real-root-cause-was-a-silently-failed-stripe-sync-not-plan-selection-logic).

## Pre-launch hardening (must-do before go-live)

> **Superseded by the readiness criteria in
> [`launch-definition.md`](./launch-definition.md)** (2026-10-07), which carry
> both items below (row 3: `livemode` with all pre-existing rows treated as
> test-mode, moot after the fresh production build but still required; row 5:
> `ADMIN_API_KEY` scoped or gone, and every credential rotated). They are
> kept here for their detail until the phases that own them (#628 Phases 10
> and 15) land.

- ~~**Record the Stripe mode on every entitlement source.**~~ *Done
  2026-11-23 (#454): the `livemode` column, written by the verifier and
  checked by `loadSourceSnapshots`, and saving the mode recomputes every
  user with a Stripe-backed source; pre-existing rows marked test mode
  (migration 0161).* Sits here rather than
  in the deferred list because the thing that triggers it *is* a go-live action.
  Provider-backed sources in `membership_entitlements` store only the Stripe
  object id, and `loadSourceSnapshots` derives membership from every retained
  row — so a **test-mode** membership created before flipping
  `stripe_live_mode` keeps granting Legendary afterwards. A live-mode refresh
  cannot repair it either: the test object does not exist in the live account,
  so the source is permanently unverifiable rather than merely stale.
  - **Shape.** A `livemode` column on `membership_entitlements`, written from
    the retrieved Stripe object at the trust boundary, and excluded from (or
    recomputed by) the derivation when it does not match the active mode.
  - **The part that is a decision, not a mechanic.** What `livemode` should be
    for rows that predate the column. Defaulting them all to the *current* mode
    is a guess, and guessing permissively recreates the exact bug the column
    exists to prevent — so the backfill needs David's call, and the migration
    wants `/overhype-migration-review`.
  - **Sequencing.** No longer blocked — PR #287 merged and
    `membership_entitlements` exists on `main`. This is now the actual next
    prerequisite for go-live, not a dependency waiting on something else to
    ship.
  - **Exposure meanwhile.** Operator-only. No customer path reaches it, and no
    live purchase is affected. Found by Codex on PR #287 round 11 and escalated
    rather than patched in at the end of an eleven-round review loop.
- ~~**Scope/rotate `ADMIN_API_KEY`.**~~ Done: the key is removed and every
  admin route takes an admin session only (#455; David, 2026-11-21).
- *(The dev-admin-login backdoor, C1 — the review's highest-severity finding —
  is now hardened fail-closed, PR #221. See
  [`security-model.md`](./security-model.md#dev-admin-login-backdoor-c1).)*

## Near-term planned slices

- **Manual chapter 13 — the Eval page (the prompt tuner; the render-quality
  eval dashboard it replaced is removed, [decisions.md](./decisions.md#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run)).** Settled as its own
  chapter (not a section in chapter 5, not an expanded clause in chapter 11) —
  the decision and its rationale are in
  [`decisions.md`](./decisions.md); the constraint list, including the chapter-12
  footer flip the four-representation gate forces, is on **#480**.
- **Retrofit the async-queue parent for phase-tracking.** NCMEC's parent
  (#310) got its Phases checklist 2026-08-15, as part of PR #453's
  post-merge retrofit — done, not a remaining item. The async-queue
  hardening work (PR #288) still has no tracked parent issue at all — it
  predates workstream tracking entirely — so this is a bigger unit of work
  than "add a checklist": open a fresh workstream issue and backfill its
  history. Deliberately deferred to `/maintenance` rather than done inline.
  Per the phase-tracking contract, a phase's own sub-issue is opened only
  when that phase actually starts — an unopened phase's checklist line
  reading `not yet opened` is the intended steady state, not a gap to fill
  upfront.
- **Moderation-speed / reviewer-toil reductions** — ergonomics of the review +
  visual-review flow; the moderation UI/UX is rebuilt once the pipeline
  changes (bubbles, hero options, comment rebuild) land (#628 Phase 13).
- **Render/enrichment quality** — robustness of versioned refresh and stale-render
  handling; prompt tuning on the settled engines (#628 Phase 8;
  [decisions.md](./decisions.md#2026-11-11--the-engines-are-settled-prompts-are-tuned-not-engines-re-run)).
- ~~**Video meme pipeline** — maturity + user-facing status/experience.~~
  Deferred past launch (David, 2026-10-05) and deleted in launch Phase 4,
  removal 2; see [`launch-definition.md`](./launch-definition.md) and the ledger
  [`docs/retired/README.md`](../retired/README.md).

## Explicitly deferred work

> This section holds deferred **product/feature** work. Deferred
> **engineering** work — parked dependency bumps, security-hardening
> follow-ups, toolchain deprecations, code-level tech debt — lives in
> [`docs/engineering/deferred-work.md`](../engineering/deferred-work.md).

> **Launch classing (2026-10-13, launch plan v6):** every item below is
> post-launch, named in the plan's *Cut, deleted or deferred* and *Out of
> scope* sections, except data export, which is launch Phase 21 (Full
> Global). The speech-bubble moderation-side finish is Phase 7; the
> follow-ups listed here are what remains after it. Updated 2026-11-11 to the
> [product strategy](./product-strategy.md), which moved annual membership
> and credit packs to launch and set the post-launch order.

- **Speech/thought bubble follow-ups.** The runtime image-prompt planner
  proposing bubbles (only the candidate Visual-concept generator does today);
  end-user wizard exposure (moderator-only for now); `thinking_level: high`
  as a spatial-attribution lever (the engine adapter exposes it but the image
  job doesn't pass it — needs a latency/cost/both-paths evaluation first);
  post-composited/SVG bubble rendering; per-bubble placement, color, and font
  styling; a "Use scene only" partial candidate-pick action; OCR-based
  exactness scoring (PR #229).
- **Video**, rebuilt post-launch on top of the image pipeline (the current
  pipeline is deleted, with a `pre-cut/` tag, a ledger row and a lessons
  page in [`docs/retired/`](../retired/README.md)).
- Public-growth surfaces beyond the share loop and conversion optimization;
  Legendary Pro; NSFW mode; the beta opt-in overlay; lifetime membership as a
  new sale (annual membership and credit packs launch, per the
  [product strategy](./product-strategy.md#what-is-paid)); data export (lands
  at the Global stage).
- After launch, in order: video, several people in one picture, printed cards
  and merch ([product strategy](./product-strategy.md#after-launch-in-order-of-intent)).
- R2 storage consolidation (images currently on Google Cloud Storage).
- New content formats beyond "facts."
- A multi-role admin permission model.
- Version rollback (archive rows exist; `TODO(version-rollback)` not wired).

## Open product questions

- **Should admin (`requireAdmin`) routes get their own *feature-specific* rate
  limiting?** CodeQL flagged the new `resubmit-for-moderation` route (PR #242)
  as high-severity "missing rate limiting," matching ~30 existing
  `requireAdmin` routes across `admin.ts`/`reviews.ts` with no per-feature
  throttle. **Partially resolved by PR #308** (2026-08-04): a global,
  API-wide rate-limiter now sits in front of every `/api` route including
  admin ones (a coarse per-IP ceiling — see
  [`security-model.md`](./security-model.md) and the 2026-08-04
  `decisions.md` entry), which clears the specific CodeQL alert class this
  question was originally about. Still open: whether admin routes should get
  their own **narrow, DB-backed** per-feature limiter on top of that coarse
  backstop — the global one is a blast-radius ceiling, not a
  per-endpoint-abuse control, so this is a genuinely separate question from
  the one CodeQL was flagging.
- ~~**Should checkout refuse a member who already has an active subscription?**~~
  *Built 2026-12-03, launch Phase 10 increment 3 (PR #1536): checkout asks
  Stripe and refuses with "You already have a membership." and Manage billing
  (`membership-entitlements.md`; recorded gap Issue #1540).* Original question:
  `POST /stripe/checkout` had no existing-subscription guard, so a subscriber
  could buy a second subscription. The Membership panel and all four mutation
  routes would then act on only one of them while the other keeps billing,
  out of reach of the UI. Surfaced as a UAT hazard on PR #600 and left
  unfiled as a defect, because whether a double subscription should be
  refused or deliberately allowed is David's call. **Placed in launch
  Phase 10 on my recommendation (David delegated, 2026-10-13): refuse, and
  send the member to the billing portal.** He can reverse it there.
- ~~Should any render scenario become a **hard** approval gate (today all waivable)?~~
  Answered 2026-10-06: approved hero images are a hard gate; other scenarios
  stay waivable. See [`decisions.md`](./decisions.md). Reshaped 2026-11-11 to
  one required example per approved gag, up to three gags per fact
  ([product strategy](./product-strategy.md#gags-and-examples)); since
  2026-11-15, three examples per gag (male, female, pet) and no waiver
  ([decision](./decisions.md#2026-11-15--a-gag-carries-a-male-a-female-and-a-pet-example-renders-are-drawn-as-the-moderator-iterates));
  since 2026-11-28, only the male one is required
  ([decision](./decisions.md#2026-11-28--overhypes-an-ai-picture-is-made-from-the-fact-page-has-its-own-shareable-page-and-a-gag-needs-only-its-male-example-issues-1345-1346)).
- Should any subset of a refresh (e.g. one where only non-render-affecting
  inputs moved) ever skip a human gate? Explicitly NOT decided by PR4 — bulk
  send-back only initiates; see the PR #168/#205 entry in
  [`decisions.md`](./decisions.md).
- **NCMEC CyberTipline reporting (PR #293), two open items carried from the
  plan's known-gaps list, both explicitly needing David:**
  - Does a **credential-gated NCMEC artifact** (the ISPWS XSD schema —
    `GET /ispws/xsd` 401s without ESP credentials) belong in this **public**
    repo if someone with credentials fetches it? Until answered, the XML
    builders are asserted against exact expected documents and NCMEC's public
    documentation rather than schema-validated offline.
  - Where does the **ESP reporting contact email** live? NCMEC requires it on
    every report, at `<reporter><reportingPerson><email>` in the shipped
    XML builder, and it must match Availeron Consulting's registration
    exactly; `buildReportXml` currently
    takes it as a required argument and throws without one rather than
    inventing a placeholder. Needs a configured home before phase 5 (the
    worker) can call it for real.
- *(Add here when a real product decision is pending — don't guess.)*
