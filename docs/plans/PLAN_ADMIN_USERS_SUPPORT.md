# Plan — the admin Users page becomes the support desk

Workstream: #1615. Plan approved by David 2026-12-05 ("q4 1. Approved"). Scope agreed by David 2026-12-05 ("q1 1. q2 1. q3 1.
Agreed."), with his two additions of the same day (switches save at once;
Add User is removed).

## Summary for David

1. **Problem.** When a member has a problem, the Users page cannot answer
   it: it opens on a long list, edits in a side panel, and shows only part
   of what we hold. How a member signs in, where they are signed in, what
   they agreed to, their email choices, their contact requests and their
   credit-pack purchases have no admin view at all, and most admin changes
   to a member leave no record.
2. **What you get.**
   - The Users page opens to a search box and nothing else. As soon as you
     type, it finds members by email, any name, handle, user id or Stripe
     customer id, 25 at a time with Show more.
   - Three tabs at the top: Find a member, Account deletions (with a count
     when any are in progress), Administrators.
   - Each member opens in a large tabbed modal, like the Facts editor:
     Overview, Billing, Credits, Account, Sign-in, Email and support,
     Content and safety, History. Other admin pages can link straight to a
     member.
   - Every switch saves the moment you flip it and says so; a switch whose
     save fails goes back. Every save button is greyed out until its form
     holds a change that is not saved.
   - Add User is gone, button and server route. People sign up; you bring
     someone in from Invites.
   - A member's pictures and memes are listed read-only in the modal.
   - **Sign in as a member, look only.** You click Ask permission; the
     member gets an email, opens it and presses Allow (no sign-in needed).
     You then have 24 hours in which you can open their view of the site,
     30 minutes at a time. A bar on every page says whose view it is and
     ends it in one click. Nothing can be changed, bought, made or
     submitted, and you see only pages we have confirmed are safe to
     look at. While you are viewing, that browser is not signed in as
     you at all: any other admin tab you had open stops working until
     you press Exit, which brings you back as yourself. The member can
     stop access from the same email at any time. Every request,
     approval, viewing and stop is in their History.
3. **What it leaves out.** Refunds and cancellations stay in Stripe, one
   click away; replying to a contact request stays in the support mailbox;
   acting (not only looking) while signed in as a member; lifting a block
   on an address; disconnecting a member's Google or Apple sign-in for
   them.
4. **Questions for David.**
   - **Q4: Should an admin be able to set a member's password for them?**
     The scope you agreed lists it, and the server can already do it,
     though no button exists today.
     1. Retire it. An admin who picks a member's password knows that
        password. A reset email covers the need; if the member's address is
        dead, you change the address first, then send the reset.
     2. Keep it, as a button on the Sign-in tab. It signs the member out
        everywhere and is recorded in History with who did it.

     My recommendation: 1. Astra's recommendation: 2, because it is in the
     agreed scope and already works.

     **Answered: Q4: 1** (David, 2026-12-05, "q4 1. Approved").
5. **How you'll check it.** The mechanics are proven by automated tests
   before you see each increment. Your part, on the dev site after each of
   the five, is judgement: whether finding a member and reading their
   state works for a real support question; whether the tab order and the
   Overview's flags are right; whether the permission email, the Allow and
   Stop pages and the viewing bar read well to a member; and whether
   looking around as a test member shows you what you expected to see.
6. **Costs and risks that are yours.**
   - Look-only will not reproduce a failure that happens only on
     submitting, buying or generating (accepted at Q2).
   - Facts we never recorded stay unknown: the device a member signed in
     from, and when they last signed in with a password before this ships.
     The page says "not recorded" for them.
   - History starts when each increment ships. Earlier admin changes
     appear only where the system already kept a record (credits,
     membership grants, handle changes, deletions).
   - No paid AI run, nothing irreversible.

## Problem

`/admin/users` (`artifacts/overhype-me/src/pages/admin/users.tsx`, one
1,609-line component) lists members before any search, searches only email,
display name and id, and edits in an inline panel. Account deletions and
Administrators render below the list. The 2026-12-05 inventory found stored
member data with no admin surface (sign-in identities, sessions, legal
acceptances, email choices and history, suppression, contact requests,
per-member credit purchases, Stripe check items, grace and dispute state,
handle history, first and last names, pending email), admin changes that
leave no durable record (`PATCH /admin/users/:id`, verify-email,
set-password, date-of-birth correction; unsuspend erases the suspension's
own record), and admin responses that serialize whole `users` rows,
`passwordHash` included. No way exists to see the site as a member.

## Direction

Launch readiness (Issue #628): before invited members arrive, one admin can
resolve a member's problem from one place. No support phase exists on the
launch programme; this workstream is the admin side of support, whole
(David, 2026-12-05).

## Product Intent

1. **Search first.** The page opens to a search box and no list; from the
   first character typed it finds members by email (current or pending),
   display, first or last name, handle, user id or Stripe customer id.
2. **Page-level tabs** at the top: Find a member, Account deletions,
   Administrators.
3. **A large tabbed modal per member**, to the Facts editor's pattern,
   addressable by link.
4. **Everything stored about a member has a logical place** in the modal's
   tabs: Overview, Billing, Credits, Account, Sign-in, Email and support,
   Content and safety, History (the coverage map below).
5. **Sign in as a member with their permission** (Q1: 1, emailed Allow that
   works signed out, time-limited, recorded), **look only** (Q2: 1).
6. **Switches save at once; a save button is live only when something is
   unsaved** (David, 2026-12-05).
7. **Add User is removed** (David, 2026-12-05: "Users must sign up").
8. **A member's pictures and memes are listed read-only in the modal**
   (Q3: 1).

## Must Not Change

- Nothing an admin can do on the Users page today is lost, Add User
  excepted.
- What members see and can do, apart from the permission email, its Allow
  and Stop pages, and the bar shown during a viewing.
- How membership, credits, refunds and disputes are computed and recorded;
  no new way to move money.
- The deletion engine, the last-administrator guards, and that a
  suspension signs the member out everywhere.
- Links from other admin pages into Users (`?search=` from Reports).
- No admin power is reachable while signed in as a member; signing in as
  another administrator is refused.

## Settled Decisions

- The modal copies the Facts editor's pattern (`FactSheet`): overlay,
  dialog, sticky header with tabs, scrolling body, the unsaved-work guard,
  a `?member=<id>&tab=<tab>` address.
- Every admin change to a member is recorded durably, in the change's own
  transaction.
- No admin response carries a password hash, a session credential, a token
  or its hash.
- Refunds and cancellations are performed in Stripe; the page links to the
  exact Stripe object in the right mode.
- Whether a re-check against Stripe may repair what it finds is David's
  2026-12-03 automatic reconciliation decision (recorded at the head of
  `artifacts/api-server/src/lib/stripeCheck/run.ts`: "The brake on removals
  (Q5: 1, David, 2026-12-03)"); this plan adds no second policy.
- **Taken on my recommendation (each reversible):**
  - Search results come 25 at a time with Show more and the total; no
    numbered pages.
  - The "show inactive" filter goes: nothing writes `is_active = false`
    except the purge reservation, and such a row appears in search results
    tagged.
  - An admin may switch a member's email choice off, never on: an opt-in is
    the member's own act.
  - The permission request stays open 7 days; an approval lasts 24 hours; a
    viewing lasts 30 minutes; the permission is bound to the admin who
    asked.
  - A suspended member can still be viewed (the admin sees the suspended
    screen they see); a member whose deletion has been requested cannot.
  - A block on an address is shown, not lifted: the delivery gate already
    exempts account mail from a bounce block
    (`artifacts/api-server/src/lib/email.ts:622`), so a block does not stop
    a reset or verification email, and removing our record of a bounce
    does not repair delivery at the provider.
  - When a member is purged, History rows about them keep who acted, what
    kind of action and when, and lose the member reference and every
    personal value.
- **Preflight results.**
  - *Increment test:* five increments, each leaves the page whole and
    usable and is checked on its own (Implementation Steps). Sign in as a
    member is last and separable: nothing before it depends on it.
  - *Affected-surface inventory, the response class:* every admin route
    that returns a `users` or `sessions` row. Oracle, run at this
    revision: `git grep -n "getTableColumns(usersTable)\|\.returning()" --
    artifacts/api-server/src/routes/admin.ts
    artifacts/api-server/src/routes/accountSuspension.ts
    artifacts/api-server/src/routes/ageCorrection.ts
    artifacts/api-server/src/lib/dataLifecycle.ts` is the starting list;
    the builder re-runs it over all of `routes/` and `lib/` and the plan's
    construct (one projection, below) is what closes the class, with a
    test that walks every `/admin/` route's response for forbidden keys.
  - *Affected-surface inventory, callers of the removed route:*
    `git grep -n "admin/users\"" -- artifacts/api-server/src/__tests__
    artifacts/overhype-me/e2e` found `routes.admin.auth.test.ts:62`,
    `testPurchasePermission.test.ts:292`, `routes.admin.test.ts:808`,
    `routeLoadSmoke.spec.ts:533`; each moves to the suite's own way of
    making a test account.
  - *Claim-oracle:* "look only" is a construct: under a support
    credential only routes on an explicit allow-list are served, and
    everything else is refused before it runs. That each allow-listed
    route writes nothing is *checked, not cannot* (below).
- **Boundaries.** Now: the five increments. Next: refund or cancel from
  the console; reply to a contact request from the console; acting while
  signed in as a member; lifting an address block; admin disconnect of a
  provider sign-in. Never: signing in as a member without permission;
  showing a password or its hash; hand-editing the derived tier.
- **Ceremony.** Feature mode, full ceremony, production phase; sensitive
  (sign-in, sessions, payments state). Migration review on increments 1,
  3 and 5. Security review after increments 3 and 5 merge.

## Source-of-Truth Analysis

- **The member's state** stays where it is: `users`, the entitlement rows,
  `credit_ledger`, `credit_purchases`. The modal reads; it caches nothing
  server-side and derives no second tier or balance.
- **History** is one read over the domain histories that durably hold the
  operation, the actor, the time and the change (`membership_history`,
  `credit_ledger` rows with an actor, `handle_history`), plus the member
  audit trail for every operation those cannot fully describe. The audit
  trail is `admin_actions`, extended to name a member as its subject.
  Two named histories cannot serve alone and get audit events:
  `account_deletion_requests` is one mutable row per member whose
  `requestedBy` names a category, not an administrator; and
  `email_list_choice_history` has no actor and no admin source. History
  shows one entry per operator operation and does not hide legitimate
  domain events beneath it. No earlier event is fabricated.
- **Permission to view as a member** is a table of grants, and each
  viewing is a row in a table of viewings that holds the support
  credential. A viewing is **not** a row in `sessions`: `sessions` stays
  the source of truth for sign-ins, and a support credential is something
  no existing authentication code recognises.

## Proposed Design

### The page

`/admin/users` renders three tabs. *Find a member* holds the search box,
focused on arrival, and nothing else until something is typed; results
list name, email, handle, tier and state tags, 25 at a time with Show
more. `?search=<text>`
pre-fills and runs the search (the Reports third-strike link keeps working);
`?member=<id>` opens the modal directly and `&tab=` selects a tab. *Account
deletions* is today's panel, unchanged in behaviour, its tab showing the
count of requests in progress. *Administrators* is today's list; its two
notification switches already save at once.

### The modal and its coverage map

One modal component to the `FactSheet` pattern. Each tab loads its own
data when first opened, so opening a member costs one small read. The map
is the plan's answer to "everything stored has a place"; a stored category
absent from it is a defect in the plan. The map is completed against
producers and consumers at the start of each increment's build (every
table with a member key, from the schema, checked against this table), and
a category found then is added to the tab it belongs to, not dropped.

| Tab | Shows (source) | Admin can |
|---|---|---|
| Overview | names, email, handle, picture, joined, effective tier, credit balance; problem flags: suspended, email unverified, set-up unfinished, age refused, deletion pending or held, payment in grace, open dispute, sign-in throttled, address blocked, open Stripe check item | jump to the tab that owns each flag |
| Billing | every entitlement source with type, plan, status, period end, cancel-at-period-end, grace start and end, dispute state, mode, admin grant and revoke details (`membership_entitlements`, `entitlement_source_disputes`); full payment history, paged (`membership_history`); credit-pack and membership-credit purchases with refunded, disputed and open-dispute state (`credit_purchases`); open and resolved Stripe check items for this member (`stripe_check_items`); Stripe customer id and a dashboard link per object; AI spend (`user_generation_costs`) | grant or revoke lifetime, with the reason asked; re-check this member against Stripe; set the monthly AI limit override; switch the test-purchase permission |
| Credits | balance; the whole ledger, paged, with kind, who and note (`credit_ledger`) | adjust, with a note |
| Account | display, first and last name; email and any pending change; handle and its history (`handle_history`); profile picture and whether Google's picture is still offered (`noAutoPicture`); pronouns; date of birth or the under-18 refusal; set-up state and dates; Terms, Privacy and photo confirmations by version and date (`legal_acceptances`); marketing consent facts; the sign-up invite that brought them (`seed_invites`); admin access | edit the three names, email and pronouns; reassign the handle; correct the date of birth; switch admin access; take down the profile picture (the existing takedown) |
| Sign-in | password set or not; Google and Apple connections with connected and last-sign-in dates (`user_sign_in_identities`); last password sign-in (recorded from increment 3 on); email verified date; active sign-ins with when, how and expiry, never a credential (`sessions`); whether sign-in is throttled for their address (`rate_limit_counters`) | mark email verified; re-send the verification email; send a password-reset email; sign out everywhere; clear the throttle; ask permission to view as them and start a viewing (increment 5) |
| Email and support | choices per topic and their history (`email_list_choices`, `email_list_choice_history`); whether the address is blocked and why (`email_suppressions`); contact requests by account, and by matching address marked "same address, sent signed out" (`support_requests`) | switch a choice off |
| Content and safety | pictures, uploads and memes, read-only, with thumbnail, date and state, recently deleted ones included as state lines (`user_ai_images`, `upload_image_metadata`, `memes`); picture attempts that are pending or failed, each with what happened to its credit (`image_prompt_attempts`, `credit_ledger`), linking to the existing trace page; counts of submissions, facts, comments, reactions, shares; reports by and about them, strikes, quarantine and child-safety records as state lines with a link to the page that owns each (`content_reports`, `copyright_strikes`, `quarantined_memes`, `ncmec_reports`); suspension with who, when and why; deletion state | suspend with reason and note; unsuspend; delete the account (the existing confirm) |
| History | every admin change to this member, newest first, who and when and what changed, merged from the domain histories and the audit trail | read |

Stored categories deliberately given no per-member surface, and why:
`search_history`, `user_fact_preferences`, `heat_events`,
`transient_renders`, `activity_feed`, `share_intents` rows and
`someone_permission_events` (counts only, on Content and safety: no support
question turns on the rows, and showing a member's searches is a privacy
cost with no use); `onboardingDraft` and `signupReturnTo` (transient set-up
state; the Account tab shows whether set-up finished); `oauth_pending_states`,
`pending_sign_in_identities`, token tables (credentials in flight; Sign-in
shows only "a verification email is outstanding, sent <date>").

### Saving

A switch issues its own write on change, shows saving, then saved or the
server's refusal in words, and on refusal returns to the stored position
(the last-administrator and self-demotion guards are such refusals). A
typed form's button is disabled unless its values differ from what was
last loaded or saved and are valid, and disabled again after a successful
save. Leaving a tab or closing the modal with an unsaved typed change asks
first, as `FactSheet` does.

### History recording

`admin_actions` gains a nullable subject-member reference. The rule:
**reuse a domain history only where it durably identifies the operation,
the actor, the time and the change; otherwise write an attributed member
audit event in the operation's own transaction**, so the change cannot
commit without its record (the existing writer's after-commit,
log-and-swallow path is not used for a member subject). Consequences:

- Account edits, verification, date-of-birth correction, suspension and
  unsuspension, sign-out-everywhere, throttle clearing, and every deletion
  action (cancel, take over, purge now) write audit events.
- An admin switching an email choice off is written to
  `email_list_choice_history` under a distinct admin source **and** as an
  audit event carrying the actor.
- A repair applied from the per-member Stripe re-check carries its
  attribution into the committed change; the existing repair audit, whose
  outcome row is written outside the financial transaction, is not relied
  on for that.
- Queueing a reset or verification email is recorded as queued, not as
  delivered.
- A row holds the kind of action and the fields changed with before and
  after values; a secret is never a value.

"One record" means one entry in History per operator operation; it does
not constrain how many money or lifecycle rows the operation writes.
Recording begins in the increment that re-homes or adds each action; the
History tab arrives in increment 3 and shows what has accumulated. On
purge, the deletion engine clears the subject reference and the row's
personal values in the stage that removes the member's other records.

### The response boundary

One projection defines what the console may receive about a member; every
admin route that returns a member, mutation responses and the data export
included, serializes through it. It excludes `passwordHash`, session ids
and session blobs, token hashes and `onboardingDraft`. This closes the
class the inventory and Astra found (`GET /admin/users`,
`PATCH /admin/users/:id`, `POST /admin/users/:id/verify-email`,
`exportUserData`).

### Re-check this member against Stripe

The existing comparison and repair machinery (`lib/stripeCheck/`) gains an
explicit member scope; `refreshAllSourcesForUser` is not the mechanism (it
walks local rows only, mutates as it goes and cannot find a payment that
has neither a local record nor a finding). The scoped check:

- checks the member's existing local records **and discovers missing
  ones** from that member's own Stripe objects (their customer's
  subscriptions, payments, invoices and disputes): the case "Stripe
  charged me and I got nothing";
- verifies that each object belongs to the expected member before any
  repair is applied, and reports a mismatch instead of repairing;
- keeps the existing completeness, mode, ownership and concurrency rules;
- resolves or opens findings only for objects it read, and never moves
  the account-wide check's coverage;
- when a read is incomplete, repairs nothing and says what could not be
  established.

Repair is permitted by David's 2026-12-03 decision and follows the
existing repair rules. The result is shown in words: what was read, what
matched, what was put right, what could not be read. It runs as a job with
visible status, to the async-status rule.

### Sign-in tools

Reset and verification emails are the member flows' own senders, invoked
for a named member; the console never sees a link or token, and both are
exempt from the member-facing rate limits but recorded. "Sign out
everywhere" is `revokeUserSessions`. Clearing the throttle removes the
sign-in counters keyed to the member's address only. Setting a member's
password is retired (Q4: 1): `POST /admin/users/set-password` and its
tests are removed in increment 1, and no admin surface chooses a member's
password. From increment 3 a
password sign-in records its time on the account, so "last password
sign-in" has a source; before that date the page says "not recorded".

### Address blocks

Shown with their reason and date; not lifted (Settled Decisions).

### Pictures and memes (increment 4)

Read-only lists, newest first, paged. The member-side listing queries
(`artifacts/api-server/src/lib/myContent.ts`) are the starting point but
show only what a member sees as live; the admin listing also reports, as
state lines without an image, what those omit: recently deleted items,
quarantined uploads, temporary friend uploads, and picture attempts that
are pending or failed with their credit outcome. Existing diagnostics (the
trace page) are linked, not rebuilt. Two boundaries:

- **An image reaches the admin's browser only through an admin-authorized
  read**, never by loosening an object's access.
- **Quarantined, restricted or preserved content is never rendered in the
  modal.** Such an item shows as a state line with a link to the Safety or
  Reports page, whose own controls govern viewing. The rule is decided
  server-side: the admin listing returns no image address for such an
  item.

### Sign in as a member (increment 5)

**Permission.** An admin asks from the Sign-in tab. A grant row is created
(member, asking admin, requested-at, expiry of the request at 7 days) and
the member is emailed at their account address; the email is of a kind
that a suspended member still receives. The link opens a signed-out page
that names the admin's request in plain words and has an **Allow button
that submits a form**: opening the link approves nothing, so a mail
scanner that follows links cannot grant access. The link carries a
single-purpose token, stored hashed. Allow records the approval and opens
24 hours of access; a confirmation email carries a **Stop access** link
that works the same way. A newer request replaces an older unanswered one.

**The viewing and its credential.** Starting a viewing writes a viewing
row (grant, member, operator, the operator's authorising admin session,
started, hard end at 30 minutes) and issues a **support credential that is
separate from the session cookie**, in its own table. No existing
authentication code reads it, so a rollback of increment 5 leaves
credentials that authenticate nothing, never a member session that can
write.

**The operator's own sign-in is parked, not kept beside it.** A page that
shows a member must never silently regain administrator authority
(`round-2.md`, C5), by any ordinary path: a code rollback, a second tab
left open across Exit, or a browser that failed to keep the support
credential. So:

- **Parked.** While a viewing is live, the admin session that started it
  authenticates nothing, under this code and under the code before this
  increment alike: its restoration is held server-side with the viewing,
  outside where ordinary authentication looks. Cookie and Bearer forms of
  that session are parked together.
- **Restored only by Exit.** The operator's authority returns through one
  explicit transition, which ends the viewing and loads a fresh page as
  the operator. A viewing that ends any other way (its 30 minutes, the
  member's Stop) leaves the browser signed out of the viewing and refused
  until the operator presses Exit or signs in again. Signing the operator
  out everywhere, or the operator ceasing to be an administrator, destroys
  the parked restoration.
- **A viewing document stays a viewing document.** Every request a page
  opened in a viewing makes is identifiable as belonging to that viewing,
  and is served only under that viewing while it is live; once it has
  ended, those requests are refused until the page reloads into the
  restored identity. A second tab that still shows the member's page after
  Exit in the first therefore cannot act as the operator. Telling other
  tabs to reload is a courtesy on top, never the mechanism: a suspended
  tab misses it.
- **Confirmed before entering.** The viewing goes live, and the operator's
  session is parked, only after a request carrying the support credential
  has been answered as the member. If the browser cannot carry the
  credential, the operator stays outside the viewing, still themselves,
  and is told so. The credential's transport is chosen so that this
  succeeds wherever the admin console's own sign-in works, the dev
  preview that drops cookies included.

The transport is the builder's: a credential held per document, sent by
that document's requests, is one direction that meets the last two points
at once.

The rules, each enforced where requests are first received, ahead of every
route including those mounted before ordinary authentication:

1. **A request that presents a support credential is a support request
   and nothing else.** If the credential is valid, the request resolves as
   the member with no admin standing of any kind (`isAdmin`, `isRealAdmin`,
   `userRole`, `realUserRole` are the member's non-admin values). If it is
   invalid, ended or expired, the request is **refused**; it never falls
   through to the session cookie or a Bearer credential presented beside
   it. The marker is the credential's presence, so it survives the viewing
   row's end.
2. **Only allow-listed reads are served.** Under a support credential a
   route is served only if it is on an explicit allow-list of read routes;
   every other route is refused, whatever its method. That refuses, by
   construction: every write; action GETs (the verification link, OAuth
   callbacks, GET `/logout`); token endpoints; and the admin-mode toggle.
   The list is of **verified read operations, whatever their method**: a
   lookup that reads by POST (the counter-notice lookup,
   `artifacts/api-server/src/routes/copyright.ts:70`, reading through
   `counterNoticeContext`) is listed with its fixture and keeps its own
   token requirement, while the submission beside it is refused. A viewing
   gives no new way to obtain a member's token. The two non-read
   exceptions are ending the viewing and the request that reports the
   viewing's state to the bar.
3. **An allow-listed read writes nothing about the member.** Where a read
   today writes incidentally (email choices backfilled on read, a search
   recorded, a notification marked read, a last-seen stamp), the support
   request gets the same answer without the write. *Checked, not cannot*:
   a test serves every allow-listed route as a support request against a
   fixture built to trigger each conditional write (a member with no
   email-choice rows, unread notifications, real ids, not absent ones) and
   asserts that no member-keyed row changed. Security rate-limit counters
   and the viewing's own audit rows are outside that assertion. A route is
   added to the allow-list only with its fixture.
4. **It ends** at its 30 minutes; on Exit; when the grant is stopped by
   the member or expires; when the member's deletion is requested or
   purged; and when the operator stops being an administrator or the
   parked admin session that started it is revoked. All are read from stored state on every
   request, so no deletion of a row can leave a viewing alive. Starting a
   viewing takes the same member-row lock that suspension and deletion
   take, so a start and a stop or a deletion serialize.
5. The target must not be an administrator, by any of the three ways one
   is recognised (`isAdmin`, `ADMIN_USER_IDS`, the bootstrap address),
   checked at ask, at start and on every request.
6. A viewing is **never the member's own sign-in**: it sets no
   last-sign-in fact, is not in `sessions`, sends no "new sign-in" notice,
   and no analytics event in it is attributed to the member.
7. **Entering and leaving are full page loads that discard all client
   state.** Profile and Library queries use cache keys that do not depend
   on identity, so without this the admin's own data could be shown as the
   member's, or the member's left on screen after Exit. Responses still in
   flight across the transition are discarded with the page.
8. Every page shows a bar naming the member, the time left and Exit,
   rendered from the server's answer about the viewing, not client state.

Starts and ends are durable rows written by the server at the moment they
happen. An end that happens with no further request (the 30 minutes
passing, the grant expiring) is derivable from the viewing row's stored
end and is shown in History from that, so History is complete even if the
browser never calls again.

Asked, approved, started, ended (and how), stopped by the member, and
expired are each a History row with the operator.

## Data Model and Migration Impact

Three additive migrations, none with a backfill:

| Increment | Change | Existing rows |
|---|---|---|
| 1 | `admin_actions`: nullable subject-member reference, set null on delete, indexed with `created_at`; vocabulary gains the member actions | all null; reads unaffected |
| 3 | `users`: nullable last-password-sign-in time | null, shown as "not recorded" |
| 5 | new table of support-access grants (member, admin, requested, request expiry, token hash, approved, access expiry, stopped, by whom); new table of viewings (grant, member, operator, authorising admin session, credential hash, started, hard end, ended and how) | none |

The vocabulary of `admin_actions.action` lives in `lib/api-zod` and is
generated through the codegen allowlist (`lib/api-spec/patch-generated.mjs`);
additions go through it, never a hand-edit to the index. `email_list_choice_history`'s source vocabulary gains an admin source
(increment 3). `sessions` is unchanged. **Code rollback keeps the additive
schema**: audit rows, grants and viewings are recorded history and are not
dropped to roll back; older code ignores the new column and tables, and a
support credential authenticates nothing under it. The purge stage gains two obligations, both idempotent: clear
subject references and personal values on the member's `admin_actions`
rows, and end their viewings and remove their support-access grants.

## Admin/User UX Impact

- **Search:** empty (the prompt), one character (keep typing), searching,
  results with "showing 25 of N", no match, error with retry.
- **Modal tabs:** each has loading, loaded, empty-in-words (e.g. "No
  contact requests") and failed-with-retry states; a tab that fails does
  not blank the modal.
- **Switches:** saving, saved, refused with the reason.
- **Re-check against Stripe:** per-member job status (queued, reading,
  done with the result in words, could not finish and why).
- **Member-facing copy (increment 5):** the request email, the Allow page,
  the confirmation email with Stop access, the stopped page, the expired
  or already-used page, and the viewing bar. All in member words, none
  naming an internal term; written with the legal pages' plain register.
  The emails are transactional, not marketing.
- Brand tokens and components per the `overhype-design` skill; phone and
  desktop widths both, as the Facts editor is.

## Security, Permissions, and Validation

- Every new route is `requireAdmin`, which gates on the real role.
- Identifiers in paths are the only member selector; a body never names a
  different member than its path.
- Sign in as a member is the plan's one new authority boundary; its eight
  rules above are the specification, and each has a negative test.
- The Allow and Stop tokens are single-purpose, hashed at rest, expiring,
  and constant-time compared; the pages that accept them are rate-limited
  and reveal nothing about whether an account exists.
- Reset and verification emails sent by an admin go only to the address on
  the account.
- Read-only mode (`readOnlyMode.ts`) keeps its meaning: admin actions it
  permits today stay permitted; a support viewing starts no write besides
  its own session and History rows.

## Testing Plan

Runners per `docs/tests/TESTING.md` (API suite, frontend suite, E2E smoke).
Invariants, each with negative cases:

- No `/admin/` response contains a forbidden key, for every route, read
  and mutation alike.
- Search finds a member by each of the seven fields from the first
  character, and Show more reaches every match exactly once.
- Each operator operation appears as exactly one History entry with its
  actor; a forced failure of an audit event rolls its change back; a
  queued email is recorded as queued.
- A switch's failed save leaves the stored value and the shown value
  equal; a form's button state follows dirtiness and validity.
- A member-scoped re-check touches no row belonging to another member and
  no coverage mark; it finds a purchase with no local record, grants a
  missed invoice credit, refuses an object owned by a different member,
  and repairs nothing after an interrupted read.
- The admin listing returns no image address for quarantined, restricted
  or preserved content.
- Support viewing: an invalid, ended or expired support credential is
  refused even beside a valid admin cookie or Bearer; no route off the
  allow-list is served, action GETs and early-mounted token endpoints
  included; every allow-listed route answers a real member's read and
  changes no member-keyed row under the conditional-write fixtures; each
  ending condition, the operator's loss of admin and the end of the
  authorising session included, ends it on the next request; a start
  racing a stop or a deletion request never yields a live viewing; an
  administrator target is refused by each recognition path; opening the
  Allow link changes nothing and submitting it once approves; a used,
  expired or replaced token is refused. **Restoration**, each driven in
  a real browser with the credentials it actually holds: against the
  authentication code from before this increment, the browser of a live
  viewing is unauthenticated, never the administrator; with two tabs in a
  viewing, Exit in one leaves the other's next write (the profile update
  is the fixture) refused, never applied to the operator's account; a
  start whose support credential does not arrive leaves the operator
  signed in as themselves with no live viewing; a viewing ended by time
  or by the member's Stop leaves no request served as the operator before
  Exit. The result in every case is a refusal or an explicit identity
  transition.
- Purge clears History's member reference and personal values and removes
  grants.

UAT (David's share, the judgement residue): whether finding and reading a
member feels right for support; the tab order and what Overview flags;
the member-facing words of the permission email and pages; the viewing
bar. Everything else is `ci` or `scripted`.

## Implementation Steps

1. **The page, the modal, today's capabilities.** Search-first page and
   three tabs; the modal with the six tabs that have content today
   (Overview, Billing, Credits, Account, Sign-in, Content and safety), each
   carrying what the page does today in its new home; Email and support and
   History arrive with increment 3, and no tab ships empty; extended search; instant switches
   and dirty-only buttons; Add User and `POST /admin/users` removed;
   `POST /admin/users/set-password` removed (Q4: 1); the response projection; History recording
   for every re-homed action (migration 1).
2. **Billing and Credits in full.** All sources, paged history, purchases,
   check items, grace and dispute state, the member-scoped re-check, the grant
   reason asked.
3. **Account, Sign-in, Email and support, History.** Names, pending email,
   handle history, legal acceptances; sign-in methods, sessions, reset and
   verification sends, sign out everywhere, throttle; choices, blocks,
   contact requests; the History tab; last-password-sign-in recording
   (migration 2).
4. **Content and safety.** Pictures, uploads and memes read-only; pending
   and failed picture attempts with their credit outcome; counts;
   report, strike and safety state lines with links; member filters on the
   pages those links land on where a link needs one.
5. **Sign in as a member.** Grants, the emails and pages, the viewing and
   its support credential, the allow-list and its eight rules, the bar
   (migration 3).

Each increment is one PR with its own UAT section; increment N+1 does not
wait on David's UAT of N unless a failed step changes its design.

## Risks and Mitigations

- **A writing read slips past look-only.** A route is served in a viewing
  only once it is allow-listed with a fixture that would catch its write.
- **The allow-list starts too narrow and a viewing shows broken pages.**
  Its first contents are every page a member can open; UAT walks them as
  a test member.
- **The viewing leaks admin standing.** A support request never resolves
  from the admin's credentials, no `/admin/` route is allow-listed, and
  the operator's session is parked for the viewing's life and restored
  only by Exit.
- **A mail scanner approves access.** Approval is a form submission.
- **The modal becomes a second 1,600-line component.** One file per tab,
  each owning its data read; the shell owns only tabs, header and guard.
- **Increment 1 is large.** It adds little behaviour (re-homing), and its
  correctness is "nothing lost", checked action by action against today's
  list in its UAT section.
- **History and domain histories disagree or double-count.** The rule in
  *History recording* is stated once and tested by counting History
  entries per operator operation.

## Questions for David

- **Q4: Should an admin be able to set a member's password for them?**
  The agreed scope's Sign-in tab lists "set a password", and
  `POST /admin/users/set-password` already sets one and revokes sessions
  in one transaction (`artifacts/api-server/src/routes/admin.ts:1341`); no
  button calls it today.
  1. Retire the route. An operator who chooses a password knows it; a
     reset email, after an address change where the address is dead,
     covers the need.
  2. Keep it, addressed by member id, on the Sign-in tab, with its audit
     event.

  Claude recommends 1. Astra recommends 2: it is in the agreed scope and
  works, and a reset email is an addition, not a replacement
  (`round-1.md`, C6).

  **Answered: Q4: 1** (David, 2026-12-05, "q4 1. Approved"). The route is
  retired.

Answered at the scope gate, 2026-12-05: Q1: 1 (the member approves by an
emailed Allow), Q2: 1 (look only), Q3: 1 (pictures and memes listed in the
modal).

## Definition of Done

- Each increment's PR is merged, synced to the Repl, and its UAT accepted.
- The Users page shows no member until searched, and every item of the
  coverage map can be exercised in the product.
- The Testing Plan's invariants hold in CI.
- The security review after increments 3 and 5 reports nothing open.
- `admin-console.md`, `accounts-and-auth.md` and `security-model.md`
  describe the new page, History and the support viewing (harvested per
  the documentation workflow).
