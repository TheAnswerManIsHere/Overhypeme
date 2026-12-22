# The "Verify your email" link signs you in

Acceptance lock: required

## Summary for David

**Problem.** Opening the verification email in a browser that isn't signed in asks for the password again. The window left on "Check your email" has a button that seems to do nothing.

**What you get.**
- One click on "Verify your email" signs you in, in any browser or on any device, and set-up opens. No password, no extra button.
- The password chosen at sign-up keeps working. Only a reset you ask for, or your own change, replaces it. That includes signing in with Google or Apple before verifying, which wipes it today.
- A Google or Apple account you signed up with stays connected.
- "Check your email" says to click the link and that you can close the window. The old button is gone. If you leave the window open, it changes by itself to say you're verified, with a "Continue here" button. It never starts set-up on its own. Resend and sign out stay.
- After set-up you land back on the page you signed up from.

**What it leaves out.** A code in the email, and links for signing in at other times.

**Questions for David.** None.

**Answered on my recommendation.**
- Does the link work more than once? Once your address is verified, none of the verification emails can sign you in again. Opening one where you're already signed in to that account carries on. Anywhere else, it offers Sign in.
- What if a mail service opens and runs the link before you do? That can use it up. You can still carry on in the original window, or sign in with your password, Google or Apple.
- If you're signed in to a different account in that browser? The link signs you in to the account it was sent for, and set-up shows its address.

**How you'll check it.** On the dev site, sign up in one browser and open the email in another. See set-up open at once and the first window change by itself. Then sign out and sign in with your original password.

**Costs and risks that are yours.** You've already accepted this one: if someone signs up with another person's address, the password they chose still works after the real owner clicks the link. This is sign-in code, so the plan needs your approval before I build.

## Problem

`GET /auth/verify-email` verifies a new address only for a request already signed in to the account; otherwise `VerifyEmail.tsx` asks for the password (Issue #1714). On the dev site on 2026-12-22 an invited member's link was refused this way, and two checks from the waiting window found the address unverified and showed nothing. Separately, a first Google or Apple sign-in to a never-verified account clears its password, other identities and sessions.

## Direction

Stands alone: sign-up friction found with a real invited member before Seed. Issue #2104. This increment makes the emailed link sufficient to finish signing up.

## Product Intent

- PI-1 [increment 1]: Opening a live sign-up link in a browser with no session verifies the address and opens set-up signed in to that account, with no password asked and nothing else to press.
- PI-2 [increment 1]: After PI-1, the password chosen at sign-up still signs in to the same account.
- PI-3 [increment 1]: An account created with Google or Apple and verified through its emailed link still signs in with that same provider. When a verified Google or Apple sign-in first attaches to an account whose address was not verified, the account's password still signs in and any other connected provider stays connected.
- PI-4 [increment 1]: "Check your email" has no "I've clicked the link" button, and says a link was sent, to click it, and that the window can be closed.
- PI-5 [increment 1]: With that window left open, verifying in another tab, browser or device changes it by itself to say the address is verified. It stays on that page, and "Continue here" goes to set-up, or to the page the person signed up from when set-up is already finished.
- PI-6 [increment 1]: Once the address is verified by any route, no sign-up link signs anybody in. Opened where the person is signed in to that account, it carries on to set-up or their page; elsewhere it says the address is already verified and offers Sign in.
- PI-7 [increment 1]: Opened in a browser signed in to a different account, a live link leaves the browser signed in to the link's account, and set-up shows that account's address.

## Must Not Change

- MNC-1 [increment 1]: An invalid or expired link, or a suspended account's, verifies nothing and signs nobody in.
- MNC-2 [increment 1]: An email-change link behaves as today.
- MNC-3 [increment 1]: A password reset replaces the password and ends the other sessions, and on a never-verified address still ends the identities connected before it.
- MNC-4 [increment 1]: An unverified account still cannot act.
- MNC-5 [increment 1]: Set-up returns to the page the person signed up from, whichever browser the link was opened in.
- MNC-6 [increment 1]: "Send the link again" and "Sign out" on "Check your email" work as before.

## Settled Decisions

- **Owning the inbox is owning the account; the sign-up password survives** (David, 2026-12-22, Q2: 2). Supersedes Issue #1714's Q1: 1 and Q2: 2. Claude's dissent, overridden in words: a person who signed up with someone else's address keeps a working password, and any session or identity they made, after the owner verifies or attaches Google or Apple. Recorded in `decisions.md` with increment 1.
- **No confirming button on the link page** (David: "signed into the account immediately").
- **The waiting window is driven by the server's answer, not by browser messaging**, because the link is often opened on another device. It does not move into set-up by itself, so two windows never run set-up side by side.
- **First verification ends every sign-up link's power to sign in**, whichever route verified the address (link, Google, Apple, an admin). A longer life was considered and dropped after Astra's first assessment: a session made from a replayed link would outlive set-up, and loading the page without running it does not redeem the link.
- **A link only ever signs in for the address it was sent to.** Sign-up links do not record their address, so issuing one, redeeming one and changing the account's address all take the account's row lock; issuing re-reads the address under it and creates nothing if it has changed or is verified; changing the address ends outstanding sign-up links. Existing accounts' addresses are written in two places (`git grep -nE "\.update\(usersTable\)" -- artifacts/api-server/src ':!*__tests__*'`, read for `email`): the confirmed email change and the admin's member edit.
- **The admin edit's leftover email-change links stay Issue #2088's.**
- **Now:** the above. **Next:** a code in the email. **Never:** discarding a sign-up password silently.
- **Ceremony:** full, sensitive tier, plus security review of the diff. No migration.

## Proposed Design

**Redeeming a sign-up link is one transaction** under the account's row lock: re-read the link and the account, refuse if the link is gone, used or expired, the address is already verified, or the account is suspended; otherwise verify, end the account's sign-up links, read the stored return page, and create the session. The cookie is set after commit. A failure leaves nothing half done; of two overlapping clicks one signs in and the other is answered "already verified".

| Link | Address | Answer |
|---|---|---|
| unused, unexpired | unverified | verifies, signs in, opens set-up |
| any | verified | already verified, no session made: carries on if signed in to that account, else offers Sign in |
| expired | unverified | expired; offers a new one after signing in |

**Links already out when this ships** predate the locking rule, so they are checked before the new behaviour becomes available in each environment: find outstanding sign-up links of unverified accounts whose address an admin changed while those links could be live (24 hours; the member audit records the change). If there are any, retire them, asking David first on a shared database, or wait for them to expire. No admin edits an unverified member's address across the changeover, and the result is confirmed afterwards. Email-change links are excluded.

**The sign-up page stays on the account until set-up completes.** Verification returns it without clearing it, so opening the link again while signed in and part-way through set-up still finds it; completing set-up clears it. An email-change link never reads or clears it.

A browser signed in to another account ends signed in to the link's account; the new session replaces the old cookie and any stored Bearer credential, which the server prefers over a cookie. A failed redemption leaves the existing sign-in alone, and a support viewing keeps its own restrictions. Set-up shows the account's address before asking anything. The password form, its `POST` route and the `PASSWORD_TO_VERIFY` answer are removed with their rate-limit and gate entries.

**Provider attach** (`resolveProviderSignIn`, step 3) keeps attaching on a verified claim and verifying the address, and stops ending the holder's ways in. `endUnprovenWaysIn` stays for the password reset, its one remaining caller.

**The waiting window** asks the existing email-status route every few seconds while visible and at once when it becomes visible again. A failed read is retried and changes nothing on screen. The answer names the account and address it is about, and both must match the ones the window opened with: a session that has ended or belongs to another account never shows the verified state and never continues into the other account's set-up. "Continue here" uses the return page already in that window's address. Someone who arrives already verified is sent on, as today; only a change seen while waiting shows the confirmed state, and no other refresh of the signed-in user may move the window on.

**A provider sign-up whose address the provider did not vouch for** saves its return page on the account like an email sign-up does, so MNC-5 holds for it in a fresh browser.

## Admin/User UX Impact

Waiting: "We've sent a link to <address>. Click it to verify your email. You can close this window." Then: "You're verified. Carry on in the window that just opened. You can close this one.", with "Continue here". Sending, failed-send and maintenance states stay. Member help (`docs/manual/help/signing-in.md`) and its generated copies stop naming the removed button.

## Security, Permissions, and Validation

The link becomes a sign-in credential: 32 random bytes, stored hashed, 24 hours, bounded by the table above. It is never logged: when mail is not configured the sender logs a message's text, link included, and stops doing so for verification mail as it already does for invites. The email says the link signs you in and to keep it private. The page removes it from the address bar once redeemed. Suspension is checked under the lock. Opening someone else's link signs you in to their account; that is inherent in a link that signs in with no further step, and is why set-up shows the address.

## Testing Plan

**Acceptance (locked, browser), on the production-mode stack**, with two independent browser contexts for PI-1 and PI-5. That stack allows ten sign-ups an hour and nine are used, so cases that do not test registration use prepared unverified accounts, not a raised limit. MNC-2 maps to locked tests that already prove it; MNC-3 gets its own, because none covers a reset. PI-5 is shown both before and after set-up finishes elsewhere, and MNC-5 for an email sign-up and a provider-created account, including reopening the link part-way through set-up.

**Server, against the real test database.** Invariants: no link outside the table's first row makes a session; overlapping redemptions, and redemption or issuance against suspension, reset and an address change, in both orders, never sign in a wrong or suspended account; a reset still ends the other sessions and, on a never-verified address, the identities connected before it; no verification link reaches a log. The #1714 expectations David reversed are rewritten; its reset, suspension and unverified-claim cases stay. `authJourney.spec.ts` stops expecting the password prompt, and `routes.localAuth.test.ts` stops expecting the return page to be cleared at verification.

**UAT.** One manual pass on the dev site with a real email on two devices. Runners: `docs/tests/TESTING.md`.

## Implementation Steps

1. **Acceptance PR:** this plan, the manifest and the specs.
2. **Before increment 1 merges:** the check on links already out, on the dev database; again before a publish, on production.
3. **Increment 1, one PR:** the server and both pages, the tests, `accounts-and-auth.md`, `decisions.md`, the Manual and member help, and the items promoted to `required`.

## Risks and Mitigations

- **A squatter keeps a way in after the owner verifies.** Accepted by David. Profile lists sign-in methods, and a reset replaces the password and ends other sessions.
- **A link opened inside a mail app's own browser signs in there, not in the person's usual browser.** "Continue here" in the first window, and the unchanged password, both cover it.

- **A preview that runs the page uses the link up.** The person then sees "already verified" and signs in with the password they just chose. How often mail apps do this is unmeasured.

## Questions for David

None.

## Definition of Done

- In the product, a link opened on a second device opens set-up signed in, and the first window says so by itself.
- All acceptance items are `required` and passing; the Testing Plan's suites pass.
- `decisions.md` and `accounts-and-auth.md` state the new rule and no document still says the link needs the password.
