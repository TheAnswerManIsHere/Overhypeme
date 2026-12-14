# Email

> How Overhype.me sends email, who may receive what, and how a person stops it.
> Built in launch Phase 12 (plan `docs/plans/PLAN_PHASE12_EMAIL_AND_LIST.md`,
> approved 2026-12-02; workstream #1439). Settled decisions and why:
> [`decisions.md`](./decisions.md) (Phase 12 entries). Primary code:
> `artifacts/api-server/src/lib/email.ts` (queue, freeze, delivery gate),
> `artifacts/api-server/src/lib/emailKinds.ts` (the registry), `artifacts/api-server/src/lib/emailChoices.ts` (choices, tokens,
> suppressions), `artifacts/api-server/src/lib/emailLinks.ts` (links and campaign tags),
> `artifacts/api-server/src/jobs/factOfTheDay.ts`, `artifacts/api-server/src/lib/welcomeEmail.ts`, `artifacts/api-server/src/lib/emailWebhook.ts`,
> `artifacts/api-server/src/lib/emailCounts.ts`; routes `artifacts/api-server/src/routes/emailChoices.ts`,
> `artifacts/api-server/src/routes/emailUnsubscribe.ts`, `artifacts/api-server/src/routes/emailWebhook.ts`; the standalone pages
> `artifacts/overhype-me/public/unsubscribe.html` and `artifacts/overhype-me/public/stop-invites.html`.

## Every email has a class

`sendEmail` takes a required `kind`; `EMAIL_KINDS` in `artifacts/api-server/src/lib/emailKinds.ts` gives
each kind one class, so a new sender cannot compile without choosing:

- **account** — verification, reset, billing, safety, admin, the welcome: sent
  whatever the member's choices. A suspended account still gets only the kinds
  in `SUSPENSION_PERMITTED_KINDS` (PR #1229); the welcome is not one of them.
- **list** (`fact_of_the_day`, `product_news`) — sent only while the member's
  choice for that topic is on and the address is not suppressed. Only Fact of
  the Day has a sender; Product news is a recorded choice waiting for one.
- **invite** (`share_invite`) — to people who may have no account; sent unless
  the address is suppressed.

An unknown kind reads as account mail.

## The check is at delivery

The queue freezes the whole message at enqueue (Issue #1000's never-twice
protocol: frozen message, idempotency key, `possibly_sent`; a refusal for
Resend's rate limit is not one of the five tries and leaves the record as it
was before that send, Issue #1469), and adds the
campaign tags before freezing. Whether it may go is decided when it is sent, in
`runEmailJob`'s `holdReason`, twice: once early (before the failure branches,
so a held job is *skipped*, never failed or retried) and again under lock in
the transaction that authorises the send. In order:

1. a suspended recipient (unless the kind is permitted) → `recipient_suspended`;
2. a list or invite email to a suppressed address → `recipient_suppressed`
   (list: a complaint or hard bounce; invite: any suppression);
3. a list email whose member's choice is off, absent, or whose frozen address
   is no longer theirs → `recipient_unsubscribed` / `recipient_address_changed`;
   an unbound list row from before Phase 12 → `legacy_list_mail_retired`.

A held job finishes `done` with `{ skipped: true, reason }`; the Email Queue and
Queue Health label each reason. An admin Retry re-enters the same gate, so it
cannot get round a hold.

**Priority.** List mail is queued at background priority (`JOB_PRIORITY`,
`-10`); everything else at normal (`0`), and the worker claims by priority
first, so a password reset never waits behind a Fact of the Day batch (PR
#1468; measured: 41.7 min before, 1.0 s after, at 5,000 recipients).

## Choices and their history

`email_list_choices` holds the current on/off per (member, topic); no row means
off. `email_list_choice_history` is append-only, every change with its source:
`signup`, `profile`, `unsubscribe_link`, `mail_client_one_click`, `complaint`,
`hard_bounce`.

**The sign-up answer is per list (Issue #1535).** A member's answer for a list
is their one `signup` history row for it — `subscribed`, `signup_method`
(`ticked`/`default_checked`/`declined`), `wording_version`, `created_at` —
never rewritten. A partial unique index (`UQ_email_list_choice_history_signup`)
keeps it to one per (member, list). At onboarding, `writeSignupChoices` writes
every list's `signup` row whether or not a choice row exists, because a
complaint or hard bounce can turn both lists off before set-up finishes. It
inserts the current choice only if absent, so that turn-off stands. The
account's older single-answer columns (`users.marketing_consent_*`) are no
longer written; they are frozen history, read only by the historical repair.

**The historical repair** (`repairSignupRecords`, also in migration 0216, with
a test that runs both) files a pre-#1535 member's single answer under every
list. It fills a method-less `signup` row, or inserts a missing one from the
account's answer and time, never from today's choice. A member with no recorded
answer stays "not recorded". It runs with the choice backfill (at start, before
each batch, on a Profile save) and before the admin counts, so a sign-up the
previous release completes during a deploy overlap is counted under its answer.

The choices of members from before Phase 12 are seeded by the insert-if-absent
backfill at start, before each batch and before Profile reads.

**Lock order, everywhere both are taken:** the address's suppression lock, then
the choice rows (PR #1506 round 1). The suppression lock is a transaction
advisory lock on `hashtext('email_suppression:' || normalised address)`:
exclusive for a writer, shared for the send's authorisation and for turning a
list on. A row lock could not do this; the row a writer adds does not yet
exist for a reader to lock.

## Unsubscribing without signing in

Every list email carries a footer link to `/unsubscribe#t=<token>&topic=<t>`
and RFC 8058 one-click headers (`List-Unsubscribe`, `List-Unsubscribe-Post`),
frozen with the message. The token is stored and random, one per (kind,
normalised address) in `email_address_tokens`:

- a **`member_list`** token speaks for one member at one address, and only while
  that address is still theirs; an address change retires it;
- an **`invite`** token is issued for a bare address and authorises only
  blocking or unblocking invites to it. It never resolves to a member's list
  choices, even if the address later signs up.

The token rides in the fragment, which never reaches a server. Opening the page
changes nothing, and neither does its script on arrival: the first POST carries
the token alone and only reads. Every change takes a tap, because mail security
scanners (Microsoft 365's link protection among them) open links in a browser
that runs the script; an arrival that acted let a scanner block an invite
nobody chose to block (2026-12-14). From an email's link the page offers that
email's list first ("Unsubscribe from <list>"); the mail app's own Unsubscribe
button (RFC 8058, `/api/email/unsubscribe/one-click`) stays one step. The page shows the address it acts for and offers one
"Unsubscribe from all", whose Oops restores exactly what the server replaced
(Issue #1471). The endpoints sit under `/api/email/unsubscribe`, ahead of
cookies, CSRF, the auth chain, the eligibility gate and the read-only gate, so a
member held at a sign-in step, suspended, or reading during a pause can still
stop email. The pages and endpoints are excepted from the Cloudflare country
rule (`EXCEPTED_PATHS` in `artifacts/api-server/src/lib/geography.ts`; `scripts/check-cloudflare.mjs`
records the deployed expression).

**Profile → Email** shows two switches. While a complaint or hard bounce stands
for the member's current address, a list cannot be turned back on (Profile and
the page's Oops answer 409); Profile says why. Changing to a working address
clears a bounce's effect, because the suppression is on the old address; support
can lift a complaint (`liftSuppression`).

## Fact of the Day

- **Who:** every active, onboarded member whose Fact of the Day choice is on,
  whatever their tier (Q1: 1).
- **When:** 08:00 `America/New_York` all year (Q6: 1). The once-a-day mark is the
  New York calendar day (Issue #1092's advisory lock, period mark and single
  all-or-nothing transaction). A start whose period has no recorded send
  catches up 5 minutes after start, so a dev app that slept through 08:00 sends
  when it wakes.
- **Which fact:** the best-scored active fact not sent in the previous 30 days,
  read from `fact_of_the_day_sends` (one row per New York day). When every active
  fact was sent in that window, the least recently sent goes again (Q7: 1).
- **The email:** one picture, linking to the fact page, then the fact in the
  member's name and pronouns, HTML-escaped. The picture is
  `/api/facts/:id/email-picture`, public, CORS-open and cached at most
  300 s: the member's newest **public** Overhype of that fact that shows
  them (`?overhype=<slug>`, chosen at queue time; a private one is never
  used, and a newer private one never hides an older public one); otherwise
  the fact's first offered gag's approved example with the face cut-out drawn
  server-side by the site's own code (`@workspace/api-zod/faceCutout`, label
  baseline matched to Chromium, guarded by golden images); otherwise a
  placeholder, so a missing picture is visible rather than skipped
  (PLAN_FOTD_PICTURE, David 2026-12-10). Then
  "Send this to a friend" (`/facts/:id?share=1`, which opens the share dialog
  once) and "Overhype It" (`/facts/:id/overhype?who=someone`); the
  footer, preferences link and unsubscribe link.
- **Volume:** at about 2 sends a second per server, 5,000 recipients take about
  42 minutes; a burst over Resend's per-second limit is retried by the queue
  (Issue #1469 tracks pacing).

## The welcome

Queued inside the onboarding-completion transaction, only when that
transaction's guarded update completed onboarding, so exactly one per account
and none if completion rolls back (`artifacts/api-server/src/lib/welcomeEmail.ts`). Account mail, sent
whatever the marketing answer (Q4: 1), worded as agreed (Q5). "Your first one
is free" appears only when the member's next picture is free
(`nextPictureIsFree` in `artifacts/api-server/src/lib/credits/ledger.ts`, shared with the picture flow).

## Bounces, complaints and blocks

- **Resend's report hook** (`POST /api/email/resend-webhook`) is verified on the
  raw body with the SDK's own verifier (Svix: `svix-id`, `svix-timestamp`,
  `svix-signature`). An unverifiable delivery changes nothing. It sits behind
  the global rate limiter (CodeQL's recognised shape) and ahead of the JSON
  parser. With no secret set it answers 503, which Resend retries.
- `email.complained` → `complaint`; `email.bounced` with `bounce.type`
  `Permanent` → `hard_bounce`. A transient or undetermined bounce changes
  nothing. Either reason suppresses every recipient address and turns off both
  list choices of any member at it, with the matching history source.
- Each event is applied once: its `svix-id` is recorded in
  `email_webhook_events` (id and type only, no address) in the same
  transaction.
- **The invite block:** every share invite's footer says "Don't send me these",
  linking to `/stop-invites#t=<invite token>`. Arriving only reads; a tap on
  "Stop invites to this address" blocks invites to it (`invite_block`), and
  Oops unblocks. `POST /share/invite` answers the
  sender exactly as before, so it cannot be used to learn whether an address
  blocked us.
- `email_suppressions` is the one source of whether an address is blocked,
  keyed by normalised address, not member. It is kept after an account is
  deleted, as the bare address and reason, so a spam report goes on being
  honoured; the Privacy page's retention table says so.
- Resend keeps its own suppression list for hard bounces. Ours decides what we
  enqueue and deliver and feeds the counts; theirs is a backstop we do not read.

**Secrets, per environment** (like the API key): `RESEND_WEBHOOK_SECRET_DEV` in
the workspace and `RESEND_WEBHOOK_SECRET_PROD` in the published deployment, with
`RESEND_WEBHOOK_SECRET` as the fallback. Each Resend webhook points at one
address and has its own signing secret. **The dev webhook exists** (2026-12-03,
proven with Resend's `bounced@resend.dev` and `complained@resend.dev`). **The
production webhook is a publish-day step:** create it pointed at the live site's
`/api/email/resend-webhook` for `email.bounced` and `email.complained`, put its
secret in the deployment as `RESEND_WEBHOOK_SECRET_PROD`, and prove it the same
way. Created before the code is published, its reports would reach a route that
does not exist yet.

## Attribution

Every first-party link in every email gets `utm_source=email&utm_medium=email&
utm_campaign=<kind>` in HTML and text before the message is frozen
(`tagEmailLinks`), keeping its path, query, tokens and fragment. API links and
already-tagged links are left alone, and a credential never becomes a campaign
value. No redirect or click-tracking service. No open-tracking pixel: none in
our HTML, and open tracking is off on the sending domain.

## Counts

`GET /api/admin/email-counts` (admins only) and the panel on the admin
dashboard keep three things apart: the **sign-up answer** per list (ticked,
left ticked, unticked, not recorded; read from the `signup` rows only, after the
historical repair), what members have **chosen now** per list, and
**blocked addresses** by reason. Beside them: lists turned off in the last 7 and
30 days by source (the sign-up answer is not a change), and the last Fact of the
Day batch (queued, left out before queueing, held back at sending). Counts only;
no address or member is named. "Held back at sending" is read from the batch's
queue rows, which Email Queue → Clear finished and retention delete; once fewer
remain than the batch queued, it reads "Not available", never a false 0 (PR
#1514 round 2).

## Gotchas

- A test that enqueues mail with a `re_test_*` key gets no row unless it passes
  `insertUnderTestKey`.
- An editorial Privacy version bump breaks
  `phase7.overhypes.legalEditorial.test.ts`, which pins the version list.
- The Resend connector's `get-email` returns the body, not the headers; a
  message's `List-Unsubscribe` and DKIM `h=` are read from the inbox's "show
  original".
