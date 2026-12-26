# Overhype.me Agent Instructions

> Routing file for AI agents. The cross-agent working contract — how to
> behave, plan, review and ship — is in
> [`.agents/core/agents-core.md`](.agents/core/agents-core.md) and applies in
> full. **Read it first.** This file covers what is specific to Overhype.me:
> where its truth lives and how to build and test it. Claude Code's
> `CLAUDE.md` imports its own core the same way and holds only what is
> Claude-specific.

## Project context

Before architecture, data-model, moderation, visual-pipeline, taxonomy,
AI-generation, or product-direction work, read the relevant files in
`docs/ai-context/`.

Start with:

- [`docs/ai-context/product-strategy.md`](docs/ai-context/product-strategy.md) — the approved strategy (2026-11-11): who it is for, what is free and paid, the engines, the gags; wins over the older documents where they disagree
- [`docs/ai-context/product-brief.md`](docs/ai-context/product-brief.md)
- [`docs/ai-context/architecture-map.md`](docs/ai-context/architecture-map.md)
- [`docs/ai-context/current-roadmap.md`](docs/ai-context/current-roadmap.md)
- [`docs/ai-context/launch-definition.md`](docs/ai-context/launch-definition.md) — what "launch" means, the readiness criteria and the four stages; the per-item decisions behind it are [`launch-feature-inventory.md`](docs/ai-context/launch-feature-inventory.md); every route and admin screen with what puts it in scope is [`launch-route-scope.md`](docs/ai-context/launch-route-scope.md), updated in the same pull request as any route added or removed
- [`docs/ai-context/glossary.md`](docs/ai-context/glossary.md) — term lookup
- [`docs/ai-context/decisions.md`](docs/ai-context/decisions.md) — why settled decisions are settled
- [`docs/manual/`](docs/manual/README.md) — the human-facing narrative manual
  (how the system works and *why*); a companion to `docs/ai-context/`, **not** a
  replacement for it
- [`docs/handoff/`](docs/handoff/README.md) — ephemeral cross-tool coordination
  (Replit ↔ Codex ↔ Claude Code); every file there is in-flight, never a
  record — delete once addressed, per its own contract

For **visual pipeline** work, also read:

- [`docs/ai-context/visual-pipeline.md`](docs/ai-context/visual-pipeline.md)
- [`docs/ai-context/moderation-workflow.md`](docs/ai-context/moderation-workflow.md)
- [`docs/ai-context/known-failure-patterns.md`](docs/ai-context/known-failure-patterns.md)

For **taxonomy, enrichment, or moderation review** work, also read:

- [`docs/ai-context/taxonomy-and-enrichment.md`](docs/ai-context/taxonomy-and-enrichment.md)
- [`docs/ai-context/moderation-workflow.md`](docs/ai-context/moderation-workflow.md)

For **CSAM/abuse scanning, quarantine, evidence retention, or NCMEC
reporting** work — a system entirely separate from content-quality review
— also read:

- [`docs/ai-context/legal-safety-moderation.md`](docs/ai-context/legal-safety-moderation.md)
  — the scanning layers, quarantine, evidence retention, and what is
  live vs. deliberately unwired. **Note its header:** detection specifics
  are deliberately omitted from that doc because this repo is public, and
  must not be added to it.

For **grammar, token rendering, or tokenizer** work, also read:

- [`docs/ai-context/token-rendering-and-grammar.md`](docs/ai-context/token-rendering-and-grammar.md)

For **adding or changing an export under `lib/api-zod/src/`** (a new schema
module, a new named export), also read:

- [`docs/ai-context/known-failure-patterns.md`](docs/ai-context/known-failure-patterns.md)
  — codegen rewrites `lib/api-zod/src/index.ts` from a hardcoded list in
  `lib/api-spec/patch-generated.mjs` on every run; a hand-edit to `index.ts`
  alone is silently reverted the next time codegen runs (CI's `pretest`
  included), surfacing as a broad, unrelated-looking wave of test failures.

For **auth, authorization, object/media serving, Stripe/membership grants,
HTTP headers, or secrets** work, also read:

- [`docs/ai-context/security-model.md`](docs/ai-context/security-model.md) —
  the security posture (auth, object/meme authz, membership grant trust,
  headers, secrets, the dev-admin-login gate)
- [`docs/ai-context/accounts-and-auth.md`](docs/ai-context/accounts-and-auth.md) —
  the operational shape of sign-in, account creation, and the account
  lifecycle (routes, flows, session mechanics, role derivation), and a
  member's picture

For **the Overhype studio, its image sources, or media storage**
work, also read:

- [`docs/ai-context/overhype-studio.md`](docs/ai-context/overhype-studio.md) —
  the fact page's builder wizard and the Overhype page's remix builder (the
  legacy studio is deleted: [`decisions.md`](docs/ai-context/decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes)),
  the shared recipe/`imageSource` model, tier gates, and where media lives
  (the old video and AI image memes are deleted: [`docs/retired/README.md`](docs/retired/README.md))

For **home, search, hashtags, the leaderboard, profiles/library, OG cards,
or sharing** work (merch is deleted: [`docs/retired/README.md`](docs/retired/README.md)), also read:

- [`docs/ai-context/public-site-and-sharing.md`](docs/ai-context/public-site-and-sharing.md) —
  the public-facing surfaces, what's actually live vs. dead/unreachable
  code, and the sharing/tracking mechanics

For **email** work — anything that sends email, list choices and unsubscribe,
Fact of the Day, the welcome, bounces and complaints, or the email counts — also read:

- [`docs/ai-context/email.md`](docs/ai-context/email.md) — every email's class
  and the delivery gate, choices and their history, the unsubscribe and invite
  tokens, suppressions and Resend's report hook, attribution, and the counts

For **billing, Stripe webhooks, or membership** work specifically, also read:

- [`docs/ai-context/membership-entitlements.md`](docs/ai-context/membership-entitlements.md) —
  the entitlement model: derivation, the trust boundary, per-source leases,
  grace episodes, the daily check against Stripe

Engineering practice: [`docs/engineering/`](docs/engineering/) —
[testing](docs/tests/TESTING.md),
[migrations-and-backfills](docs/engineering/migrations-and-backfills.md)
(and its worked example,
[ncmec-audit-ledger-hardening](docs/engineering/ncmec-audit-ledger-hardening.md),
for a migration that cannot enforce its own privilege boundary),
[deploy-and-rollback](docs/engineering/deploy-and-rollback.md) (the order of
a release, what to check after a publish, the ways back, when read-only mode
is the right tool, and why the API server restarts),
[code-review](docs/engineering/code-review.md),
[test-run-contract](docs/tests/test-run-contract.md) (what a PR's
*Post-merge verification* section must contain — Replit executes it
post-merge against the live DB, driven through the Replit connector),
[deferred-work](docs/engineering/deferred-work.md) (the backlog of parked
maintenance/security/tech-debt items — engineering deferrals only; product
deferrals stay in the roadmap). Subsystem gotchas: `.agents/memory/`.

Agent sandboxes:
[`docs/ai-context/codex-environment.md`](docs/ai-context/codex-environment.md) —
what Codex's container can and cannot do (it boots without a database by
default, so the api-server integration suite is unavailable there unless
`CODEX_SETUP_DB=1`);
[`docs/ai-context/dev-site.md`](docs/ai-context/dev-site.md) — the dev site's
address, the one home for it, and how every page address given to David is
built and checked;
[`docs/ai-context/replit-environment.md`](docs/ai-context/replit-environment.md) —
how Replit's live-environment access, auto-commit checkpoints, and direct-to-`main`
push actually work, and why that push path is unguarded on purpose.

## Pre-launch: security details are not gated

Until the product has launched, has real revenue and is at risk of anyone
caring, the canonical disclosure check (`workstream-tracking.md`) is **not
applied here to security details**: vulnerability details, auth-bypass
specifics, fraud paths, and what a subsystem's own documents keep out of
public prose. Those go to the public path as normal, and no agent spends
effort keeping them private. Actual secrets and private customer data are
still never public (David, 2026-10-12;
[`decisions.md`](docs/ai-context/decisions.md)).

Likewise until the seed, a legal page change ships as an editorial version
that no account re-accepts, and no agent asks David whether accounts should
re-accept (David, 2026-11-28; `decisions.md`).

## What the shared rules ask this repo

Answered in [`docs/ai-context/overlay-declarations.md`](docs/ai-context/overlay-declarations.md)
— the sensitive subsystems, the modules that generate API-validation schemas,
the async-status reference implementation, and the shared modules a reviewer
should know. `agents-core.md` dereferences these, so an agent entering here has
to be able to reach them; `CLAUDE.md` routes to the same one document.

## Setup, verification, and the CI gate

Full commands, DB isolation, and the production guard are in the canonical
[`docs/tests/TESTING.md`](docs/tests/TESTING.md). The essentials:

- Build generated artifacts + libs before package checks:
  `pnpm --filter @workspace/api-spec run codegen` → `pnpm run typecheck:libs` →
  `pnpm typecheck`.
- API DB-backed tests: `pnpm --filter @workspace/db run migrate` (how it builds
  a database: [`migrations-and-backfills.md`](docs/engineering/migrations-and-backfills.md#how-a-database-receives-a-change)) →
  `pnpm --filter @workspace/api-server test`. Single file: `bash artifacts/api-server/scripts/run-test.sh
  src/__tests__/<file>.test.ts`.
- **Never** run api-server tests with raw `node --test` (can't load the `tsx/esm`
  setup — an invalid command, not a failing test).
- **CI runs the bare minimum before a merge**: `Build`, `Test` when `lib/db/` changes, and the `Review gate` status.
  Every suite runs on `main` nightly and before a release, which needs them all green
  ([`TESTING.md`](docs/tests/TESTING.md), *CI gate*). Run the tests of what you changed before opening a PR.
  If a sandbox can't run a DB-backed test,
  report it as an environment/command failure **deferred to the complete run**, not a product
  failure. Separate valid repo-command failures from invalid-command/environment
  failures in every summary.
