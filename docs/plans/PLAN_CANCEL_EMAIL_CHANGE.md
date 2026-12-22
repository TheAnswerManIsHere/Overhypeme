# Cancel a pending email change

Acceptance lock: required

## Summary for David

**Problem.** Once you ask to change your email, there's no way to withdraw the request.

**What you get.**
- A **Cancel change** link beside Resend in the yellow notice. One press removes the notice and says "Email change cancelled. Your email is still <your address>."
- Every unopened email-change link sent for your account stops working, resent ones included. Opening one says it is invalid or has expired.
- No password, no signing in again, no "are you sure?".
- If a link was opened before you pressed Cancel, the page shows your new address and does not say the change was cancelled.
- Cancel holds even when a link is opened or resent at the same moment: once the page says cancelled, no earlier link can change your address.

**What it leaves out.** An email already on its way may still arrive, but its link won't work. Asking for a second new address still leaves the first address's link working (next). No email is sent about a cancellation.

**Questions for David.** None.

**Answered on my recommendation.**
- Does Cancel work while the site is read-only? Yes: links already sent still work during a pause, so you can still stop one. Keeping an account that is due for deletion works during a pause for the same reason.
- What if you press Cancel in an old tab when nothing is waiting any more? The page says no change is waiting and shows your current address.
- What if you've since signed in to a different account in another tab? Nothing is cancelled on either account; the page says the sign-in changed and shows the account you're in now.

**How you'll check it.** Ask for a change, press Cancel change, read the message, then open the link from the email and see it refused.

**Costs and risks that are yours.** None. This does touch how email links are confirmed, which is account security, so it needs your approval before I build.

## Problem

Profile's email card shows a pending change with only Resend. `users.pending_email` drives the notice, but each emailed link carries its own destination in `email_verification_tokens.pending_email` and works for 24 hours, so clearing the notice alone would leave working links.

## Direction

Account self-service on Profile ([`accounts-and-auth.md`](../ai-context/accounts-and-auth.md), *Asking for an email change proves it is the owner*). This increment makes a requested change revocable by the member until it is confirmed.

## Product Intent

- PI-1 [increment 1]: The pending-change notice on Profile has a "Cancel change" link beside Resend. One press, with no password, sign-in or confirmation step, removes the notice, keeps the current address, and shows "Email change cancelled. Your email is still <current address>."
- PI-2 [increment 1]: After a cancellation, every unused email-change link sent for that account, to any address and including resent ones, changes nothing when opened and says it is invalid or has expired.
- PI-3 [increment 1]: If a link was opened first, pressing Cancel on a page still showing the notice shows the new address and does not claim the change was cancelled.

## Must Not Change

- MNC-1 [increment 1]: Requesting a change still needs the same proof of ownership, still emails the new address and tells the current one, and the emailed link still changes the address.
- MNC-2 [increment 1]: Resend still sends a working link for a pending change.
- MNC-3 [increment 1]: Requests stay limited to 5 an hour per account.
- MNC-4 [increment 1]: Sign-up verification links work as before.
- MNC-5 [increment 1]: Cancelling sends no email.
- MNC-6 [increment 1]: Cancelling neither uses nor restores any of the 5-an-hour allowance.

## Settled Decisions

- **No fresh proof to cancel** (David, 2026-12-22): cancelling only keeps the address the account already has.
- **Cancelled links are deleted, not marked used.** A used link answers "Email already verified", which would be false; a missing one already gives the agreed invalid-or-expired answer.
- **Revocation is account-wide**, not limited to the address shown, because an earlier request to another address can have a live link.
- **Confirmation does not start requiring a match with the latest pending address.** That would deliver the deferred *next* item by the back door.
- **Allowed in read-only mode**, on the precedent of `POST /users/me/deletion/cancel`: `/auth/verify-email` stays open during a pause, so refusing Cancel would leave a member unable to stop a live link. The ordinary account-eligibility gate applies; a support viewing stays read-only.
- **Producers and consumers of change links**, from `git grep -n emailVerificationTokensTable -- artifacts/api-server/src ':!*__tests__*'` and the callers of `sendVerificationEmail`: request (`routes/users.ts`), member resend and confirmation (`routes/localAuth.ts`), admin resend (`routes/adminMemberSupport.ts`, already under the member's row lock). Data retention and the privacy purge only delete rows.
- **Now:** the above. **Next:** a second request retiring the first address's link. **Never:** a cancellation email.
- **Ceremony:** full, plus security review of the diff; no schema change.

## Proposed Design

**One account-level cancel operation.** An authenticated write scoped to the session's own account. In one transaction, under the account's row lock, it clears the pending address and deletes all of that account's unused email-change links. Registration links (no pending address) and other accounts' links are untouched. It answers with the account's address after the operation and whether a pending change was cancelled.

**The account row lock is the one ordering point**, so a cancellation and any competing path happen one after the other:

- *Confirmation* re-reads its link under that lock and consumes it in the same transaction as the address change. A link deleted meanwhile gives the invalid-or-expired answer; one used meanwhile gives today's already-verified answer. Today the link is read before the transaction and marked used after it, so a confirmation already in flight could change the address after Cancel had reported success.
- *Request* writes the link and the pending address together under the lock. Today these are separate writes. Proof, limits, the uniqueness check, both emails and the response are unchanged.
- The notice to the current address goes to the address read under the lock, so a confirmation just before it cannot send the notice to the old inbox.
- *Member resend* re-reads the pending address under the lock before creating a link. If the change has gone, it sends no change link and never says one was sent.
- *Admin resend* already does this and is unchanged.

An email already queued may still arrive after a cancellation; its link does not work.

**Lock order** is account row first, then links, on every path.

## Admin/User UX Impact

- **Pending notice:** "Cancel change" sits beside Resend, with the same weight; it does not appear on the unverified-address notice, which shares the component. It wraps cleanly at phone width and is reachable by keyboard with a visible focus.
- **Working:** both links are inert while the cancel is in flight.
- **Cancelled:** the notice goes, the agreed message shows, and any earlier "sent" message is cleared. Focus moves to the message rather than being lost with the notice. An address typed but not sent is kept.
- **Already confirmed:** the card shows the new address and says the link had already been opened, so the email is now that address.
- **Nothing waiting** (cancelled in another tab): says no email change is waiting and names the current address.
- **Signed in to another account since:** nothing is cancelled; the card refreshes to the account now signed in and says the sign-in changed.
- **Overlapping answers:** a resend that finishes after a cancellation never puts its "sent" message back.
- **Failed or unknown result:** the shared failure wording, never a success message; the profile is re-read so the card shows the real state, and Cancel can be pressed again.
- **Admin:** the member sheet reads the same pending address, so it clears itself.

## Security, Permissions, and Validation

Only the signed-in owner can cancel, for their own account; the session alone decides which account can change. The action also names the account whose notice was pressed, and a mismatch with the signed-in account is refused with nothing changed on either; that name can only prevent a write, never select another account. Someone holding a signed-in browser could cancel the owner's change, which only keeps the existing address. The route is classified in the eligibility and read-only gates' tables and carries the standard CSRF and origin checks. Tokens and addresses are not logged.

## Testing Plan

**Acceptance (locked, browser).** At least one test per item, against the production-mode stack, whose captured mail gives the real links. The acceptance shard gets that stack beside its dev stack, with the specs that need it run as their own job, reporting into the same evidence artifact; the auth and loop suites do not start running there. MNC-1 to MNC-4 start `required`; the PI items, MNC-5 and MNC-6 start `pending`, each cancelling inside its obligation step. PI-2 covers links to two different addresses and a separately resent link. MNC-6 cancels partway through the five requests and shows exactly the remaining ones succeed. MNC-5 reads the captured mail for both the current and the new address; because that mail arrives after a delay, the server suite also proves nothing is queued.

**Server, against the real test database.** Invariants:
- After a successful cancel, no link created before it can change the address, whichever way it interleaves with confirmation, request, member resend and admin resend. Overlaps are forced with held locks, not timing.
- A confirmation that wins is reported as not cancelled, with the new address.
- Cancel touches no registration link and no other account; a second cancel is harmless.
- Naming a different account from the signed-in one is refused, and both accounts' pending links still work.
- Cancel queues no mail and leaves the request allowance as it was.
- Signed-out, suspended and support-viewing callers are refused; read-only mode lets it through.

**Card.** Each UX state above, including that a failure never shows success, and a resend answered after the cancellation.

Existing suites for email change, verification and resend pass unedited except where they name an internal order of writes. Runners: `docs/tests/TESTING.md`.

**UAT.** One short manual step for whether the notice reads well; the rest is asserted.

## Implementation Steps

1. **Acceptance PR:** this plan, the manifest, the specs, and the production-mode stack on the acceptance shard.
2. **Increment 1, one PR:** the cancel operation and the coordinated paths, the Profile link and its states, the server and card tests, `accounts-and-auth.md`, and the items promoted to `required`.

## Risks and Mitigations

- **Confirmation is the path every email change and sign-up uses.** The change is confined to the email-change branch and consuming its link; MNC-1, MNC-2 and MNC-4 are locked before the build.
- **A lock held across a slow step.** Password checks and mail delivery stay outside the lock; queuing an email inside the resend transaction is as today.

## Questions for David

None.

## Definition of Done

- In the product, a member can request a change, cancel it, and see the emailed link refused.
- All acceptance items are `required` and passing; the Testing Plan's suites pass.
- `accounts-and-auth.md` describes cancellation and the ordering rule.
