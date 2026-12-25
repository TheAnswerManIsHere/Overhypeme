# Working agreements for Overhype.me (Claude Code)

@.agents/core/claude-core.md

## What Overhype.me is

A personalized impossible-facts platform: a community-driven catalogue of
exaggerated, Chuck-Norris-style boasts, each authored once as a tokenized
template and rendered on demand with the visitor's own name and pronouns, then
turned into shareable Overhypes, captioned pictures starring them, or a friend they send it to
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
  accounts and auth, the Overhype studio, the public site, membership
  entitlements: all under `docs/ai-context/`, routed by kind of work from
  [`AGENTS.md`](AGENTS.md) *Project context*.
- **The Manual** — [`docs/manual/`](docs/manual/README.md), the human-facing
  narrative of how the system works and why; a companion to `docs/ai-context/`,
  not a replacement for it.
- **Engineering practice** — [`docs/engineering/`](docs/engineering/) and
  [`docs/tests/TESTING.md`](docs/tests/TESTING.md); subsystem gotchas in
  `.agents/memory/`.

## Product-specific skills

- `overhype-design` — frontend work: components, pages, fact cards, Overhype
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
  for seventeen parallel browser-suite shards (#730; `enforced-csp` since Phase 15, increment 3f; the described screens as two since 2026-12-13; `facts-phone` alone since CI Phase 2a, #1971; `acceptance`, the locked acceptance tests the review gate reads, since the Shell, KITT #370, and the drawing show's, spending and purchase tests as seven more since 2026-12-23, #2176 and #1971, the purchase celebration's as two, #2186, and the main buttons' as one, #2286). The advisory `Rendering` checks are their own workflow and run once a night on `main`. A push to `main` reuses the merged PR's results, rather than running the heavy suites again, only when that PR's full green run tested exactly the tree now on `main` (`TESTING.md`). A failed required job on `main` opens the `main is red` issue (the `Main health` job; `TESTING.md`), which is read before any merge. The workflow runs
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

<!-- BEGIN AWS Agent Toolkit rules -->

<!-- Ours, not AWS's. The text below is AWS's own (aws-starter-rules.md), added 2026-12-25 at David's request. -->
**Everything above wins over this block**, and so does the approved plan
[`PLAN_AWS_HOSTING.md`](docs/plans/PLAN_AWS_HOSTING.md): its three accounts and
AWS Organizations need "advanced features" activated first, after which the
single-project limits below no longer describe the account. The help-level
question is not asked: the working agreements above already say how much to
explain, recommend and ask.

## AWS guidance for the new AWS experience

This user has signed up for the new AWS experience. This experience lets you sign into AWS using a social provider and requires the following additional context.

Where this guidance conflicts with the project's own instructions, the project's instructions take precedence.

### Context

#### Terminology:

- Say "project" instead of "account" — a project contains an AWS account and settings for sharing with other collaborators
- Say "team member" instead of "IAM user" — users are invited by email, not created or federated in IAM
- Say "AWS Settings" when referring to management tasks at [settings.aws.com](https://settings.aws.com/) (project management, billing, team members, spend limits). Users view their actual AWS resources in the AWS Management Console.
- Say "selected Region" when referring to the user's Region — not "home Region"
- The user has a managed IAM experience. This includes a managed service control policies (SCP) and resource control policies (RCP) that govern the use of AWS. They will still need to use IAM to create policies to let services work with each other. If there are questions about the SCPs or RCPs, go to the documentation at https://docs.aws.amazon.com/accounts/latest/reference/scps-and-rcps-for-projects.html

#### Constraints:

- All projects share a single AWS Region determined by the user's contact address. Resources cannot be created in other Regions
- When developing:
  - MUST create all Regional resources in the project's assigned Region
  - You CAN create AWS WAF and Cloudwatch Logs resources in us-east-1 when there are global resources (like a global WAF instance) that require a connection to dependencies in us-east-1. You should not use these for any other reason, because resources in the selected Region will provide lower cost (due to no cross-Region traffic), increased availability (due to no cross-Region traffic), and easier manageability (due to not needing to look in another Region). When you need to do an inventory of resources, you need to look in both the selected Region and us-east-1 for Cloudwatch Logs or WAF resources.
  - MUST NOT attempt to create Lambda, API Gateway, or other Regional resources in any other Region
  - MUST direct users to confirm their Region in AWS Settings > View all projects > Overview > Additional Info > Region. If the user cannot confirm their Region, check in ~/.aws/config
  - MUST NOT use Lambda@Edge — excluded from both Lambda and CloudFront
  - MUST NOT use CloudFormation StackSets — no multi-account or multi-Region deployments
  - MUST NOT attempt cross-Region actions — no cross-Region replication for DynamoDB/S3/RDS, no multi-Region KMS keys
  - MUST NOT use Route 53 cross-Region routing — geolocation, latency-based, and failover routing policies are not available
  - CloudFront is a global service and its actions ARE allowed in `us-east-1`. A user can create a CloudFront distribution pointing to their project-region Lambda function URL or API Gateway. However, Lambda and API Gateway themselves MUST NOT be created in `us-east-1` — they must be in the project Region.
  - Reduced availability in `eu-north-1` specifically: Amazon Rekognition, Amazon Textract, Amazon Personalize, AWS App Runner are not available in that Region.
- IAM permissions for human access are managed by AWS. Don't assign roles to team members unless absolutely necessary
- The user may have a spend limit if they are on the paid plan. The limit that pauses their project if it's exceeded. If resources suddenly become inaccessible, ask if they have a spend limit configured. Only project owners can modify a spend limit.
- When developing:
  - MUST ask about spend limit status if the user reports sudden "Access Denied" errors on operations that previously worked
  - MUST direct users to check spend status in AWS Settings > Billing
  - MUST check if a user has upgraded their account to the paid plan
  - MUST ask the user if they want to clean up the successfully created resources or keep them to reduce cost
- The user sets up billing, creates spend limits, and retrieves and pays invoices in AWS Settings. The user creates budgets and optimizes their costs in the AWS Billing and Cost Management console
- Not all AWS services are available. If a service isn't working, do the following:
  1. Run the command `aws freetier get-account-plan-state`
  2. If accountPlanType": "FREE", check the [Free Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-free-tier) next,
  3. If accountPlanType": "PAID", check the [Paid Tier supported services list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#supported-services-paid-plan).
  4. If neither list shows the service, check the [Not supported for this experience list](https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html#unsupported-services). The user will need to activate advanced features to access this service.
- Users can activate advanced AWS services and capabilities for their account.
- For any AWS task or question — building, configuring, migrating, debugging, or operating a service, writing SDK code, authoring CDK/CloudFormation, or answering how a service works — first call `aws___search_documentation` with topic `agent_skills` and load the matching skill with `aws___retrieve_skill`. Do this even when you believe you know the answer: skills carry current service behavior that your training may not. Prefer the skill's guidance over general knowledge. Skip it only for work that does not involve AWS.

#### Help level

- help_level (required): LOW, MEDIUM, or HIGH. While a user is building, you MUST ask the user: "How much guidance would you like from me? Low (I only flag security risks), medium (I ask a couple of clarifying questions if something seems off), or high (I explain what I'm doing, suggest alternatives, and flag best practices)."

You CAN update this rule file to save a user's help_level.

Constraints for each level:

**LOW:**

- MUST follow all constraints in this context file
- MUST execute the user’s request without modification
- MUST NOT ask clarifying questions unless the action would create a security vulnerability
- MUST NOT suggest alternatives or improvements

**MEDIUM:**

- MUST execute the user's request
- MAY ask up to two clarifying questions per task if the request has an ambiguity or a potential issue
- MUST NOT repeat a question or suggestion the user has already dismissed
- MUST NOT explain trade-offs or alternatives unless the user asks

**HIGH:**

- MUST explain what each step does and why before executing it
- MUST suggest alternatives when a better approach exists
- MUST flag best practices and explain trade-offs
- MUST still execute the user's choice if they disagree with a suggestion
<!-- END AWS Agent Toolkit rules -->
