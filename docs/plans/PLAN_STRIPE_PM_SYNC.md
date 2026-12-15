# Plan — Stop the Stripe mirror's per-customer payment-method sync (Issue #1923)

## Summary for David

1. **Problem.** Every time the app starts, switches between live and test, or an admin presses Full sync, it asks Stripe about every customer's saved cards, one call per customer. Nothing in the product uses the answer. At 100,000 customers that is 100,000 calls each time, spent from the same Stripe allowance checkout uses.
2. **What you get.** Start-up, the live/test switch and Full sync no longer make those calls; every other kind of Stripe record syncs exactly as before. The admin Billing page's sync panel lists seven rows, with no Payment Methods row, and the Full sync button's hover text no longer mentions payment methods. Saved cards still reach our copy of Stripe's data the moment Stripe reports them, and the "your card was updated" email is unchanged.
3. **What it leaves out.** No replacement card count, and no change to checkout, memberships or how Stripe's events are handled.
4. **Questions for David.** None open. Q97 is answered: remove the row.
5. **How you'll check it.** Automated checks confirm that every row finishes after Full sync and that Payment Methods is gone. In UAT you look at the admin Billing page on the dev site and judge whether the sync panel reads clearly at desktop width.
6. **Costs and risks that are yours.** None. Our copy of saved cards may miss a card whose Stripe event never reached us; nothing reads that copy today, which your Q97 answer already accepts.

## Problem

The Stripe mirror's `payment_method` stage costs one Stripe API call per customer: Stripe lists payment methods per customer only (`stripe-replit-sync` `syncPaymentMethods` calls `stripe.paymentMethods.list({ customer })` per customer, 10 at a time; PR #1924's adaptation keeps that shape, scoped to the current account). It runs on every API start-up (`stripeInit.ts` → `backfillEachStage`), on the live/test toggle, and on the admin Billing page's Full sync (`runFullSync`, `SYNC_RESOURCES`). At 100,000 customers that is 100,000 calls per run against the account's shared rate limit.

## Direction

Issue #1923; workstream #1566 (launch readiness). This increment removes the per-customer payment-method requests from the bulk syncs. The remaining stages keep their existing paginated and incremental fetching behaviour.

## Product Intent

API start-up, the live/test mode toggle and the admin Billing page's Full sync no longer ask Stripe about every customer's payment methods. Saved cards keep reaching the mirror through Stripe's payment-method events (the webhook mirror). The admin Billing panel no longer shows a Payment Methods row (David, Q97: 1).

## Must Not Change

- Checkout and memberships, which ask Stripe directly.
- The webhook handling of payment-method events, including the card-updated email (`payment_method.automatically_updated`).
- Every other backfill stage and its order; Checkout Sessions still sync last.
- One failing backfill stage still does not stop the stages after it.
- PR #1924's payment-method adaptation (scoped to the current account; skips a customer Stripe no longer has without marking it deleted) stays in the code.
- The webhook endpoint check still requires every event type the library processes.

## Settled Decisions

- The per-customer cost is inherent to Stripe's API: no account-wide payment-method list.
- Nothing in the product reads `stripe.payment_methods`. Oracle, run on `c2f1ab8`: `git grep -l "stripe\.payment_methods\b"` over `artifacts/*/src` and `lib/**/src`, non-test, returns only `artifacts/api-server/src/lib/stripeSyncRunner.ts` (the panel's count query). The card-updated email reads the event payload (`webhookHandlers.ts:747`), not the table.
- This is not folded into PR #1924.
- Q97 (David, 2026-12-15): remove the Payment Methods row from the admin Billing panel; no replacement count.
- Affected-surface inventory. Oracle: `git grep -n -i "payment_method"` over `artifacts/` and `lib/` at `c2f1ab8`. The bulk-sync class is exactly: `stripeBackfill.ts` (`BACKFILL_STAGES`), `stripeSyncRunner.ts` (`SyncResource`, `SYNC_RESOURCES`, `RESOURCE_TABLES`, the count query, `invokeResource`, `LIBRARY_UNTRACKED` and its status writer), `routes/admin.ts` (the Full sync route's comment), `pages/admin/billing.tsx` (the resource type, label, display order and the Full sync button's title), and their tests (`stripeBackfill.test.ts`, `stripeSyncRunner.test.ts`, `e2e/adminBillingSync.spec.ts`). Every other hit is checkout (`payment_method_types`), payment-intent statuses, the fake account, or the webhook handler — out of class. `lib/api-spec` has no hit, so no API schema enumerates the resource.
- The webhook mirror is independent of the backfill lists: the library's four payment-method event handlers write through `upsertPaymentMethods`, and the endpoint's required events come from `sync.getSupportedEventTypes()` (`stripeInit.ts:179`), which neither list feeds.
- The library's own `syncBackfill({ object: "all" })`, which would include the stage, has no production caller: start-up goes through `backfillEachStage` (`stripeInit.ts:183`). Library tests still exercise it directly (`stripeFakeDriver.test.ts`) and stay as they are.
- Two typed driver stubs also implement the payment-method method and change with the driver interface: `routes.adminStripeSync.test.ts` and `stripeModeToggle.test.ts`; the simulation stub in `routes/admin.ts` and the mode-toggle comments are updated with it.
- Now: remove the stage from the start-up backfill and Full sync, retire its panel row and status, update the tests. Next: none. Never (this increment): checkout or webhook code.
- Ceremony: feature mode, production phase, payments (sensitive). Plan with Astra, David's approval, standard code-review loop, UAT section for the panel change.

## Proposed Design

**The backfill keeps a complete classification of the library's types.** `payment_method` leaves `BACKFILL_STAGES`. Today's compile guard is vacuous: the stage array is annotated with the whole eligible union, so the record it builds can never miss a member (Astra verified with TypeScript 5.9.3 that removing `charge` produces no diagnostic). It is replaced by a real one: the stages are a literal tuple whose members exclude the named skips, and the eligible types minus (stages ∪ skips) must be empty, with `payment_method` the one skip and its reason beside it. A retained type omitted from the stages, a skipped type put back into them, and a type a library upgrade adds are each a compile error (construct: the type-level guard).

**Full sync tracks seven resources.** `payment_methods` leaves the runner's resource type and every structure keyed by it, including the count query branch and the driver method. The runner's own status writer existed only for `payment_methods` (the one resource the library does not self-track); it and its untracked-resource set are removed, since nothing else uses them.

**A retired resource's stored status cannot hold the panel in progress.** `stripe._sync_status` may hold a `payment_methods` row from an earlier run, including a `running` one left by an interrupted run. Today the panel's `inProgress` is true whenever any stored row for the account is `running`, whatever its resource, and that breadth is load-bearing: the library writes running rows for resources the panel does not list (`payment_intents`, `refunds`, `checkout_sessions`), and the mode toggle starts both start-up initialization and Full sync, so start-up work still running keeps the panel in progress after Full sync's own seven finish. After this change the aggregate ignores only `payment_methods` rows; the in-process lock and every other resource's `running` row keep their effect. Construct: the aggregate's exclusion of the retired resource.

**Stored data is left in place.** No migration: existing `stripe.payment_methods` rows and the old status row stay; the webhook keeps upserting rows; nothing reads either. The library-owned table is not dropped.

**The panel follows the server list.** The admin page's resource type, label map and display order lose the entry; the Full sync button's hover text drops "payment methods". The summary line's "N of M resources reported" derives M from the list it renders. The Full sync route's comment is updated to the seven resources.

**PR #1924's adaptation stays installed** on the sync instance, so any future caller of the library's payment-method sync gets the account-scoped, missing-customer-tolerant version.

## Admin/User UX Impact

Admin Billing page, sync panel: seven rows (Products, Prices, Plans, Customers, Subscriptions, Invoices, Charges). Full sync's hover text: "Full backfill — syncs all resources including customers, subscriptions, and invoices" or equivalent, without payment methods. Loading, error and complete states per row are unchanged. No member-facing surface changes.

## Testing Plan

Runner: `pnpm --filter @workspace/api-server test` (node:test against the local test database) and `pnpm --filter @workspace/overhype-me exec playwright test e2e/adminBillingSync.spec.ts --trace off`.

- **Backfill (invariant: the start-up backfill runs exactly the 16 retained stages in order, never the per-customer one, and one failing stage never stops the rest).** The calls made are compared against an independently written expected sequence, not against the stage list under test; a simulated failure moved to a retained stage still lets every later stage run through Checkout Sessions, and the error names only that stage.
- **Full sync (invariant: a full run never asks Stripe for payment methods).** The calls made equal an independently written list of the seven resources in order, and a recorded payment-method call count is zero (a throwing stub alone would be swallowed by the runner's catch).
- **Status (invariant: a retired `payment_methods` row never drives `inProgress`; everything else still does).** A stored `payment_methods` row in `running` does not make an otherwise finished status `inProgress`; a stored `running` row for a tracked resource, and one for `checkout_sessions`, still do (the negative cases).
- **Panel (browser).** The panel renders seven rows and no Payment Methods row; the Full sync button's hover text no longer mentions payment methods; the summary line's count reads "of 7"; Full sync's POST succeeds and drives every row to complete, with completion tied to the click by the run's start time being later than the server's pre-click snapshot (no dependence on client and server clocks agreeing), not by the retired row's stamp.
- **Unchanged.** PR #1924's adaptation tests stay as they are.

UAT: one judgement step, the revised panel reads clearly at desktop width. Full sync's behaviour is covered by the browser test against the real library and the fake Stripe driver, and Full sync writes mirror data, so it is not a read-only `live` check.

## Implementation Steps

1. Backfill: drop the stage; replace the vacuous compile guard with the stage-plus-skip classification; update its test to an independent expected sequence.
2. Runner: drop the resource, its count branch, driver method and the untracked-status writer; exclude `payment_methods` rows from the `inProgress` aggregate; update its tests and the two typed driver stubs, adding the stale-row and negative cases.
3. `routes/admin.ts`: the Full sync route comment, the simulation stub and the mode-toggle comments.
4. Admin page: type, label, order, Full sync hover text.
5. Browser test: seven rows, no Payment Methods, hover text, "of 7", completion by run start against the pre-click snapshot.

## Risks and Mitigations

- **A card attached while a webhook was missed is absent from the mirror.** Accepted under Q97: nothing reads the table. Stripe stays the source of truth for checkout and memberships.
- **A historical `running` row hanging the panel.** Removed by the filtered aggregate, with a test.
- **A future library type silently skipped.** Today's guard does not catch it; the replacement guard does.

## Questions for David

None open. Q97 answered 2026-12-15: remove the Payment Methods row.

## Definition of Done

- The tests in the Testing Plan pass in CI (`Build`, `Test`, `Frontend Test`, `E2E Smoke`).
- On the dev site, the admin Billing panel shows seven rows and no Payment Methods row.
- Exclusion from the backfill is established by the independent-sequence test; start-up logs show only that the backfill completed.
