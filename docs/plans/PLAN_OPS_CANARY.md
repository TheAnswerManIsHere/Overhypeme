# Plan — Operations watch, Phase 1: canaries for quiet platform changes

Workstream: Issue #1970. Tier: production phase, full ceremony, `sensitive` (the payment webhook path).

## Summary for David

1. **Problem.** The development address was switched to private (you did not do it; who or what did is unverified), Stripe's deliveries stopped arriving and nothing told anyone; a UAT run found it about 17 hours later. Today's payment alert only fires when Stripe holds an event we missed, so on a quiet day a broken connection looks healthy.
2. **What you get.**
   - Every hour, production asks Stripe to send it a harmless test event (a note changed on a dummy customer that can never buy anything). If that event has not arrived about 15 minutes later, your phone rings: "Production: Stripe's hourly delivery check failed." While the checks are running normally, a break is noticed roughly 15 to 75 minutes after it starts (an estimate; the Seed rehearsal measures it).
   - Every hour, production also knocks on the development site's payment address from outside. Replit's sign-in redirect rings your phone as "Development: Stripe cannot reach the payment address". An answer it cannot read rings as "Could not check development Stripe delivery". A development app that is confirmed asleep rings nothing; Operations says "asleep, not checked", and if it has been uncheckable for seven days running you get one push saying so.
   - While the development app is awake it runs the same test event against its own Stripe sandbox and reports a failure to your phone itself. Production's knock also notices a development check that has stopped running. The development app often sleeps within minutes, so its own check only runs while someone is using it; the knock is what covers it asleep.
   - Each failure rings once and stays quiet until a real pass clears it. If the place that remembers "already rung" is unavailable, a failure may ring again an hour later; the check never stays silent because of it. (As today, a push still depends on Sentry and Pushover being up.) If the product cannot establish that a test event would reach only this site, the test does not run and that itself rings. When production's own check fails or stalls you get its named push, and the existing general "downtime" alarm may ring as well.
   - Admin → Operations gains a "Stripe delivery checks" block: for each check, its last attempt, last pass, state and the reason.
   - A reachable address is not the same as a proven delivery: only the signed test event proves Stripe can deliver. The knock catches the redirect while development sleeps.
3. **What it leaves out.** No automatic repair; the AI responder, the daily patrol, and checks of other quiet paths (outbound email, AI vendors, expiry dates) are later phases. In real-payment mode the test event stays off until Q2 is settled and proven.
4. **Questions for David.**
   - **Q2: when real payments begin, must the hourly check continue to prove that Stripe can deliver to the live site?**
     1. Yes (recommended by Astra and me). Both sandbox checks are proven before Seed. Before the switch to real payments I verify the live check cannot send anything to another business and prove it works; if that cannot be done safely, the remaining choice comes back to you before the switch.
     2. No. The production test event stops at the switch. Checks of actual payment events continue, but a quiet delivery failure can again go unnoticed.
5. **How you'll check it.** Before your publish, on the dev site: Operations shows the block with a passing test event; at a time we pick you switch Private preview on and I run the knock once by hand to show it reads "redirect" (no push yet, because production does not have the code). After your next publish: the same switch makes your phone ring naming development, a forced failure rings for each environment, and each clears. The Seed fault-injection afternoon repeats it and measures the timing.
6. **Costs and risks that are yours.** No new vendor and no paid AI run. One new small database table (easily rolled back). The checks send real Stripe sandbox events and real pushes to your phone, which cannot be recalled. One new, narrowly filtered alert rule in Sentry for the development check; I create it if my access allows, otherwise it is a two-minute step I walk you through. Until your next publish, nothing knocks on the development site from outside. No disagreement with Astra is left open.

## Problem

Issue #1961 (closed; diagnosis comment of 2026-12-16): from 2026-12-16 06:38 UTC every Stripe delivery to the dev app was answered `307` by Replit (Networking → Private preview on, not by David) until a UAT step failed about 17 hours later. Nothing alerted because (a) the unprocessed-event comparison (`operationalHealth.ts`, `compareStripeEvents`) is healthy when Stripe holds no expected event, (b) the webhook route reports only failures after signature verification, and (c) nothing polls the dev environment.

## Direction

`launch-definition.md` readiness row 8 and Launch Phase 16's outcome. This increment makes one thing true: a break in Stripe's ability to deliver to either environment is noticed within about an hour on a day with no payments, without anyone looking.

## Product Intent

1. A scheduled check exercises the Stripe webhook path end to end in development and in production: a real Stripe-signed event is sent, and the check passes only when the product processed it as a delivery.
2. A failed check reaches David's phone by the existing route (Sentry to Pushover), and the push names the environment and the path.
3. A check that could not be run or could not be judged counts as a failure, never as a pass.
4. The checks' state is visible on Admin → Operations beside the existing sources.
5. The canary is a small table of checks, so another path is a row; this phase ships the Stripe webhook path and names the quiet paths left for next.

## Must Not Change

- Stripe webhook processing semantics. No member association, sale, entitlement, Hypium, payment or revenue record results from the canary, in either mode.
- No canary event reaches another business, unconditionally, provisioning included. The heartbeat provisions and emits only when, at that moment, no destination other than this deployment's own endpoint can receive its events.
- The Phase 16 alert route and its rule that no database write gates an alert; the verdict of `/api/health/alerts` for its existing parts.
- The existing payment evidence stays truthful: mirrored counts, the missed-events list, replay and the audit show canary events as what they are.
- The 2026-10-28 ownership-tag decision: the canary customer carries `STRIPE_APP_TAG` like every customer the app creates, plus a distinct canary marker, and no member id.
- How background jobs are claimed, leased and resumed.
- No vendor beyond Sentry, Pushover, PostHog and GitHub Actions. No automatic recovery.
- A dev app confirmed asleep or stopped is not reported as a broken webhook.

## Settled Decisions

- Q1: 1 (David, 2026-12-17): the responder is post-Seed; the canary comes before Seed. Scope agreed by David 2026-12-17.
- Phase 16: Sentry detects, Pushover rings, Sentry email backs up; one uptime check on the free plan, whose push is generic and whose detail is on Operations; Prometheus and Grafana rejected.
- Development has its own Stripe sandbox (Issue #1029, Q34: 1). The live account is Overhype.me's alone by policy (`decisions.md`, 2026-10-28); that is a policy, not a verified destination inventory.
- **The checks run inside the product** (agreed with Astra, round 1). Stripe is the outside sender; production is always on, holds the credentials and the alert route, and its recurring tasks are watched for stalling. Phase 16 measured production timers continuing overnight; deployed verification of the real cadence is kept, because Replit's Autoscale guidance warns background work can pause.
- **Each failure has one reporting owner** (agreed with Astra, round 2). An environment reports its own heartbeat failure directly; production's probe reports interception, an unreadable development address and a stalled development check. One added Sentry rule carries the development heartbeat's source from the development environment to the phone; ordinary development errors stay quiet.
- **Affected-surface inventory.** Classes and their oracles, each a table a CI test already holds: in-process recurring timers (`TIMER_SITES`), operational alert sources (`SOURCES`), parts of the health verdict (`operationalHealth.ts`). This plan adds rows to each.
- Now: the Stripe webhook path, both environments. Next: Phases 2 to 4 on Issue #1970; canary rows for outbound email, AI vendors, expiry dates. Never: an agent with free-form write access; automatic publish, rollback, restore or money movement.
- Tier: production phase, `sensitive`.

## Proposed Design

**Facts the design rests on (read 2026-12-17).** The webhook route answers `400 {"error":"Missing stripe-signature"}` to an unsigned POST (`app.ts:203-209`). `stripe-replit-sync` 1.0.0 handles `customer.created` and `customer.updated`; the domain handler records such an event `ignored_unhandled`, and the audit marks a replay apart from a delivery (`webhookHandlers.ts`, `EventSource`). `compareStripeEvents` flags any supported-type event older than 15 minutes that is not processed, reading all account events before filtering. The daily check against Stripe replays missed events. `taskScheduler.ts` supports an earlier follow-up run and runs in each server process. From outside, a dev app with Private preview on answered `307` even when stopped; asleep it answered `404` with its API confirmed down; a bodyless `502` can also mean a restart or failed boot (`replit-environment.md`). Replit documents that development addresses can change.

**One check table** drives scheduling, judgement, alert sources and the Operations block. Two rows ship.

**Row 1, the heartbeat (every environment, same code).**

- **An attempt has an identity**: environment, verified account, mode and scheduled hour. The marker written to the canary customer's metadata is that identity; the write carries a Stripe idempotency key derived from it. Across server instances and retries one hour yields at most one event.
- **Emit** through the client and mode returned together by `getVerifiedStripeClient()`, never a separate mode read. A successful update request leaves the attempt pending; it proves nothing.
- **Judge that attempt**, first on a follow-up run a few minutes after emission (a delivery normally lands in seconds, and development seldom stays awake fifteen minutes), where only a pass can be concluded, and finally at the delivery threshold (about 15 minutes after emission): find the Stripe event whose snapshot carries this attempt's marker on the canary customer, and require that event's id to have a webhook-originated completion in the audit. Missing event, missing completion, replay-only completion, failed emission, or evidence that cannot be read fails the attempt. An earlier success never satisfies a later attempt. A later genuine pass clears the failure.
- **Restart and sleep.** Production resumes an outstanding attempt after a restart and judges it; if it cannot establish the outcome, that is a failed check. Development keeps a signed completion already recorded before it slept; an attempt interrupted by sleep without enough evidence is "interrupted, not judged", never a broken webhook. In both, an existing failure stays until a genuine pass clears it: pending, interrupted and refused attempts clear nothing. A fresh attempt waits for the next scheduled hour, because the hour is the idempotency identity. A check that has never produced a judgement is overdue after its startup allowance.
- **The canary customer** is one durable identity per account: its id is stored in the result record after an idempotent creation, never rediscovered by Stripe search, which is not immediately consistent. It carries `STRIPE_APP_TAG` and a canary marker, and no payment method, subscription or checkout. Stripe's idempotency keys expire after about a day, so a creation that succeeded remotely but lost its local write gets a controlled recovery of the one dedicated customer in implementation, never a second customer.
- **Isolation gate, every time.** Before provisioning or emitting, the task establishes that the verified account and mode have the expected enabled endpoint at this deployment's address (reusing `checkOperatorWebhookEndpoint`) and that no other destination can receive the canary's events. An incomplete inventory, a changed destination or an unreadable configuration prevents emission and is a named check failure. A previous successful verification is diagnostic evidence only. Which Stripe inventory covers the accounts in use (webhook endpoints, paginated; the newer event destinations) is established against both real sandboxes in implementation. Stripe documents that Connect platforms and installed applications with account access can receive events without appearing in either list, so before provisioning on an account the implementation also establishes, from the account's configuration and access arrangements, which connected platforms and installed apps, if any, can receive customer events. If the available evidence cannot establish isolation, the operation is refused and the check failure reported; if isolation cannot be maintained on an account, the event mechanism is reconsidered before anything is sent. In live mode the task refuses to emit until the hardening Q2: 1 calls for; that refusal is "not running in live mode", shown on Operations, and is the one non-pass that rings nothing.
- **Alerting.** A failed attempt raises this environment's heartbeat source, titled "Production: Stripe's hourly delivery check failed" or "Development: Stripe's hourly delivery check failed" (neutral, because the cause may be a refused send or unreadable evidence; the reason is in the detail and on Operations). It is raised by the task itself, before and independently of the result write.

**Row 2, the development probe (runs in production; development sleeps).** Hourly, one unsigned POST to the development webhook address, never following a redirect, plus a GET of development's `/api/healthz` as corroboration and, when the app answers, of the canary part of development's `/api/health/alerts`.

| What production sees | Reading | Alert (raised from production) |
|---|---|---|
| the route's own `400` missing-signature body | reachable; then read the canary part | none, unless the canary part says the development check is overdue: "Development: Stripe's hourly delivery check has stopped running". A failing development heartbeat is development's own to report |
| any `3xx` on the webhook address | intercepted before the app (the #1961 failure), asleep or not | "Development: Stripe cannot reach the payment address" |
| healthz answers but the webhook route does not give its `400` | app up, route missing | same alert as intercepted |
| the measured asleep/stopped signature on both addresses | confirmed asleep: "not checked" | none; one push after seven days continuously uncheckable |
| anything else, a timeout, a refused connection | could not be judged | "Could not check development Stripe delivery" |

- The asleep/stopped signature is **measured during implementation** for four states (awake, stopped, intercepted, wrong address) and recorded in `replit-environment.md`. Only a signature observed for a stopped app and distinguishable from a wrong address counts as "confirmed asleep"; `503` is not assumed. If no reliable signature exists, every non-`400`, non-`3xx` answer is "could not check" and rings, and that noise trade comes back to David before merge.
- The seven-day push covers an address that changed and now looks asleep forever.
- The development address is one configured value. `dev-site.md` stays its home for people; a check holds the two equal.

**The canary part of the health verdict.** `operationalHealth` gains one part, `canary`, with state and a count only, like the others: unhealthy when this environment's heartbeat is failing, or its newest judged attempt is older than two cadences (the task stopped). In production this feeds the one uptime check as a fallback. In development it is what production's probe reads. The health evaluation that already runs and hands every verdict to the health-transition recorder also raises the named report for an overdue check ("Production: Stripe's hourly delivery check has stopped running", and the same for the development probe), with the same episode behaviour, so a stalled check is named whenever the API can answer and even when another part is already unhealthy. The live-mode refusal and a development attempt interrupted by sleep are not unhealthy; an unverified destination inventory is. **Waking is not stalling:** development gets an allowance to complete its first eligible check after a start, and time asleep never counts toward "overdue"; an earlier genuine failure stays visible through that allowance; a check still overdue while the app is awake rings. A production probe that confirms development asleep is a completed probe. The public part distinguishes overdue from currently failing; production reads it even when another part makes the address answer 503, and a missing or unreadable canary part is the "could not check" alert. The new part is added to the health-transition record and the Operations health labels, which enumerate parts explicitly.

**Episodes.** Each alert source is one fixed title and fingerprint per environment and check. A repeated alert is suppressed only when the recorded evidence establishes that the same failure has continued, attempt by attempt (the hourly identity makes a gap recognisable). An unreadable record, a gap in the expected results or an uncertain recovery never suppresses a fresh failure. Reporting is independent of the result write; an uncertain history can produce a duplicate push. A genuine pass re-arms the source. An outstanding attempt whose record is lost, and whose outcome cannot otherwise be established, is a failed check. The reporter stays best-effort as Phase 16 accepted: storage failure never suppresses a report, but a Sentry or Pushover outage can still lose a push.

**The result record.** One small table, one row per check: outstanding attempt, last attempt, last pass, state, reason, the canary customer id and the destination verification. Additive migration; empty means never checked; no backfill. It is diagnostic storage off the alert path, on the health-transition record's precedent. Operations shows missing, stale or unreadable rows as such, independently of its other sections.

**Canary entries in existing payment evidence.** Mirrored customer counts include the canary customer; a missed canary event appears in Billing's missed-events list and can be replayed by an admin or the daily check. These stay truthful. Where an operator could take one for a member payment (the missed-events list, replay history), the entry is labelled as the delivery check's.

**Deliberately absent.** No outside runner, no Sentry Cron monitor, no second outside observer.

## Data Model and Migration Impact

One additive table for the result record (rows keyed by check id). No change to existing tables, no backfill, no reprocessing. Rollback: the previous release ignores the table. Row states: absent (never checked), pending attempt, passed, failed, not running, interrupted. Classified in `tableClassification.ts` and the retention schedule (current state only, no history kept). Built under `overhype-migration-review`.

## Admin/User UX Impact

Operations gains the block. Every state has copy a person can act on, for example "Replit answered with a sign-in redirect: Private preview may be on (Repl → Networking)". Billing's missed-events and replay lists label canary entries. No member-facing change.

## Security, Permissions, and Validation

- The probe's targets are fixed configured addresses, not request input; it sends no credential and reads status and a short body prefix.
- The canary part of the public health address shows a state and a count, no ids.
- The canary customer is created and updated with the app's existing Stripe key through the bounded `StripeApi` interface, extended together with its fake.
- The Operations block is behind the existing admin guard.

## Testing Plan

Runner commands per `docs/tests/TESTING.md`. Invariants with their negative cases, through the `StripeApi` fake and its signed-delivery facility:

- An attempt passes only on its own marker's event arriving as a delivery; unprocessed, replay-only, an earlier success, a failed emit and unreadable evidence each fail it.
- One event per scheduled hour under concurrent instances and retries.
- Production judges an attempt across a restart, and an unestablished outcome fails; a development attempt interrupted by sleep is unjudged; no pending, interrupted or refused attempt clears an existing failure.
- No provisioning or emit when the destination inventory is incomplete, changed or unreadable, including an account verified earlier whose destinations then change; none in live mode.
- A development heartbeat failure is reported even when its result write fails; a failure after a pass whose write was lost is reported, not suppressed; a lost outstanding attempt fails.
- Development waking after an overnight sleep with a normal pending check raises nothing; a timer stopped while the app is awake does.
- No provisioning when isolation from connected platforms and installed apps cannot be established.
- Financial and entitlement records are unchanged by provisioning, heartbeats and replays of them; canary entries are labelled in Billing.
- The probe's readings, including a redirect that is not followed and the measured asleep signature; the seven-day push.
- Alerts: one per episode, re-armed on recovery, still raised when the result record is unavailable; no database write gates one.
- The canary health part: failing, overdue and unverified destinations are unhealthy; the live refusal and a sleep-interrupted attempt are not. An overdue check raises its named report from the health evaluation, and the health-transition record names the part.
- Operations block assertions for every state (frontend tests), not manual steps.
- `live` lane after merge, dev: a real signed heartbeat passes in the Development Sandbox; with Private preview on at an agreed time, the probe run once from the session reads "intercepted" (this proves classification only). After David's publish: a real signed pass in the Production Sandbox; a real named push for each environment, the development heartbeat's proven separately from the Private preview push; a stopped check while its app stays reachable; recovery and re-arming; the time from fault to push measured. The deployed proof stays outstanding on the issue until the publish and the Seed fault-injection afternoon establish it (one new row on its run sheet).
- UAT, judgement residue only: the wording of the pushes and of the Operations block.

## Implementation Steps

1. Migration and the result record; the check table; alert sources; the canary health part.
2. The heartbeat task: provisioning, isolation gate, attempt identity, judgement, restart rule.
3. The probe task and its measured classification; `replit-environment.md` updated with the measurements.
4. Operations block and Billing labels; the Sentry rule for the development heartbeat, verified on the account.
5. Docs: the runbook's alert list; Manual chapter 12 at the batched harvest.
6. Post-merge: sync and the dev `live` checks; production checks after David's publish.

## Risks and Mitigations

- **A noisy alert trains David to ignore his phone.** One push per episode; confirmed sleep never rings; the ambiguity rule is measured before merge.
- **Production's probe needs production published with this code.** Until then nothing knocks on development from outside; development's own heartbeat alert works once its Sentry rule is configured.
- **Event volume.** At most 24 hourly updates a day per environment by construction (attempt identity), plus the one customer creation, far below the comparison's page ceiling.
- **Background work pausing on Autoscale.** A paused heartbeat goes stale and the uptime check rings; the deployed cadence is verified after publish.

## Questions for David

- **Q2** (Astra's C1): when real payments begin, must the hourly check continue to prove that Stripe can deliver to the live site? 1. Yes, recommended by both: prove both sandbox checks before Seed; before the switch, verify the live check cannot send anything to another business and prove it works; if that cannot be achieved safely, bring the remaining choice back before the switch. 2. No: stop the production test event at the switch; checks of actual payment events continue, and a quiet delivery failure can again go unnoticed. The sandbox build proceeds on either answer.

## Definition of Done

- The Testing Plan's invariants pass in CI.
- Dev `live` checks pass: a real signed delivery, the Operations block, and the intercepted reading with Private preview on.
- The production-side evidence is listed as outstanding on Issue #1970 with what will establish it.
- The intended behaviour can be exercised in the product: David can see each check's state on Operations, cause a failure, and see it clear.
