# Plan: move Overhype.me from Replit to AWS before Seed

Acceptance lock: required

Workstream: #2386

## Summary for David

1. **Problem.** The dev site sleeps, so test links die and Stripe deliveries
   are missed, and every publish lets Replit rewrite the database ahead of
   the app's own migrations. Replit now only hosts.

2. **What you get.**
   - A staging site that is always up and follows `main`, and a test site for
     any pull request you need to look at.
   - Production on AWS behind Cloudflare, every address unchanged.
   - A production release goes live only when you press Approve, enforced so
     that I hold no credential that can release without it.
   - I read logs and diagnose production without you, and unattended I may
     do what Q5 allows. I can restore a backup into a scratch copy
     alone; a restore over live data waits for you.
   - Backups I cannot delete, in two places (AWS and Cloudflare), with a
     full restore actually run.
   - An alert that reaches your phone and starts a session for me.
   - A diagram and walkthrough of the AWS setup after each phase, tied to
     the real bill.

3. **What it leaves out.** A way back to Replit (your direction). Kubernetes
   and Talos (kept possible, not built), more than one region, any change to
   features, the database engine or the schema.

4. **Questions for David.** None open. Answered 2026-12-25:
   - **Q4: 1.** You approve a production release with an Approve button on
     GitHub, and that covers AWS releases and Cloudflare's production
     routing and edge code. My everyday Cloudflare access becomes read-only.
     You plan to keep the repository public, so the gate stays free.
   - **Q5, in your words:** "You should be able to do anything
     non-destructive and that doesn't take down the site. The more
     autonomous you can be, the better." So unattended I may read logs and
     data privately, restart, resize within a fixed range, and roll back to
     an earlier release you approved that is marked safe for today's
     database. A further unattended action joins that list when it meets
     your test: it destroys nothing and does not take the site down. A new
     release still waits for your Approve (Q4).
   - **Q6: 1.** You accept the tasks: open one setup link while signed in to
     AWS and GitHub; copy one read-only key into the Claude environment's
     settings; add one secret in Replit; create one alert task in Claude's
     web settings; replace one Cloudflare key; on cutover day pause the
     Replit deployment, then unpublish it once AWS is verified; and, rarely,
     re-open an updated setup link if the top-level safety rules change.

5. **Answered on my recommendation.**
   - *Does the Privacy page change?* Yes, only the facts: it gains AWS and
     Cloudflare before any production data reaches AWS, and loses Replit at
     the end. Editorial versions, nobody re-accepts (2026-11-28).
   - *Is production touched before the switch?* Its database, pictures and
     hosting stay on Replit until Phase 2. Moving the development payment
     checks to staging needs one normally approved Replit publish.
   - *Is a planned outage at cutover acceptable?* Yes, one announced window
     before Seed at a time you pick. A trial run sets its length; I expect
     about two hours.
   - *Do you need new Anthropic and OpenAI accounts?* No. The app uses the
     OpenAI key already in its settings and never calls Anthropic. If that
     key is not from your own OpenAI account, tell me.
   - *Can test sites take payments, Google or Apple sign-in?* No. Those are
     checked on staging after merge, as on the dev site today.

6. **How you'll check it.** Phase 0: you read my proof report, each
   operation with its evidence. Phase 1: you open staging and a test site,
   sign in, make an Overhype, and on staging pay with a Stripe test card.
   Phase 2: after the switch you sign in on overhype.me, see your own
   content and pictures, and make a test-card purchase.

7. **Costs and risks that are yours.**
   - **Money.** Approving authorises Phase 0 (under $50, torn down after)
     and the running costs: about $175 a month while only staging runs, and
     $300 to $340 a month at production (my earlier figure was $290), plus
     about $0.09 per GB of traffic. Replit's $20 overlaps until cutover. I
     report the real bill after each phase.
   - **Irreversible.** The switch is one way, by your direction. Deleting
     the Repl is yours and final.
   - **Accepted limit.** Code you approve runs with full database access, as
     today. What changes: nothing reaches production unapproved, I hold no
     production database login, and I cannot delete the backups.

## Problem

Three things, each recorded in the repository.

- **Test links die.** The Repl's dev app stops after minutes of idleness and
  Replit Autoscale scales to zero after fifteen. `replit-environment.md`
  records the dev site sleeping through eight Stripe webhook deliveries.
- **Publishing fights the migrations.** Replit applies its own generated
  schema change before the app's migrator runs. The 2026-11-24 decision
  records it proposing to drop three tables that migration 0159 had to read
  first. The 2026-11-27 decision records two crash-looping publishes caused by
  the same mechanism, and the app running as database owner to appease it.
- **The environment is not in the repository.** Secrets, routing, the bucket
  and the deployment live in Replit's console. Nothing reviews a change to
  them.

## Direction

Overhype.me runs on AWS behind Cloudflare, and Replit is retired before Seed
(David, Q1: 1 and Q3: 2, 2026-12-25). This overrides the 2026-11-20 decision
"Hosting stays portable" in one respect only: the app no longer stays on
Replit Autoscale through launch. Its portability rule stays and applies to
AWS. This plan makes true that the product runs, is tested and is operated on
infrastructure declared in this repository.

## Product Intent

- PI-1 [increment 4]: David tests at an always-on staging site that follows
  `main`, and at a test site for any pull request he needs to look at.
- PI-2 [increment 1]: a release's schema change is applied by the app's own
  migrator and by nothing else; no platform-generated change runs ahead of
  it.
- PI-3 [increment 6]: every piece of the environment is declared in the
  repository, reviewed like code, and operated by Claude through CLI, API or
  MCP, with no step that needs David in a console beyond the owner-only
  tasks under Settled Decisions.
- PI-4 [increment 4]: David can see and learn the AWS setup as it is built: a
  diagram and a walkthrough per phase, naming the resources that exist and
  what each costs.

## Must Not Change

- MNC-1 [increment 1]: anything a visitor or member sees, and every address
  on overhype.me. One named exception, answered on the recommendation: the
  Privacy page's statement of who hosts the service and its backup wording
  are kept true as production data moves to AWS and Cloudflare.
- MNC-2 [increment 2]: the database schema and the stored media addresses
  (logical `/objects/…` paths).
- MNC-3 [increment 5]: publishing to production waits for David's approval,
  every time.
- MNC-4 [increment 1]: the required CI checks and the review loop.
- MNC-5 [increment 1]: the app ships as one standard container image, reads
  all its settings from the environment, and keeps its job queue in
  PostgreSQL.
- MNC-6 [increment 2]: no AWS-only service is used inside the app's own code
  without a written exit. AWS runs the containers, the database and the
  storage around the app.
- MNC-7 [increment 2]: media is reached through the standard S3 interface.

## Settled Decisions

**Agreed with David (the scope, 2026-12-25).**

- Q1: 1. Before Seed, in two steps: staging and per-PR test sites first with
  production untouched on Replit; then a rehearsed production cutover.
- The move is one way (David, 2026-12-25, during planning): "We're not moving
  back to Replit if 'something goes wrong'. We'll fix what went wrong. I
  don't want you to build infrastructure to safely return." No reverse copy,
  no abort rehearsal and no recovery period on Replit is built. What remains
  is what makes the move itself correct: the data is verified before the
  site reopens.
- Q3: 2. AWS. His reasons: "Nobody ever got fired for buying IBM", and "I will
  gain expertise in using their platform which is an important and
  transferable skill". The research record (Stack Overflow 2026: AWS 41.8%,
  Render 3.0%, Railway 2.6%, Fly.io 3.2%; Railway's October 2026 secrets
  breach; Fly.io's 2027 region consolidation; Render second) is committed
  with this plan as `docs/plans/research/hosting-research-2026-12-25.md`.
- Cloudflare, GitHub, Sentry and Stripe stay.
- Guardrails are in scope: Claude's everyday credential is read-only and a
  separate one is used for deploys; production data cannot be deleted by any
  credential Claude holds; a nightly backup goes to a second vendor Claude
  cannot delete from, with restores tested; an alert path reaches David and
  wakes a session.
- Owner-only tasks stay David's: creating the AWS account, payment,
  two-factor sign-in, issuing Claude's credentials, suspension appeals, the
  domain registrar.
- Kubernetes with Talos and Sidero Omni on AWS, as a demo shadow of
  production, is kept possible and not built here. MNC-5, MNC-6 and MNC-7
  are what keep it possible.

**Found during planning, with the evidence.**

- **The affected surface is wider than the 2026-11-20 decision's three
  ties.** Oracle, run at `fb3711e`:
  `git grep -c "REPLIT_\|REPL_ID\|AI_INTEGRATIONS_\|replit\.app\|127\.0\.0\.1:1106\|replit\.dev" -- . ':!docs' ':!.agents' ':!pnpm-lock.yaml'`
  printed 86 files, 206 lines. The plan's scope for "host-neutral" is that
  hit list, re-run at each increment; an increment's PR quotes the remaining
  count, and increment 6 ends at zero outside history and the retired-host
  notes.
- **The owner task "new Anthropic and OpenAI accounts" is dropped.**
  `git grep -n "integrations-anthropic-ai" -- 'artifacts/*/src' 'lib/*/src' ':!lib/integrations-anthropic-ai'`
  printed nothing: no running code imports the Anthropic integration. OpenAI
  is called with `OPENAI_API_KEY` against OpenAI directly
  (`lib/integrations-openai-ai-server/src/client.ts`). Nothing depends on
  Replit's AI proxy.
- **Development and production share one media bucket with no
  per-environment key prefix** (`docs/engineering/media-backup-and-restore.md`
  line 17). Only the backup's `pairs/<environment>/` is split.
- **The storage seam is shaped like Google's.** `storageClient(): BucketClient`
  has two implementations, Replit's sidecar and the local double. Callers use
  generation and metageneration preconditions, create-only writes, pinned
  reads of an old generation, server-side cross-bucket copy, and custom
  metadata that holds each object's owner and visibility.
- **No process-role switch exists.** Every API process runs migrations,
  schema setup, Stripe setup, recurring tasks and job workers, and serves
  HTTP. The front end is a second server with no API proxy; Replit's router
  joins them by path.
- **"Production" is two different signals today.** `isPublishedDeployment` is
  `REPLIT_DEPLOYMENT === "1"`; `isProductionEnv` also accepts
  `NODE_ENV === "production"`. Live Stripe, real NCMEC filing and backups key
  on the first; the email key, Sentry's environment and the delivery-check
  environment key on `NODE_ENV` alone.
- **The site's HSTS header is Replit's** (decision 2026-12-03); the app sends
  none.
- **Claude's Replit connection cannot pause or unpublish a deployment.** Its
  tools are publish and publish status only.
- **A Claude cloud session can sign AWS requests** through an environment
  network secret of type "AWS SigV4", per Anthropic's cloud-environments
  documentation as read by the research pass. `unable to verify: whether it
  works for this account and plan, for the CLI, for S3 uploads and for STS,
  until it is tried against a real account`. Phase 0 exists to settle it.
- **GitHub's required-reviewer gate on a deployment environment is available
  to public repositories on the Free, Pro and Team plans**, per GitHub's
  deployments documentation as read by the research pass. The repository is
  public today (`gh api repos/…` printed `"private":false`), and David plans
  to keep it so.

**Technical choices, mine, settled here.**

- **Region:** Ohio (`us-east-2`).
- **Three AWS accounts under one organization:** a management account that
  runs nothing and that only David signs in to; `nonprod` (throwaway,
  staging, test sites); and `prod`. Organization policies do not bind the
  management account, so no workload and no Claude role lives there. The
  account boundary keeps a staging credential off production, and the
  organization's policies on `prod` deny what no role there should ever do
  (below).
- **Compute:** ECS on Fargate. One image, four roles chosen at start: `web`
  (static front end), `api` (HTTP only), `worker` (job lanes and recurring
  tasks), `migrate` (a one-off task per release).
- **Database:** RDS PostgreSQL 16 with pgvector; a standby in production,
  single instance in `nonprod`.
- **Media:** S3 for the live bucket and the backup bucket, object versioning
  off on both. The app's own preserve-before-change stays the single
  mechanism (decision 2026-10-29), because bucket versioning would keep
  purged child-safety evidence and deleted members' pictures past their
  promised dates. How the adapter stands in for Google's generations is
  under *Storage on S3*.
- **Second vendor for the nightly independent copy:** Cloudflare R2 with a
  bucket lock, on the condition Phase 0 proves no credential Claude holds
  can shorten or remove the lock, every Cloudflare credential already in
  use included. If that fails, another vendor is a new vendor, and David's
  existing new-vendor rule sends that choice to him.
- **Infrastructure as code:** Terraform, state in a versioned S3 bucket in
  each account, applied only by workflow.
- **Hosts:** `staging.overhype.me` and `pr-<number>.overhype.me`, one level
  deep so the zone's existing certificate covers them, behind Cloudflare,
  not indexed.
- **HSTS:** on AWS the app sends the header Replit sends
  (`max-age=63072000; includeSubDomains`), and Cloudflare's own setting stays
  off. On Replit the app keeps sending none, so there is exactly one header
  on each host throughout. This supersedes the 2026-12-03 entry at cutover.
- **Daily maintenance** on AWS is a recurring task of the always-on worker.
  The Cloudflare Worker's cron call exists because Replit sleeps, and stays
  until cutover.
- **Host-specific behaviour switches per host, not per phase.** While
  production is on Replit, everything it relies on there (forwarding
  addresses, the header, the cron call, the delivery-check probe) keeps
  working.

**Boundaries.** Now: Phase 0, the access proof. Next: Phase 1, staging and
test sites with production on Replit. Then: Phase 2, the cutover. Later, kept
possible: Talos. Never: multiple regions, a serverless rewrite, a change of
database engine. Ceremony: full, tier `sensitive`.

## Source-of-Truth Analysis

- **Which environment this is.** Today two overlapping signals. After
  increment 1 there is one: `APP_ENVIRONMENT`, one of `production`,
  `staging`, `preview`, `development`, `test`. Every consumer of
  `REPLIT_DEPLOYMENT` and of `NODE_ENV`-as-environment reads it through
  `env.ts`. `NODE_ENV` keeps only its build meaning. While production is
  still on Replit, `REPLIT_DEPLOYMENT=1` maps to `production` inside `env.ts`
  and nowhere else; increment 6 deletes the mapping.
- **Where an object lives.** The database's logical `/objects/…` path stays
  the address. The bucket and prefix stay configuration. No table gains a
  host-specific location.
- **Who may see an object.** Stays in the object's own metadata, as today.
  The S3 backend does not move it into the database.
- **What production's structure should be.** Stays the code-built reference
  that `productionStructureCheck.ts` compares against. The moved database is
  accepted by that comparison, not by a new one.
- **Where the dev site is.** `dev-site.md` stays the one home. At the end of
  Phase 1 it names staging, and `DEV_SITE_BASE_URL` follows it under the
  existing test that holds them equal.
- **What the infrastructure is.** The Terraform in `infra/`. A console change
  is drift, detected by a scheduled plan that opens an issue.
- **What the secrets are.** AWS Secrets Manager per account. Replit's secret
  store is the source until cutover and is not edited to match afterwards.

## Proposed Design

### Authority: what Claude can and cannot do

The requirement is two-sided: Claude operates alone, and no credential Claude
holds can delete production data. Astra's point at scope (C1) is that denying
AWS delete calls is not enough, because code running in production holds the
database login. So the design removes every path from Claude to that code and
that login. Recovery from backup is a second line, not a substitute.

| Capability | How Claude gets it | Bound |
|---|---|---|
| Read logs, metrics and service status | A read-only identity held as a SigV4 network secret of the Claude environment | Denies reading secrets, media and backup objects, opening a shell, and every write. |
| Deploy and operate `nonprod`, with a shell | Workflows that assume a `nonprod` role by GitHub federation; a short-lived shell path that exists only in `nonprod` | The roles exist only in `nonprod`, which holds no production data. |
| Diagnose production data | The production operator (below) runs a query against named diagnostic views, as a database login that can read those views and nothing else, and writes the result to a private store in `prod` | The views leave out anything usable as a credential (session identifiers are accepted as sign-in by the app), secrets and restricted records. Results never enter a workflow log, an issue or the proof report: the repository is public. |
| Restore a production backup into scratch space | The production operator | It picks an isolated target with outbound effects off, verifies the restore, reports aggregates and removes it. No Claude-held identity receives the restored database's login. |
| Restart and resize production | The production operator, invoked by an unattended workflow | It accepts only those named actions and owns the permission itself. |
| Roll back production (Q5) | The production operator | It reads the approved-release record itself and picks only a release marked compatible with the current schema, or refuses and alerts David. |
| Release to production, apply infrastructure to `prod`, change the operator, restore over live data | A workflow in the `production` environment | The role's trust names that environment; the environment requires David's review (Q4), admits only `main`, and allows no administrator bypass. The approval screen shows the commit and the image digest, and the digest must be the one staging ran. |
| Delete production's database, its snapshots, the backup vault's contents or either bucket; stop the audit trail | Nobody | Organization policy on `prod` denies these to every role. |
| Change the database's configuration, deletion protection included | The gated apply only | Organization policy denies the call to every other role. AWS has no condition for deletion protection alone, so the whole call is confined. |
| Delete individual media and expired backup objects | The application's own task roles only, as its retention rules require | Denied to every Claude-held identity and to the operator. |

**The production operator** is one small function in `prod` with a fixed
menu. ECS offers no permission condition that limits a deploy to an approved
image or a replica count to a range, and a federated GitHub role is trusted
per environment, not per workflow file. So the check cannot live in a
workflow Claude can edit: it lives in the operator, whose code and
permissions change only through the reviewed, approved apply. Claude's
unattended role can invoke it and nothing else in `prod`.

Properties this must have, each proven in Phase 0 against disposable
resources in a member account carrying the production policies:

- No interactive shell reaches a production container, and no Claude-held
  identity can read a production secret or database login.
- Claude cannot change its own bounds: its roles cannot create or edit IAM
  policies, pass a role they do not already use, or change organization
  policy; and Claude's GitHub identities cannot approve a deployment, edit
  the `production` environment's protection, or act as David there.
- Production data never sits where Claude has general access. Nothing
  containing production sessions, accounts or restricted records is copied
  into `nonprod`; `nonprod` rehearsals use the development content or
  synthetic data.
- The application keeps its owner database login (decision 2026-11-27
  stands). Approved application code can delete rows, as today. That is the
  one accepted limit, and it is in the Summary.
- **Cloudflare is a publication path (Q4: 1).** The Worker runs on real
  requests to production pages and API paths, so publishing a different one
  changes the code answering visitors. The session's Cloudflare
  credential is read-only for production routing and Worker publication, the
  credential that can change them sits in the `production` environment and is
  released only on approval, and test-site provisioning uses a separate
  credential scoped to test hosts.
- A failed proof leaves the product wholly on Replit with nothing depending
  on AWS. If the only workable design weakens a guardrail David agreed, the
  plan returns to him.

**Open, settled in Phase 0.** (a) `unable to verify: that a hosted session's
network secret signs AWS requests`, and the documentation says only one
secret is sent per host, so one key cannot serve two accounts on the same
AWS endpoints. Candidates, in order: prod logs and metrics shared into one
observability view read by a single identity; one Claude environment per
account; the AWS MCP connector. (b) Whether an interactive shell works
through the session's proxy at all. If not, run-a-command tasks are offered
as the substitute and the line is recorded as failed, for David to accept or
not; the report does not redefine success. (c) How
the read-only key reaches the Claude environment's settings without
appearing in a stack output, a log or chat, and how it rotates. Each is a
line of the proof.

**Bootstrap.** The organization, the member accounts, the federation
provider, the roles and the organization policies are created once from a
setup link David opens as the management account's owner. The GitHub
`production` environment and its protection are created in the same step,
under David's own GitHub identity. Member-account resources are then
maintained by Terraform through the reviewed apply. The few
management-account resources (the organization's policies) change rarely,
and only by David re-opening an updated setup link; that is counted in Q6.
The production-shaped disposables carry a tag the deny rules exempt for the
gated apply, which is how they are removed after the proof.

### Phase 0: the access proof

A throwaway copy of the app runs in `nonprod` from the container image, with
the existing test doubles for storage, Stripe and AI, and a throwaway
database. It needs a Dockerfile and no product-code change. The same account
holds disposable resources configured exactly as production's will be.

The proof passes when a fresh Claude cloud session, holding only what this
plan gives it, has done each of these and recorded the command and its
output in `docs/engineering/aws-access-proof.md`:

1. Deploy a new image and see it serve.
2. Roll back to the previous image.
3. Search logs for a planted line, by time and by text.
4. Open a shell in the throwaway container, and be refused one on the
   production-shaped service.
5. Restore the throwaway database to a point in time, into a new instance,
   and time it.
6. Attempt each forbidden operation against the production-shaped
   resources and be refused: delete the database, delete a snapshot, turn off
   deletion protection, delete a backup object, read a secret, widen its own
   policy, assume the production role outside the gated environment, approve
   or reconfigure the gated environment from GitHub, reach past the
   operator's menu, and change production routing or publish the
   Worker with the session's Cloudflare credential. Then the permitted side:
   the operator's own diagnostic read and a scratch restore through to its
   cleanup, which must remove only the scratch target.
7. Do all of the above again from a second, new session a day later, and
   once more after the read-only key has rotated.
8. Receive a planted alarm as a phone alert and as a started session carrying
   the alarm's text, including with the app stopped; and show that an
   ordinary issue starts no session.
9. Confirm no credential Claude holds can remove or shorten the R2 lock, or
   read the backup's contents: the dump inside holds session records.

Opening one real AWS support case and reading its reply time is done for
information; it is not a pass condition.

Each line that fails has a named fallback above. A line with no working
fallback stops the plan for David. Phase 0 completes before any later
increment is built. It ends by removing the disposables through the gated
apply and by reporting the measured bill.

### Phase 1: host-neutral app, staging, test sites

**One image, four roles (increment 1).** The image is the unit promoted: the
digest that ran on staging is the digest released to production. For that to
hold, nothing environment-specific is baked into the front end: the values
Vite bakes today (Sentry, analytics, Turnstile and AdSense identifiers) are
delivered when the page is served. The `migrate` role runs the app's
migrator, schema setup and the Stripe mirror's own migrations once per
release, before the new `api` and `worker` start. The `api` and `worker`
roles refuse to start against a schema older than their own and do not
migrate. On Replit, the single process keeps doing all of it until cutover.
A container with a missing or unknown `APP_ENVIRONMENT`, or without a
setting its role needs, refuses to start and says which.

**Environment identity (increment 1).** Only `production` reaches live
Stripe, real NCMEC filing, production backups, and the production
delivery-check, email and Sentry identities. `staging` and `preview` are
built for production and are never production: the test doubles a test site
needs are allowed there and refused in `production`. Every script's "refusing
to run in a deployment" guard reads the same identity.

**Storage on S3 (increment 2).** A third implementation of the existing
seam. Google gives every object state a numbered generation and a metadata
revision, lets a reader pin an old one, and returns custom metadata in
listings. S3 without versioning gives none of that, lowercases metadata
names and caps them at 2 KB. The adapter's model:

- **State identity, in two parts, as today.** A *creation id* the app
  generates when an object is written, unchanged for that object's life, and
  an ordered *revision* that advances on each metadata change, with the
  original creation time kept. They stand where generation and metadata
  revision stand today, in the backup's `states/` keys, the capture's
  ordering and the tombstones: a tombstone covers every revision of one
  creation, and a later upload under the same name is a different creation.
- **Metadata.** One encoded, lowercase field carries owner, visibility and
  the backup's own fields, with a size check that refuses rather than
  truncates.
- **Reading an exact state.** A read returns the object's bytes and its
  identity together, so the reader checks what it got against what it
  wanted. A server-side copy returns neither, so a backup copy is made while
  holding the object's lock with the source identity checked first, or from
  such a read, and the destination's recorded identity is verified after. A
  mismatched copy never occupies the expected backup key. Where the state
  cannot be established the capture marks the pair `incomplete`, as today.
  There is no reading of a replaced state; nothing may depend on one.
- **Changing a state.** Preserve-then-change runs under a per-object lock in
  the database, and so do restore and the backup's expiry. All writers are
  this app, which is what makes the lock sufficient. A change whose expected
  token no longer matches is an unresolved conflict and is refused; a
  repeated identical request is a safe retry, as today.
- **Listings.** The capture and the expiry read each object's metadata
  individually where today's listing supplied it.

It must keep, and its tests must show on real S3 in `nonprod` as well as on
an S3-compatible server in CI:

- create-only writes that lose cleanly to a competing write;
- a delete or visibility change refused when the object is no longer the
  state that was preserved, including two changes inside the storage clock's
  resolution and a replacement under the same name;
- private, then public, then private, then deleted: after the grace period a
  capture holds none of its revisions, and expiry removes them all;
- preserve-before-change refusing the change when the backup copy fails;
- the hourly pair: a database dump from an exported snapshot, every
  referenced object state, a write-once manifest, `incomplete` on a
  visibility change during capture;
- seven-day retention with the latest completed pair always kept, an older
  state kept while a retained pair still references it, `cases/` never
  expired, and `restricted/` never copied to any backup;
- restore only into another bucket or `_restores/`, create-only.

The written exit for S3 (MNC-6): the backend speaks only the S3 interface, so
R2, MinIO or Ceph replace it by configuration; the contract tests are the
acceptance for any replacement. The Replit backend stays selectable until
retirement.

**The nightly independent copy (increment 2).** Once a night the latest
completed pair is copied to the second vendor under a lock: the manifest,
the database dump, and every object the manifest references. The copy is
complete only when an inventory confirms each referenced object arrived
with its recorded metadata; a copy missing its database half or any object
is failed and alerts. It excludes `restricted/`, as every backup does. Each
night's copy is a self-contained prefix sharing no object with another
night's, locked and expired on the same seven days, so the privacy promise
holds and no copy depends on an object whose lock has run out. Expiry counts
from the recovery point's own age, so recopying an old pair after a failed
capture never restarts the clock for deleted content. An alert fires when the newest *usable*
copy is older than two nights, however often the task itself succeeds. One
full recovery, database and all media, is run once from the second vendor
alone, using no AWS-held backup or AWS credential, before Phase 1 ends; a
monthly job repeats it on a sample, private-object access included.

**Front door (increment 3).** Cloudflare stays in front. The load balancer
accepts only Cloudflare's addresses and routes `/api` to `api` and the rest
to `web`. On AWS the app sends HSTS. `clientAddress.ts` trusts Cloudflare's
header through the new hop and keeps the Google and Replit entries until
retirement; a real request through each host must record the tester's own
address, not a shared one.
Session cookies stay host-only, so staging never receives a production
cookie; the increment checks this on a real response. The hard-coded
`overhypeme.replit.app` addresses in the Worker and in
`check-cloudflare.mjs` become configuration that names the origin in use.

**Staging (increment 4).** Always on, deployed by workflow on every merge to
`main`, with its own database and bucket. It receives the development
content David chose to keep on 2026-10-28: the development database is
dumped and restored into it, and exactly the objects that database
references are copied from the shared bucket. The move of the development
site is the first full run of the cutover's own sequence, on development
content: stop the writers, move, check while closed, open. Staging then
takes over the development Stripe sandbox's one webhook destination, the
development Resend hook and the delivery-check heartbeat, and becomes the
dev site in `dev-site.md`. Production's probe reads an address compiled
into the running release, so that handover happens together with an
ordinary production publish carrying the new address, and the Repl's
heartbeat is switched off at the same moment: never two producers, and
production never watches a dead address. Ordinary publishes to Replit
continue through Phase 1 as features ship; "production untouched" means not
moved. From then the Repl's dev app is not where David
tests. The Repl is still synced at close-out, because a
Replit publish builds from the Repl.

**Test sites (increment 4).** A label on a pull request creates
`pr-<number>.overhype.me` from that PR's image. Only a branch of this
repository qualifies, never a fork. Each has its own database, created by
the existing fake-Stripe database creator and the seed, with seeded,
already-verified accounts so every feature is reachable without email, and
its own bucket prefix. A test site is isolated from staging: its own task role and database
login, scoped to its own database and prefix, with no staging secret, no
real Stripe key and no outbound email. A test shows a test site cannot read
staging's database, bucket or secrets. It carries the development AI keys,
so pictures can be made. The dev admin shortcut and its gate are bound to
`APP_ENVIRONMENT` being `staging`, `preview` or `development` (today they
key on Replit's dev domain) and are refused in `production`. Closing the PR
or removing the label destroys the site, database and prefix. Real Stripe
test cards, Google and Apple are checked on staging after merge, which is
when David tests them today. A link handed to David is checked first at its
data address, as `dev-site.md` requires.

**Alerts (increment 4).** Sentry, the queue-health endpoint and CloudWatch
alarms raise the existing phone alert and start a Claude session carrying
aggregate evidence only. An outside availability monitor, independent of the
app and of AWS, does the same when the site does not answer; the daily
`live-site-check` is not that monitor. The session is started by a
scheduled task David creates once, fired by a GitHub issue or by a direct
authenticated call, whichever Phase 0 line 8 proved. The five fault drills
of launch-readiness row 8 are re-run through the new path.

### Phase 2: cutover

One way, by David's direction. The work is in making the move correct, not
in being able to undo it.

**Before the day.**

- *Settings.* Every production setting is inventoried by name and by where
  its value lives. Some are deployment-only on Replit and unreadable from
  the workspace (`replit-environment.md`, *Secrets and environment*). Each
  gets one of two routes, proven before the outage: copied out of the
  running deployment into AWS by a one-time authenticated job that writes
  with a put-only credential and returns nothing; or reissued at its
  provider. Stripe's account, endpoint and signing secret move as a set, and
  because `overhype.me` does not change, the endpoint and the Google and
  Apple redirect addresses stay as they are. The operator database
  connection is on the list, and is retired afterwards.
- *The release.* The image released at cutover is one staging has run. Its
  migration ledger must equal the frozen source's, which is arranged by an
  ordinary publish of the same `main` to Replit beforehand and then checked,
  not assumed. The app's start also runs seed and configuration statements
  and can record a health transition; the final comparison is taken after
  that start-up work, and the checks made while closed are genuinely
  read-only.
- *The Privacy page.* It must be true from the moment production data first
  reaches AWS, which is the trial run. So wording that names AWS and
  Cloudflare beside Replit ships to production by an ordinary publish before
  the trial run, with `lib/db/src/privacyRetention.ts`; the Replit wording
  comes out at retirement. Both are editorial versions.
- *The inventory.* Every object in the shared bucket and the backup bucket is
  classed: referenced by production; referenced by development; referenced
  by both; `restricted/`; `_archive/`; retained pairs; every preserved state
  and tombstone still inside its seven days, whether or not a manifest names
  it; `cases/`; snapshots and rehearsal copies; unidentified.
- *Recovery points.* Every retained production recovery point is
  inventoried before the switch is scheduled. A completed pair can rest on
  Replit's own restore history instead of a dump; such a pair either gets a
  portable database copy made or expires under the existing rule before
  retirement. The preferred route is to have a full retention window of
  dumped pairs in hand before cutover. Every retained manifest is carried,
  with every state it references whatever its age and every further
  preserved state and tombstone the expiry rule still protects.
- *A trial run.* The database dump and restore is run for real into
  production's own, still-empty AWS database, under RDS's real roles (its
  administrator is not a superuser, and today's rebuild tool assumes one),
  then compared, timed and wiped. The media copy is run the same way and
  wiped too, `restricted/` left out of it. The day's run fills an empty
  destination, so nothing changed or deleted on Replit since the trial can
  survive on AWS. Nothing containing production data goes to `nonprod`.

**The day.**

1. *Stop every writer, in this order.* Cloudflare serves a maintenance page
   for every path, with a retryable failure for every inbound hook (Stripe,
   Resend), and the Worker's cron call goes off: no new work arrives. The
   workers keep running until work in hand has drained and the final job
   state is confirmed (`dev-rebuild.md`). Then David pauses the Replit
   deployment, and the Repl's development app and jobs are stopped, since
   they write to the same bucket. Last, the source database is checked for
   remaining connections and set to refuse writes, and that final state is
   what is copied. The development move in Phase 1 exercises this order,
   including a job running when maintenance begins.
2. *Move the database.* Dump and restore, the vector extension first,
   Replit's `_system` schema excluded, the Stripe mirror included. It is
   accepted by `productionStructureCheck` against the code-built reference,
   and separately by: row counts per table, sequence positions, the ledgers'
   hashes, the Stripe mirror's schema, and the audit guard's triggers and
   their firing modes, none of which that check's verdict covers.
3. *Move the media.* Into an empty destination: production's referenced
   objects, all of `restricted/`, `_archive/`, `cases/`, the retained pairs
   with every state they reference, and every further preserved state and
   tombstone the expiry rule still protects, with original dates. Each object is copied create-only
   and verified by size, checksum, metadata and visibility; the destination
   inventory must then equal the final source inventory, with nothing extra.
   An interrupted copy resumes only against the same frozen source. `restricted/` goes to the live bucket and
   nowhere else. A pre-move pair is then restored from AWS alone, to show
   the old bucket is no longer needed.
4. *Start AWS, closed.* `migrate` runs and is seen to do nothing. `api` and
   `web` start; `worker` and every outbound effect stay off. Read-only
   checks run through a route only the operator can reach: a public page, a
   public picture, a private picture refused without a session, a share
   preview, the health endpoints.
5. *Open.* The worker starts, Cloudflare's origin moves to AWS and the
   maintenance page comes off. From the first write, AWS is production.
6. *Watch.* A sign-in, a test-card purchase with its webhook processed,
   Stripe's and Resend's redelivery of what was held, the existing
   missed-event comparison and replay for any Stripe event that ran out of
   retries, the delivery checks, the first hourly pair and the first nightly
   copy are each seen to complete.

**If a step fails before step 5,** the cause is fixed and the step repeated;
the maintenance page stays up meanwhile. If the window runs out, the site
reopens on Replit by undoing step 1, which needs nothing built: no data has
changed. **After step 5 there is no return**; faults are fixed on AWS, with
the two sets of backups behind it.

**What is not moved.** Development-only objects go to staging in Phase 1.
Unidentified objects are listed in a report and stay only in the Replit
bucket; they are not copied anywhere, and are destroyed when David deletes
the Repl. Any old copy of `restricted/` on Replit is destroyed with it and
is in no backup meanwhile.

**Retirement (increment 6).** Once step 6 is complete, David unpublishes the
deployment. The Replit storage backend, the `REPLIT_DEPLOYMENT` mapping, the
Google and Replit forwarding entries, the Worker's cron call, `.replit`,
`replit.nix` and the publish runbooks are removed or marked historical, and
the grep oracle reads zero. Two locked acceptance helpers name Replit's
production signal (`childSafetyKit.ts:463`, `virtualOutfitsKit.ts:200`);
they change through the acceptance amendment both assessors must agree to,
keeping what each proves, before the mapping is deleted. Deleting the Repl
and its data is David's, and is asked at that moment.

### The working agreements

Close-out today syncs the Repl and publishing is `publish_app`. Those rules
live in KITT. The KITT change, a separate fleet PR timed with increments 4
and 6, names the standing authority this plan asks for and nothing wider:
staging updates on merge; test-site creation and cleanup on a label; rotation
of the read-only key; and, per Q5, the operator's menu. Production release
stays David's approval, every time. `replit-environment.md`,
`replit-platform.md` and the Replit connector section become historical in
this repository; the fleet's other products keep theirs.

### Kept possible: Talos

Nothing here is built. The properties that keep it open are MNC-5, MNC-6 and
MNC-7, plus two from this design: process roles are chosen by a start
argument, not by the platform, and every setting arrives as an environment
variable from a store that has a Kubernetes equivalent. A demo that shadows
production would carry members' real data into a demo environment; that is a
decision for the day it is built, recorded here so it is not forgotten.

## Data Model and Migration Impact

No schema change. Stored data moves; its states:

| State | Database | Media |
|---|---|---|
| Not yet moved | On Replit, authoritative | In the shared bucket, authoritative |
| Moved, unverified | Restored on AWS, not yet compared | Copied, checksum not yet confirmed |
| Verified | Structure check, counts, sequences and ledger hashes equal | Size, checksum, metadata and visibility equal |
| Failed | Any difference: fixed and re-run before step 5; the site stays closed | A missing or different object: same |
| Skipped by design | `_system` schema | Unidentified objects (reported, left on Replit), development-only objects (to staging) |
| No-op | The `migrate` role after restore | An object already present with the same checksum on a re-run |

Both copies are idempotent and resumable: create-only writes and a manifest
of what was verified, valid only for the source state it recorded. The dump
and each copy report counts of moved, verified, skipped and failed. The
staging move in Phase 1 uses the same scripts and is their first full run.
Moving the Stripe mirror's schema work into the `migrate` role keeps its
account-mismatch refusal, its degraded running during a Stripe outage, its
retry and its mode switch.

The connection pool is sized for Neon today (20 per instance, 60-second
idle). On RDS the budget is set across `api`, `worker`, `migrate` and the
Stripe mirror's pools against the instance's limit, with TLS required. The
session advisory locks in the migrator and the backup job need a direct
connection; no pooling proxy is placed in front.

## Admin/User UX Impact

Visitors and members: none, apart from the Privacy page's factual lines and
one announced maintenance window with a plain page. Admin: the
dashboard's `devSite` link and release label show staging's address and the
image's release. David: test links are `staging.overhype.me` and
`pr-<n>.overhype.me`; the Approve button on GitHub (Q4: 1).

## Security, Permissions, and Validation

- The authority table above is the privilege design, and Phase 0 is its
  test.
- No secret value transits chat, a Claude session's context, the repository,
  a workflow's log or an image layer.
- The read-only identity is a long-lived key by necessity. It can read logs,
  so log lines are checked for secrets and personal data before production
  logs are in scope, and the key is rotated on a schedule by workflow.
- The repository is public. Production data, diagnostic output and incident
  evidence go to private stores; workflow logs, issues and committed reports
  carry aggregates and references only.
- Staging and test sites are production-built and not production: the dev
  admin shortcut and the doubles are refused when `APP_ENVIRONMENT` is
  `production`, by the same predicate that grants them elsewhere.
- The origin accepts Cloudflare only, which is tighter than today's unsealed
  origin (decision 2026-11-19).
- Every infrastructure and workflow change runs the standard review loop at
  the tier its consequence names; anything touching the authority table is
  `sensitive`.
- An audit trail of every AWS API call is kept in both accounts and cannot be
  stopped by a role in them.

## Testing Plan

**How the lock applies.** A numbered increment is a pull request that touches
a product path (`artifacts/**`, `lib/**`) and carries
`Acceptance: aws-hosting increment <k>`. Phase 0's and the infrastructure's
pull requests touch `infra/`, workflows and the Dockerfile only; they run the
standard review loop at tier `sensitive` and owe no increment
(`scripts/acceptance-lock.mjs:672-704` applies delivery to product paths; a
change to an execution path owes complete evidence and no increment).

**Two kinds of proof, kept apart.** The locked tests run on every build, so
they must be deterministic and need no live AWS, no public test site and no
press of Approve. They drive the product as a user would against the built
image, and drive the deployment controller's real logic (label to site to
removal, release, refusal without approval, settings comparison) through its
operational interface against provider substitutes in CI, with a simulated
approver the requesting identity cannot impersonate. The live facts are
proven once, where they exist, as evidence recorded in the phase that
creates them. Each item's starting state is whatever the acceptance PR's own
run shows: one that already holds starts `required`, and one that does not
starts `pending` and fails inside its obligation step on the missing
behaviour itself. Existing locked journeys keep running
once, as today; each item below has its own test and result identity.

| Item | Increment | Locked test | Live evidence |
|---|---|---|---|
| MNC-1 | 1 | A visitor journey (open a fact, sign in, make an Overhype) passes against the built image started as `web` + `api` + `worker`. | After cutover, the same journey on overhype.me. |
| MNC-4 | 1 | The existing required checks and the `Review gate` are all still defined (read from the workflow definitions the ruleset names). True today, so it starts `required`. | The live ruleset read at each increment's close-out. |
| MNC-5 | 1 | One image starts in each role from environment variables alone; an Overhype made through `api` is rendered by `worker` through the PostgreSQL queue. | Staging runs that image in those roles. |
| PI-2 | 1 | With a pending migration, `migrate` applies it and the product then serves; `api` started first refuses to serve. | The first staging release that carries a migration. |
| MNC-2 | 2 | A picture stored under one backend is served at its same `/objects/…` address under the other. | The staging and production moves' comparisons. That this feature adds no migration is read off each of its PRs in review, not locked. |
| MNC-6 | 2 | A member uploads, changes visibility and deletes a picture on a non-AWS S3 server. | The dependency listing in increment 2's PR. |
| MNC-7 | 2 | After that journey, the preserved state is restorable from the backup bucket through the S3 interface. | The contract tests on real S3 in `nonprod`. |
| PI-1 | 4 | The controller, given a label, produces a site record a visitor journey passes against, and on removal leaves no site, database or prefix; given a merge, it deploys that commit. | A real labelled PR, its site used and removed; staging at the head of `main`. |
| PI-4 | 4 | The Manual's architecture page lists every resource type the infrastructure declares and none it does not. | David, in UAT. |
| MNC-3 | 5 | The release logic refuses a request the simulated approver has not approved and proceeds on one it has. | A real refused and a real approved GitHub deployment against an isolated target, outside ordinary PR runs. |
| PI-3 | 6 | Every setting the app reads is declared in the infrastructure's settings list; the search for Replit's names finds none. | Phase 0's proof; a scheduled drift comparison reporting none. |

**Other automated tests**, as invariants: environment identity (no
combination of variables other than `APP_ENVIRONMENT=production` reaches live
Stripe, real filing or production backups; unknown values refuse to start;
on Replit the old signal still maps to production); the storage contract's
negative cases listed under *Storage on S3*; test-site isolation from
staging; the client address through each host's hops; exactly one HSTS
header per response on each host; role separation (an `api` process starts
no worker and no recurring task). Runners as in `docs/tests/TESTING.md`; a
new CI job builds the image and runs the acceptance lane against it.

**UAT** is the judgement residue only: the walkthrough reads clearly; staging
and a test site feel like the product; after cutover his own account and
pictures are as he left them.

## Implementation Steps

0. **Acceptance PR.** This plan, the research record, the manifest and the
   tests above.
1. **Phase 0, complete before anything below is built.** Dockerfile and image
   build in CI. David's owner actions. The bootstrap. The throwaway and the
   production-shaped disposables. The proof report. Teardown and the bill.
2. **Increment 1:** environment identity, process roles, start-time settings
   check, run-time front-end settings.
3. **Increment 2:** the S3 backend, the recovery contract on it, the nightly
   independent copy and the full recovery from it.
4. **Increment 3:** front door: HSTS on AWS, client address through both
   hosts' hops, origin addresses as configuration, cookie scope check.
5. **Increment 4:** staging, the move of development content, test sites,
   alerts and the fault drills, the dev site's new address, the
   walkthrough. KITT change, part one.
6. **Increment 5:** the production environment, its gate and the operator;
   the settings inventory and transfer; the inventory of both buckets; the
   trial run. Then the cutover, on David's approval at that moment.
7. **Increment 6:** retirement: Replit code and docs removed, the helper
   amendment, decisions recorded. KITT change, part two.

## Risks and Mitigations

- **The session cannot hold an AWS credential the way the documentation
  says.** Phase 0, with named fallbacks; nothing depends on AWS until it
  passes.
- **The S3 adapter loses a race the Google one won.** The competing-change
  tests run on real S3 before staging takes real content; the lock makes the
  app the only arbiter.
- **The move is one way.** Nothing opens to writes until both comparisons
  are clean and the closed read-only checks pass; the trial run has already
  moved the real data once.
- **Evidence in `restricted/` has one copy, by decision.** It is moved with
  checksums and never widened to a backup. The source copy stays on Replit,
  paused, until David deletes the Repl.
- **A deployment-only secret cannot be copied out.** It is reissued at its
  provider; the inventory finds these before the outage, not during it.
- **Per-instance limits multiply with instances** (rate limits, one
  idempotency map, the prototype reels' polling). True on Replit Autoscale
  today; unchanged here, listed in `deferred-work.md`.
- **A rule Claude wrote guards Claude.** The organization policy, the
  production gate and the operator are outside what Claude's roles can
  change; Phase 0 line 6 tries.
- **Cost drift.** Budget alarms in each account alert David; no automatic
  spend cutoff on production, which would take the site down.
- **The approval gate is free only on a public repository.** David plans to
  keep it public (2026-12-25); the gate is re-decided if that changes.

## Questions for David

None open. David answered on 2026-12-25, approving the plan:

- **Q4: 1.** GitHub approval, reaching AWS releases and Cloudflare's
  production routing and Worker publication. MNC-3 covers both. He added:
  "I'm planning on keeping the repo public permanently", so the
  required-reviewer gate stays available at no cost; if the repository is
  ever made private, the gate is re-decided then.
- **Q5.** "You should be able to do anything non-destructive and that doesn't
  take down the site. The more autonomous you can be, the better. I'm all in
  on AI." The operator's menu is therefore option 2 (private diagnostics,
  restart, resize within a range, rollback to an approved release marked
  compatible), and his sentence is the test for any later addition: an
  action that destroys nothing and cannot take the site down may be added to
  the menu. Each addition still arrives through the reviewed, approved
  apply, because the operator's code changes only that way. A restart is
  rolling, so it does not take the site down; one that would is not on the
  menu. Astra had recommended option 1 unless David authorised unattended
  rollback in words; he has. Releasing new code stays behind Q4's Approve.
- **Q6: 1.** The owner tasks as listed in the Summary are accepted.

## Definition of Done

- Phase 0's proof report shows every line passed or a fallback proven, and
  the disposables are gone.
- David has used staging and a test site, and the dev site's one home names
  staging.
- Production serves from AWS at unchanged addresses; the first hourly pair,
  the first nightly copy and a full recovery from the second vendor have
  each completed.
- A production release was made through the gate, and an attempt without
  approval was refused.
- The grep oracle reads zero outside history; Replit is paused and
  unpublished; the Privacy page is true.
- The Testing Plan's tests pass and no acceptance item is `pending`.
- The architecture walkthrough is in the Manual, and David has read it.
