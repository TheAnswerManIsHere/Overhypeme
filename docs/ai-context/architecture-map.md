# Architecture Map

> A map to orient before modifying code. Paths are concrete and verified against
> the repo; where a boundary is fuzzy it's marked **Needs verification**. Inspect
> the actual files before relying on any summary here.

## Stack overview

- **Monorepo:** pnpm workspaces + TypeScript. Packages under `artifacts/*`,
  `lib/*`, `lib/integrations/*`, `cloudflare/*`, `scripts`.
- **API server:** Express 5, Zod validation (`artifacts/api-server`).
- **Frontend:** React 19 + Vite, TanStack Query (`artifacts/overhype-me`).
- **Database:** PostgreSQL + `pgvector`, Drizzle ORM (`lib/db`).
- **API codegen:** OpenAPI 3.1 + Orval → generated React Query hooks
  (`lib/api-client-react`) and Zod schemas (`lib/api-zod`).
- **Auth:** Google/Apple OAuth + local email/password (bcryptjs). No Replit
  OIDC integration — see
  [`accounts-and-auth.md`](accounts-and-auth.md#sign-in-methods).
- **Build:** esbuild (backend), Vite (frontend), `tsc` (typecheck).

## Repository layout

```
artifacts/
  api-server/        Express API, domain logic in src/lib/*, routes in src/routes/*, tests in src/__tests__/*
                     (generative engine catalogue lives here: src/lib/engines/ — catalogue.ts, one file per engine; engines live only in code)
  overhype-me/       React+Vite frontend (pages/, components/, admin under pages/admin & components/admin)
lib/
  app-environment/   which environment this process is (APP_ENVIRONMENT), for every program that asks
  db/                Drizzle schema (src/schema/*) + migrations
  api-spec/          OpenAPI spec + codegen (pnpm --filter @workspace/api-spec run codegen)
  api-client-react/  generated React Query client
  api-zod/           generated Zod schemas + shared vocab (moderationWorkflow, taxonomy, renderScenarios)
  integrations*/     OpenAI / Anthropic / fal.ai / redact integration wrappers
  replit-auth-web/   the app's React auth context (`useAuth`); keeps its starter name, Replit Auth is retired
Dockerfile, infra/  the one container image, its start script, and the AWS infrastructure (Terraform)
cloudflare/og-router/  Cloudflare Worker (OG image routing); deploy: the Cloudflare production workflow
scripts/             operational one-off scripts (e.g. resubmit facts for review)
.agents/memory/      engineering "memory" notes — read these before deep work in a subsystem
docs/                this documentation
```

## Frontend surfaces

- **Public** (`artifacts/overhype-me/src/pages/`): `Home.tsx` (the Facts
  page: Hot Now, G.O.A.T, Freshly Minted, Discover, Issue #1616; cold vs warm
  visitor), `SubmitFact.tsx`, `Search.tsx`
  (also the live hashtag-browsing surface; the unreachable standalone
  `Hashtags.tsx` page went in launch Phase 4, removal 7; see
  [`public-site-and-sharing.md`](./public-site-and-sharing.md#hashtags)),
  `Profile.tsx` (account settings), `Library.tsx` (the signed-in user's
  own submissions/memes/images — see
  [`public-site-and-sharing.md`](./public-site-and-sharing.md#profiles-and-library--the-self-view-split)),
  `ActivityFeed.tsx`, fact detail + comments. (Merch, `WearIt.tsx`, went in
  launch Phase 4; ledger [`docs/retired/README.md`](../retired/README.md).) The
  Overhype builder lives under
  `artifacts/overhype-me/src/components/overhype-builder/` (not `pages/`): the
  wizard in `overhype-builder/wizard/`, the only builder. The Overhype page's "make
  this about me" opens it on the fact's `/facts/:id/overhype` route; the Overhype
  page's own remix builder (`MemeBuilder.tsx` in `BuilderOverlay.tsx`) was
  deleted for #851. The legacy studio that sat beside them was deleted in
  launch Phase 4
  ([`decisions.md`](./decisions.md#2026-10-22--the-legacy-meme-studio-is-deleted-the-user-generate-route-survives-photo-only-until-pulid-goes)).
- **Admin** (`src/pages/admin/`, wrapped in `components/admin/AdminLayout.tsx`):
  Dashboard, Facts, Users, Moderation, Eval, Billing, Refunds & Disputes,
  Trace an image, Email Queue, Queue Health, Features,
  AI Settings (read-only), Reports, Safety, Invites, Operations, Costs, Help
  — the screens are described in [`admin-console.md`](./admin-console.md) and every route is
  accounted for in [`launch-route-scope.md`](./launch-route-scope.md); `/admin/config` redirects
  to Billing (the Configuration page went on 2026-12-07, Issue #1707). `/admin/comments` redirects to
  Moderation (its orphaned page file went in launch Phase 4, removal 7). Shared: `FactTaxonomyPanel.tsx` (the
  read-only stored taxonomy, with Re-run), `fieldDocs/`, `GagFoldPanel.tsx`
  (async-status reference, [`overlay-declarations.md`](./overlay-declarations.md)).
- Prefer the generated React Query hooks (`lib/api-client-react`) for API calls.
  Note this is **not** universal: many surfaces (admin prompt-preview/moderation
  hooks, the Overhype builder flows) intentionally use hand-written `fetch`.
  Match the local surface — don't do unrelated client refactors to "fix" this.

## Backend services and routes

Routes in `artifacts/api-server/src/routes/*`; domain logic in
`artifacts/api-server/src/lib/*`. Notable areas:

- `routes/facts.ts`, `routes/reviews.ts` — submission + moderation lifecycle.
- `routes/ai.ts` — tokenize-fact, suggest-hashtags, check-duplicate.
- `routes/admin.ts` + `routes/admin*.ts` (e.g. `adminImagePrompt.ts`,
  `adminComparison.ts`) — admin surfaces, all guarded by `requireAdmin`.
- `routes/stripe.ts` + webhook handlers — billing/checkout.
- Domain libs (`artifacts/api-server/src/lib/`): `imagePrompt/`,
  `imagePromptJobs.ts`, `factEnrichment*.ts`, `enrichmentVersioning.ts`,
  `factTokenizer.ts`, `engines/`,
  `moderation/` (safety scanners), `stripe*`, `costLedger/` (the AI cost
  record, the pause and each account's daily stop), `memberCosts.ts`. (The token
  *renderer*, `render-fact.ts`, is a **frontend** file —
  `artifacts/overhype-me/src/lib/render-fact.ts` — not an api-server lib.)

### Health endpoints

Diagnostics, not product surfaces — the [Overhype.me Manual](../manual/README.md)
deliberately excludes them and points here instead.

- **`GET /api/healthz`** (`artifacts/api-server/src/routes/health.ts`) — a bare
  liveness check returning `{ status: "ok" }`, validated against the
  `HealthCheckResponse` schema.
- **`GET /api/health`** — the richer endpoint intended for external uptime
  monitors. One read of the newest `stripe_processed_events` row, ordered by
  `processed_at` (**no index on that column** — a plain `event_id` primary key
  is the table's only index today, so this is a scan/sort that gets more
  expensive as webhook history grows), so the uptime check doubles as a
  **webhook-staleness signal** (`lastStripeEvent` carries the event id,
  processed timestamp, and its age in minutes). It **never fails on the
  optional metadata**: a DB error is reported in-band as `lastStripeEventError`
  and the response is still a 200, because the question the monitor is asking
  is whether the API server is up.
- The route-visit counters (`GET`/`POST /api/route-stats`, the
  `route_stats` and `route_stat_events` tables) were removed in launch Phase 4
  ([`docs/retired/README.md`](../retired/README.md)). The app picks the page
  chunks to prefetch from this browser's own visit counts in localStorage
  (`artifacts/overhype-me/src/lib/analytics.ts`), or its defaults.

## One image, four roles

The repository's `Dockerfile` builds the one image every AWS site runs
([`PLAN_AWS_HOSTING.md`](../plans/PLAN_AWS_HOSTING.md)). Its start argument is
the role (`infra/image/start.sh`), and everything else that differs between
sites is a setting read as it starts:

| Role | Does | Does not |
|---|---|---|
| `web` | serves the built app (`overhype-me/server/serve.mjs`), writing the site's public identifiers into the page (`SERVED_SETTINGS`; the app reads them through `src/lib/appSettings.ts`) | reach the database |
| `api` | answers `/api` | migrate, run a scheduled task, or take a job from the queue |
| `worker` | runs every scheduled task and every job lane; listens on no port | answer requests or migrate |
| `migrate` | brings the app's schema, its seeds and Stripe's mirror tables up to the release, then exits | anything else |

`lib/processRole.ts` holds what each API role does and the settings each
needs; `lib/roleChecks.ts` refuses the start, naming what is missing, before
anything that reaches the database loads. A new schedule or lane belongs in
`src/index.ts`'s `runsBackgroundWork()` blocks. `api` and `worker` compare the
database's migration ledger with the release's and refuse to start on an older
one, so `migrate` always runs first; a newer database is accepted, which is
what lets a release be rolled back. State one process keeps in memory is not
seen by the others: a page about background work reads its database record
(`graceSweepHealth` is the example).

**With no argument, one process is every role**: that is how Replit and the
dev server run it, migrating as it starts.

## Database and Drizzle conventions

- Schema per concern in `lib/db/src/schema/*.ts` (e.g. `facts`, `reviews`
  → `pending_reviews`, `asyncJobs` → `async_jobs`,
  `factEnrichmentVersions`, `memberships`, `auth`).
- `pgvector` `vector(384)` embedding on `facts.embedding`.
- **Migration tooling caveat:** `drizzle-kit generate` currently fails on a
  malformed snapshot; new migrations use a `SNAPSHOT_EXEMPT_TAGS` workaround plus
  hand-written idempotent `ADD COLUMN IF NOT EXISTS`, which production needs
  anyway, since Replit's publish migration may apply the DDL first. See
  [`migrations-and-backfills.md`, *How a database receives a change*](../engineering/migrations-and-backfills.md#how-a-database-receives-a-change).
- Apply schema locally with `pnpm --filter @workspace/db run migrate`. How
  every database is built and changed (the baseline, the ledger, the refusal of
  tables without one; no schema push and no copy between databases; on
  production, Replit's publish-time migration, which comes first) is
  [`migrations-and-backfills.md`, *How a database receives a change*](../engineering/migrations-and-backfills.md#how-a-database-receives-a-change).

## Async jobs and queues

- Single durable table **`async_jobs`** (`lib/db/src/schema/asyncJobs.ts`), a
  `queue` discriminator + JSON payload + `dedupeKey` + retry bookkeeping; status
  `pending → processing → done | failed`.
- **Four independent scheduling lanes** (`asyncJobs.ts`, PR #216;
  `ai_meme_backfill` added for the bulk AI-meme backfill queue;
  a fifth, `pexels`, went with Pexels in launch Phase 4, removal 6 —
  [`docs/retired/README.md`](../retired/README.md))
  — `fast` / `render` / `bulk` / `ai_meme_backfill` — each with its
  own poll timer, closure-local re-entrancy guard, claim-query queue filter,
  and concurrency bound, so a busy lane can never block another's progress:
  - `fast` — no queue today: its two pure-database admin queues,
    `fact_send_back` and `projection_repair`, were retired with their jobs
    (migrations 0151 and 0160).
  - `render` — `image_prompt_generation`, `image_generation` (single-item,
    moderator-watched renders).
  - `bulk` (default for any queue that doesn't set `{ lane }`) — `enrichment`,
    `fact_visual_concepts`, `email`, and the rest of the registered queues.
    `fact_enrichment_backfill`, `fact_character_fill` (migration 0160) and
    `review_render_scenarios_prepare` (migration 0171) were retired with
    their jobs.
  (The `ai_meme_backfill` lane went with the legacy AI-background
  generator's queue in fact lifecycle 3.2d; migration 0169 deleted the jobs
  left on it.)
  A queue's lane is set via `registerJobHandler(queue, handler, { lane })`; see
  [`decisions.md`](./decisions.md#2026-07--split-the-async-jobs-worker-into-fastrenderbulk-lanes).
  (Check `asyncJobs.ts` for the live list of queues.)
- **Poll intervals are per-lane defaults, all env-overridable.** `fast` 2s;
  `render`, `bulk` 5s each
  (`DEFAULT_*_INTERVAL_MS`, `asyncJobs.ts`), each overridable via
  `ASYNC_JOBS_FAST_INTERVAL_MS` / `_RENDER_` / `_WORKER_`. Env override is the **only** way to change
  them — the old `intervalMs` argument is gone.
- **Lane is orthogonal to retry and dedupe; ordering is per-lane, not
  global.** `{ lane }` selects *scheduling* only — retries and dedupe behave
  identically in every lane. **Claim ordering is the exception to state
  carefully:** the claim query's `ORDER BY nextAttemptAt, id` is unchanged by
  lane, but it runs *inside a queue-filtered query* driven by that lane's own
  runner and timer, so it orders rows **within** a lane only. There is no
  global FIFO across lanes — a newer `fast` row is routinely claimed ahead of
  an older `bulk` one, which is the entire point of the split. Retry budget is
  an **enqueue-time** option on the queue; the retired
  `fact_ai_meme_backfill` enqueued with **`maxAttempts: 1`** because its paid
  generator wrote its result only after every slot, so a retry could not
  resume. Note `maxAttempts: 1` also means `onAbandon` fires on the very first
  failure.
- **Handler concurrency is not pool occupancy — don't equate them.** Per-lane
  `maxConcurrency` defaults are `fast` 2, `render` 3, `bulk` 3 (both from
  `ASYNC_JOBS_MAX_CONCURRENCY`), `ai_meme_backfill` 1 — worst
  case **9** concurrent handlers. `lib/db/src/index.ts` now sets the pool
  `max` explicitly to **20** (`POOL_MAX_DEFAULT`, overridable by
  `DB_POOL_MAX`), derived from measured production capacity rather than
  picked — deliberately double the lanes' worst case. **It was unset until
  the async-queue hardening work (PR #288)**, which meant pg's default of 10
  against what was then a worst-case demand of exactly 10 (five lanes,
  before the `pexels` lane was removed).
  Even so, do not read handler count as connection count in either
  direction: `maxConcurrency` bounds concurrent *handler promises*, not
  checked-out clients. `asyncJobsTick` **commits and releases each claim
  transaction before** its slot invokes the handler, and each
  outcome opens only a short finalize transaction. **But occupancy is not
  confined to those two boundaries** — handlers do their own DB work while
  running (`factSendBackHandler` → `sendFactBackToReview` holds a transaction
  across several reads and writes; the enrichment and image handlers query
  too), so a handler *can* occupy a connection during its promise. What it
  reliably does **not** do is hold one while awaiting an external provider,
  which for the provider-bound lanes is most of a job's wall-clock. Occupancy
  is therefore workload-dependent and bursty rather than pinned at the handler
  count — which is why the old 10-vs-10 framing overstated the problem even
  before the ceiling was raised. Every lane bound is env-overridable
  (`ASYNC_JOBS_FAST_MAX_CONCURRENCY` etc.), so a raised lane still adds
  claim/finalize contention; the headroom cost of that has never been
  measured and this doc does not assert one.
- **Leases, fenced effects and reclaim (Issue #1000, plan
  `docs/plans/PLAN_JOB_RESUME.md`).** A claim stamps the row with its owner
  (`claim_owner`, the heartbeat instance id), a `lease_token` and a
  `lease_expires_at` 90 s out; the claiming process renews every lease it holds
  every 20 s (`renewHeldLeases`), and `recoverStuckProcessing` runs every 30 s,
  each on its own timer in `runAsyncJobsWorker`, never inside a lane tick. A
  tick claims one row per free slot, so a claimed row never waits locally.
  Every finish is one conditional write that requires the run's token, the row
  still `processing` and an unexpired lease; a run that fails it writes nothing
  and `onAbandon` does not fire. Handlers fence their own effects through
  `jobFence.ts`: `fencedTransaction` (locks the job row and checks ownership
  before the writes), `whileOwned` (holds that lock around a shared helper),
  and `assertJobOwnership` before a paid call. Each queue registers an
  `executionLimitMs` longer than its slowest healthy run; at the limit the
  run's effect context is stopped for good and the job is retried.
  **Reclaim:** a leased row whose lease has lapsed goes back once its queue's
  `fastReclaim` is on, otherwise not before `RECOVER_STUCK_CUTOFF_MIN = 30`
  minutes after its claim. The switch is on, with `recoveryProtocol: 1`, for
  the two render queues since increment 2 (Issue #1015), and for every queue
  registered since increment 3 (Issue #1024) except two: `ncmec_submit`,
  which deliberately waits the full interval before another run may take a
  case (`moderation.ncmecWorker.test.ts`), and the operations drill, which
  stands in for a wedged job. Increment 3's queues register
  `RESUMES_FROM_CHECKPOINTS`, and email registers its own. A row claimed by a
  release before leases (no token) keeps the old 30-minute rule on
  `updated_at`. A reclaimed row of a queue that declares a `recoveryProtocol`,
  leased or not, becomes `recovering`, claimable only by a worker declaring at
  least that protocol. A queue registered `retriesRecover` (email) sends every
  retry into recovery, including a run ended at its limit, so an earlier
  release never resends an email without the key.
  **Email never goes out twice (plan §E, `email.ts`).** The job's sending record
  lives on its payload (`delivery`): the message frozen at enqueue, a nonce, and
  the state (`unsent`, `possibly_sent` or `sent`). Every attempt sends with
  Resend's `Idempotency-Key` `overhype-email-<job id>-<nonce>`, which Resend
  honours for 24 hours. A resumed job finishes if the email was sent, and resends
  under the same key if it was possibly sent within 24 hours. Otherwise it is
  marked failed (Q14: 2): possibly sent more than 24 hours ago, or `unsent`
  but last claimed by a worker that keeps no record, such as an earlier release.
  The handler sees which by the recovery protocol the previous claim declared
  (`previousClaimRecoveryProtocol`). The email queue's Retry
  (`emailRetryReset`) resets the record, marks it `resendApproved` and puts
  the row back `recovering`, so a person can send a held-back email and only a
  worker that sends under the key takes it. The email queue page reads the
  job vocabulary (`pending`, `recovering`, `processing`, `done`, `failed`).
  **Mail to a suspended account (Issue #1212).** Before the delivery-failure
  branches, and again in the transaction that records the possible send, the
  handler skips any job whose kind is not in `SUSPENSION_PERMITTED_KINDS` when
  the address it will send to belongs to a suspended account
  (`accounts-and-auth.md` § Suspension).
  **Completion checkpoints (plan §F).** A reading run's result and the
  Visual-Idea job it starts commit in one fenced transaction (the taxonomy
  run no longer moves a review, Issue #1018 increment 1.2c-ii). A stop
  therefore never strands a review with no job.
  **The six queues increment 3 switched on in one line (Issue #1028, plan
  §F's inventory, read 2026-12-18).** Four no longer exist, and the migration
  that retired each one deleted its jobs, so nothing of theirs can be re-run:
  send-back (`fact_send_back`, PR #1027; migrations 0151 and 0153), projection
  repair (`projection_repair`) and the fact-enrichment backfill
  (`fact_enrichment_backfill`, both PR #1140; migration 0160), and scenario
  prepare (`review_render_scenarios_prepare`, PR #1297; migration 0171). The
  two comparison queues (`comparison/runs.ts`) re-run their own job safely,
  but not alongside a retry, which Issue #2012 fixes.
  *Their own job, re-run.* A reclaimed row is claimed again with its
  `attempts` unchanged (attempts count a handler's outcome, never a claim),
  so their `maxAttempts: 1` does not fail a resumed job. Prepare makes no
  model call: a re-run finds the panel `preparing`, compiles it again for
  nothing, releases its reservation again (the same write), and records the
  panel `prepared` and queues its waiting cells in one fenced transaction; a
  panel no longer `preparing` returns `not in flight`. Render never pays
  twice. A cell whose submission marker (`requestSettings`) is set with no
  fal request id on the cell is failed as possibly submitted, never
  resubmitted (David, 2026-11-07), unless its latest request was refused
  before sending by the AI pause, which provably sent nothing, so it
  submits. A cell with an id polls that same request, and settlement writes
  only a reservation still `reserved`. What a re-run can repeat, at no
  charge: storing the image again under a new timestamped path, with its own
  tracing record (a stop after the store and before the cell is marked
  `rendered`); and the recorded finish time, which counts the stoppage
  (David, 2026-11-10, `decisions.md`: a resumed job keeps its first send
  time).
  *What is still open (Issue #2012).* A job that finds its item already
  finished returns before it closes the run, so a stop at that point can
  leave the run's record `running`. A Retry picture or Retry scene creates a
  different job for the same cell or panel and sets it in flight again; an
  interrupted job reclaimed in the same minutes takes the item as its own.
  It can then fail a cell the retry is drawing, settle a second reservation
  for one picture, or, if both start in the same moment, submit to fal
  twice.
  **Every AI text call checks ownership at the one dispatch point**
  (`callUtilityLLM`, Issue #1010) and carries the run's abort signal; a
  helper that absorbs its own failures lets the refusal through
  (`rethrowIfOwnershipLost`).
- **A render resumes without paying twice (plan §C, `renderRequestRecovery.ts`).**
  The image job submits with one POST (`renderFalTransport.ts`, never the
  SDK's retrying submit) and stores fal's request id on its
  `image_generation_requests` row at once; it then polls, writing fal's
  status to `vendor_status` (migration 0150). A resumed run reads the
  attempt's latest request first: an id on record is collected (completed or
  still drawing); a known failure is marked `FAILED` and never collected
  again; a lost receipt is searched for in fal's request history once the row
  is `LOST_RECEIPT_HORIZON_MS` old (the history shows a request only after it
  finishes), collected only on an unambiguous match, else marked `LOST` and
  drawn again (Q13: 1). The planner reuses a plan already saved for its
  attempt (§F). The tile's words come from `renderProgress.ts`: the job's
  state, its lease and `vendor_status` (§D).
- Per-fact status mirrors on `facts` (`enrichmentStatus`,
  `visualConceptStatus`: `pending | ok | failed`).
- **Enqueue is not completion** — never report a job "done" at enqueue time; poll
  its terminal state. UI must show per-item + aggregate status (see
  [`known-failure-patterns.md`](./known-failure-patterns.md)).
- **`HandlerResult` failures are terminal or retryable, additively (PR #224).**
  The historical `{ ok: false, error }` shape still means "retryable" (backoff,
  retry up to `maxAttempts`) with zero change to existing handlers. A handler
  may opt in to `{ ok: false, error, retryable: false, code }` — built via the
  `terminalFailure(code, message)` helper — for a **deterministic** failure
  (re-running the same frozen inputs can't change the outcome): the worker
  marks the row `failed` after the first attempt instead of retrying, and does
  **not** fire `onAbandon` (that hook's contract is "retries exhausted," which a
  first-attempt terminal isn't). The image-prompt handler is the first
  consumer — see
  [`visual-pipeline.md`](./visual-pipeline.md#terminal-vs-retryable-render-failures).
- **A third outcome: not attempted (Issue #1469).** `notAttempted(error,
  retryAfterMs)` is for work refused *before it began*, where nothing can have
  happened: a provider's rate limit turning the request away unaccepted. The
  worker puts the row back to wait `retryAfterMs` with its attempts unchanged,
  its status as it was (a row in recovery stays there, and one that was not
  does not enter it), and no `job_failed` alert, like a job that met the AI
  pause. A refusal that may have had any effect is a failure, never this. The
  email handler is the first consumer: Resend's `rate_limit_exceeded` waits its
  `retry-after` (a second when absent, capped at 10 minutes) plus up to a
  tick's jitter, so a burst does not fall due together again.

### Worker liveness heartbeats + the Queue Health surface (Phase 1, PR #288)

- **`worker_lane_heartbeats`** (`lib/db/src/schema/workerLaneHeartbeats.ts`),
  keyed `(instance_id, lane)` — `instance_id` is a process-start
  `randomUUID()`, **not** a deployment identifier, so every autoscaled
  instance gets its own row per lane instead of the fleet collapsing onto one
  row (which would let a wedged worker hide behind a healthy peer).
  `worker_protocol_version` is a capability marker (`1` today) for a future
  Phase 3 lease-fence check, not a release identifier. The write moments are
  each load-bearing:
  - `last_scheduled_at` stamps on **every** timer fire, including the
    re-entrancy early-return, so a lane whose timer fires while its previous
    tick is still running reads as healthy-but-slow, not dead. The write is
    `GREATEST(stored, incoming)`, not an unconditional overwrite — two racing
    ticks under pool contention can commit out of order, and an unconditional
    write would let the *older* one's timestamp land last and move the
    column backward past the stale threshold.
  - `in_flight_count` publishes as soon as the claim transaction commits,
    **before** any handler is awaited — a completion-only write would leave a
    wedged tick's count at zero and the (Phase 2) wedged-lane condition could
    never fire in the one case it exists for. It then **decrements per-job**,
    right after each claimed job settles (not only once at the end of the
    whole batch) — so during a tick where jobs finish at different times, the
    count reflects the remaining long tail rather than the original claimed
    batch size.
  - `last_tick_completed_at` stamps only on completion, clearing the count
    there so a lost decrement self-corrects on the next tick instead of
    leaving a healthy lane looking permanently wedged.
  - Departed instances (an autoscale scale-down) are pruned on a purge
    cadence — this bounds the table's growth as instances churn, **and it
    is liveness-critical, not merely retention**: the prune cutoff must
    never be narrower than `laneHealth`'s own live-cutoff predicate (below),
    because a row deleted before the query's cutoff would have excluded it
    is indistinguishable from that row never having existed — the query can
    only correctly evaluate a row that's still there when it runs. See the
    widened-cutoff coupling below for why both are wired to the identical
    formula.
- **Per-lane "stalled" is `max(3× the lane's poll interval, 60s)`** of no
  `last_scheduled_at` movement — at every current lane's **default** interval
  (2s or 5s), the 60s floor is what actually governs, so a stall means
  roughly 12–30 missed ticks, not three; the "three missed intervals" framing
  only holds once a lane's interval is at least ~20s. Every lane's interval
  is independently environment-configurable (`ASYNC_JOBS_*_INTERVAL_MS`),
  with no aggregate constraint tying it to the 60s floor, so an operator
  raising an interval past ~20s genuinely shifts which term governs — this
  isn't just a default-vs-hypothetical distinction. **Two independently-configurable
  knobs feed the same liveness check and must stay coupled at every
  consumer, not just the primary read path**: the heartbeat TTL
  (`admin_config`) and each lane's own stale threshold. A TTL shorter than a
  lane's threshold would, if left unwidened, exclude the row from the
  query before the per-lane threshold check ever ran; the live-instance
  query cutoff is `max(configured TTL, the widest stale threshold across
  all lanes)`. Review caught that the periodic `pruneDepartedInstances()`
  delete sweep (which runs on its own schedule, independent of any query)
  needed the **identical** widened cutoff, and this is **liveness-critical,
  not optional retention**: if the row physically no longer exists when
  the query runs, the query's own correctly-widened predicate has nothing
  left to evaluate — a prematurely-deleted row and a wrongly-excluded row
  produce the identical wrong outcome (`lastScheduledAt: null` →
  `stalled: true`), so the query's predicate being logically correct in
  isolation does not make the verdict correct unless the row it needs is
  still there. **Both consumers are now wired to the same formula**
  (`asyncJobs.ts:936-938` computes `widenedTtlMinutes =
  max(configuredTtlMinutes, widestStaleThresholdMs() / 60_000)` and passes
  it into `pruneDepartedInstances`, matching `laneHealth`'s own
  `liveCutoff`) — since both cutoffs are always the same timestamp at
  evaluation time, prune can never delete a row before the query's own
  cutoff would already have excluded it, which is what keeps the `stalled`
  verdict correct. Losing this coupling (e.g. a future change that
  widens the query cutoff without widening prune's) would silently
  reintroduce false stalls, not just shrink a retention window — treat the
  two cutoffs as one invariant, not two independent tuning knobs.
- **Three read surfaces**, all derived by query — no `async_jobs` or
  heartbeat state is written by a reader (the two admin-authenticated
  endpoints do write `rate_limit_counters` on every request, via the same
  `checkSharedRateLimit()` every rate-limited admin route uses — unrelated
  to queue/lane state):
  - `GET /api/admin/queue-health` — aggregate altitude. Per queue: the four raw
    status tallies, two derived states (below), oldest-pending age, 24h
    throughput. Per lane: live instance count, heartbeat ages, in-flight
    count, fleet-wide stalled verdict. The two related queries run inside one
    `repeatable read` transaction so a job finalizing mid-read can't produce
    an internally impossible snapshot (e.g. `failed: 0` alongside
    `abandonedNoRetry: 1`).
  - `GET /api/admin/queue-health/jobs` — per-item altitude, paginated, capped
    at 100.
  - `GET /api/health/queues` — **unauthenticated** liveness probe (mounted
    under `/api`, not bare `/health/queues` — the app mounts routes there via
    `app.use("/api", router)` in `app.ts`). On total API-process death this
    route is as unreachable as any other (`/api/health`, `/api/healthz`) — an
    external monitor just sees the same connection failure either way, so
    that isn't what's distinctive about it. The aggregate endpoint above
    already reports the same fleet-wide `stalled` verdict per lane — as JSON
    data, always behind a 200 (`/admin/queue-health` never sets a non-200
    status for a stalled lane, only for a request-level failure). What the
    probe uniquely adds is turning that verdict into the **HTTP status code
    itself**: a meaningful non-200 while the **process itself is alive**, so
    a monitor doesn't have to parse a body to detect the problem — it returns
    503 when every worker has stopped scheduling a lane fleet-wide, **and**
    fails closed with the same 503 shape if evaluating lane health itself
    throws (e.g. the DB query fails) — a genuinely unhealthy-looking response
    rather than the looks-fine-while-broken shape this endpoint exists to
    prevent. Returns only `{ok, ts, laneCount, stalledLaneCount}` — no queue
    names, payloads, or error text, on either path — and a routine
    autoscale scale-down (one instance quietly going away) never trips it,
    since only a fleet-wide stall or an evaluation failure does.
  - `GET /api/health/alerts` — **unauthenticated**, the address the one
    Sentry uptime check calls (launch Phase 16, increment 2;
    `lib/operationalHealth.ts`). 503 when a lane is stalled fleet-wide, a
    recurring task's last completed run is overdue (`lib/recurringTasks.ts`:
    the inventory of every timer, held to the source by a test; completions
    in `worker_lane_heartbeats` as `task:<id>` rows, outside the lane
    pruning), a due job is unclaimed or a claim is held past its queue's
    `alertWhenHeldMs`, Stripe holds an expected event the webhook has not
    processed, or the daily check against Stripe has an open item
    ([`membership-entitlements.md`](./membership-entitlements.md#the-daily-check-against-stripe));
    and 503 when any part cannot be judged. States and counts
    only; the verdict is cached 20 s. The admin Operations page shows the
    same verdict with its detail.
  - **The health-transition record** (launch Phase 18, increment 2;
    `lib/healthTransitions.ts`, table `health_transitions`, migration 0228):
    every evaluation of that verdict hands it over, unawaited; a change of the
    verdict, or of which parts failed while it is not healthy, is appended
    under one advisory lock shared by all servers, and no decision, "no
    change" included, is taken outside it (an empty record reads as
    healthy). Admin → Operations lists the last 30 days under *Health
    changes*; the `retention-windows` job deletes older rows. When the write
    fails, the diagnosis goes to Sentry with no database write
    (`reportOperationalDiagnosis` in `lib/operationalAlerts.ts`, tag
    `operational_diagnosis`, which the phone rule does not ring on), once per
    incident per server (any comparison that reaches the database again
    re-arms it), and the page says so with a link. The record never
    changes, delays or blocks the verdict.
- **The post-publish structure check** (launch Phase 18, increment 2;
  `lib/productionStructureCheck.ts`, run as
  `scripts/production-structure-check.ts` through the Replit connector after
  every production publish): production read in a read-only transaction and
  compared, by `structure()` in the same file, with a reference
  the migration runner builds in a scratch database on dev's server; the
  migration ledger compared by journal tag; the audit boundary's state as
  context. The list it sits in:
  [`deploy-and-rollback.md`, *After a publish*](../engineering/deploy-and-rollback.md#after-a-publish-what-to-check).
- **Two derived display states**, because raw `async_jobs.status` collapses
  distinctions the async-UI contract ([`async-ui-status.md`](./async-ui-status.md))
  requires as first-class:
  - `skipped` — a handler-level skip finishes as `done` with
    `result.skipped`; the reason is sanitized against the existing
    `TAXONOMY_HEALTH_SKIP_REASON_VALUES` enum rather than echoing arbitrary
    handler text to an admin surface.
  - `abandoned_no_retry` — a row is `failed` with **either** `attempts <
    effectiveMax` (only reachable via `terminalFailure()`, since the
    exhaustion path can only mark a row `failed` once `attempts >=
    effectiveMax`) **or** `effectiveMax <= 1` (a single-attempt queue has no
    retry budget regardless of *why* the one attempt failed — via
    `terminalFailure()`, or via the ordinary exhaustion path on attempt 1,
    which is not necessarily deterministic: the retired
    `fact_ai_meme_backfill` enqueued at `maxAttempts: 1` but its handler
    returned the ordinary retryable `{ ok: false, error }` shape on a
    transient paid-API failure, not `terminalFailure()`) — i.e. "the worker won't retry this," a different
    operator story from "retries exhausted." See
    [`decisions.md`](./decisions.md#2026-07-30--queue-health-classification-persists-the-retry-ceiling-at-finalization-instead-of-re-deriving-it-live)
    for why this reads the row's own **persisted** `maxAttempts`, not a live
    re-resolve of `admin_config`, and why a legacy `0`-sentinel row is
    deliberately classified conservatively (plain `failed`) rather than risk
    the same misclassification on data that can't be resolved safely.
- **The connection pool's `max` is now an explicit constant, 20**, not pg's
  implicit default of 10 (`lib/db/src/index.ts`). 20 is **offline-derived,
  not runtime-computed** — the code hardcodes `POOL_MAX_DEFAULT = 20` and
  reads no `max_instances` value; nothing shrinks or grows it automatically
  as the fleet scales. The comment above that constant records the
  one-time arithmetic that produced it: production measured `max_connections`
  450, 7 superuser-reserved, ~13 in use on a live app (direct connection, not
  pooled) → `budget = 450 − 7 − 5 (migration/console/admin burst) − 40
  (headroom) = 398`, `max = min(20, floor(398 / max_instances))` evaluated
  by hand at the observed fleet size, not by the running process. 20 doubles
  the five lanes' **default** worst-case simultaneous demand as it stood
  then (fast 2 + render 3 + bulk 3 + pexels 1 + ai_meme_backfill 1 = 10;
  9 since the `pexels` lane was removed) and holds for any
  autoscale ceiling up to 19 instances at those defaults; past 19 instances
  (or with `DB_POOL_MAX` unset and a larger fleet), the constant does **not**
  adjust itself — an operator must manually re-run the `floor(398 / N)`
  arithmetic for the new ceiling and set `DB_POOL_MAX` explicitly. Each
  lane's concurrency is independently
  environment-configurable (`ASYNC_JOBS_FAST_MAX_CONCURRENCY`,
  `_RENDER_`, `_AI_MEME_BACKFILL_MAX_CONCURRENCY`, and the
  `bulk`-lane/legacy fallback `ASYNC_JOBS_MAX_CONCURRENCY`) with **no
  aggregate cap** tying them together — raising any of these past its
  default moves the real worst-case demand above 9, so `DB_POOL_MAX` needs
  reconsidering whenever lane concurrency changes, not only when the
  autoscale ceiling does. This closes the "no default spare connection" gap
  the five-lane expansion (PR #256, adding `pexels`/`ai_meme_backfill` on top
  of PR #216's original fast/render/bulk split) had left as follow-up work,
  at default concurrency settings.

## Storage / CDN

- Images persist to **Google Cloud Storage** via the Replit sidecar today. (The
  stated long-term intent is Cloudflare R2 — **not yet done**; treat GCS as
  current truth.)
- **Cloudflare Worker** at `cloudflare/og-router/` handles OG image routing;
  edit in code and the Cloudflare production workflow, which David approves (never ask for dashboard changes). A
  Google-infra `GAESA` cookie breaks X/Twitter OG cards and is fixed at the
  Worker layer — see `docs/cloudflare-gaesa-og-fix.md`.

## AI / vendor integration points

- **OpenAI** — tokenization, enrichment classification (Structured Outputs),
  embeddings (`text-embedding-3-small`, 384-dim), and the visual planner.
  **Never route OpenAI through a Replit proxy** — direct `OPENAI_API_KEY` only
  (`.agents/memory/openai-no-replit-proxy.md`).
- **fal.ai** — image generation (Nano Banana family, FLUX Pro for the AI
  background backfill) and safety scanning. (Its video engines and PuLID went
  in launch Phase 4.)
- **Stripe** — billing/subscriptions/webhooks.
- **Resend** — transactional email. **Cloudflare Turnstile** — the bot check at onboarding, and for
  signed-out visitors at share-by-email, the contact form and legal reports (`lib/captcha.ts`, `components/ui/Turnstile.tsx`;
  it replaced hCaptcha in launch Phase 5).
- **Sentry** — error reporting (telemetry spans three tabs; see `docs/SENTRY.md`).
- Generative models live **only in code**, in
  `artifacts/api-server/src/lib/engines/` (`catalogue.ts`, one file per engine):
  there is no engines table ([decisions.md, 2026-11-14](./decisions.md#2026-11-14--the-stored-ai-settings-and-the-engines-table-are-deleted-a-read-only-page-shows-the-values)). The server reads
  an engine's record from the catalogue (`engineById`, `imageEngines` in
  `engineInterpreter.ts`); availability, tier, ordering and pricing are fields
  of its definition, so any change is a code change. The read-only `/admin/ai`
  page shows each step's model, parameters as sent and system prompt.

## Admin and moderation surfaces

- Admin gate: single `is_admin`, the stored tick and nothing else since launch
  Phase 18 (Q38: 1); `requireAdmin` on every admin route. No multi-role model.
- Two **separate** moderation systems: content-quality review
  (`pending_reviews` + workflow stages — see
  [`moderation-workflow.md`](./moderation-workflow.md)) and legal/safety
  moderation (`quarantined_overhypes`/`ncmec_reports`/`ncmec_safety_audit_log`,
  `lib/moderation/` — see
  [`legal-safety-moderation.md`](./legal-safety-moderation.md), which owns
  the detail and states which specifics are deliberately unpublished). The
  latter now has a real NCMEC CyberTipline reporting implementation
  underway (schema + ISPWS HTTP client in PR #293; the eligibility
  predicate + waiting-state classifier in PR #349 — **phases 1–3 of 8**,
  see [`current-roadmap.md`](./current-roadmap.md#in-progress-slices));
  `submitNcmecReport()` remains a stub (DB row + admin email, no live filing)
  until the worker and reconciler land in later phases, and both filing
  switches are seeded off. Note `quarantined_overhypes` has **no
  application or UI read path** — nothing displays it (the only reader is
  migration 0097's linkage trigger, which validates and backfills
  `quarantine_id` on report inserts; schema work must not miss that
  dependency). The NCMEC filing switches are set on the Safety screen
  (`/admin/safety`), never through `/admin/config`, which refuses them; the
  alert address and the filing job's retries are in code since launch
  Phase 13, increment 6 (`lib/codeSettings.ts`, `moderation/ncmecJobs.ts`).
  The narrative half lives in
  [`3-moderation.md`](../manual/3-moderation.md)'s legal/safety section.
- **Seed's checks and tools** (launch Phase 18, increment 3; plan
  `docs/plans/PLAN_PHASE18_SEED.md`):
  - **The spend-recording drill**, on Admin → Operations
    (`POST /api/admin/operations/spend-drill`, `lib/spendRecordingDrill.ts`):
    admin only, an explicit confirm (`{ confirm: "spend" }`) and a rate limit,
    like the crash drill. Three of the drill's own writes fail, then one
    succeeds, each result going through the real detector's accounting
    (`noteWriteResult` in `lib/costLedger/record.ts`) on its own stream
    (`writer: drill`, `provider: drill`, started afresh each run). The third
    failure raises the `unrecorded_spend` alert, which rings the phone on the
    live site, and the success re-arms it. Each write is a database
    transaction that writes no row, so there is no paid call and nothing in
    `ai_cost_records`. All four writes run on the server that answered,
    because the detector's state is in process memory.
  - **The Seed progress report** (`lib/seedProgress.ts`, run as
    `scripts/seed-progress-report.ts --roster "<invite ids>"` through the
    Replit connector): read-only. It counts the facts toward Seed's 50. A
    fact counts when it is live, its submitter joined through a roster
    invite and is not an admin, every offered gag's male example is
    approved, and it has an Overhype that is not deleted. Each roster member's
    fact that does not yet count is listed with what it lacks. The roster
    lives on the workstream issue, never in the database.

## Test structure

- API DB-backed tests: `artifacts/api-server/src/__tests__/*.test.ts`, run via the
  isolated runners (never raw `node --test`). See
  [`../tests/TESTING.md`](../tests/TESTING.md) (canonical).
- Frontend: Vitest under `artifacts/overhype-me`.
- **GitHub CI is the authoritative gate** (`Build` + `Test` required on PRs to
  `main`).

## Where to inspect before common tasks

| Task | Read first |
| --- | --- |
| Visual pipeline / prompts / renders | [`visual-pipeline.md`](./visual-pipeline.md), `imagePrompt/`, `.agents/memory/image-prompt-preview-parity.md` |
| Moderation flow | [`moderation-workflow.md`](./moderation-workflow.md), `lib/api-zod/src/moderationWorkflow.ts`, `routes/reviews.ts` |
| Enrichment / taxonomy | [`taxonomy-and-enrichment.md`](./taxonomy-and-enrichment.md), `factEnrichment*.ts`, `enrichmentVersioning.ts` |
| Tokenizer / grammar | [`token-rendering-and-grammar.md`](./token-rendering-and-grammar.md), `factTokenizer.ts`, `templateGrammar.ts`, `render-fact.ts` |
| Schema / migration / backfill | [`../engineering/migrations-and-backfills.md`](../engineering/migrations-and-backfills.md), `lib/db/src/schema/*` |
| Billing / membership | [`membership-entitlements.md`](./membership-entitlements.md), `routes/stripe.ts`, `routes/admin.ts` (grant/revoke), `lib/membershipState.ts`, `lib/membershipSources.ts`, `lib/stripeCheck/` (the daily check against Stripe), `lib/db/src/schema/membershipEntitlements.ts` |
| Async jobs | `lib/db/src/schema/asyncJobs.ts`, the `*Jobs.ts` handlers |
