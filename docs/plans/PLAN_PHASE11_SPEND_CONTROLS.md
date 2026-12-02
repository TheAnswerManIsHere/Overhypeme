# Launch Phase 11 — The platform's cost ledger

Workstream: #1427 (parent #628). Tier: sensitive. Read against `main` at `58f3aad`.

## Summary for David

*Approved by David on 2026-12-02 with Q4: 1, Q5: 1, Q6: 1 and four changes
of his, written in below (his words are under Settled Decisions).*

1. **Problem.** Nothing shows what Overhype.me costs to run and to build, or
   sets it against what comes in. The service makes paid AI calls from about
   eighteen places and records the cost of three; hosting, email and the
   other bills are recorded nowhere.
2. **What you get.**
   - A **Costs** page in the admin console: every cost of the platform by day
     and month, beside revenue for the same period, and the net.
     - *Running the platform*, which changes with use: AI by kind of work
       (member pictures, safety checks, gag writing, enrichment, review
       renders, engine comparisons, sign-up helpers), and payment fees.
     - *Running the platform*, which is fixed: hosting and the database,
       storage, email, Cloudflare, error tracking, analytics, the domain and
       the rest of the inventory below.
     - *Building the platform*: the agent tools and their paid runs, the
       Replit Agent, and other development spend.
   - Every vendor the platform pays is listed, each with how its cost gets
     onto the page: read from the vendor's own bill where it offers one,
     otherwise entered on the page (a monthly amount, or a bill as it
     arrives). A tool shared with another product carries the share you
     charge to Overhype.me, which you set.
   - **AI costs you did not plan for stand out.** The page leads with each
     kind of AI work's share and its change from the previous period; work
     that nobody labelled, or a kind that appears for the first time, is
     shown first and in warning colour.
   - For AI, the top line is **what fal and OpenAI actually billed**. For
     fal, calls with a retained request identifier are matched when their
     charge becomes available, so the page shows what this service recorded,
     what it was really charged, and the rest of the bill. OpenAI bills by
     the day, so there the page shows our figure beside the day's bill.
   - What one member picture costs, beside what a credit sells for.
   - The history of totals survives account deletion and the 13-month purge;
     no kept cost figure can be traced back to a person.
   - Each day is marked complete or unknown (a day with a publish or a
     restart in it is unknown).
   - **A phone alert only when recording keeps failing**, however quiet the
     site is, and never for a single missed record; likewise when a vendor's
     bill cannot be read for two days.
   - Each cost is counted once: where a bill already includes something
     entered separately (fal's bill includes development runs; Replit's bill
     mixes hosting and the Agent), the entry divides the bill, it does not add
     to it. A share you change applies from that month on, never rewriting
     past months.
   - **The tripwire watches only spending nobody paid for**: free credits,
     free accounts, visitors, the system's own jobs and admin work, yours
     included. Spending on credits bought in a pack or with a membership never
     counts, so a hundred buyers using their credits cannot trip it. The photo
     check on an uploaded photo runs before any credit is spent, so it counts
     as unpaid even for a buyer (it costs a fraction of a cent). Past the day's level, new paid AI
     work pauses, your phone rings, and the page shows a resume button that
     re-arms it one level higher.
   - **The stop:** the same pause, by hand, for teardown.
   - While paused, members see "AI pictures are paused for a moment. Nothing
     was taken from your credits. Please try again later."; uploads that need
     a safety check are refused, never let through unchecked.
3. **What it leaves out.** Forecasts; any budget ceiling; taxes and your own
   time.
4. **Questions for David.** None open. Q3's level for unpaid spending starts
   at $25 a day, changeable on the page (decided on my recommendation).
5. **How you'll check it.** Open the Costs page and enter the monthly bills
   it asks you for; make a picture with a free credit and see its cost
   appear as unpaid spending; set the level to one cent, watch the pause
   reach your phone and the site, resume it.
6. **Costs and risks that are yours.** No paid run near $10. The tripwire is
   not a spending limit: it can take about a minute and a half to act, new
   calls can start in that gap, and running calls finish. A card thief who
   buys a pack counts as paid, and stays counted as paid even after the
   purchase is refunded or disputed (the refund shows on the page beside it);
   Stripe's own fraud screening is the guard there. Costs entered by hand
   are only as current as the last entry. Spending before the release date
   is not reconstructed.

## Problem

`checkBudget` has one caller (`lib/memberPictures/spend.ts:61`) and
`recordCost` three, all under `lib/memberPictures/`. Every other paid call
(the `/ai/*` helpers, reading, enrichment, visual concepts, gag writing,
embeddings, review renders, comparison runs, upload screening) leaves no cost
row. The rows that exist are deleted with the account
(`accountDeletion.ts:660`) and at 13 months (`dataLifecycle.ts:79`), and none
holds a provider charge (`lib/db/src/schema/falPricing.ts`, the `isEstimated`
comment). No other cost of the platform (hosting, the database, storage,
email, Cloudflare, error tracking, payment fees, the development tools) is
recorded anywhere in the product.

## Direction

`docs/plans/PLAN_GET_TO_LAUNCH.md`, Phase 11, and readiness row 4, as David
reframed them on 2026-11-30 and 2026-12-02 (quoted in Settled Decisions).
This phase makes true: every cost of the platform is recorded, the AI part
call by call and checked against the bill, and set beside revenue.

## Product Intent

David can see everything the platform costs to run and to build, trust the
figure, and set it against revenue to judge burn rate and profitability.

1. Every paid AI call the running service makes, whoever or whatever starts
   it, leaves a cost record, made where the call is made, including a call
   whose answer was unusable or whose outcome is uncertain.
2. Each record says what kind of work it was for, who started it (member,
   visitor, admin, the system) and which provider and model.
3. The service's record outlives an account's deletion and the 13-month purge
   of personal cost records, without identifying the person.
4. The record is checked against what the providers actually billed, and the
   difference is shown.
5. An admin page shows every cost by day and month, beside revenue for the
   same period and the net: AI by kind of work, the other running costs, and
   the costs of building the platform; with the cost of a member picture
   beside what a credit sells for.
6. David is alerted when recording keeps failing, never for a single missed
   record.
7. The page says from what date the record is complete.
8. A stop switch that refuses every new paid AI call, for teardown.
9. Issue #1307: the paid photo check that fails after the provider answered
   is recorded; the burst overshoot is closed as accepted.
10. A tripwire on spending nobody paid for: a day's unpaid AI spend past
    David's level pauses new paid AI work and rings his phone; he resumes it.
    Spending on credits a buyer paid for never counts towards it.
11. Every vendor the platform pays is inventoried, and each one's cost reaches
    the page, from its own bill where it offers one, otherwise entered.
12. AI costs nobody planned for stand out: unlabelled work and kinds of work
    new in the period are shown first.

## Must Not Change

- A safety check is never skipped to save money or because of a pause: the
  thing it guards is refused.
- Recording a cost never blocks, slows or fails the work it records.
- Credits, packs, membership and the per-account backstop behave as Phase 7
  built them; newly recorded calls are not added to any account's backstop.
- The privacy page's 13-month promise about a person's records.
- Read-only mode keeps its meaning.

## Settled Decisions

- David, 2026-11-30: "q1 1 but we will NEVER pull it unless we're giving up on
  Overhype.me as a product and are tearing it down. The site can't function
  without AI. So don't think of it as a ceiling, but rather a ledger that is
  recording all our spending so that I can compare it against our revenue and
  decide if we are going to keep the platform moving forward. If we need to
  raise money, this will explain our burn rate and be an input to the
  profitability equation."
- Q1: 1 — the stop refuses every new paid call. Q2: 1 (2026-12-01) — the
  tripwire.
- David, 2026-12-02, approving: "No phone alert when a cost can not be
  recorded. Transient missed recordings are not critical. What's critical for
  me to understand is if there is a persistent inability to record costs. I
  don't want to leave out hosting, email, etc. We need to inventory every cost
  that goes into the platform and include it in the ledger. q3 We need to set
  the tripwire based on the net cash flow. If we get 100 new users all
  purchasing packs of credits, we don't want to trip the tripwire because
  they're spending those credits. We need to prevent runaway spend due to
  fraud or a miscalculation on free accounts. If there's a ton of hidden cost
  due to AI calls that we didn't plan for, I need to know about that. My
  guess is that the majority of expense is in image generation but we're
  putting a lot of other systems in play as well and I need a complete
  picture of the economics. q4 1. q6 1. q5 1. Approved"
- Q4: 1 (an OpenAI organisation admin key), Q5: 1, Q6: 1.
- Q3 is answered by David's rule above. Taken on Claude's recommendation:
  "net cash flow" is read as *spending not backed by a purchase*, because a
  day's revenue and the spending of credits bought on earlier days do not line
  up, so a literal "revenue minus spend that day" would trip on a quiet day
  after a busy sales day; the level starts at $25 of unpaid spending a day,
  changeable on the page. Admin-started work counts as unpaid (an exemption
  was drafted and withdrawn on Astra's round 4: nobody bought credits for it,
  and an admin's batch can run away as a system job can).
- Phase 7 Q9: 1 and the 2026-11-18 purge decision stand: personal cost rows
  keep their lifetime.
- **Affected-surface inventory.** Class: code that can start a provider
  charge. Oracle, run at `58f3aad`:
  `git grep -n -E "getOpenAIClient\(|getEmbeddingsClient\(|new OpenAI\(|fal\.(subscribe|queue|run|storage)\b|from \"@fal-ai/client\"|from \"openai\"|queue\.fal\.run" -- artifacts/api-server/src lib scripts`,
  tests and `aiDouble/` excluded. Result: the server reaches OpenAI only
  through `lib/aiClients.ts` (`getOpenAIClient`, `getEmbeddingsClient`) and
  fal only through `lib/falClient.ts`'s facade and two direct queue posters,
  `lib/renderFalTransport.ts` and `lib/comparison/transport.ts`. Outside the
  server: `scripts/backfill-embeddings.mjs` constructs its own client. Those
  four server modules are the only places a record can be complete by
  construction; the eighteen call paths above them are not the unit.
- The existing AI recorder (`lib/aiDouble/recorder.ts`) already wraps both
  real clients at these seams, which shows the seam carries every call. It
  does not show that one seam call is one provider submission: the production
  OpenAI clients keep the SDK's default retries (only the recorder sets
  `maxRetries: 0`, `aiClients.ts:62`), the fal SDK retries a queue submit
  internally, and a render's submit and its collection are separate calls
  (`renderFalTransport.ts`).
- `image_generation_requests` keeps a provider request id beside the account
  id and email, and outlives account deletion, indefinitely by default
  (`lib/db/src/retentionSchedule.ts`, `image_generation_requests`). A
  permanent spending row carrying a request id would therefore be joinable to
  a person. That retention is settled (decisions.md 2026-11-10) and is not
  changed here.
- fal's Billing Events API returns every billed request in a window with its
  request id and cost (`lib/comparison/billedCost.ts`), read with
  `FAL_BILLING_API_KEY`.
- Dropped from the launch plan's Phase 11 text: the reservation-aware
  ceiling, "no admin exemption on the service ceiling", the allowance meter,
  and "the in-memory governance maps" (deleted in Phase 4).
- Now: items 1–12. Next: forecasts. Never: a pause that lets an unchecked
  upload through. Tier: sensitive.

## Source-of-Truth Analysis

- **What the business spent on AI:** the providers' bills. The page's top
  line is the billed figure wherever a bill can be read.
- **What this service spent, and on what:** the new service record. It is the
  only source for the breakdown by kind of work and for the tripwire.
- **What one account has cost, for its backstop:** `user_generation_costs`,
  unchanged. A member-picture call therefore appears in both; they answer
  different questions, are never summed together, and the page reads only the
  service record.
- **Revenue:** Stripe's charges and refunds, one counting rule (below), live
  mode only once live; before that the page labels the figures test mode.
  `credit_purchases` and invoices are not summed: they are the same payments
  again, and `credit_purchases` is deleted with its account.

## Proposed Design

**The unit is one provider submission.** Each new submission to a provider
is admitted and accounted for once, including retries. Collecting the result
of a request already submitted updates that attempt and creates no new spend.
A lost receipt stays uncertain; a later replacement submission is a separate
attempt. To make that true the four seams take control of retries (the SDKs'
own are turned off there and the same retry behaviour is re-made where each
submission is visible), so no retry happens unseen and none starts after a
pause. Existing retry counts are preserved; this is not a reliability change.
The facade and the two transports do not both count one submission.

**The record is made at the seams, not at call sites.** A path added later is
recorded by construction. A CI check fails the build when a server file
outside the seams and the test double reaches a provider directly (imports a
vendor SDK, constructs a client, or names a provider host); calling the
controlled getters and the wrapped facade is what every other file does.

**Two layers, with different lifetimes.**
- *Detail*, one row per submission: when; provider; endpoint or model; kind
  of work; who started it as one of member, visitor, admin, system; outcome
  as one of answered, failed after dispatch, uncertain; the recorded cost
  with its basis (the provider's published rate times quantity, the token
  usage the answer reported times a dated price table in code, or an
  estimate); the provider's request id where one exists; the billed amount,
  empty until a bill is read. No account id, job id, fact id, file name or
  prompt text. Kept 120 days, a choice that leaves time for late bills, then
  deleted a whole day at a time. When an account is deleted, the request ids of its submissions,
  found through the provenance records, are blanked on the detail rows in the
  deletion's own transaction; the rows and their amounts stay.
- *Totals*, kept for good: per day, kind of work, initiator, provider and
  model, the number of submissions, the recorded cost and the billed cost;
  and per day the number of member pictures delivered. No identifier of any
  kind. A day's totals are recomputed from its detail while the day is open,
  so a late bill corrects them without double counting. A day is made final
  first, and only then is its detail removed, all of it together, so a
  recomputation can never replace a full total with a part of one. A final
  day keeps, as its own figure, the recorded cost that was never matched to a
  bill, so "final" never reads as "fully reconciled".
- The property: no spending figure kept after an account's deletion, or past
  120 days, can be joined to a person, including through the provenance
  records that are deliberately retained. The 13-month promise is about
  `user_generation_costs`, which is untouched.

**Kind of work and who started it** are set where a request or a job begins,
with the kind named by the code that does the work, and both survive the
hand-off into a queued job: a picture a member asked for is "member" when the
worker renders it, not "system". A submission with no kind is recorded as
"unlabelled", never dropped; CI fails when the acceptance journeys produce an
unlabelled row.

**When the row is written.** After the submission resolves, whatever the
result, detached from the work: never awaited by the caller, never throwing
into it. A write that fails is counted, not alerted. The existing
`unrecorded_spend` alert rings only on persistence. Recording failures form
an episode for the affected writer/provider. Repeated failures without
successful recording eventually alert even at low traffic; successes
elsewhere do not establish recovery. A single failure never alerts. Recovery
requires successful recording, not merely a quiet interval. Concretely: per
seam and provider, an episode starts at a failure and ends at that stream's
next successful write; it rings once when it holds five failures within 30
minutes with failures outnumbering that stream's successes, or three
consecutive failures whatever the time between them; it rings again only in a
new episode. The episode state lives in the process and the alert goes by the
database-independent route (`lib/operationalAlerts.ts`), so detection does
not depend on the database whose writes are failing. Vendor bill reads have
their own condition: a vendor not read successfully for two days.
Comparison settlement keeps its alert under the same episode rule. The page
shows the failure counts either way.

**A process that stops mid-call** (a crash, or the ten seconds an old server
gets at a publish or restart, `docs/engineering/deploy-and-rollback.md`).
An image submission writes its request row before it is sent and the
provider's id after (`renderRequestRecovery.ts`), and can stop between the
two. A periodic repair therefore treats three cases differently: a row with a
provider id is a confirmed submission and gets a record row if it has none; a
row with no id that recovery could not resolve (`LOST`, or still unknown) is
a possible submission and is recorded as uncertain, with no charge asserted;
a row known to have been refused before dispatch, the pause included, gets
none. A replacement submission is its own attempt. Every other call (chat,
vision, embeddings, web search, the classifiers) leaves nothing before it is
sent: stopped mid-call, it has no row, no kind of work and no alert, and the
money appears only in the provider's total. That residual is Q6.

**One accounting decision, shared by every writer.** Normal recording and
the repair share an atomic decision on whether a submission is already
accounted for. Removing identifying detail does not make a submission
eligible to be counted again. Every writer respects account deletion, and
the repair excludes days before coverage began and days already final.
Concretely the plan requires: the mark that a request row has been accounted
for lives on the request row, carries no amount and no pointer to the
spending row, and is committed with the spending insert; a writer that
arrives after its account's deletion records the amount without the request
id. So deletion followed by repair neither restores the link nor counts
twice, and a write racing a deletion cannot re-add an id the deletion
removed.

**The completeness statement** is derived, not declared, and its default is
"unknown". Coverage uses durable deployment-boundary evidence and retained
daily observations. Heartbeat expiry cannot erase evidence of an older or
unknown release. Missing observations are not evidence that only recording
releases served traffic. A period whose deployment coverage cannot be
established remains unknown. The evidence: every server start is written
once, durably, with the release it runs (the existing heartbeat,
`lib/workerHeartbeats.ts`, is best-effort, overwritten and pruned after
fifteen minutes, so it cannot be that record); and a recording server writes
a retained observation through the day. A day is shown as covered only when
recording-release observations span it without a gap and no server start
falls in it. A day with a publish, a restart or a rollback in it, or with a
gap in observations, is unknown. A rollback to a release that predates
recording writes nothing, which is why a gap can never count as coverage.

**Failed and uncertain attempts.** A submission that was dispatched and then
errored, timed out, or returned something the caller rejected is recorded
with its outcome; whether the provider charged for it is settled by the bill,
not assumed. A call refused before dispatch (the pause, a missing key) writes
nothing.

**Checking against the bill.** Two comparisons, both shown:
- *Recorded against billed, for matched submissions:* what we computed
  beside what the provider charged for the same requests, so a price that has
  drifted is visible as its own number.
- *The account's whole bill against the part matched to this service:* the
  unmatched remainder, labelled "outside the live service, or unrecorded".
  The fal account also pays for development, tests and agent runs. *Unable to
  verify: whether a billing event names the key that made the request;
  reading one event's full fields with the billing key settles it. If it
  does, the remainder splits into the two.*
- fal: the hourly billing reader is extended from review renders to every
  detail row with a request id. Three states stay distinct, as that reader
  keeps them today: not yet looked up; looked up and no bill found yet (looked
  up again later); looked up and the read failed. Only a bill of zero is a
  zero.
- OpenAI gives daily cost totals, with grouping by key or project, and no
  per-request bill (its Costs reference, read by Astra 2026-12-01). Neither
  comparison above applies. OpenAI shows recorded estimates beside billed
  totals for the same day and identified billing scope. Their difference can
  include estimation error, unrecorded calls and other usage within that
  scope. It is not a request-matched remainder. Where a key or project
  demonstrably isolates the live service, the page identifies that narrower
  scope. With Q4's key the totals are read and stored daily; without it
  OpenAI's line is our token-based figure, labelled unchecked.
- Each provider's daily billed total is stored, and re-read for a trailing
  window so a bill that arrives late corrects the day; history then survives
  the provider's own retention.

**Every other cost of the platform.** The page's ledger has two sources:
the per-call AI record above, and vendor bills.
- *The inventory* is a list kept in code, one entry per vendor: what it bills
  for, whether it is a running or a building cost, fixed or variable, and how
  its cost is read. A CI check fails the build when the server reads a new
  vendor credential, or adds a dependency on a vendor SDK, that the inventory
  does not name. The starting inventory, from the credentials and
  dependencies on `main` at `58f3aad`:

  | Vendor | Bills for | Kind | Read how |
  |---|---|---|---|
  | fal | image engines, safety classifiers | running, variable | per call and bill (above) |
  | OpenAI | text, vision, embeddings, web search | running, variable | per call and daily bill (above) |
  | Replit | the published server, production database compute, object storage, Replit Agent | running fixed and variable; Agent is building | entered (no billing API known) |
  | Stripe | payment, Billing and Radar fees, net of fee credits | running, variable | read: fee-bearing balance transactions and standalone `stripe_fee` charges; this app's own by its application tag (`stripeAppTag.ts`), account-level charges by a share (the account serves other business) |
  | Resend | email | running | read or entered |
  | Cloudflare | DNS, edge, Turnstile, the OG worker | running | read from the account's billing, else entered |
  | Sentry | error tracking | running | entered |
  | PostHog | analytics | running | read or entered |
  | Pushover | phone alerts | running | entered (one-off) |
  | Domain registrar | overhype.me | running | entered |
  | Apple | Sign in with Apple's developer membership | running | entered |
  | Agent tools (Claude, ChatGPT/Codex) and the fleet's paid AI runs | building the platform | building | entered |
  | GitHub | the repository | building | entered |

  *Unable to verify, for each "read" or "read or entered" row: whether the
  vendor's API returns the account's charges with the key the platform holds;
  each vendor's billing API reference settles it during the build, and a row
  that cannot be read is entered.* Anthropic credentials exist in the
  environment but no server code calls Anthropic at `58f3aad` (a search for
  its client found none); the inventory says so rather than leaving it out.
- *Entered costs* are recorded on the page by an admin: a recurring amount
  with its period and start date, or one bill with its date. A recurring
  entry spreads over its days so the daily view is not lumpy.
- *A shared tool* (one that also serves another product) carries a share,
  set by David, of which only that part is Overhype.me's cost; the page shows
  the share beside the amount. A share has a start date: changing it applies
  from then on and never rewrites an earlier period.
- *Each expense counts once.* Each underlying expense contributes once to
  the platform total. Per-call records explain provider expenditure;
  allocations explain running versus building costs and Overhype.me's share.
  Neither is added again to the bill it explains. An entered amount covering
  an imported expense replaces or allocates it, rather than becoming another
  expense. So each vendor has one authoritative source per billing component
  and period (the imported bill where one is read; otherwise the entry); an
  entry on a vendor whose bill is imported is an allocation of that bill
  (fal's development runs become building cost inside fal's total), and an
  estimate entered before a bill arrives is replaced by it. The whole-account
  comparison of a provider's bill is kept separately from the amount
  allocated to Overhype.me.
- The inventory's CI check catches a vendor visible in code; it cannot find
  a subscription absent from code, which is why the page asks David to enter
  bills and shows a missing row.
- *Read costs* are stored as daily totals per vendor, refreshed over a
  trailing window as fal's and OpenAI's are, with the same three evidence
  states (not read yet, read failed, read).
- An inventory row with no amount, or an entry past its period with no new
  one, is shown on the page as missing, so a hole in the ledger is visible.

**What the tripwire counts.** Funding is paid or unpaid; initiator remains
member, visitor, admin or system. Admin-started work without purchased-credit
funding counts as unpaid. A submission is *paid* only when it is part of a
member picture whose admission drew a credit from a purchased lot (the drawn
lot is recorded, `lib/credits/pictures.ts`, and grant kinds distinguish free,
admin-granted and purchased credits, `lib/db/src/schema/credits.ts`). The
classification is captured at admission and carried through the job, its
retries and the receipt repair, never inferred later from membership,
balance or whether the account still exists; when it cannot be told, the row
is *unpaid*, so a fault errs towards tripping. Photo checks run before
admission (`memberPictures/command.ts`) and standalone checks spend no
credit, so both are unpaid even for a buyer. The tripwire compares the day's
*unpaid* total with its level. Spending never moves between funding classes
after a refund or dispute; the page shows the refund beside it, and Stripe's
fraud screening is the guard against stolen cards (Summary item 6).

**Hidden AI costs.** The page orders kinds of work by their share of the
period's AI spend and shows each one's change from the previous period. A
kind with no label (the "unlabelled" rows above) or a kind that had no spend
in the previous period is listed first, in warning colour, whatever its size.

**Revenue and the unit figure.**
- Revenue for a period is Stripe charges that succeeded in it, less refunds
  dated in it (Stripe's fees are a cost, recorded above, not a deduction
  here), each in the period it happened (a later refund lowers the
  later period). One currency is summed; any other is listed beside it,
  unconverted. Daily revenue totals are stored like the billed totals, so an
  account's deletion never changes past revenue.
- **Cost per delivered member picture** is all member-picture spending in
  the period (every render submission including failed and retried ones,
  output checks, and photo checks made in the period) divided by the member
  pictures delivered in it. It is labelled as that, beside the pack's price
  per credit. A cached photo check costs nothing in the period it is reused.

**The pause (stop and tripwire) is one state with a reason.** It is enforced
inside the same four seams: a new paid attempt is refused with an error type
of its own; collecting the result of a request already sent to the provider
is not refused. The state has its own short cache, never the 60-second general settings
cache, so a server that can read it honours a change within about half a
minute. Unlike read-only mode, which keeps its last confirmed value when a
refresh fails (`lib/readOnlyMode.ts`), a server that has not confirmed the
state for five minutes refuses new paid submissions until it has. The
tripwire compares the day's recorded total (UTC day, at most a minute stale)
with the level; on crossing it sets the pause with reason "tripwire" and
raises a new alert source. It is rough by intent and is not a bound: no
reservation, no per-call maximum; submissions can start during the minute and
a half it can take to act, and those in flight finish. Resuming is a button
on the Costs page. A tripwire resume re-arms it at the day's total at that
moment plus one level, so it does not re-trip on the same total and does trip
again if the spending continues; the next UTC day starts from the level.

**What a pause does to each kind of caller.** These are the product
semantics the seams alone cannot give:
- A safety check (upload screening, the output check, the photo check)
  treats the pause as "could not check", and its caller refuses the upload or
  withholds the picture. The pause error must never be converted into the
  classifier's ordinary error, which `nsfw_classifier_fail_open` can let
  through (`lib/moderation/nsfwClassifier.ts`).
- A member picture that is refused, or whose output check is refused, ends
  as a failure that returns the credit by Phase 7's existing path.
- A scheduled or queued job that meets the pause is put back to wait: it
  does not use up one of its attempts, is not marked done, does not fail for
  good and does not ring the job-failed alert, and it runs after the resume.
  Today a thrown error consumes an attempt (`asyncJobs.ts`, `finalizeOutcome`)
  and several helpers catch errors on the way up, so the pause must reach the
  queue as its own outcome, not as a caught failure. A member's picture job
  is the exception above: it ends and returns the credit, so nobody waits on
  a pause of unknown length.
- An admin action is refused with the same message an admin can act on.

**Issue #1307.** The failed-after-answer photo check is recorded by the seam
for the service, and its per-account `onPaidCheck` row is written whenever
the provider was reached, not only on a usable answer. The burst overshoot
is closed as accepted, with the 2026-11-25 reasoning (cents).

**What Phase 7's remaining increments change.** Increment 5's membership
credits arrive as Stripe invoices, which the revenue reading already
includes; increment 6's new picture work reaches fal through the seams and
needs only a kind label, which CI demands.

## Data Model and Migration Impact

- New, additive: the detail rows (with who paid); the permanent daily totals
  (with who paid); the providers' and vendors' daily billed totals; entered
  costs (vendor, amount, period or date, share, who entered it); daily
  revenue totals; the days-covered marks. No
  backfill of spending (item 7).
- No change to `user_generation_costs`, its purge or its deletion.
- Detail rows are deleted at 120 days by the data-lifecycle job and have
  their request ids blanked at account deletion; both are added to
  `retentionSchedule.ts`. The permanent tables have no identifier column.
- Detail row bill states: not looked up; no bill found yet; read failed;
  billed (zero included). A day's totals: open (recomputed from detail) or
  final.
- Pause state and the unpaid-spend level are two `admin_config` values, on the Costs page;
  both are incident levers under amendment v9.
- Rollback: the tables are additive; removing the seam wrapper stops
  recording and nothing else reads the tables but the page and the tripwire.

## Admin/User UX Impact

- **Costs page** (admin): states for no data before the start date, a bill
  not yet read, a bill that could not be read (with when it last was), a
  vendor with no amount or an expired entry (missing), test-mode revenue, and
  paused (reason, since when, the resume button). Adding, changing and
  ending an entered cost, and setting a tool's share, happen on the page.
- **Member-facing pause:** the message in Summary item 2 wherever a paid
  action is refused; the picture flow shows it in place of the progress
  state, with the credit shown as untouched.
- Budget-reached card (inventory D29) and the member's own spend view (B23):
  D29 keeps Phase 7's per-account wording; B23 is hidden, since credits are
  what a member sees.

## Security, Permissions, and Validation

- The Costs page, entered costs, shares, the level and the resume and stop
  actions require an admin session; amounts, shares and the level are
  validated with explicit bounds; each change is written to the admin audit
  trail.
- Any vendor billing key added for a "read" row is read-only where the vendor
  offers that, used only by the daily read, never logged, and named on the
  rotation checklist Phase 15 keeps.
- An OpenAI admin key (Q4) is a secret with wider reach than the calling key:
  it is used only by the daily read, never logged, and named on the rotation
  checklist Phase 15 keeps.
- The record's no-person rule is a privacy boundary, enforced by the column
  test above and by the kind label being an enumerated value, not free text.

## Testing Plan

Runner commands per `docs/tests/TESTING.md`; all AI through the recorded
double.

- Every acceptance journey's paid calls each produce exactly one record row
  with a kind and an initiator; no row is unlabelled.
- Against mocked production transports (the recorded double uses a different,
  subscribe-based path): a submission retried twice is three rows; a render
  submitted, then collected after a restart, is one; a lost receipt followed
  by a replacement is two, the first uncertain; no retry starts after a
  pause; a member's queued picture is recorded as "member".
- The receipt repair: a confirmed submission with no row gets one, once; a
  possible submission is recorded uncertain; a pre-dispatch refusal gets
  none; run after an account's deletion, and after a day is final and its
  detail gone, it adds nothing and restores no link; a write delayed past its
  account's deletion stores no request id.
- A day's detail is never partly removed while its totals can still be
  recomputed; a final day shows its unmatched amount.
- Coverage: pruning an older server's heartbeat cannot turn an unknown day
  into a covered one; a gap in observations cannot establish coverage; a day
  with a server start in it is unknown.
- An attempt that errors after dispatch, and one whose answer the caller
  rejects, each leave a row; a refusal before dispatch leaves none.
- A single failing record write rings nothing and the work still succeeds;
  failures spread over hours ring (the consecutive arm); a failing stream
  beside a healthy one rings; a recovery then a new episode rings again.
- Who paid: a picture on a pack credit is paid; on the free credit, unpaid;
  a mixed free and purchased balance follows the lot actually drawn; an
  admin's comparison run is unpaid; a standalone photo check is unpaid;
  funding survives a retry and the receipt repair; funding that cannot be
  told is unpaid.
  A day of heavy paid spending does not trip; the same amount unpaid does.
- Counted once: an imported fal bill with an entered development
  allocation totals the bill; a mixed Replit bill allocates; an entered
  estimate is replaced by the bill that follows; a share changed this month
  leaves last month unchanged.
- Stripe: a payment fee, a separate service fee and another business's
  transaction; only this app's fees and the share of account-level charges
  are counted, net of fee credits.
- The inventory check fails on a planted new vendor credential or SDK
  dependency; an inventory row with no amount shows as missing; a recurring
  entry spreads over its days; a share applies.
- An unlabelled kind and a kind new in the period are listed first.
- The CI seam check fails on a planted vendor import outside the seams.
- With the pause on: each safety-check caller refuses its subject with
  fail-open enabled; a member picture returns its credit; a system job
  defers; an in-flight request is still collected.
- The tripwire trips once on crossing, does not re-trip after resume on the
  same day, and re-arms the next day.
- After an account's deletion, and separately after 120 days, the totals are
  unchanged and no remaining spending row joins to that account through
  `image_generation_requests`; a bill arriving late for an open day changes
  its totals once.
- The page's figures: a picture with a failed and a retried render; a refund
  in a later period than its charge; revenue unchanged by deleting the payer.
- A server that cannot confirm the pause state for five minutes refuses new
  submissions; a paused queued job keeps its attempts and runs after resume;
  a resumed tripwire trips again one level higher.
- Bill reading: not looked up, none yet, read failed and billed stay
  distinct; a late bill is picked up.
- Displayed totals, permissions, the pause message and the returned credit
  are assertions, not UAT steps.
- Live, with delivery evidence recorded: one real picture's cost appears and
  is later filled from fal's bill; forced persistent recording failure and a
  tripwire trip (level at one cent, a free-credit picture) each reach David's
  phone on the deployed site.
- David enters the bills only he holds (UAT, information only he has).
- UAT (judgement only): whether the Costs page gives him the picture of the
  economics he wants, and the pause wording.

## Implementation Steps

1. **The AI record.** The tables, the four seams recording every submission,
   kind, initiator and funding (captured at admission), the persistent-failure alert, coverage, the
   receipt repair, the seam CI check, #1307's per-account fix.
2. **The page, the AI bills and revenue.** fal billed amounts, OpenAI's
   daily bill (Q4: 1), revenue and Stripe's fees, the unit figure, the hidden
   cost ordering, the Costs page.
3. **Every other cost.** The inventory and its CI check, entered costs and
   shares, the vendor bills that can be read, the missing-cost display.
4. **The pause.** Stop and tripwire on unpaid spending, each caller's
   behaviour, the alert, the member message, the live exercise; then the
   launch plan's Phase 11 text, readiness row 4 (Q5: 1), `security-model.md`,
   the Phase 7 plan's farming risk line and a `decisions.md` entry reworded to
   match.

Each is one PR under its own sub-issue of #1427, merged in order.

## Risks and Mitigations

- **A crash mid-call on a call with no receipt** leaves spend visible only in
  the provider's total (Q6).
- **The OpenAI figure is ours, not theirs, without Q4's key.** Labelled.
- **The remainder line mixes development spend with gaps** until billing
  events can be split by key.
- **A false trip pauses pictures.** Paid spending never counts, the level is
  far above normal unpaid spend, and the resume is one button.
- **Entered costs go stale.** A missing or expired entry is shown as missing.
- **Card fraud counts as paid**, and stays so after a refund or dispute
  (Summary item 6).
- **Taking over the SDKs' retries** touches every provider call. Mitigated by
  keeping today's counts and by the mocked-transport tests.

## Questions for David

None open. Answered: Q3 by David's rule (Settled Decisions), Q4: 1, Q5: 1,
Q6: 1.

## Definition of Done

- The Testing Plan passes in CI.
- On the deployed site: a picture's cost appears on the Costs page under
  member pictures and is later filled from fal's bill; every inventory row
  has an amount; the tripwire and the stop have each been exercised and
  resumed.
- The launch plan, `launch-definition.md` row 4, `security-model.md` and
  `decisions.md` say what was built.
- Issue #1307 is closed.
