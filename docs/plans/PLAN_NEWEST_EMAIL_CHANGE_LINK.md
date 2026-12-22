# A new email-change request ends the earlier links

Acceptance lock: required

## Summary for David

**Problem.** Ask to change your email to one address, then to another, and the first address's link still works for 24 hours. Opening it moves your account to the address you replaced.

**What you get.**
- Asking again ends every unopened change link from your earlier requests, resent ones included. Opening one says it is invalid or has expired, and your address stays as it was.
- The newest request's link still changes your address.
- Asking again for the same address works the same way: the earlier link stops, the new one works.

**What it leaves out.** Resend is not a new request, so the links it sends and the one before them all keep working. An email already on its way may still arrive with a dead link. Nothing on screen changes.

**Worth knowing.** Earlier links end as soon as the new request is saved. If its email is delayed or never arrives, they stay dead; Resend sends another for the waiting change.

**Questions for David.** None.

**Answered on my recommendation.** None.

**How you'll check it.** On the dev site, ask for a change to one address, then to another. Open the first email's link and see it refused, then the second and see your address change.

**Costs and risks that are yours.** None. This is account security, so the plan needs your approval before I build.

## Problem

`startEmailChange` adds a link and overwrites `users.pending_email`, but leaves earlier links in `email_verification_tokens`. Each link carries its own destination and confirmation follows the link, so a replaced request can still move the account for 24 hours.

## Direction

Account self-service on Profile ([`accounts-and-auth.md`](../ai-context/accounts-and-auth.md), *A pending change can be cancelled*). This increment makes the newest request the only one that can change the address.

## Product Intent

- PI-1 [increment 1]: After a member asks to change to one address and then to another, every unused link from the first request, resent ones included, changes nothing when opened and says it is invalid or has expired; the account keeps its current address and the second change is still waiting; the second request's link then changes the address.
- PI-2 [increment 1]: After a member asks again for the same new address, the earlier request's link is refused in the same way and the newest request's link changes the address.

## Must Not Change

- MNC-1 [increment 1]: Resend still sends another link for the waiting change, and the earlier link to that address keeps working.
- MNC-2 [increment 1]: A change link works for 24 hours and not after.
- MNC-3 [increment 1]: A single request still needs the same proof, still emails the new address and tells the current one, and its link still changes the address.
- MNC-4 [increment 1]: Cancelling still ends every unused change link.
- MNC-5 [increment 1]: Sign-up verification and signing in work as before.

## Settled Decisions

- **Ended links are deleted, not marked used**, as cancelling does: a used link answers "Email already verified", which would be false.
- **Every earlier unused change link goes, whatever its address** (David, 2026-12-22, agreed with the scope).
- **A resend is not a request** (David, same). Neither the member's nor an admin's resend ends anything.
- **Confirmation does not start requiring a match with the pending address.** Removing the links is enough, and a match rule would be a second source of truth for which link is live.
- **One producer needs the rule.** `git grep -n emailVerificationTokensTable -- artifacts/api-server/src ':!*__tests__*'` and the callers of `sendVerificationEmail` give the request (`startEmailChange`, one caller), the member's and the admin's resend, and sign-up. Only the first starts a change.
- **A password reset or an admin's address edit leaving a change link working** is Issue #2088, not this plan.
- **Now:** the above. **Next:** nothing. **Never:** an undo for a completed change.
- **Ceremony:** full, plus security review of the diff. No migration; if one turns out to be needed, stop and tell David.

## Proposed Design

`startEmailChange` already runs in one transaction under the account's row lock. Inside it, before the new link is written, it deletes the account's unused email-change links: the same set cancelling deletes, from one shared definition so the two cannot drift. Sign-up links (no pending address), used links and other accounts' links are untouched.

The existing ordering rule (account row first, then links, and confirmation re-reads its link under the lock) settles every overlap:

- *Request first, then an earlier link's confirmation in flight:* the link is gone; the current address stays and the new change is waiting.
- *Confirmation first, then the request:* the earlier address becomes the account's, and the new change waits against it, as today.
- *Two requests at once:* the later one's link is the only one left.
- *Resend, then a request:* the resent link goes too. *Request, then a resend in flight:* the resend is for the new address, as today.
- *Saving the request fails:* the earlier change and its links remain intact. Once it is saved, earlier links stay invalid even if its email is delayed or fails to arrive; both emails are queued after the save, as today, and Resend works for the waiting change.

A request refused before this point (no proof, over the limit, address in use) ends nothing.

## Security, Permissions, and Validation

No new route or permission. Ending the links sits behind the proof of ownership a request already needs.

## Testing Plan

**Acceptance (locked, browser), on the production-mode stack.** New specs for PI-1, PI-2 (`pending`) and MNC-1, MNC-2 (`required`), signed in as the seeded ordinary accounts, because that stack allows ten sign-ups an hour and nine are used. Each test that changes an address uses its own account copy, so none breaks another's sign-in. MNC-2 first checks the emailed link was issued for about 24 hours, then moves its expiry in the marked test database to show it accepted while valid and refused after. MNC-3, MNC-4 and the sign-up half of MNC-5 map to the tests already locked for the cancel feature that prove them; the sign-in half gets its own test through the real form.

**Server, against the real test database.** Invariants: after a successful request, no earlier change link can change the address, in every overlap above, forced with held locks; sign-up links, used links and other accounts are untouched; a refused request ends nothing.

Existing suites pass unedited except where one asserts that an earlier link survives a second request. Runners: `docs/tests/TESTING.md`.

**UAT.** One short manual pass by David on the dev site with real emails; the rest is asserted.

## Implementation Steps

1. **Acceptance PR:** this plan, the manifest and the specs.
2. **Increment 1, one PR:** the change, the server tests, `accounts-and-auth.md` and any member help that says otherwise, and the pending items promoted to `required`.

## Risks and Mitigations

- **A member asks twice and opens the first email.** They get the invalid-or-expired page while the newer email holds the working link. That is the agreed behaviour.

## Questions for David

None.

## Definition of Done

- In the product, a second request leaves only its own link working.
- All acceptance items are `required` and passing; the Testing Plan's suites pass.
- `accounts-and-auth.md` no longer says an earlier link survives a second request.
