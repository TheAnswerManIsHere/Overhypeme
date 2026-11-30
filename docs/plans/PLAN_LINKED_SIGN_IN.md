# Plan — Linked sign-in methods and the "Last used" badge (Issue #846)

## Summary for David

1. **Problem.** Signing in with Google or Apple finds your account only by email. If the provider holds a different address, or Apple hides it, you land in a brand-new second account. And Profile refuses to connect a provider whose email differs.

2. **What you get.**
   - Once Google or Apple is connected to your account, it always opens that account, whatever email it carries. That includes Apple's Hide My Email.
   - On Profile you can connect Google or Apple whatever its email is. You confirm it's you first: your password if you have one, otherwise a sign-in from the last 10 minutes. You can disconnect one as long as another way in remains.
   - A Google or Apple sign-in we don't recognise now stops on a screen instead of creating an account: "Already have an account? Sign in and connect it", or "Create a new account". Signing in there with any way in you already use connects the new one to that account, after you confirm (with your password, if the account has one).
   - A method you disconnected stays disconnected. Signing in with it later does not quietly reconnect it, even though its email matches; you reconnect it from Profile.
   - The sign-in screen marks the method this device last signed in with as "Last used". It is stored on the device only.
   - Accounts already linked today keep working. Each is upgraded the next time it signs in, or with a "Confirm" button on Profile.
   - A Google or Apple sign-in can no longer be finished in a different browser from the one that started it.

3. **What it leaves out.** Merging two accounts that already exist, and changing the account's email from a provider. Both are *next*.

4. **Questions for David.**
   - **Q1: older links whose provider email has since changed.** An account linked to Google or Apple before this change upgrades automatically when the provider's email still matches. If it no longer matches, the person gets back in another way: their password, their other provider, or a password reset sent to the email on the account. If none of those works, this release offers no other way back, and hand-help from support is the fallback.
     1. Accept that limit.
     2. Ask for another recovery route now. That is a new mechanism and widens the scope.

     **Recommendation: 1.** Before launch these accounts are few (the post-merge check counts them), and any new recovery route is itself a takeover risk that needs its own design.

5. **How you'll check it.**
   - Connect a provider whose email differs from your account's, sign out, and sign in with it.
   - Sign in with a new provider and use "Already have an account?".
   - Disconnect a provider.
   - See "Last used" on the sign-in screen.

6. **Costs and risks that are yours.**
   - No AI spend.
   - Q1's limit, if you accept it.
   - Once this ships, it can't simply be switched back. Going back to matching by email alone would ignore disconnections and which account owns which Google or Apple login. A defect after release is fixed by a corrective release, never by putting the old sign-in back.

## Problem

On 2026-11-03 David signed in on the live site with Google and with Apple, using a personal address, and each landed in a new account instead of his existing one. Accounts match by email only:
- `upsertUser` (`artifacts/api-server/src/routes/auth.ts`) selects the account by `users.email`.
- No provider subject is stored: `users.google_linked` and `users.apple_linked` are booleans (`lib/db/src/schema/auth.ts:30-31`).
- The Profile link callback refuses a provider whose email differs (`link_error=email_mismatch`).
- Apple's Hide My Email splits accounts the same way.

## Direction

Launch Phase 5's outcome: "an account is a verified, consenting, age-known identity that can leave cleanly" (Issue #795). This increment makes true that **one person keeps one account, however they sign in**: a provider identity, once connected, is the key to an account, independent of its email.

## Product Intent

Agreed by David, 2026-11-03.

1. A person reaches the same account whichever sign-in method they use (password, Google or Apple), even when the provider's email differs from the account's, Apple's Hide My Email included.
2. A signed-in member can connect Google or Apple to their account from Profile whatever email the provider holds, after proving they own the account: their password, or, for an account with no password, a sign-in from moments before. They can disconnect one, as long as at least one way in remains.
3. A Google or Apple sign-in that would create a new account first offers "Already have an account? Sign in and connect it", and never silently creates a second account for someone who has one.
4. The sign-in screen marks the method this device last used with a "Last used" badge, kept on the device only.

## Must Not Change

- A first-time provider sign-in whose verified email matches an existing account still reaches that account (Phase 5 S7). An unverified provider email never attaches to an existing account (S20).
- Every sign-in door still refuses a suspended account, and still creates its session through `createSignInSession` under the share lock.
- Verify, then onboard, then act; the gate's table; deletion and suspension.
- The bootstrap admin email, and the dev-admin login (Phase 15 redesigns it). Phase 15 increment 2 has since landed the redesign (POST only). This plan leaves that route exactly as it now stands.

## Settled Decisions

- "Last used" is device-only, Clerk's pattern (David, 2026-11-01).
- Deletion re-authenticates with the password or a fresh provider sign-in (David, 2026-10-30). The same standard of proof applies to connecting. "Fresh" is the deletion route's existing `FRESH_SIGN_IN_MS` (10 minutes) against the session's `signedInAt` (`accountDeletion.ts:21`). This plan reuses that constant rather than defining a second window.
- **One proof rule for every explicit connection**, from Profile or from the new-account step:
  - An account with a password needs a password confirmation, made on this session within `FRESH_SIGN_IN_MS`. A password login made during the step's journey supplies it.
  - Only an account without a password may rely on its session's `signedInAt` within `FRESH_SIGN_IN_MS`.
  - Completion re-checks the proof against the session and the target account's current state.

  This is the agreed standard, unchanged (Astra, assess 1, C3). A password account that signs in through its other provider is still asked for its password.
- **An identity is keyed by provider and the provider's subject (`sub`), never by email.** Google documents `sub` as stable across email changes; Apple's is stable within the developer team (Astra, scope 0, citing both providers' documentation). The provider's email is stored on the identity as a contact fact only.
- **An account may hold more than one identity of a provider.** S7 must keep reaching the account for a first-time identity carrying the account's verified email, even when another identity of that provider is already connected. A one-per-provider cap would send that sign-in to the new-account step, where Create refuses the taken email (Astra, assess 1, C2). Profile lists each connected identity with its email. Deletion and sign-in guidance name providers, as today.
- **A disconnected identity stays disconnected.** It is never reattached by the S7 email rule. Signing in with it takes the unrecognised-identity path, and reconnecting it is an explicit connect from Profile. This follows from the agreed "disconnect" and from S7's *first-time* qualification (Astra, scope 0, C2). It is not a new product choice.
- **The sign-in and Profile surfaces read one derived list of an account's methods**: password, each connected identity, and each unconverted legacy provider. Profile, password-login guidance, deletion re-authentication and disconnect all read that one list (C1).
- **Every provider journey is bound to the browser that started it** (C5; RFC 9700 §2.1.1). This hardens the OAuth start and callback, which the plan touches anyway. Password sign-in is untouched.
- **One release.** The migration and the whole feature ship together. A server-only first step would have produced behaviour that neither today's code nor the finished feature has (C4).
- **Recovery after release is forward-only.** A defect is fixed by a corrective release that keeps subject resolution and the connection records. Reverting to email-only code is not a rollback: it ignores ownership and disconnections, and an unlink made under it would clear only the flag, which restored code would then contradict (C4).
- **Ceremony:** a production-phase feature in a sensitive subsystem (auth, account takeover). The full plan loop, the standard code-review loop with a security lens, and the migration review for the schema.
- **Affected-surface inventory.** Class: every read or write of a provider association.
  - Oracle: `git grep -nE "googleLinked|appleLinked|google_linked|apple_linked"` over the tracked set, plus `node scripts/map.mjs dependents lib/db/src/schema/auth.ts#usersTable` for TypeScript users. The grep was run on 96c8526.
  - Product code it found, the scope's sites: `routes/auth.ts` (upsert, link callback, `/link/:provider`), `routes/localAuth.ts` (password-login guidance at :299, `unlink-provider` at :873), `routes/users.ts` (Profile read at :97, :164), `routes/accountDeletion.ts` (`confirmWith`, re-auth), and `lib/db/src/schema/auth.ts`.
  - Also found: `rebuild-snapshots.ts` (migration history, untouched) and test fixtures.
  - The builder reruns both oracles at the head and lists any new hit in the PR.
- **Now / next / never.** Now: as agreed (identities by subject; subject-first lookup; connect and disconnect; the "Already have an account?" step; the badge; carrying over existing links). Next: merging existing accounts; changing the account email from a provider. Never (this plan): signing in with an identity the account never connected; any change to password sign-in itself.

## Proposed Design

### Binding each provider journey to its browser (C5)

- The OAuth state store (`oauth_pending_states`, Postgres) stays, and gains a binding.
- Each `/login/:provider` and `/link/:provider` start sets a random per-journey value in a cookie that is HTTP-only, `Secure` and `SameSite=None`, and stores the value's hash on the state row.
  - It is `SameSite=None` because Apple's callback is a cross-site POST, which would not carry a `Lax` cookie.
  - The cookie authenticates nothing on its own.
- The callback refuses when the cookie is absent or its hash differs, with `error=session_expired`, as a missing state is refused today. It clears the cookie either way.
- A link journey also requires that the browser's current session belongs to the state's account.
- The popup shares its opener's cookies, so it is unaffected.

The result: an unused callback URL forwarded to another browser yields no session, no pending identity and no link.

### Resolution: one rule, applied at every provider callback

A validated provider sign-in (ID token checked as today: PKCE, nonce, state, plus the binding above) yields `(provider, sub, email, email_verified, names)`. The account is resolved in this order, and nothing is written before the order decides:

1. **Connected identity.** A connected identity row for `(provider, sub)` names its account. The sign-in reaches that account, whatever the email.
2. **Disconnected identity.** A disconnected row for `(provider, sub)` skips step 3 and goes to step 4.
3. **First-time email match (S7 / S20).** No row exists for `(provider, sub)`, and an account holds this email:
   - Unverified claim: refused as today (S20).
   - Verified claim on an account that has not disconnected this provider while it was unconverted (below): the identity is recorded as connected to that account. The sign-in proceeds as today, including verifying an unverified account (S7), whether or not another identity of this provider is already connected.
   - Verified claim on an account that disconnected this provider while it was unconverted: step 4.
4. **Unrecognised identity.** Nothing is created. A *pending provider identity* is stored (below), and the browser goes to the "Already have an account?" step.

**Recording an identity during an ordinary sign-in is part of signing in, not an action.** That covers steps 1 and 3: a legacy conversion, an S7 first attach, the `last_sign_in_at` update.
- It applies the same refusals sign-in applies today: suspended, `isActive`, and `createSignInSession`. S20's unverified-claim refusal applies only where an unseen subject would attach through an email match (step 3).
- It does not apply the eligible-actor gate or read-only mode. An account on its way to verification, onboarding, an age or Terms re-ask, or a pending deletion still signs in exactly as today.

**Authentication by subject is separate from verification by email (C6).**
- A validated, connected subject signs into its recorded account whatever the provider now says about its email, verified or not. Once the subject identifies the account, the email is no longer the credential.
- A provider's verified claim for a *different* address never verifies the account's stored email. Only a verified claim for the account's own address does, as S7 does today.
- The account's verification and onboarding gates stay authoritative.

**The explicit acts (create, and connect through either callback or pending completion) carry the full checks at the write (C3):**
- account proof under the one rule;
- suspension;
- the target's eligibility under the gate's table;
- read-only mode.

These are re-checked when the write happens, not only when the journey starts. The eligibility and read-only middlewares let the callbacks through as recovery routes (`requireEligibleActor.ts`, `readOnlyGate.ts`), so they cover none of this.
- A refused connect leaves the pending attempt in place until it expires, and sends the member to the matching account-state screen (verify, onboarding, Terms or age re-ask, deletion pending, or maintenance).
- Ordinary sign-in and incidental S7 or legacy recording keep their existing recovery exceptions.

### Pending provider identity: the step before creation

- A pending identity is a short-lived server row, created only at resolution step 4. It holds the provider, `sub`, email, `email_verified`, the sanitised names, the journey's safe `returnTo`, and an expiry.
- It is bound to the browser by an HTTP-only, `SameSite=Lax` cookie holding a random token; the row stores only the token's hash.
  - The step page reads the pending identity only through that cookie.
  - Its email is shown only to the person who just completed the provider sign-in, in that browser.
- It **expires** with the OAuth pending state's lifetime (`PENDING_TTL`, 10 minutes). An expired one shows "That sign-in expired. Try again." with the provider button to restart.
- It is consumed only by a completion that commits. A refused completion (wrong password, email already taken, identity connected meanwhile) leaves it in place until it expires, so the person can choose again.
- The `returnTo` and the `signup=<provider>` attribution are carried through the step, the other-provider sign-in and the password-reset detour.

The step offers two choices:

- **"Sign in and connect it"** (primary). The person signs in to their existing account in this browser.
  - They use any existing way in: their password, or any provider identity already connected (or legacy-linked) to the account, including another identity from the same provider. That sign-in resolves through steps 1 and 3 only, and must reach an existing account.
    - If the sign-in is itself unrecognised, it creates nothing, says so, and does not replace the original pending identity or start a second create journey.
    - The original pending identity stays in place through that sign-in.
  - A confirmation then names both: "Connect Google (x@example.com) to your Overhype.me account?"
  - Confirming connects it under the one proof rule:
    - A password account that signed in here with its password already has its proof.
    - A password account that signed in with a provider is asked for its password on the confirm screen.
    - For a passwordless account, the sign-in just made is its proof.
  - The target is always the session's account, never an id the browser supplies. The pending identity proves nothing about which account is the target.
  - A "Forgot password" link is on this path. The reset link goes to the email stored on the account, and sets a first password for a provider-only account (`localAuth.ts`, `forgot-password`, #800). Someone who can use none of these ways in is Q1's limit.
- **"Create a new account."** This creates an account with today's new-account values: the S7 verification, `registeredUnderOnboarding`, the read-only refusal (`ReadOnlySignupError`) and the Phase 16 `signup=<provider>` attribution. It then continues to `/onboard`, exactly as a provider sign-up does today. It is an insert, never today's email upsert: if the email already belongs to an account, it refuses and points to "Sign in and connect it".
- Leaving the page, or the expiry, creates nothing.

**Completion is one transaction (C3).** Create and connect each:
1. claim the pending row;
2. re-check that `(provider, sub)` is connected to no account;
3. write the account (create only), the identity and the legacy flag;
4. delete the pending row;
5. create the session.

All of this commits together. `createSignInSession` takes an optional caller transaction, and keeps its suspension check under the share lock inside it. A uniqueness conflict or any failed write rolls everything back: no new account, no partial connection, no session.

When two browsers complete the same identity, one commits. The other gets `connected_elsewhere` (or "an account already uses this email") and nothing else.

The popup flow reaches the same step: the callback page sends the opener there instead of to `/onboard`, under the same per-response CSP nonce (Phase 15 increment 3d).

### Connecting from Profile

- Connecting requires proof under the one rule:
  - An account with a password confirms it, through a POST that records the proof time on the server session and shares the login rate limit.
  - An account without one needs a session `signedInAt` within `FRESH_SIGN_IN_MS`. Otherwise it gets "Sign in again to connect", with its existing providers, as deletion does.
- `/link/:provider` refuses without proof inside the window, and the link callback checks again.
- The link callback **no longer compares emails**. It attaches `(provider, sub)` to the session's account when the identity is connected to no other account and the account is not suspended. Connecting an identity already connected to this account gives `already_connected`.
- An identity connected elsewhere is refused with "That Google account is connected to a different Overhype.me account" (`link_error=connected_elsewhere`). It is never moved. Moving it is account merging, which is *next*. This is the consequence David was told for his own two accounts.
- An identity that is only *disconnected* from another account may be connected here. The explicit, proven connect is the deliberate act the disconnect rule asks for.
- **Every ownership change is one atomic transition (C2).** Profile connect and pending completion share it:
  - a first attach is an insert that the unique index arbitrates;
  - a reconnect of an existing row is a conditional update that applies only while the row is still disconnected, or a locked re-check.
  - A losing request sees the new owner and refuses with `connected_elsewhere`. It changes no flag, creates no account and consumes no pending attempt.
- **An unconverted legacy provider gets "Confirm" on Profile.** It is the same proven link flow, allowed while the legacy flag is set. It records the `sub` without disconnecting first, so a provider-only account can convert its last method.

### Disconnecting

- Disconnect acts on one identity, and marks it disconnected rather than deleting it, so resolution step 2 sees it.
- For an unconverted legacy provider, which has no `sub` yet, it records the disconnection per account and provider. That record is what step 3's "disconnected while unconverted" reads.
- The rule "at least one way in remains" counts the derived methods: password, each connected identity, and each unconverted legacy provider.
  - It is decided and written in one transaction holding a row lock on the user, so two concurrent disconnects cannot each see the other's method and leave none (C2).
- Today's rule is unchanged: a passwordless account cannot drop its last way in.

### Legacy links carried over (C1)

- Existing `google_linked` / `apple_linked` flags stay as they are, read as "connected, subject not yet known".
- Such a provider converts on its next sign-in through resolution step 3, where the verified matching email records the `sub`, or through Profile's "Confirm".
- Nothing invents a subject from an email, and no backfill writes identities.
- A provider's flag is true exactly while the account has a connected identity of that provider or is unconverted for it. It is updated in the same transaction as the identity. Dropping the flags is a later contract migration, not this plan.
- An unconverted account whose email changed after linking falls to step 4. It recovers through "Sign in and connect it", using another way in or a password set through the reset link sent to the account's email. That is Q1's limit.

### "Last used"

- The session records how it was signed in (`password`, `google` or `apple`) at `createSignInSession`, and `/auth/user` returns it.
- After a **successful** sign-in, the web app writes that method to `localStorage`.
  - A failed, cancelled or abandoned attempt writes nothing.
  - Storage that is unavailable is ignored and never blocks sign-in.
- The sign-in screen shows "Last used" on that method's button. Nothing about it is stored on the server beyond the session's own record of how it began.

### What this plan does not touch

- **The Google picture copy at sign-in.** `copyProviderPictureIn` keeps whatever behaviour `main` has when this builds. PR #1371 (Launch Phase 14, increment 5: photo confirmation) holds it pending Q28 on Issue #1030. The new create and attach paths call it exactly where today's sign-in does, and never in a way that routes around that hold.
- The dev-admin login.
- Password sign-in.

## Data Model and Migration Impact

One expand migration, numbered at build time as the next free index after PR #1371's 0180 (claimed as that PR did, on Issue #1018). It adds two tables and one nullable column.

**`user_sign_in_identities`**

| Column | Type | Note |
|---|---|---|
| `id` | | |
| `user_id` | FK `users`, `ON DELETE CASCADE` | |
| `provider` | `'google' \| 'apple'` | CHECK |
| `subject` | text, nullable | null only for a legacy disconnection marker |
| `email` | text, nullable | contact fact only |
| `connected_at` | | |
| `disconnected_at` | nullable | |
| `last_sign_in_at` | | |

Constraints:

- Unique `(provider, subject)` where `subject` is not null. One identity, one owner: this is the construct that makes "never reassigned by email" hold.
- A CHECK that `subject` is null only when `disconnected_at` is not null.

**`pending_sign_in_identities`**

| Column | Note |
|---|---|
| `token_hash` | PK |
| `provider` | |
| `subject` | |
| `email` | |
| `email_verified` | |
| `first_name`, `last_name` | |
| `return_to` | |
| `expires_at` | |

It is swept with the OAuth pending states' existing sweep.

**`oauth_pending_states`** gains a nullable `browser_binding_hash`. A state row without it was written before the deploy, so it is at most 10 minutes old; it is refused at its callback like an expired one.

Row states:

- **Old account, no flags:** untouched; resolves by step 3 or step 4.
- **Legacy flag, no row:** unconverted; converts on its next matching sign-in, or by Confirm.
- **Converted:** a row plus the flag.
- **Disconnected:** a row with `disconnected_at`. The flag is cleared if no other identity of that provider is connected.
- **Legacy-disconnected:** a null-subject row, flag cleared.

The migration writes no rows, so partial, failed and skipped states cannot arise. It is idempotent (`IF NOT EXISTS` throughout), and a second run is a no-op. It prints the count of legacy-flagged accounts, by provider, as the unconverted population.

Rollback:
- The schema never needs a rollback; the migration only adds.
- Rolling the *code* back to email-only resolution is not offered. It would ignore subject ownership and disconnections, and an unlink made under it would clear only the flag, which restored code would then contradict. Recovery is a corrective release that keeps subject resolution (Summary item 6).

## Admin/User UX Impact

- **The step page** (new, signed-out, reached only with a pending identity):
  - It names the provider and the email shown by it.
  - It offers the two choices above, plus "Forgot password" on the sign-in path, and the expired state with a restart button.
  - The confirm screen after sign-in names both the provider identity and the account email, and asks for the password when the proof rule needs it.
- **Profile, "Sign-in methods":**
  - Each connected identity is listed with its provider and email, and a Disconnect action that is available whenever another way in remains.
  - An unconverted legacy provider shows "Confirm".
  - Each provider has "Connect Google" / "Connect Apple", or "Connect another…" once one is connected.
  - Connect and Confirm open the proof prompt: a password field, or "Sign in again" when the account has no password.
  - The `email_mismatch` message is retired, and `connected_elsewhere` and `already_connected` messages are added.
- **The sign-in screen:** a "Last used" badge on one of the three methods.

## Security, Permissions, and Validation

- **Account takeover is the threat.** The invariants:
  - Only a validated ID token for `(provider, sub)`, from a journey started in the same browser, reaches the account it is connected to.
  - An identity attaches to an account only through (a) S7's verified first-time email match, or (b) an explicit connect by a session that holds proof under the one rule.
  - The pending identity is bound to that browser and is short-lived. It is consumed only by a committed completion, and never names a target account.
- **Ownership is decided atomically, never by a check followed by a write.**
  - A concurrent second first-attach of the same `(provider, sub)` fails on the unique index.
  - A concurrent reconnect of a disconnected row is arbitrated by the conditional update.
  - Either loser gets `connected_elsewhere`.
- **Proof** for a password confirmation shares the existing login rate limit. The proof time lives on the server session, never in a browser value.
- **Every new mutation route is a POST,** under the app's origin and CSRF checks (Phase 15). `/link/:provider` stays the GET navigation it is, now gated by server-side proof and the browser binding.

## Testing Plan

- **The fake OAuth issuer** (`testing/fakeOAuthIssuer.ts`) takes `sub` and email independently. Today it derives `sub` from email, which cannot show the central invariant.
- **API tests** (`pnpm --filter @workspace/api-server test`) prove these invariants, with negative cases.
  - *Resolution:*
    - a connected identity reaches its account whatever its email;
    - an unrecognised identity creates nothing until "Create";
    - S7 and S20 hold for a first-time identity, including a second identity of a provider that carries the account's verified email;
    - a disconnected identity is not reattached by email;
    - an already-connected subject signs in while its provider reports the email unverified, but an unseen subject claiming an existing account's email without verification is refused (S20). The existing OAuth browser journey that reuses an email is split into these two cases;
    - a verified provider claim for a different address does not verify the account.
  - *Ownership:*
    - an identity is never connected to two accounts, including under a concurrent first attach and a concurrent reconnect of a disconnected identity;
    - a competing completion, and an injected failure after the account insert, leave no extra account, no inconsistent flag and no session.
  - *Proof:*
    - connecting needs proof, and fails outside the window;
    - a password account that signed in through its other provider cannot complete a connection without its password;
    - the target of "Sign in and connect" is the session's account;
    - a connection begun while allowed, and completed after the target becomes ineligible or after maintenance begins, is refused at the write; its pending attempt survives.
  - *Browser binding:*
    - an expired or other-browser pending identity does nothing;
    - **an unused callback forwarded to another browser yields no session, no pending identity and no link**;
    - a link callback for a different session's account is refused.
  - *Disconnect and legacy:*
    - the last way in cannot be removed, including under two concurrent disconnects;
    - legacy flags convert, by sign-in and by Confirm, and keep working until they do;
    - an incidental conversion does not stop an unverified, mid-onboarding or deletion-pending account from signing in.
  - *Refusals:* suspended and read-only refusals hold at the create and the connect.
- **Browser journeys** (`oauthJourney.spec.ts` extended):
  - a provider with a different email connected from Profile, then signing in with it;
  - the "Already have an account?" path through password, through the other provider, and from an unknown Google identity through an existing Google identity to the confirmation;
  - Apple's form POST callback;
  - "Last used" after a successful sign-in, and unchanged after a cancelled one.
- **UAT** (judgement only): how the step page, the confirm screen and the Profile connect prompt read.

## Implementation Steps

One increment, one PR (C4). It carries:
- the migration;
- the browser binding on the OAuth state;
- subject-first resolution, with legacy conversion and identity recording;
- the derived method list, everywhere it is read;
- the atomic disconnect;
- the pending identity, the step page, the confirm screen and atomic completion;
- Profile's Connect, Confirm and Disconnect under the one proof rule;
- the session's sign-in method and the "Last used" badge;
- the fake issuer change, the API tests, the browser journeys and the UAT section.

## Risks and Mitigations

- **Email-changed legacy accounts are not recognised by their provider.** The step page's sign-in and "Forgot password" paths cover anyone with another way in or access to the account's email; the rest are Q1. The post-merge check counts legacy-flagged accounts, so the size is known.
- **No code rollback after release.** Mitigated by shipping the whole feature at once behind the full test set, and by fixing forward (Summary item 6).
- **Apple's cross-site POST and the binding cookie.** The callback is on the site's own origin, so the binding cookie is first-party there, and third-party cookie blocking does not apply to it. The browser journey covers Apple's form POST.
- **Replit's canvas iframe drops cookies, so the binding and pending cookies fail there.** This is the same limit every cookie sign-in has in the preview pane. The journeys are tested in a real browser tab.

## Questions for David

- **Q1: older links whose provider email has since changed.**
  - An account linked to Google or Apple before this change converts automatically when the provider's email still matches the account's.
  - If it no longer matches, the person gets back in through another way in: their password, their other provider, or a password reset sent to the email stored on the account.
  - If none of those is available, this release offers no other recovery, and hand-help from support is the fallback.

  Options:
  1. Accept that limit.
  2. Ask for another recovery route now. That is a new mechanism, which widens the scope.

  **Recommendation: 1.**
  - The population is small before launch, and the migration counts it.
  - Any recovery route that bypasses both the account's email and its other methods is itself an account-takeover surface that would need its own design.

  Astra's view (assess 1, C1) is the same: describe the existing mechanism's limit plainly and add no new recovery system.

## Definition of Done

- Every Product Intent item can be exercised in the product on the dev app.
- The Testing Plan's tests pass in CI.
- The inventory oracles were rerun at the head, with no unlisted site.
- The migration's counts were reported post-merge.
- The UAT judgement steps were walked with David.
