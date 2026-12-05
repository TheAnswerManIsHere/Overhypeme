# Sign-up offers each mailing list as its own checkbox (Issue #1535)

## Summary for David

1. **Problem.** Sign-up asks one "send me emails" question and applies the answer to both
   mailing lists. Profile already manages them separately. So a new member can't choose one list
   without the other, and we hold no per-list record of what they agreed to.
2. **What you get.**
   - Set-up shows one checkbox per list: **Fact of the Day** and **Product news**. Each has the
     same name and one-line description as on Profile, taken from one shared definition, so a
     future list appears in both places.
   - In the US both boxes start ticked; everywhere else both start unticked (Q2: 1).
   - Each answer is kept separately: which list, whether the member ticked it, left it pre-ticked
     or unticked it, the wording shown, and when.
   - Each list starts on or off from its own answer.
   - The admin email counts show sign-up answers for each list separately.
   - Existing members keep their recorded answer, now filed under each list. Nobody is asked
     again.
   - The Privacy page and the Getting-started help describe two boxes. The Privacy change is an
     editorial version: nobody has to re-accept.
3. **What it leaves out.** No new lists. Existing members aren't re-asked. Removing the old
   single-answer fields from the database is a later clean-up.
4. **Questions for David.**
   - **Q3:** if we ever have to roll back to today's release for a while, two things follow.
     (a) Its admin email counts show members who signed up under the new screen as "not
     recorded". Their per-list answers and choices stay stored and reappear when the new release
     is back. (b) Someone halfway through the new set-up screen who resumes during the rollback
     sees the old single box, starting from the country default. Saving there can replace their
     unfinished per-list choices. Finished members' consent records and subscriptions are never
     affected. Accept both? Recommendation: **1, accept**. Avoiding them needs compatibility work
     for a rollback that may never happen, and keeping the old field alive would reintroduce the
     second source of truth this change removes.
5. **How you'll check it.** Automated tests prove the per-list choices, records and counts. At
   UAT you look at the two-box group on set-up, on a phone and on a computer, and judge whether
   the choices read clearly.
6. **Costs and risks that are yours.** Q3's two rollback limitations. One small effect besides:
   someone who has the old set-up screen open when this ships is asked to reload when they
   finish. Their half-finished answers are kept, and the new boxes start from their earlier
   answer.

## Problem

The onboarding screen (`artifacts/overhype-me/src/pages/Onboard.tsx`) shows one marketing box.
Completion (`artifacts/api-server/src/routes/onboarding.ts`) records it once on the account
(`users.marketing_consent_at / _method / _wording_version`). `writeSignupChoices` then copies it
into both list choices. Profile → Email (`EmailChoicesSection.tsx`) has a switch per list. David,
at UAT of PR #1496: "that needs to be broken out into whatever lists we have."

## Direction

Launch Phase 17 (UX polish, #1566, which this blocks), within the launch definition: first-time
consent is per list before launch. This increment makes the sign-up consent record per list and
derives the sign-up list from the same registry as Profile.

## Product Intent

- Onboarding shows one checkbox per mailing list in place of the single marketing box.
- Which lists appear, with their names and one-line descriptions, comes from the registry Profile
  → Email uses, so a new list appears in both places without a second edit.
- Each box's answer is its own consent record: the list, how it was given (ticked, pre-ticked and
  left, declined), the wording version shown, and the time.
- Each list's starting choice is that list's own answer.
- The admin email-counts "sign-up answer" counts are reported per list.

## Must Not Change

- Profile → Email behaviour, the delivery check (`listDeliveryBlock`), unsubscribe links and
  tokens, suppressions, and lock order.
- The rest of onboarding: name, handle, pronouns, date of birth, legal acceptance, Turnstile, the
  photo step, and the welcome email.
- The default rule: each box is pre-ticked for a visitor Cloudflare places in the US, and
  unticked elsewhere or when the header is absent (David 2026-10-30, applied per box by Q2: 1).
- Existing members aren't asked again. Their recorded answers are never rewritten, only filed per
  list.

## Settled Decisions

- **Reverses Phase 12's single answer** (that plan's Q2: 1: two choices, one sign-up answer).
  Recorded in `docs/ai-context/decisions.md`, citing #1535.
- **Q2: 1 (David, 2026-12-05):** the US default applies to every box. Lists don't get different
  defaults.
- **Where the per-list record lives:** the existing per-list history
  (`email_list_choice_history`) holds one `signup` row per (member, list). A new column records
  how the answer was given. The `users.marketing_consent_*` columns are no longer written for new
  sign-ups. They stay as the historical record, and dropping them is *next*.
- **The sign-up record is independent of the current choice** (Astra scope S1, confirmed in
  code). `applyResendEvent` (`lib/emailWebhook.ts`) turns off both choices of any account matching
  a complained or hard-bounced address, onboarded or not. So choice rows can exist before
  completion. Today history is written only for choice rows that completion inserts, so such a
  member would get no sign-up record. From now on, completion writes the sign-up record for every
  list whether or not a choice row exists. The current choice is still insert-if-absent, so a
  complaint or bounce that got there first stands.
- **One sign-up record per (member, list), by construction** (round 1 C3). A partial unique index
  on `email_list_choice_history (user_id, topic) WHERE source = 'signup'` is the guarantee. Every
  new-release sign-up writer (completion, the choice backfill, the historical repair) inserts with
  `ON CONFLICT DO NOTHING` against it. So concurrent repairs, such as a Profile save running
  beside a Fact of the Day batch, can't duplicate a record or count a member twice.
  - **Existing data can't break the index.** Today a `signup` history row is only ever written for
    a choice row that won its `(user_id, topic)` primary-key insert, in both
    `writeSignupChoices` and `backfillListChoices`, so at most one exists per pair. The migration
    still creates the index plainly, so a violation fails loudly and rolls back. It never deletes
    history.
  - **The previous release's plain insert can't hit the index during the overlap.** That release
    writes `signup` history in the same transaction that completes onboarding, and the repair
    only touches members already onboarded in its snapshot.
- **Draft compatibility** (Astra scope S2; round 1 C2).
  - **Old saved drafts:** a half-finished draft in the old single-answer shape opens in the new
    screen with that answer on every box (David's settled call). Completion records the wording
    the new screen showed.
  - **Old-screen autosaves:** the draft PUT still accepts an old screen's `marketingOptIn` and
    normalises it into the per-list map, using the same function that reads stored old drafts. So
    an old tab never erases a saved answer. Saving a draft records no consent and no wording.
  - **Old-screen completions:** a completion from an old screen, in the single-answer shape, is
    refused with a reload message, and no consent is recorded. Its draft is kept. This avoids
    recording the new wording for an answer given to the old one, and it needs no permanent
    legacy completion path. Mine to decide, recorded here.
- **Every answer must be explicit:** completion requires a true/false answer for every list in the
  registry. A missing or malformed entry is refused, never read as consent.
- **Copy:** each box reads as that list's Profile name and line. The wording version changes.
- **The Privacy page's "your marketing-email choice" becomes plural**, plus one line in
  `docs/manual/help/getting-started.md`. These ship as an editorial version that no account
  re-accepts (David 2026-11-28).
- **Affected-surface inventory.** Oracle:
  `git grep -n -E "marketingOptIn|marketingDefault|marketingWordingVersion|marketing_consent|marketingConsent|signupAnswers|MARKETING_WORDING_VERSION"`,
  excluding `docs/plans` and `docs/retired`, run 2026-12-05. 26 files:
  - **Changing:** the onboarding route and screen and their tests, `emailChoices.ts`,
    `emailCounts.ts` and the panel, the phase-12 suites, the acceptance driver, the a11y
    inventory and journeys, `profilePhotoCrop.spec.ts`, and `accounts-and-auth.md`, `email.md` and
    `cloudflare-configuration.md` (the default's wording becomes per box).
  - **Unchanged:** the legacy fixture allowlist (the columns stay), `measure-fotd-volume.ts` (its
    fixture writes to the kept columns), and migrations 0114 and 0192 (forward-only).
  - **The display registry's** only copy today is `TOPICS` in `EmailChoicesSection.tsx`.
- **Repair call sites** (round 1 C1, checked in code). `readChoicesBackfilled` runs the backfill
  only when a choice row is missing. `GET /admin/email-counts` runs no repair today.
- **Now:** the above. **Next:** drop `users.marketing_consent_*` (contract step). **Never (here):**
  new lists, re-asking existing members, changes to sending.
- **Tier:** production-phase product code with one additive migration: the full ceremony plus the
  migration specialist review. Plan-review tier `sensitive`. Keep clear of #1521 increment 3 (its
  migration takes the earlier number; this one is numbered at merge), #1488, #1615/#1627, #1616,
  #1607 and #1609.

## Source-of-Truth Analysis

- **Which lists exist:** `EMAIL_LIST_TOPICS` in `lib/db/src/schema/emailChoices.ts`, already
  enforced by the tables' check constraints. Still the one source.
- **How each list is shown (name, line):** today, a local array in `EmailChoicesSection.tsx`.
  It moves to one shared frontend module that both Profile and onboarding read. A test fails if
  its keys differ from the server's `EMAIL_LIST_TOPICS`. Onboarding renders the lists the server
  returns, in registry order, with copy from that module. No second copy is created.
- **What a member answered at sign-up:** today, `users.marketing_consent_*`. Afterwards, the one
  `signup` history row per (member, list). For members from before this change, those rows carry
  the account's answer, filed by the migration, so they are the only place read. The account
  columns become frozen history that nothing new reads, which keeps a second live source from
  forming.
- **What a member has chosen now:** `email_list_choices`, unchanged.

## Proposed Design

### The record

`email_list_choice_history` gains a nullable `signup_method`, one of `ticked | default_checked |
declined`. It is non-null only on `source = 'signup'` rows. Both properties are check
constraints. At most one `signup` row exists per (member, list), enforced by the partial unique
index. A member's sign-up answer for a list is that row: `subscribed`, `signup_method`,
`wording_version`, `created_at`.

At completion, in the existing transaction, still gated on `onboarding_completed_at IS NULL`, for
each list in the registry:
- **Write the `signup` history row**, whether or not a choice row exists (`ON CONFLICT DO NOTHING`
  on the index).
- **Insert the current choice if absent.** An existing row, from a complaint or bounce before
  completion, is kept, and no further history is written for it.
- **Method per list:** `consentMethod(answer, marketingDefaultFor(req))`, with the same default for
  every list (Q2: 1).
- **Account fields:** completion no longer sets `marketing_consent_*`.

### Members from before the change, and the overlap

The **historical repair** works on every onboarded member with a recorded
`users.marketing_consent_method`:
- **Existing `signup` row with a null method:** it gets the account's method (update-where-null).
- **No `signup` row for a list:** one is inserted from the account's method, wording version and
  consent time (`ON CONFLICT DO NOTHING`). `subscribed` is the method's on/off, not today's choice.
- **Member with no recorded method:** gets nothing and counts as "not recorded". An unrecorded
  answer never becomes a recorded decline.
- **Current choices:** never touched.

The migration runs it once. The previous release can still complete onboardings between the
migration and the switch: it writes the account columns and method-less `signup` rows. So the
same statement also runs in the application, checked identical to the migration copy by a test,
as 0192's backfill is.
- **It runs regardless of whether a member's choice rows are complete** (round 1 C1): at start,
  before each Fact of the Day batch, on a Profile save, and **before the admin counts are read**.
  The counts are the one reader of the sign-up record.
- **Profile's choice-read fast path is unchanged.** It still skips the choice backfill when both
  rows exist.
- **After the overlap it matches nothing new**, because the new release never writes the account
  method.

`backfillListChoices`'s existing choice-row insert keeps its behaviour. Its history insert also
fills `signup_method` from the account and is conflict-safe on the index. Migration 0192 is not
edited. Its parity test is moved to compare against the new migration's statements.

### The screen and its API

- **`GET /api/auth/onboarding`** returns `lists`: the registry topics in order, each with its
  starting value (the draft's answer, else the default). It also returns `listWordingVersion` in
  place of `marketingWordingVersion`.
- **The draft PUT** stores the per-list map. A legacy `marketingOptIn` in either a stored draft or
  an incoming draft body is normalised to that answer for every list, by one function.
- **Completion** requires `listChoices`, a true/false entry for exactly the registry's topics,
  and `listWordingVersion` equal to the current one.
  - **Old body shape** (`marketingOptIn` without `listChoices`) or a stale version: 400 with
    `code: "ONBOARDING_RELOAD"` and a message asking for a reload. The draft stays, and nothing is
    recorded.
  - **Missing, extra or non-boolean entries:** a 400 field error.
- **The screen** renders one checkbox per returned list, labelled with the shared module's name
  and line, under a short lead-in ("Emails you'd like:"). "Unsubscribe any time" stays as one line
  under the group. Each box has its own accessible label.

### Counts

`signupAnswers` becomes per list: `{ [topic]: { ticked, default_checked, declined, none } }`.
- **Before the read:** the counts route runs the historical repair.
- **Read:** onboarded members' `signup` rows only, unaffected by any later Profile, unsubscribe,
  complaint or bounce change.
- **`none`:** onboarded members with no `signup` row carrying a method for that list.
- **Panel:** the admin panel's sign-up section shows one row per list.

### Documents

- **Updated:** `decisions.md` (new entry; the Phase 12 Q2: 1 line marked superseded by #1535),
  `email.md` (*Choices and their history*, *Counts*), `accounts-and-auth.md`,
  `cloudflare-configuration.md` row 152 ("each list box"), `docs/legal/privacy.md` (editorial) and
  `docs/manual/help/getting-started.md`.
- **Wording version:** bumped to a new `lists-` value. The constant's comment points to the
  shared module as well as `Onboard.tsx`.

## Data Model and Migration Impact

One expand-only migration, numbered at merge after #1521 increment 3's:

1. **The column:** `ALTER TABLE email_list_choice_history ADD COLUMN IF NOT EXISTS signup_method
   varchar(16)`.
2. **Two check constraints:** the value set, and `signup_method IS NULL OR source = 'signup'`.
   Each is added only if absent.
3. **The index:** `CREATE UNIQUE INDEX IF NOT EXISTS` on `(user_id, topic) WHERE source =
   'signup'`, created before any insert.
4. **The historical repair above:** an update-where-null, then a conflict-safe
   insert-where-missing.

| Row state before | After |
|---|---|
| Onboarded, method recorded, `signup` rows exist with null method | the method is filled; nothing else changes |
| Onboarded, method recorded, a list has no `signup` row (choice came from a complaint/bounce first) | one `signup` row inserted from the account answer; choice untouched |
| Onboarded, method NULL | no change ("not recorded") |
| Not onboarded | no change |
| Re-run, or row already filled | no change |
| Written by the new release | already complete; matched by nothing |

- **Idempotent:** `IF NOT EXISTS`, guarded `WHERE` clauses and `ON CONFLICT DO NOTHING`.
- **Rollback:** restore the previous code and leave the column and index in place. The previous
  release ignores the column. Its sign-up history inserts only follow a won choice-row insert, so
  they never meet the index. Its choice and counts reads still work. Members who completed under
  the new release show as "not recorded" in the old counts. An unfinished per-list draft resumed
  under the previous release shows its single box from the country default, and an autosave there
  replaces the map; the new release cannot recover it (round 2 C8). Completed records and choices
  are untouched. Both are Q3 for David.
- **Observability:** the migration log line counts filled and inserted rows.
- The migration specialist review (`overhype-migration-review`) runs at build.

## Admin/User UX Impact

- **Onboarding:** two labelled checkboxes in place of one. Their starting state comes from the
  server. The reload message appears only to an old screen.
- **Admin email counts:** the sign-up section is per list. Its states are loading, error and
  zero, as today.
- **Profile:** visually unchanged. It reads the shared copy.

## Security, Permissions, and Validation

- **Completion** validates the per-list answers server-side against the registry, so a client
  can't add, omit or mistype a list.
- **The default** stays server-computed from `cf-ipcountry`. The client never states the method.
- **Counts** stay admin-only and count-only.

## Testing Plan

Invariants, with negative cases:

- **Mixed answers:** they survive draft save, reload and completion, and each list's choice and
  `signup` record equal that list's answer.
- **Defaults:** US means every box starts on; non-US or no header means every box starts off. The
  method is `default_checked`, `ticked` or `declined` per list accordingly.
- **Old drafts:** a scalar draft opens with that answer on every list and completes with the
  current wording.
- **Old-tab sequence:** a saved scalar decline (US visitor), then an old-tab autosave changing
  another field, then the old completion refused, then the new screen reloaded: every box is still
  declined.
- **Refused completions:** the old body shape, a missing list, an extra list, a non-boolean, and a
  stale wording version are all refused. Nothing is written and the draft is kept.
- **Choices that existed first:** a complaint or bounce choice row existing before completion
  still yields a complete `signup` record for every list. The off choice and the suppression
  stand.
- **Counts:** per-list sign-up counts are unchanged by later Profile, unsubscribe, complaint and
  bounce changes. Members with no recorded method count as `none`.
- **Legacy completion after the start-time repair:** with both choice rows present, then reading
  counts with no Profile save or batch in between, it counts in the right bucket.
- **Concurrent repairs:** one repair held uncommitted while a second runs leaves exactly one
  `signup` row per list and one counted answer per member.
- **The migration** fills method-less rows, inserts missing `signup` rows from the account answer,
  leaves unrecorded members and current choices alone, and is a no-op on re-run. The application
  repair runs the same statement, which a parity test enforces.
- **The display registry's** keys equal `EMAIL_LIST_TOPICS`. Profile renders from it unchanged.
- **Runners:** `pnpm --filter @workspace/api-server test` (phase5 onboarding, phase12
  emailChoices, counts and suppressions), `pnpm --filter @workspace/overhype-me test`
  (`Onboard.test.tsx`, `EmailCountsPanel.test.tsx`, `EmailChoicesSection.test.tsx`), and the e2e
  a11y journeys (`docs/tests/TESTING.md`).
- **UAT, the judgement residue only:** whether the two-box group reads clearly, and its layout on
  a phone and a computer. Switch states and counts are machine-checked, never UAT steps.

## Implementation Steps

1. Migration: the schema column, constraints, index and the historical repair. Extend the
   application repair and its call sites (counts included), and move the parity test.
2. The server: the per-list completion record, the conflict-safe `signup` rows, the stopped
   account write, the GET/PUT draft shape with legacy normalisation, and validation with the
   reload refusal.
3. The shared display module. Profile moves to it, and onboarding renders the list group.
4. Counts per list, API and panel.
5. Documents: decisions, email, accounts-and-auth, Cloudflare configuration, privacy (editorial)
   and Getting started.

One PR, built inline (sequential, tightly coupled edits).

## Risks and Mitigations

- **A missing sign-up record for members whose choice row came first.** Mitigated by the
  unconditional `signup` write and the repair's insert-where-missing, both tested.
- **The old release writing method-less rows during the overlap.** Repaired by the same statement
  at start, before batches, on a Profile save and before counts are read.
- **Concurrent repairs duplicating a sign-up record.** Prevented by the partial unique index.
- **An old screen recording the wrong wording.** Refused with a reload message. The cost is one
  reload for someone mid-set-up at deploy time. Old-tab autosaves are normalised, so no answer is
  lost.
- **Migration number collision with #1521.** Numbered at merge, after rebasing on `main`.

## Questions for David

- **Q2 (answered 2026-12-05: 1).** The US default applies to every box.
- **Q3: the rollback limitations.** These are the counts gap (Astra round 1, C4) and the overwrite
  of unfinished per-list drafts (round 2, C8). Recommendation: 1, accept both.
  The alternative keeps writing `users.marketing_consent_*` as a derived summary only so an old
  release can count it. That is a second record of the same answer, which this plan removes, and
  for a window that may never happen. Astra's view and mine agree.

## Definition of Done

- [ ] Every invariant in the Testing Plan has a passing test, and CI is green: Build, Test,
      Frontend Test, E2E Smoke and the review gate.
- [ ] The migration specialist review is done, and the migration applies cleanly on a copy of
      the current schema and on re-run.
- [ ] The intended behaviour can be exercised in the product: a new sign-up shows two boxes, and
      mixed answers reach Profile and the admin counts (machine-checked; David's UAT judges
      clarity and layout).
- [ ] Documents updated as listed; `decisions.md` records the reversal with #1535.
