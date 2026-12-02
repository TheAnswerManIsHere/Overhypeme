# Launch Phase 12 — Email and the list

Workstream: Issue #1439. Parent: Issue #628. Scope agreed with David 2026-12-02.

## Summary for David

1. **Problem.** Sign-up asks whether you want our emails and promises "Unsubscribe any time", but nothing reads the answer and there is no unsubscribe. Fact of the Day goes only to Legendary members, whatever they chose. There is no welcome email, and a bounced or complaining address keeps getting mail.

2. **What you get.**
   - An **Email** section on the Profile page with two switches: Fact of the Day, and Product news. Both start from the sign-up answer.
   - Every list email has an unsubscribe link that works without signing in, with an Undo on the page it opens; mail apps that support it (Gmail, Apple Mail) can offer their own Unsubscribe button too. The unsubscribe page works even from a country the site is closed to, and for a member the site is otherwise holding at a sign-in step.
   - **Fact of the Day goes free to every member with that switch on**, at 8am Eastern all year, personalised with their name, with "Send this to a friend" and "Make it about someone" buttons. No fact repeats within 30 days.
   - A **welcome email** when a new member finishes onboarding.
   - An address that hard-bounces or reports us as spam gets no more list email. Someone who receives a share invite can block future invites.
   - The admin dashboard shows list size, each switch's count, unsubscribes and blocked addresses.
   - The Privacy page's Fact of the Day line is corrected; the Pricing page stops listing the email as a paid perk, and the "You're now Legendary… Daily facts incoming" message loses that last sentence.

   - Links in every email we send are tagged, so visits from email show up as such in analytics.

3. **What it leaves out.** Sending hand-written announcements (Product news is a recorded choice with no sender until after launch), a weekly option, and open tracking.

4. **Questions for David.**
   - **Q5 — the welcome email's wording.** Recommendation: approve as drafted; wording changes afterwards are a one-line edit. Astra agrees.

     > **Subject:** You're in, {name}. Here's what you can do.
     >
     > **{name}, welcome to Overhype.me.**
     >
     > Every fact here can star anyone. Three things to try:
     >
     > 1. **Put a friend's name on a fact** and send it to them. That's the whole idea.
     > 2. **Make a picture** — your first one is free.
     > 3. **Write your own fact** and see if it makes the cut.
     >
     > [Find a fact]
     >
     > *Footer:* You're getting this because you just created an Overhype.me account. Choose which emails you get: [Email preferences].
     >
     > (Line 2's "your first one is free" is included only once Phase 7's free picture is live; until then it reads "Make a picture".)

   - **Q6 — "8am Eastern" in summer.** 13:00 UTC is 8am Eastern only in winter; in summer it is 9am. (1) 8am Eastern all year. (2) 13:00 UTC all year. Recommendation: 1; Astra agrees.
   - **Q7 — a day when every fact was already sent in the last 30 days** (possible early, while there are few facts). (1) Send the least recently sent fact — a repeat sooner than 30 days, but the email arrives. (2) Send nothing that day and show the reason in admin. My recommendation: 1, because a missing daily email looks broken. Astra's: 2, because it keeps the no-repeat promise exactly.

5. **How you'll check it.** On the dev site: flip the switches on your Profile page; receive Fact of the Day in your own inbox, press Unsubscribe, see it stop the next day; sign up a fresh account and read the welcome email; read the counts on the admin dashboard.

6. **Costs and risks that are yours.**
   - **Email volume becomes a per-member cost.** A daily email is about 30 a month per opted-in member. Resend's pricing page (read 2026-12-02) lists Pro at $20 for 50,000 emails a month and $0.90 per extra 1,000: roughly 1,600 daily readers fit inside Pro, and each further 1,000 readers costs about $27 a month. Phase 11's cost ledger will show it.
   - **One setup step is yours at increment 4:** adding one secret value in Replit so the site can trust Resend's bounce and complaint reports. I create the report hook in Resend and tell you exactly where to paste the value.
   - **Legendary members who declined marketing email stop getting Fact of the Day** (already settled; all current accounts are test data).
   - **Switching this on is one-way for list email.** Once members can unsubscribe, an older version of the site that ignores their choice must not send list email; a rollback keeps Fact of the Day stopped until the fix goes forward.
   - **The first production publish of increment 1 may need one extra click from you:** stopping the live site before publishing, so the old version cannot send while the new one starts. I will tell you at that publish whether it is needed; before the seed it costs nothing.
   - **Unsubscribing takes effect at the next send, with one edge:** an email already in the act of being sent in the same few seconds can still arrive.

## Problem

Marketing consent is recorded at onboarding (`users.marketing_consent_*`) and read by no send path. No unsubscribe link, route or header exists, while the onboarding checkbox promises one. Fact of the Day's recipients are `getActiveLegendarySubscribers()`, ignoring consent; its email has no share, personalise or unsubscribe link, and inserts the fact text into HTML unescaped. No welcome email, no member email preferences, no bounce or complaint handling, no list counts.

## Direction

`docs/plans/PLAN_GET_TO_LAUNCH.md`, "Phase 12 — Email and the list": every email is consented, unsubscribable and attributable; Fact of the Day reaches everyone who opted in. This phase makes that true for every email the site sends itself.

## Product Intent

1. No list email reaches anyone who has not agreed to it.
2. Every list email can be stopped with one click from the email itself, without signing in.
3. A member can see and change their email choices on their Profile page.
4. Two choices: "Fact of the Day" and "Product news", both set from the sign-up marketing answer; stopping one leaves the other as it was (Q2: 1).
5. Fact of the Day goes free, daily, to every member with that choice on, at 8am US Eastern (Q1: 1), with a "send to a friend" link and a "make it about someone" link; no fact repeats within 30 days.
6. A Legendary member who declined marketing email stops receiving Fact of the Day.
7. A welcome email goes to every new member when onboarding completes, as an account message with a link to email preferences, regardless of the marketing answer (Q4: 1).
8. An address that hard-bounces or files a spam complaint receives no further list email; a share-invite recipient can block future invites to their address.
9. Admin shows list and consent counts.
10. Clicks from email are attributable by tagged links; no open-tracking pixel.
11. The Privacy page's Fact of the Day line matches the new behaviour.

## Must Not Change

- Account, billing, safety and admin emails are sent regardless of the marketing choice.
- A suspended member receives no ordinary mail (PR #1229); `SUSPENSION_PERMITTED_KINDS` is unchanged, and the new kinds (`welcome`) are not added to it.
- An email is never sent twice (Issue #1000): the frozen message, the idempotency key and the `possibly_sent` protocol are untouched; anything added to a message is frozen with it at enqueue.
- Fact of the Day is sent at most once per day (Issue #1092): the advisory lock, the period mark and the single all-or-nothing transaction stay.
- Share-by-email keeps working as fixed in PR #1150; its sender sees no difference when a recipient has blocked invites.
- The sign-up consent record (`marketing_consent_at/method/wording_version`) stays as the record of the sign-up answer and is never rewritten by a later change of choice.

## Settled Decisions

- Fact of the Day free for everyone opted in; welcome email, consent at sign-up, unsubscribe on every list email (David, 2026-10-05; decisions.md).
- Q1: 1 daily at 8am Eastern. Q2: 1 two choices. Q3: 1 Resend audience sync after launch. Q4: 1 welcome to everyone as an account message.
- Resend stays the vendor; no home-built mailing engine. Fact of the Day keeps going through our own queue because Resend's broadcasts cannot render a fact with a member's name and pronouns.
- Everything in the database today is test data.
- **Affected-surface inventory (run on `main` at `610ce41`):** `git grep -n "sendEmail(" -- artifacts/api-server/src ':!*__tests__*' ':!*.test.ts'` returns 21 lines; the kinds written by senders are the 20 listed in *Proposed Design, Every email has a class*. The class is "an email send"; its construct is the typed registry below, so the inventory is enforced by the compiler from increment 1 on, not by this list.
- On my recommendation: the welcome is sent at onboarding completion (which follows verification), so it can use the member's name; no open-tracking pixel; the unsubscribe credential is a stored random token per address, so no new signing secret is needed for it.
- Now: five increments (below). Next: Resend audience sync and a sender for Product news; a weekly alternative. Never in this phase: a newsletter composer.
- Tier: product code, production phase, full ceremony; migrations take the migration review.

## Source-of-Truth Analysis

- **Whether a member receives a list topic** has one source: the current-choice row for (member, topic). The sign-up consent columns are the historical record of one answer, not the live state; after this phase no send path reads them. Onboarding writes both in one transaction, so they cannot disagree at birth.
- **Whether an address is blocked** has one source: the suppression table, keyed by normalised address, not by member — it must also cover invite recipients who have no account, and survive an email change.
- **Which class an email belongs to** has one source: the kind registry in code.
- Resend keeps its own suppression list for hard bounces. Ours is not a copy of it: ours decides what *we* enqueue and deliver and feeds the counts; theirs is a backstop we do not read.

## Proposed Design

### Every email has a class

A closed registry in code maps every email kind to exactly one class, and `sendEmail`'s `kind` becomes required and typed to the registry's keys, so an email cannot be added without classifying it:

- **account** — always sent (subject to the suspension rule as today): `email_verification`, `email_change_verification`, `password_reset`, `review_result`, `billing_payment_action`, `billing_renewal_reminder`, `billing_card_updated`, `access_revoked`, `account_suspended`, `account_reinstated`, `account_deletion_scheduled`, `account_deletion_cancelled`, `support_request`, `support_ack`, `welcome` (new), and the five `admin_*` kinds.
- **list:fact_of_the_day**, **list:product_news** — delivered only while the recipient's choice for that topic is on and the address is not suppressed. `fact_of_the_day` is the only list kind with a sender in this phase.
- **invite** — `share_invite`: sent to people who may have no account; delivered unless the address is suppressed for invites.

Legacy queue rows with no kind keep today's `effectiveEmailKind` handling and are treated as account mail.

### The check is at delivery, in the place the suspension rule already lives

`runEmailJob` gains one more held-back outcome beside `recipient_suspended`, evaluated at the same two points (before the delivery-failure branches, and inside the fenced transaction that authorises the send): a list email whose recipient's choice is off, or a list or invite email to a suppressed address, finishes as skipped (`recipient_unsubscribed` / `recipient_suppressed`), is never retried, and an admin Retry does not get round it. The invariant: **a list email is not handed to Resend for an address whose choice is off, or which is suppressed, at the moment of sending** — however long the row waited in the queue. Queue Health and the Email Queue page show these as skipped, as they do suspension.

**The gate is on the address and the member together.** A list email's queue row records the member it was written for. It is delivered only if that member's choice is on *and* the frozen `to` address is still that member's address: a row queued before an email change is skipped (`recipient_address_changed`), never sent to an address the member has left. Suppression is checked on the frozen address alone. **The cutoff:** the check runs inside the fenced transaction that authorises the send; a choice turned off after that transaction commits does not stop that one attempt (Summary, item 6).

The recipient query for Fact of the Day also filters on the choice, so the normal case never enqueues a row that will be skipped; the delivery check covers the gap between enqueue and send.

### Choices and their history

- A current-choice row per (member, topic) holding on/off, when it last changed and the source of the change.
- An append-only history row for every change: member, topic, new value, source (`signup`, `profile`, `unsubscribe_link`, `mail_client_one_click`, `complaint`, `hard_bounce`), wording version where the source is sign-up, and time. This is what makes consent attributable: for any list email we can show the change that turned its topic on.
- Onboarding completion writes the sign-up record (unchanged), both current-choice rows and their history rows in its existing transaction.
- A member with no row for a topic is off. Absence never means on.

### Unsubscribing without signing in

- **The credential.** A list email's unsubscribe token is issued for one (member, address) association and authorises exactly one thing: turning that member's list topics off or back on. It grants no session and reveals nothing but those choices and the address they belong to (the member's current address, shown on the page: David, 2026-12-02, Issue #1471). Its authority ends when the association ends — the member changes address or the account is deleted — so an old email can never change the choices of whoever holds the address later. An invite's token is a separate kind, issued for a bare address, and authorises only blocking or unblocking invites to it; it never acquires authority over a member's list choices, even if that address later signs up. The representation is the builder's choice; no new signing secret is required.
- **The surface is standalone.** The unsubscribe page is a small self-contained document served outside the SPA, like `/unavailable` — its markup, style and script are in the one response, and its only other request is the token POST. It therefore does not pass through the SPA's account redirects (`setup-redirect.ts`), and the token POST is not behind `requireEligibleActor`: a signed-in member awaiting Terms acceptance, or suspended, can still unsubscribe. Incidental session cookies are ignored by the token endpoints.
- **Geography.** The block is a Cloudflare redirect rule generated by `cloudflareRedirectExpression()`, not application middleware. The generated expression gains the unsubscribe page path, the token endpoint path and the Resend webhook path beside `/unavailable`, and the deployed rule is updated from it. Because the page is standalone, those paths are its whole dependency set.
- Every list email carries a footer link to that page and the `List-Unsubscribe` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers (RFC 8058). The headers and link are part of the frozen message. RFC 8058 requires both headers to be covered by the DKIM signature; that is a property of what Resend signs, so it is checked on a delivered message, not assumed.
- **A GET never changes a choice.** Mail scanners follow links; the page's script performs the change with a POST and shows the result with an "Oops, don't unsubscribe" (Issue #1471 reshaped the page: a pill and an opposite-action button per list, a one-click "Unsubscribe from all" that sets every list in one request and one transaction, and the address; `PLAN_1471_UNSUBSCRIBE_PAGE.md`), and a mail client's button POSTs directly in the RFC's form encoding. The footer link names its topic, so pressing it in a Fact of the Day email turns off Fact of the Day only; the page also offers the other topic's switch.
- The token endpoints are unauthenticated, exempt from the cookie CSRF check (the token is the authority), rate-limited, answer identically for an unknown or retired token and for a repeat, and are let through the read-only gate. **Background jobs keep running in read-only mode (Phase 16, Q3: 1), Fact of the Day included; this plan does not change that**, which is why unsubscribing must work there too.

### Fact of the Day

- Recipients: active, onboarded members whose Fact of the Day choice is on. Tier is no longer consulted.
- Send time: 08:00 `America/New_York`, year-round. The once-a-day period mark is defined on that local calendar day, and must hold across both daylight-saving changes (a 23-hour and a 25-hour day each send exactly once).
- The fact picker excludes facts sent in the previous 30 days, using a per-day record of what was sent, written in the same transaction as the batch. Candidates are all active facts, best score first, not only the top 100. If every active fact was sent within 30 days, Q7 decides: the plan is written for option 1 (least recently sent); option 2 replaces that with a recorded "nothing eligible" outcome for the day, shown in the admin panel, and the period mark still written so the day is not retried.
- The email: the fact rendered with the member's name and pronouns (HTML-escaped — today it is not), "Send this to a friend" and "Make it about someone" buttons that land on that fact's page, a footer saying why they receive it, a preferences link and the unsubscribe link.
- The two buttons must land in flows that work signed-out and signed-in: the builder verifies each destination in the browser lane, not only the URL. Campaign tags reuse the allowlist `artifacts/overhype-me/src/lib/analytics.ts` already carries into GA4 and PostHog.
- No tracking pixel means two things: none in our HTML, and open tracking off on the Resend sending domain, which can inject its own. The domain setting is read through the Resend connector in increment 2 and recorded in the PR; the inbox check confirms the delivered HTML has none.
- Volume: the batch is still one transaction, and all email shares one worker lane claimed by due time. Increment 2 measures, at 5,000 synthetic recipients against the mail sink: enqueue duration, queue drain time, how long an account email (a password reset) queued behind the batch waits, and recovery when the provider rate-limits. If account mail waits unacceptably or the batch cannot finish inside the job's limits, pacing or a priority for account mail is designed then, as its own reviewed change, before increment 2 ships.

### Attribution

First-party links in every email kind receive server-authored campaign tags (`utm_source=email`, `utm_medium=email`, `utm_campaign=<kind>`) before the message is frozen, in both HTML and plain text, through one shared link-building convention. Share-invite tags are added after `canonicalShareUrl` canonicalises the destination (it drops other query parameters by design). Existing destination, personalisation, token and fragment semantics stay intact, and a credential (a verification, reset or unsubscribe token) never becomes a campaign value. No redirect or click-tracking service is introduced. Coverage is established from the sender inventory in Settled Decisions.

### Welcome email

Enqueued inside the onboarding-completion transaction, only when that transaction's guarded update actually completed onboarding — so exactly one per account by construction, and none if completion rolls back. Class account. A suspended recipient is skipped by the existing rule.

### Bounces, complaints and blocks

- A signed webhook from Resend (`email.bounced` with a permanent bounce, `email.complained`). The signature is verified on the raw body with a secret held in the environment; an unverifiable request changes nothing. Processing is idempotent on the event's id.
- Either event writes a suppression for the address (reason `hard_bounce` or `complaint`) and, where the address belongs to a member, turns both list choices off with the matching history source. Account mail is still attempted: a password reset must not be withheld by us.
- The share invite's footer gains "Don't send me these": it writes an `invite_block` suppression through the token endpoint. A blocked invite is skipped at delivery; `POST /share/invite` answers the sender exactly as before, so it cannot be used to learn whether an address has blocked us.
- **Reason and class:** `hard_bounce` and `complaint` withhold list and invite mail to the address; `invite_block` withholds invites only. None withholds account mail.
- A member turning a choice back on (Profile or Undo) is allowed after an unsubscribe, and is refused while a `complaint` or `hard_bounce` suppression stands for their current address — the Profile switch shows the block and its reason rather than an "on" that would not deliver. Changing to a working address clears a bounce's effect (the suppression is on the old address); support can lift a complaint.

### Counts

One admin-only endpoint and a dashboard panel, keeping three things apart — the sign-up answer (ticked / pre-ticked / declined), current choices, and delivery blocks: onboarded members; sign-up answers by method; Fact of the Day on; Product news on; changes to off in the last 7 and 30 days by source; suppressions by reason; recipients of the last Fact of the Day batch and how many were skipped.

### Documents this changes

`Pricing.tsx`'s "Fact of the Day email" perk line and `Profile.tsx`'s "Daily facts incoming" sentence (both removed in increment 2, when the email stops being a perk); `docs/legal/privacy.md` (the Fact of the Day line; an editorial version, no re-acceptance, per the pre-seed rule) with its generated copy; `PLAN_GET_TO_LAUNCH.md` Phase 12 scope (audience sync moves to after launch) and `launch-feature-inventory.md` B11/G5/G11; a `decisions.md` entry for Q1–Q4; a new `docs/ai-context/email.md` routed from `AGENTS.md`.

## Data Model and Migration Impact

New tables (names for the builder to fix): current choices (member, topic) unique; choice history, append-only; address tokens, unique on normalised address and on token; suppressions, unique on (normalised address, reason); Fact of the Day send record, one row per local send day; processed webhook events, unique on provider event id.

- **Backfill, in the migration that creates the choice tables:** every onboarded member gets both topic rows — on where `marketing_consent_method` is `default_checked` or `ticked`, off where `declined` — each with a history row of source `signup` dated `marketing_consent_at`. Members not yet onboarded get no rows (off by absence) and receive theirs at completion.
- **Row-state matrix for the backfill:** onboarded + consented → two on rows; onboarded + declined → two off rows; onboarded with NULL method (possible only for accounts onboarded before Phase 5's columns; count reported by the migration) → two off rows, source `signup`, flagged in the migration's output; not onboarded → none; re-run → no change (insert-if-absent on the unique key).
- **Cutover (pre-seed; all current data is test data).** The property: no consent-unaware code enqueues or delivers list mail once choices are exposed, and no consenting member is left without rows. A normal publish does not prove the old release's process has exited (`docs/engineering/deploy-and-rollback.md`, "The new release boots"), so the first production publish of increment 1 follows one of two sequences, chosen in increment 1 before its PR opens and written into its Post-merge verification:
  - **Timed cutover**, if release evidence can prove every old instance has exited (`unable to verify: what Replit exposes that proves old-process exit; replit-platform.md and a connector question settle it`). Preconditions read immediately before publish: the old-style 09:00-UTC period's completion mark for Fact of the Day is committed (so the old producer's retries, catch-up and manual endpoint all answer already-sent until the next 09:00 UTC), and no `fact_of_the_day` queue row is pending, recovering or processing. No manual list enqueue or queue Retry during the overlap. Old-instance exit is evidenced before the earlier of the next 09:00 UTC and the new release's first list enqueue; if it cannot be, the fallback is the stop below.
  - **Explicit stop**, otherwise: David stops the production deployment before publishing (one click, pre-seed, no users), then publishes.
  - In both, on start the new release finishes legacy-list retirement and the insert-if-absent choice backfill **before** it enables the daily producer and the email worker. Retirement: every outstanding `fact_of_the_day` row written by the old release (no member binding, no unsubscribe content) that was never attempted is finished as skipped (`legacy_list_mail_retired`); a `possibly_sent` row is left to the never-twice protocol. Account-mail rows are untouched.
  - The insert-if-absent backfill also runs before recipient selection in every Fact of the Day batch and before Profile reads a member's choices, preserving existing rows and writing history only for rows it inserts — so a member completed by an old onboarding request is repaired without another restart.
  - The dev Repl is one process: a restart is its cutover. The PR records the retirement and backfill counts from dev.
- **Rollback:** the migrations are additive, but the behaviour is not reversible in place. Forward repair that keeps the gate is the rule. Any rollback to consent-unaware code must prevent **both** new list enqueue **and** delivery of already-queued list mail (the email worker starts independently of the producer): queued list rows are retired first. This is written into the rollback steps in `docs/engineering/deploy-and-rollback.md`.
- **Numbering:** Launch Phase 14 increment 7b is taking migration numbers. Each increment takes the next free number from `main` immediately before its PR opens and again before merge.

## Admin/User UX Impact

- **Profile → Email:** two switches with one line each saying what it is and how often; Product news says "occasional — none yet". States: loading, saving (per switch), saved, failed with retry, and "blocked after a spam report — contact support" when a complaint suppression stands. The admin-only Notification Preferences section is unchanged.
- **Unsubscribe page:** working, done (naming the topic, with Undo and the other topic's switch), failed with retry, and a neutral "this link is not valid" for an unknown token. No sign-in prompt. Brand tokens per `overhype-design`.
- **Invite block page:** done, with Undo.
- **Admin dashboard panel:** loading, loaded, failed; zeros shown as zeros.
- **Email Queue / Queue Health:** two new skip reasons, labelled in plain words.

## Security, Permissions, and Validation

- Token endpoints: the token authorises only the choices of its own address; constant response shape for unknown tokens; rate limit per IP and per token; tokens are never logged and never appear in analytics events (the unsubscribe page is excluded from PostHog autocapture of URLs, or the token is carried in the fragment/POST body rather than a tracked path — the builder picks one and tests it).
- Webhook: signature on the raw body, timestamp tolerance, idempotency on event id, secret from the environment only; the route is outside session and CSRF handling and writes nothing for an unverified request.
- Counts endpoint: `requireAdmin`.
- Preferences endpoints: the signed-in member's own rows only.
- The suppression and choice history tables hold addresses and are covered by account deletion: deleting an account removes its choices and history; a suppression is kept as the bare normalised address and reason (we must keep honouring a spam report), which the Privacy page states.

## Testing Plan

Runner commands per `docs/tests/TESTING.md`. Invariants proved, each with its negative case:

- **Class completeness:** every kind any sender writes is in the registry (compile-time), and every registry kind of class list or invite is refused delivery when its condition fails.
- **Delivery gate:** for each list topic — choice on delivers; off, absent, or suppressed skips; the skip survives an admin Retry; a choice turned off between enqueue and send skips. Account kinds deliver in every one of those states.
- **Suspension, never-twice and once-a-day suites pass unchanged**, plus: the new skip reasons take the same precedence position relative to `possibly_sent` as suspension does.
- **Unsubscribe is exercised through the real application stack**, not an isolated router: signed out; signed in as a member awaiting Terms acceptance and as a suspended member; and in read-only mode. In the browser lane the page completes an unsubscribe with every request outside the excepted paths blocked, which is what the Cloudflare rule does to a blocked visitor. The generated rule expression is asserted to except those paths, and the deployed rule is read back through the Cloudflare API after it is updated (`live`).
- **Token lifetime:** after an email change, and after another account takes the old address, the old link changes nobody's choices; an invite token never changes list choices.
- **Mail-client path:** the one-click POST in RFC 8058's encoding works; on a delivered message the DKIM signature's header list includes both unsubscribe headers (`live`, read from the delivered message's source at the inbox check).
- **Attribution:** every kind's first-party links carry the tags in HTML and text; no credential appears in a tag; share-invite links keep their canonical form plus tags.
- **Cutover:** legacy list rows are retired and counted, `possibly_sent` rows untouched; the start-up backfill gives rows to a member onboarded by an old handler.
- **Address change:** a list row queued for a member's previous address is skipped.
- **Unsubscribe:** GET changes nothing; POST with a valid token turns off exactly the named topic; mail-client one-click POST does the same; Undo restores; unknown token is indistinguishable; every change writes one history row with the right source.
- **Fact of the Day:** recipients are exactly the on set regardless of tier; one send per New York day across both DST transitions; no fact within 30 days repeats, and the exhausted-pool fallback; rendered body escapes hostile fact text and carries all four links with tags; the 5,000-recipient measurement recorded in the PR.
- **Welcome:** one per completed onboarding, none on rollback, none on a second completion attempt.
- **Webhook:** bad signature writes nothing; replay writes once; permanent bounce and complaint suppress and turn choices off; transient bounce does not.
- **Invite block:** blocked address skips; sender's response is byte-identical to the unblocked case.
- **Backfill:** the row-state matrix above, including re-run.
- **Exit evidence (launch plan):** a browser-lane scripted run against the production-mode harness and mail sink — sign up consenting → Fact of the Day arrives → follow its unsubscribe link → next day's run sends nothing to that member. A real delivery to David's inbox from the dev site at increment 2's close-out (the existing manual trigger; a paid run of a few emails, well under $1).
- **UAT (judgement only):** how the Fact of the Day and welcome emails read and look in a real inbox; whether the Profile switches and the unsubscribe page say the right thing.

## Implementation Steps

1. **Increment 1 — Choices and unsubscribe.** The cutover above; kind registry and typed `sendEmail`; campaign tags on every kind; choice tables and backfill; onboarding writes choices; the delivery gate; address tokens; the standalone unsubscribe page and endpoints; the geography rule's exceptions; headers on the frozen message; Profile → Email. Fact of the Day gains the footer link and the gate here (still Legendary recipients, now filtered by choice), so the Privacy page line is corrected in this increment.
2. **Increment 2 — Fact of the Day for everyone.** Recipients by choice; 8am New York; no-repeat record; new email body and links; escaping; volume measurement; inbox delivery to David.
3. **Increment 3 — Welcome email.** After Q5.
4. **Increment 4 — Bounces, complaints, invite block.** Webhook, suppressions, the invite footer and block page. David's one setup step.
5. **Increment 5 — Counts and documents.** Dashboard panel; `email.md`; launch plan, inventory and decisions entries.

Increments 3 and 4 depend only on 1 and may be built in either order. Launch Phase 7 increment 5 edits billing senders in `email.ts`: increment 1's typing change touches every sender, so it merges `main` immediately before its PR opens and keeps each sender's edit to the one `kind` argument.

## Risks and Mitigations

- **A daily email to every member is where deliverability is won or lost.** One-click unsubscribe, complaint suppression and consent-only sending are the mitigations; the admin panel shows complaint and unsubscribe counts so a bad trend is visible.
- **Batch size.** Measured in increment 2 before it ships; redesign is a named follow-up if needed, not an assumption.
- **Collision with other sessions.** Migration numbers taken late; `email.ts` edits kept minimal; nothing here touches the membership scheduler (Issue #1103) or billing copy.
- **Product news has no sender.** Stated on the Profile switch; the choice is recorded now so the list exists when the sender does.
- **Resend's rate limit and plan quota** are David's cost line (Summary item 6); `unable to verify: the team's actual API rate limit; the Resend dashboard or a measured send would settle it`.

## Questions for David

**Q6 — "8am Eastern" in summer.** (1) 08:00 `America/New_York` year-round; (2) fixed 13:00 UTC. Recommendation: 1 (Astra agrees). The design above is written for 1.

**Q7 — no eligible fact under the 30-day rule.** (1) least recently sent; (2) skip the day, shown in admin. Mine: 1. Astra's: 2 (round-0, A4). The design above is written for 1 and says what 2 changes.

**Q5 — the welcome email's wording.** The draft is in the Summary. Recommendation: approve as drafted (Astra agrees).

## Definition of Done

- Each increment's tests in the Testing Plan pass in CI, and its PR's UAT is accepted.
- On the dev site David can: change both switches; receive Fact of the Day without being Legendary; unsubscribe from the email and receive none the next day; receive the welcome on a fresh account; see the counts.
- The scripted consent → send → unsubscribe run is in the browser suite.
- A Resend bounce or complaint for a test address appears as a suppression and stops list mail to it.
- The Privacy page, launch plan, inventory, decisions and `email.md` say what the product now does.
