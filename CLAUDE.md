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
customer data are still never public. Then David makes the repo private or
adds a private security repo, and the check comes back on (David, 2026-10-12;
[`decisions.md`](docs/ai-context/decisions.md)). `AGENTS.md` carries the
same rule for every other agent.

Likewise until the seed, a legal page change ships as an editorial version
that no account re-accepts, and nobody asks David whether accounts should
re-accept (David, 2026-11-28; `decisions.md`).

## Environment

- **The Repl tracks `main`**; how its git pane, checkpoints and direct push
  behave — and that its dev app can be stopped, so it is checked before
  David is handed anything to click — is
  [`replit-environment.md`](docs/ai-context/replit-environment.md), which
  also records the Repl's id. Codex's
  sandbox is [`codex-environment.md`](docs/ai-context/codex-environment.md).
- **The dev site is https://1f4dceef-1d85-4176-b8e7-de6afe117cc4-00-2g4ys2kfyzqjj.spock.replit.dev**
  (David, 2026-12-04; `replit-environment.md`, *The dev site's address*).
  Every place in the dev app that I name for David is this address with the
  page's path appended. The paths are the routes in
  `artifacts/overhype-me/src/App.tsx`, read there, with a real id or slug
  filled in from the data: `/`, `/hot`, `/goat`, `/fresh`, `/discover`
  (a filtered Facts list adds `?tags=a,b&q=words`), `/search?q=words`
  (`&type=facts` for one type), `/facts/<id>`, `/m/<meme slug>`,
  `/o/<Overhype slug>`, `/@<handle>`, `/library`, `/profile`, `/activity`,
  `/pricing`, `/submit`, `/help`. An address built this way is known, so it
  carries no "unconfirmed" marker. The site answers from the cloud
  container (`curl` returned 200 for `/search` and `/api/search` on
  2026-12-06), so the page and the record it shows are checked there before
  the link goes to David. Another host is never composed from the
  Repl's id or remembered from elsewhere, and if David reports the address
  has changed, it is replaced here and in `replit-environment.md` in the same
  pull request (David, 2026-12-06: "Do whatever it takes to know the proper
  URLs to give me at all times").
- **`.claude/settings.json`** points `DATABASE_URL` at the local test database
  and runs `scripts/setup-test-db.sh` at session start; its `permissions.deny`
  refuses `drizzle-kit push` in every spelling and any `.env*` read. Test
  isolation and the production guard: [`TESTING.md`](docs/tests/TESTING.md).
- **CI** requires `Build`, `Test`, `Frontend Test` and `E2E Smoke` on every PR
  to `main` (the last two since 2026-10-21), and the `main` ruleset also
  requires the `Review gate` status (since 2026-11-11; `claude-core.md`,
  *Shared judgement on a review round*). `E2E Smoke` is one job standing
  for five parallel browser-suite shards (#730; the fifth, `enforced-csp`, since Phase 15, increment 3f). The workflow runs
  on `pull_request: [opened, synchronize, reopened, edited]` with
  `cancel-in-progress`, so editing a PR body while a run is in flight cancels
  it and starts a replacement — a restart, nothing worse.
- **`.mcp.json`** declares Firecrawl; the key policy is the core's.
- **fal.ai is a claude.ai connector** (`mcp__Fal_ai__*`, OAuth, so not in
  `.mcp.json`): on any AI image or video work, its catalogue, schemas and
  pricing are free to read, and a generation is a paid AI run under the
  fleet budget. Details and gotchas:
  [`fal-mcp-connector.md`](.agents/memory/fal-mcp-connector.md).
