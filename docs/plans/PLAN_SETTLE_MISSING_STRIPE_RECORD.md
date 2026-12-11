# Plan — settle a membership record whose Stripe object no longer exists

Workstream: Issue #1820. Scope agreed with David 2026-12-10 (Q2: 1, Q3: 1).

## Summary for David

1. **Problem.** Sometimes our records point to a Stripe subscription or lifetime payment that Stripe no longer has (for example after a switch of Stripe account). The daily Stripe check flags it, but no admin button can settle it. The member's Cancel button also says "No active subscription found" while their panel says Legendary is active.
2. **What you get.**
   - On a member's Billing tab in Admin, an item saying Stripe doesn't have the subscription or payment gets an **End this record** button. You give a reason. Before anything changes, the site asks Stripe again; if Stripe has the object, or doesn't answer, nothing changes and you're told why.
   - Ending it stops that record giving access, recalculates the member's tier (they keep Legendary if they have another valid source), and adds one entry to their History tab naming you, the record and your reason. No email is sent.
   - The check stops flagging this ended record as missing (that item, and any earlier one about the same record, close for good), and the daily check keeps finishing normally. Other payment problems stay visible — including a warning that a member is billed twice. The payments health alert clears unless other problems are still open.
   - A member who presses Cancel, Reactivate or Switch plan on such a record sees, inside the dialog they are using: "We couldn't find this subscription at our payment provider. Contact support and we'll sort it out." Nothing is changed for them. If Stripe is merely unreachable, they get a "try again" message instead of today's misleading one.
3. **What it leaves out.** Credit purchases Stripe no longer has (credit packs and membership-invoice credits); those keep today's behaviour.
4. **Questions for David.**
   - **Q4: If Stripe ever has an ended record's object again (for example an old Stripe account is reconnected), should the record stay ended?** 1. Yes, ended stays ended; the member regains access by buying again or by an admin grant. 2. No, it comes back to life when Stripe shows it again. Recommendation: 1 — an admin's decision shouldn't be undone silently by a later sync, and reconnecting an old account is something you would do deliberately and could follow with grants. **Answered: Q4: 1 (David, 2026-12-11).**
5. **How you'll check it.** On the dev site, on a test account whose record points at a Stripe object that doesn't exist, you press End this record and judge whether the warning, the reason prompt and the result read clearly; and on Profile you press Cancel on such a record and judge the message. Whether items close, stay closed and reach History is proven by automated tests.
6. **Costs and risks that are yours.** Under Q4: 1, ending is permanent. No paid runs.

## Problem

A membership source (`membership_entitlements`, a `stripe_subscription` or `stripe_lifetime_payment` row of the active mode) can name a Stripe object the account does not have — a previous Stripe account or sandbox, or a deleted object. Then:

- The Stripe check records an `unverifiable` item ("Our record names … which this Stripe account does not have … decide what the record should say") and re-raises it on every complete run, keeping the payments component of the health check unhealthy. No admin action can settle it; the only remedy today is a direct database write (done once on dev for Issue #1820's report).
- A member on such a subscription who presses Cancel gets "No active subscription found": `retrieveSubscription` catches every error and returns null, and `getMutationTarget` turns that into `none` (observed on dev 2026-12-10: `StripeInvalidRequestError`, `resource_missing`, 404).

## Direction

Launch's payment-integrity line (the automatic Stripe check, decisions.md 2026-12-03): every finding the check cannot repair has a human action that settles it. This increment makes the "Stripe does not have this object" finding settleable for both membership source kinds.

## Product Intent

- On a check item for a membership subscription or lifetime payment that Stripe confirmed it does not have, an admin can **End this record** with a reason. The record stops granting access, the member's tier is recomputed, and one History entry records the admin and the reason.
- The item closes and the check never re-raises it — the daily run and the member re-check alike, including a run that read the source before the admin acted. The payments health component clears when no other item remains open; unrelated items (e.g. credit purchases from the same old account) stay open. A separately confirmed billing problem (e.g. two billable subscriptions) stays reportable even when it names the ended record's object, and the check keeps completing normally.
- A member pressing Cancel, Reactivate or Switch plan (preview and submit) on a confirmed-missing subscription sees exactly: "We couldn't find this subscription at our payment provider. Contact support and we'll sort it out." Nothing is mutated.
- Both record kinds (Q3: 1). No member email (Q2: 1).

## Must Not Change

- A source whose Stripe object exists — or whose lookup is inconclusive — cannot be ended this way; it stays with the existing repair, cancel and refund flows.
- Cancel, reactivate and switch never act on anything Stripe does not confirm; a temporary Stripe failure keeps today's generic retry message, distinct from the confirmed-missing one.
- Admin grants and their revoke, refunds, disputes and the removal brake behave as today.
- Credit purchases are untouched.

## Settled Decisions

- Test-mode sources grant nothing while live mode is on (#454); the action acts within the active mode only.
- **One visible History entry, from the member audit log.** The History tab reads `admin_actions` for the member and only `admin_grant`/`admin_revoke` from `membership_history` (adminMemberSupport.ts historySql). The ending is recorded once with `recordMemberAction` (record kind, object id, reason) in the ending's transaction, plus the provenance columns on the source; no `membership_history` row.
- The check's automatic repairs stay as decided 2026-12-03 (verified automatic removals within the brake). A missing object is never repaired automatically; ending one is a person's act.
- **Representation (C1):** an explicit, set-once administrative ending on the source — not a `canceled`/`refunded` lifecycle Stripe never reported. The source row is retained (history is append-only).
- **Ended is permanent (David, 2026-12-11, Q4: 1).** No later Stripe refresh revives an ended source; access afterwards comes from a new purchase or an admin grant.
- **Eligibility is confirmed absence of that exact object, re-verified at submit (C2)** with the shared `resource_missing` classifier, never inferred from an item's wording.
- Affected-surface inventory: the mutation-target class is the four member routes calling `getMutationTarget` (`git grep -n "getMutationTarget(" artifacts/api-server/src` → 4 call sites + definition, stripe.ts:846, 901, 969, 1058). The "reads membership sources for qualification" class is `qualifySource` (one function, membershipState.ts:133) fed by `loadSourceSnapshots` and the check's `readLocal`; both read the ending through it.
- Now: the admin action, item closure and non-reopening, the member message. Next: nothing. Never: automatic ending of a missing object.
- Ceremony: full feature path; payments are sensitive, so `/overhype-migration-review` for the schema change.

## Proposed Design

**The ending, on the source.** `membership_entitlements` gains `admin_ended_at`, `admin_ended_by_admin_id` (FK users, ON DELETE SET NULL), `admin_ended_by_admin_label`, `admin_ended_reason`. Constraints: all four null or (`admin_ended_at`, label, reason) all non-null; only on `stripe_subscription` / `stripe_lifetime_payment` rows. `admin_ended_at` is set-once in the existing immutability trigger, like `dispute_loss_revoked_at`. `qualifySource` gains a first rule: an ended source does not qualify (reason `admin_ended`). Because `loadSourceSnapshots`, `recomputeMembership`, `selectMembershipSubscription` and the check's `qualifies` all go through `qualifySource`, every reader agrees by construction. Every writer that refreshes a source from Stripe leaves the four columns untouched (they are not in its update set), so a webhook or repair cannot clear them; the trigger enforces it.

**The admin action.** `POST /admin/stripe/check/items/:itemId/end-record` (requireAdmin, reason required, rate-bounded like repair). Server-side:
1. Load the item; require it open, of the active account and mode, `kind = unverifiable`, and its `objectId` the `provider_ref` of exactly one non-ended source of this member of the active mode. Otherwise refuse, nothing changed. (Whether the item says the object is absent is not authority; step 2 is.)
2. Retrieve that exact object (subscription or payment intent by source type) through the verified client of the active mode. Present → refuse ("Stripe has this object; use the repair"). Any error other than `resource_missing` → refuse ("Stripe could not be reached; try again"). Mode changed since load → refuse.
3. One transaction, in the repository's lock order — the member's user row first (as `recomputeMembership` and the Stripe applies take it), then the source row, then the finding lock below: set the ending only if `admin_ended_at IS NULL` (a retry or double click finds it set and returns the already-ended outcome with no second entry); `recordMemberAction` (record kind, object id, reason); `recomputeMembership`; resolve the open items of the superseded kinds whose object is this source's `provider_ref` — the selected `unverifiable` one and any older one (e.g. `unreadable`). Billing-problem findings (e.g. duplicate billable subscriptions) and items about other objects — invoices, credit purchases, disputes — are untouched.
Works whether or not the source still grants access.

**Never re-raised, and the check still completes.** Ended sources stay in the check's local records as recorded identities — reverse discovery still recognises their objects (and, for a lifetime source, its checkout), so reconnecting an old account cannot report them as unrecorded purchases. What changes:
- The ours→Stripe comparison does not reconsider an ended source's entitlement (no lifecycle, missing-object or unreadable finding about it).
- An ended subscription absent from Stripe's completed subscription enumeration does not enter the fallback invoice lookup, so the run does not hit Stripe's missing-parent 404 and is not marked incomplete; the daily run and the member re-check both complete, and unrelated repairs and resolutions proceed. A subscription Stripe actually returns keeps its invoice and dispute checks even if its local source is ended.
- **Superseded findings only.** Settlement closes the source's missing-object finding and earlier findings it supersedes about the same object (`unverifiable`, `unreadable`, lifecycle/"differs" findings). Findings that report an independently confirmed billing problem — e.g. two billable subscriptions for one member, whose finding may name the ended source's object — stay reportable; the ending governs access only and cancels nothing at Stripe.
- For a run that read the source before the ending, settlement and finding recording share one lock protocol: both take a transaction-scoped advisory lock keyed on (account, mode, object id), recording taking its batch's keys in sorted order; recording re-reads the ending state under the lock and does not insert or reopen a **superseded-kind** finding for an object whose source is ended. Whichever commits first, no superseded finding about an ended source is open afterwards. The member re-check uses the same compare and record path.

**The member message (C3).** `retrieveSubscription` distinguishes confirmed absence (`resource_missing`) from other failures; `getMutationTarget` gains `{ kind: "missing_at_provider" }`. All four routes answer it with status 409, `code: "missing_at_provider"` and the exact sentence. Any other retrieval failure is no longer swallowed into `none`: it reaches the routes' existing payment-error handling (generic "Unable to … Please try again."), a deliberate correction of today's misleading answer. The Profile panel shows the server's sentence **inside the open confirmation dialog** (cancel, reactivate, switch), which stays open; today the error banner sits behind the dialog. An ended source no longer qualifies, so after an admin ends it the tier recompute hides the controls.

**Admin UI.** On the Billing tab's open check items, an item eligible by step 1's binding whose sentence the existing `namesAbsentObject` helper reads as "Stripe does not have it" (the server computes an `endable` display flag; the fresh lookup at submit is the only authority; no new stored field) shows **End this record**, opening a dialog with a required reason and the sentence "This stops this record giving access and can't be undone. Stripe is asked once more first." Results: ended (the item disappears, tier refreshes), already ended, refused with the server's reason. The source card shows "Ended by <admin> on <date>: <reason>". The busy state is the button's own spinner.

## Data Model and Migration Impact

One additive migration: four nullable columns, two CHECK constraints, the trigger function replaced to add set-once on `admin_ended_at` (and its label/reason once set). No backfill; existing rows are all "not ended". Idempotent (`IF NOT EXISTS` guards, `CREATE OR REPLACE`). Rollback: drop the columns and constraints and restore the previous trigger function, safe only while no row is ended; with ended rows, rollback would revive access and is refused by the runbook. Row states: not ended (every existing row; behaviour unchanged), ended (excluded from qualification and the check), partial (impossible by the all-or-none CHECK).

## Admin/User UX Impact

As in Proposed Design. Member: one new error sentence on four actions. Admin: one button, one dialog, three result states, one line on the source card and the History entry's wording ("Ended record of missing Stripe subscription <id> — <reason>", or "lifetime payment"). Member: the sentence shows inside the active dialog.

## Security, Permissions, and Validation

- Admin only; reason text bounded; item id integer-validated; per-admin rate limit.
- The server alone decides eligibility (C2): item ↔ source binding, active mode and account, re-verified absence through the verified client. The client's `endable` flag is display only.
- Set-once ending enforced by the trigger, not by convention.
- Audit: one member audit entry (feeds History) and the source's provenance columns, both in the ending's transaction.

## Testing Plan

API tests (`pnpm --filter api-server test`, fake Stripe):
- Ending a subscription source and a lifetime source each removes their access, recomputes the tier, writes exactly one History row, resolves the item, sends no email.
- Another qualifying source keeps the member Legendary.
- A source already granting nothing can be ended.
- Refusals change nothing: object present; lookup fails with a non-missing error; item not unverifiable; item of another mode or member; already-resolved item; already ended (idempotent, no second History row).
- Non-reopening, under real overlap: two concurrent transactions (settlement and a recording batch that read before it) in both commit orders leave no open superseded finding about the ended source.
- After ending a missing subscription, a full run and a member re-check both **complete** (coverage advances), raise nothing about it, make no invoice lookup for it, and an unrelated repairable finding in the same run is still repaired.
- Reconnected account with two billable subscriptions whose newest source is ended: the duplicate-billing warning is raised and stays open; the ended source grants no access.
- An older `unreadable` item about the same object closes with the ending; items about other objects (credit packs, membership-invoice credits) stay open; payments health clears only when none remain.
- An ended lifetime source's checkout is still recognised by reverse discovery (no "unrecorded purchase").
- History: the History endpoint and the rendered tab show exactly one entry with the admin, the record kind and the reason.
- The trigger refuses clearing or changing `admin_ended_at`; refresh paths leave the columns untouched.
- Member routes: cancel, reactivate, switch-preview, switch-plan each answer 409 `missing_at_provider` with the exact sentence on `resource_missing`, and the generic retry error on another failure; no Stripe update is called.
Frontend tests (`pnpm --filter overhype-me test`): the button shows only with `endable`; the dialog requires a reason; result states render; with the cancel and switch dialogs open, the missing-at-provider sentence is inside the dialog.
UAT: judgement only — the warning, reason prompt and result wording, and the member's message in its dialog — on a dev test account seeded with a record naming a non-existent Stripe object (the setup line creates it; the account from Issue #1820 was already changed by hand and is not relied on).

## Implementation Steps

1. Migration + schema columns + trigger; `qualifySource` rule; migration review.
2. Check: skip ended sources' entitlement comparison and invoice fallback; the shared lock and superseded-kind guard in settlement and `recordFindings`; `endable` on items.
3. Admin route and transaction.
4. Member routes: the third target outcome.
5. Admin UI and panel message.
6. Tests throughout; one PR.

## Risks and Mitigations

- **Ending the wrong record** — mitigated by server-side binding and re-verification at submit; refusal on any doubt.
- **A Stripe outage mistaken for absence** — only `resource_missing` qualifies, per the shared classifier.
- **Permanence** — stated in the dialog and to David (Summary item 6).

## Definition of Done

- The Testing Plan passes in CI.
- On the dev site, a seeded test record naming a missing Stripe object can be ended from its Billing tab, and the member-facing message shows in its dialog.
- The PR carries the oracle, the UAT section and the migration review.
