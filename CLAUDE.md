# Working agreements for Overhype.me (Claude Code)

@.agents/core/claude-core.md

## What Overhype.me is

A personalized impossible-facts platform: a community-driven catalogue of
exaggerated, Chuck-Norris-style boasts, each authored once as a tokenized
template and rendered on demand with the visitor's own name and pronouns, then
turned into shareable image memes starring them, or a friend they send it to
(AI pictures of a real person return before launch on credits, and video after
it: [`product-strategy.md`](docs/ai-context/product-strategy.md); the cut
record is [`docs/retired/README.md`](docs/retired/README.md)). David is the product
owner; the loop is personalize → submit → moderate and enrich → render → share.
The documents below are the current truth, the product strategy first, and win over anything remembered.

## Product truth lives here

- **Product strategy** — [`product-strategy.md`](docs/ai-context/product-strategy.md),
  approved 2026-11-11: made about a friend; credits, packs and membership;
  the engines; up to three gags per fact; the post-launch order. It wins over
  the documents below where they disagree.
- **Brief / direction / roadmap** —
  [`product-brief.md`](docs/ai-context/product-brief.md),
  [`product-direction.md`](docs/ai-context/product-direction.md),
  [`current-roadmap.md`](docs/ai-context/current-roadmap.md).
- **Launch definition** —
  [`launch-definition.md`](docs/ai-context/launch-definition.md): the feature
  set, the cuts, the readiness criteria and the four stages (Seed → Soft →
  Full US → Full Global); the per-item decisions are
  [`launch-feature-inventory.md`](docs/ai-context/launch-feature-inventory.md);
  the phased programme is #628.
- **Architecture** — [`architecture-map.md`](docs/ai-context/architecture-map.md).
- **Glossary** — [`glossary.md`](docs/ai-context/glossary.md).
- **Settled decisions and why** — [`decisions.md`](docs/ai-context/decisions.md).
- **Subsystems** — the visual pipeline, moderation, taxonomy and enrichment,
  legal-safety moderation, token rendering and grammar, security model,
  accounts and auth, the meme and video studio, the public site, membership
  entitlements: all under `docs/ai-context/`, routed by kind of work from
  [`AGENTS.md`](AGENTS.md) *Project context*.
- **The Manual** — [`docs/manual/`](docs/manual/README.md), the human-facing
  narrative of how the system works and why; a companion to `docs/ai-context/`,
  not a replacement for it.
- **Engineering practice** — [`docs/engineering/`](docs/engineering/) and
  [`docs/tests/TESTING.md`](docs/tests/TESTING.md); subsystem gotchas in
  `.agents/memory/`.

## Product-specific skills

- `overhype-design` — frontend work: components, pages, fact cards, meme
  layouts; brand tokens.
- `overhype-implementation` — building an approved Overhype.me plan.
- `overhype-plan-review` — the product lens handed to the shared
  `plan-review-loop`; it reviews nothing itself.
- `overhype-migration-review` — schema, Drizzle, migration and backfill work.
- `overhype-token-rendering` — the grammar, the tokenizer, personalization
  tokens, pronouns, `render-fact`.
- `overhype-visual-pipeline` — the planner, the compiler, render policy,
  candidate concepts, moderation renders.
- `domain-modeling` — the domain model and the glossary.

## What the shared rules ask this repo

Answered in [`docs/ai-context/overlay-declarations.md`](docs/ai-context/overlay-declarations.md)
— the sensitive subsystems, the modules that generate API-validation schemas,
the async-status reference implementation, and the shared modules a reviewer
should know. One document, routed from here and from `AGENTS.md`, because the
rules that dereference it live in both cores.

## Pre-launch: no disclosure gating

Until the product has launched, has real revenue and is at risk of anyone
caring, the disclosure check and the private path built on it are **not
applied here to security details**. Those go to the public path as normal,
and no session spends tokens on leak prevention. Actual secrets and private
customer data are still never public. Then the check comes back on (David,
2026-10-12; [`decisions.md`](docs/ai-context/decisions.md)). `AGENTS.md`
carries the same rule for every other agent. Separately, for competitive
reasons, the code is proprietary (`LICENSE`), and the repository goes private
once there is real revenue, not before Seed (David, 2026-12-22, Q4: 1; readiness
row 13 of [`launch-definition.md`](docs/ai-context/launch-definition.md)).

Likewise until the seed, a legal page change ships as an editorial version
that no account re-accepts, and nobody asks David whether accounts should
re-accept (David, 2026-11-28; `decisions.md`).

## Questions about tests are ours

No question about a test goes to David: what it checks, how, where, whether it is
repaired, added or removed, or what to do when a reviewer refuses it. The agent
decides, asks Astra when a second opinion would help, and reports the outcome.
This includes a third refusal over one requirement, which the planning contract
(section 9) would send to him. What the product should do, and what a plan item
promises, are still his (David, 2026-12-24;
[`decisions.md`](docs/ai-context/decisions.md)).

## Every `/maintenance` runs the doc-currency pass

Every `/maintenance` invocation runs
[`doc-currency.md`](docs/engineering/doc-currency.md): it works the agent-doc
worklist, audits three documents cold in rotation, and turns each finding into
a correction plus a declaration, or a `doc-drift` issue. This applies whether
step 6a's Type 2 harvest runs, is deferred (it is, until Seed) or has nothing to
harvest. Its changes go in the maintenance docs PR, and it never clears or
advances that harvest's window. Its block goes in the maintenance report (#1933).

## Environment

- **The Repl tracks `main`**; how its git pane, checkpoints and direct push
  behave — and that its dev app can be stopped, so it is checked before
  David is handed anything to click — is
  [`replit-environment.md`](docs/ai-context/replit-environment.md), which
  also records the Repl's id. Codex's
  sandbox is [`codex-environment.md`](docs/ai-context/codex-environment.md).
- **The dev site's address, and how every page address is built from it**,
  load at session start from [`dev-site.md`](docs/ai-context/dev-site.md),
  its one home:

@docs/ai-context/dev-site.md

- **`.claude/settings.json`** points `DATABASE_URL` at the local test database
  and runs `scripts/setup-test-db.sh` at session start; its `permissions.deny`
  refuses `drizzle-kit push` in every spelling, any `.env*` read, and an Edit
  or Write of the turn-end check or of the settings file itself. Test
  isolation and the production guard: [`TESTING.md`](docs/tests/TESTING.md).
  In a cloud session its second `Stop` hook is the turn-end check trial:
  [`turn-end-check.md`](docs/ai-context/turn-end-check.md).
- **CI** requires `Build`, `Test`, `Frontend Test` and `E2E Smoke` on every PR
  to `main` (the last two since 2026-10-21), and the `main` ruleset also
  requires the `Review gate` status (since 2026-11-11; `claude-core.md`,
  *Shared judgement on a review round*). `E2E Smoke` is one job standing
  for eighteen parallel browser-suite shards (#730; `enforced-csp` since Phase 15, increment 3f; the described screens as two since 2026-12-13; `facts-phone` alone since CI Phase 2a, #1971; `acceptance`, the locked acceptance tests the review gate reads, since the Shell, KITT #370, and the drawing show's, spending and purchase tests as seven more since 2026-12-23, #2176 and #1971, the purchase celebration's as two, #2186, and the main buttons' as one, #2286). The advisory `Rendering` checks are their own workflow and run once a night on `main`. A push to `main` reuses the merged PR's results, rather than running the heavy suites again, only when that PR's full green run tested exactly the tree now on `main` (`TESTING.md`). A failed required job on `main` opens the `main is red` issue (the `Main health` job; `TESTING.md`), which is read before any merge. The workflow runs
  on `pull_request: [opened, synchronize, reopened]` with
  `cancel-in-progress`; editing a PR's title or body restarts none of it (since
  Issue #1971): an edit re-runs only the `PR body (UAT format)` check, whose
  red holds a merge at close-out, and a retarget starts no run.
- **`.mcp.json`** declares Firecrawl; the key policy is the core's.
- **fal.ai is a claude.ai connector** (`mcp__Fal_ai__*`, OAuth, so not in
  `.mcp.json`): on any AI image or video work, its catalogue, schemas and
  pricing are free to read, and a generation is a paid AI run under the
  fleet budget. Details and gotchas:
  [`fal-mcp-connector.md`](.agents/memory/fal-mcp-connector.md).
- **Sentry's organization slug is `overhypeme`** (David, 2026-12-08, Q1 of
  that day's `/maintenance` pass). The `maintenance` skill's issue read uses
  it with the session's `SENTRY_AUTH_TOKEN`; the token cannot list
  organizations, so the slug is never discovered, only read here. Filter on
  `environment=production` for what members hit: dev noise is most of a week's
  list.
