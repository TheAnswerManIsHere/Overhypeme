# Plan: Seed invites carry the invitee's name; Create account is pre-filled from the invite (#1600)

## Summary for David

1. **Problem.** An invited person has to retype the name and email the admin already knows. Display Name currently comes from the name a visitor typed in for personalized facts, rather than from the person's actual first and last name.
2. **What you get.**
   - **Admin Invites screen.** Every invite needs First Name, Last Name and Email. There are three fields for one person, or a pasted list of up to 50 people, one per line as `First, Last, email`. Lines copied from a spreadsheet also work. The invite list shows each person's name.
   - **The invite email** opens "Hi Sam,".
   - **Create account after following the invite link.** First Name, Last Name and Email are already filled in, and every field can be changed. The invite still works for whoever holds the link.
   - **Display Name**, on every email sign-up, starts as "First Last" and follows those two fields until the person types into it. A short line under it says it's shown publicly. First and Last move above Display Name.
   - **Names follow the invited address's retention.** They are deleted with the address, and the Privacy Policy says "name and email address". Nobody re-accepts the policy.
   - **Fixed along the way:** the paths that could write an invite link (and now a name) into server logs or a stored error message when sending fails: the send, the resend and the delivery queue.
3. **What it leaves out.** Google/Apple sign-up is not pre-filled. Invites already sent without names keep working, with only the email filled in. Resending one asks the admin for the person's name first, so every invite email sent from now on carries a name.
4. **Questions for David.** None. All four were answered (Q1–Q4: 1).
5. **How you'll check it.** Send a named invite to an email address that has no account yet (an alias works). Open the email in a fresh browser and check the greeting, check that the fields are filled in, change the Display Name, and create the account. The automated tests cover the rest.
6. **Costs and risks that are yours.** These are already accepted, and listed so you see them:
   - **The full name is public by default** (you asked for this). Accepting the default makes the person's full name public on their creator page and comments. It can also become their public page address (for example @samlee), because account setup suggests the handle from Display Name. Both can be changed during account setup. Changing the display name later leaves the page address unchanged. The hint line under Display Name says this, and the profile and help text that now says the first name "isn't shown on the site" is corrected.
   - **A forwarded link shows the invited details.** Anyone holding a forwarded working link sees the invited name and address (Q2: 1).
   - **Display Name has a 50-character limit**, and a longer "First Last" is cut at that point with the usual note.

## Problem

`seed_invites` stores only the address. The invite page and `GET /api/invite/held` deliberately say nothing about the invitee. The Create account form (`pages/Login.tsx`) starts Display Name from the browser's saved personalization name and splits First and Last Name out of it. That is the reverse of what David asked for on 2026-12-18.

## Direction

Launch Phase 18, Seed (#1705). Invited Seed members should join with as little friction as possible. This plan delivers backlog item #1600 (David, 2026-12-04). After this increment, an invite carries a name, and the sign-up it leads to starts from that name and address.

## Product Intent

1. An admin sending a Seed invite gives the invitee's First Name, Last Name and email address. Names are required on every invite (Q1: 1). A pasted list of bare addresses no longer sends.
2. A person who follows a working invite link and chooses to create an account finds First Name, Last Name and Email already filled in from the invite (Q2: 1).
3. Every pre-filled field stays editable, Email included. The invite is still consumed by whoever holds the link, whatever address they use (Q4: 1; Q11: 1 from PR #1583).
4. The invite email greets the person by first name (Q3: 1).
5. On Create account, Display Name defaults to "{First Name} {Last Name}". It follows those fields until the person edits Display Name. This applies to every email/password sign-up.
6. The admin's invite list shows each invite's name.

## Must Not Change

- A sign-up without a working invite is still refused by the server. Nothing on the client decides admission.
- An invite still works once. Resend (new link, old one dead), revoke, expiry and "admit an existing account" behave as today.
- The invite token never appears in a request line, a Referer or a log. Today that is true on the request path but not on two failure and dev paths (Proposed Design §6), which this plan closes.
- Google / Apple sign-up is not pre-filled from the invite.
- No account re-accepts the Privacy Policy (pre-Seed editorial rule, David 2026-11-28).

## Settled Decisions

- **Retention.** The invitee's names take exactly the invited address's retention. The run that clears the address clears them, and a row whose address is already gone loses its names on the next run. They are kept only as part of an account that joins, and only as what that person submitted. The Privacy Policy's invites sentence and retention row say "name and email address". `retentionSchedule.ts` and `privacyRetention.ts` describe the names too.
- **Pre-fill is a convenience, never an input to admission.** Values come from the server, for a browser holding a working invite, when Create account opens. `admitBySeedInvite` and the consuming transaction are untouched.
- **Batch sends stay** (scope exchange S1): `PLAN_PHASE18_SEED.md` sends Seed in two waves. The format is one person per line, as `First, Last, email` or tab-separated. The last field must be the address. The fields before it are first and last name, and a multi-word name sits within its own field.
- **Unnamed invites already sent** keep their links working, with email-only pre-fill. Resending one requires the admin to supply first and last name in that action (scope exchange S5, assessment 1). This follows from Q1: 1 and Q3: 1, which say every invite email sent carries a name, so it is settled by those answers and not asked separately. The original invited name stays beside the invited address until their shared clearing date, whatever details the joiner submits. The account holds only what the person submitted, or what Google or Apple supplied.
- **Name rule.** Invite names are validated and normalized server-side by `sanitizeAndValidatePersonalName` (`artifacts/api-server/src/lib/validators/personalName.ts`, over the shared `checkPersonalName` in `lib/api-zod/src/personalNameRule.ts`). It is the same rule sign-up applies, so any stored invited name passes sign-up unchanged, and the normalized result is what is stored.
- **Affected-surface inventory.** `git grep -n "seed_invites\|seedInvitesTable"` over `artifacts/ lib/`, run 2026-12-18, lists every reader and writer of the table:
  - `lib/seedInvites.ts` (send, resend, revoke, admit, open, consume, list, summary, retention)
  - `routes/seedInvites.ts`
  - `lib/seedParticipation.ts` and `lib/seedProgress.ts` (status only)
  - `lib/adminDashboard.ts` and `lib/adminMemberSupport.ts` (status and joined user)
  - `lib/emailChoices.ts` (block token)
  - the schema, retention and classification files
  
  Only send, resend, list, retention and the new pre-fill read touch the new columns. The others read status, ids and dates, which are unchanged.
- **Boundaries.** Now: all of the above. Next: nothing named. Never: pre-filling OAuth sign-up; locking the email.
- **Ceremony tier:** sensitive (accounts-auth, a migration). Full ceremony plus migration review.

## Proposed Design

1. **Data.** `seed_invites` gains nullable `first_name` and `last_name` (`varchar(100)`, ample for 50 graphemes). Null means one of three things: the retention job cleared the row, it is an admission row (no person typed a name), or it is an invite sent before this change. Requiring names is a runtime refusal in the send route and in `sendSeedInvite`, not a column constraint, because those three null cases are legitimate.
2. **Send.**
   - The request carries a structured list of people, each `{ firstName, lastName, email }`, up to 50. The pasted text is parsed once, in the browser. The server never sees the text, so it has nothing to split.
   - A malformed or over-long request is refused whole (400), which is different from a per-person outcome.
   - A person whose names fail the rule gets `invalid_name`, and the rest still send, as with today's per-address outcomes.
   - After a partial success, the unsent lines (unparseable, `invalid_name`, `invalid`, `failed`) stay in the box for correction, and the sent ones leave.
   - Dedupe and suppression are unchanged and keyed on the address. Send and resend keep their shared per-admin rate limit. The request bound and the textarea's `maxLength` both grow so that a valid 50-person paste of maximum-length fields reaches the server intact.
   - A re-invite of an expired address writes the new names on its new row.
3. **Resend** greets with the row's names. A row without names cannot be resent until the request supplies both names, which are validated as on send and stored on the row. The admin's Resend action asks for them only for such a row.
4. **Email.** `buildSeedInviteEmail` requires a first name: every send and resend now has one. Text and HTML open "Hi {first name}," (HTML-escaped). The subject is unchanged. Messages already queued are not rebuilt.
5. **One registration read.**
   - Create account makes exactly one uncached, read-only invite check, `GET /api/invite/registration`. It returns `{ held: false }`, or `{ held: true, invitee: { firstName, lastName, email } }` with names null when absent.
   - Its validity evaluation is the same function `openSeedInvite` and `/invite/held` use (one token-state evaluator, shared). It records no open. It sends `Cache-Control: no-store`.
   - The existing checking, none and failed-with-retry states govern the form exactly as today, so there is no state where the check passed and the details failed.
   - `/invite/held` stays for the Google/Apple connect step (`SignInConnect.tsx`), which receives no details. `/invite/open` is unchanged, so the landing page shows nothing personal.
   - Leaving Create account discards the previous answer, and returning shows the checking state until a fresh answer arrives. No earlier invite's values can show.
   - Values never go into browser storage or the personalization identity.
6. **Logs and stored errors.** Invariant: for a `seed_invite` email, no log line and no persisted error text (an outbox row's `lastError`, the admin email-queue view) contains the invite link, the greeting or the invitee's names. The known paths are:
   - the dev "Resend not configured" log, which prints the whole body;
   - a failed outbox insert on send or resend, whose database error carries the message and is logged raw;
   - the delivery worker's write of the frozen message to the delivery record (before dispatch and in rate-limit recovery), whose thrown error becomes `lastError` and is logged;
   - a failed write of the invite record itself (the insert on send, the update on resend), whose database error carries the names and reaches `routes/seedInvites.ts`'s error log or `lib/errorHandler.ts`.
   
   The fix: send and resend replace raw database errors from the whole invite transaction (the record and the queued message) with safe operational information before logging them or forwarding them to error monitoring. On the delivery path, an error that may contain the frozen message is replaced with a safe operational error (kind, job id and error class, never the driver's message) before it reaches a logger or the queue's failure handling. The no-transport log omits `body` for `seed_invite`. Ownership fencing, retry classification, duplicate-send protection, rollback and the per-address `failed` outcome are unchanged. The shared request redaction covers `firstName`, `lastName` and `people`. The queue is not redesigned.
7. **Create account form.**
   - Order: First Name, Last Name, Display Name, Email.
   - Sources of First and Last: the invite's names when the pre-fill returns them. Otherwise the browser's saved personalization name, split into first word and the rest, as today.
   - Display Name is "{First} {Last}" trimmed. It is recomputed whenever either field changes, until the user edits Display Name directly. From then on it is theirs, including clearing it, across retries and side switches within the visit.
   - A derived value longer than the shared 50-grapheme limit is cut at the limit with the existing limit hint. Neither source field is shortened.
   - A one-line hint under Display Name says it is shown publicly with your facts and comments. The profile card (`IdentityCard.tsx`) and member help (`your-profile.md`) stop saying the first name "isn't shown on the site": people see the chosen Display Name, which may include the real name. The handle behaviour settled by `PLAN_PHASE6_THE_LOOP.md` §5 is unchanged.
   - Email is filled from the invite unless the user has typed an email themselves. An invite-supplied email is tracked separately from a user-entered one, so a side switch or a different invite replaces only invite-supplied values.
   - A named invite's names take precedence over a saved personalization name.
   - Pronoun handling, validation messages and the OAuth buttons are unchanged.

## Data Model and Migration Impact

- **Migration `0240_seed_invite_names.sql`** is an expand migration: two nullable columns, each its own `ADD COLUMN IF NOT EXISTS`, because the runner rolls back a whole statement on a duplicate-column error and then records the migration as applied (`lib/db/src/migrate.ts`). There is no backfill and no rewrite. The Drizzle schema and journal are updated; the baseline is left as it is.
  - Verified states: a fresh install, an upgrade with existing invites, either column already present, both present, and a second run.
  - There is no down migration, because the runner is forward-only. A code rollback leaves the columns in place.
  - Retention clears names on its own branch (names not null and email null, or the existing window), not only together with `email`. So names an older worker left behind after clearing the address are cleared by the next run. The retention tests exercise that state.
- **Row states.**
  - Old rows: names null. Their links keep working, with email-only pre-fill. A resend requires both names, stores them and greets.
  - New rows: names set.
  - Admission rows: names null.
  - Cleared rows: names null. They are cleared by the run that clears the address, in all three branches (expired past window, revoked past window, joined account deleted), and any row whose address is already null loses its names on the next run.
- `tableClassification.ts` still says `product`. `retentionSchedule.ts`'s `seed_invites` window text names the names.

## Admin/User UX Impact

**Admin Invites screen.**
- One person: three labelled fields.
- A list: the textarea, whose placeholder shows `Sam, Lee, sam@example.com`.
- Per-person result lines gain `invalid_name` ("needs a first and last name using letters…", the shared rule's message), and a line that doesn't parse says so before sending.
- The table and mobile cards show "Name" beside "Invited". A null name shows "—", and a cleared name shows with the address as "(deleted)".

**Create account.**
- The states are those of item 7 above.
- A failed registration check withholds the form and offers retry, as the invite check does today. There is no silent fallback to an empty form.

**Email.** The greeting line.

## Security, Permissions, and Validation

- **The pre-fill endpoint is unauthenticated by design.** Possession of the cookie set by following the link is the capability, the same one that admits the sign-up (Q2: 1, Q11: 1). It reveals only what the admin entered for that invite, only while it is valid, and is uncached. A 64-hex token can't be enumerated, so the endpoint gets no rate limit of its own; it runs one indexed lookup by token hash.
- **Send** stays `requireAdmin` and `bounded()` with a strict body schema. Names are validated server-side, and the client is never trusted.
- **Logs and stored errors** are covered by §6.

## Testing Plan

API, with `pnpm --filter @workspace/api-server test`:
- **Send:** a send without names is refused per person; a named send stores the names and greets by first name; a mixed batch keeps each outcome.
- **Resend:** keeps the names and greets; an unnamed old row is refused without names, and with them stores them and greets.
- **Registration check (`/api/invite/registration`):** returns details only for a valid token and `{ held: false }` for unknown, used, revoked or expired; records no open; sets no-store.
- **Retention:** clears the names with the address in all three branches.
- **Logs and stored errors:** an induced failure on the no-transport branch, on the invite-record write (send and resend), on the outbox insert (send and resend) and on the delivery-record write leaves neither the link nor the name in captured logs or in `lastError`.
- **Delivery:** the actually queued email carries the greeting (observing a real queue insert as `phase18.admitExisting.test.ts` does).
- **Accounts:** a redeemed account holds the submitted values, not the invited ones; a provider journey with invited details different from the provider's keeps the provider's.
- **Admin screen:** the named list and mobile cards render; a nameless resend asks for names.
- **Unchanged paths:** sign-up with a different email still consumes the invite; sign-up without an invite is still refused.

Frontend, with `pnpm --filter @workspace/overhype-me test`:
- Display Name follows First and Last until edited, then stays the user's, including cleared.
- An invite's values fill untouched fields only.
- A late pre-fill response doesn't overwrite typing.
- The over-limit derived name is cut with the hint.
- The paste parser accepts commas, tabs and multi-word names, and reports bad lines.

Fixtures: `Login.test.tsx`, `Login.routing.test.tsx` and `e2e/helpers/seedInvite.ts` move to the registration response; the OAuth yes/no fixtures stay; `identityFlow.spec.ts` keeps an unnamed invite for its proof that dismissing personalization invents no name.

E2E: `inviteOnly.spec.ts` gains a named-invite journey through the real fragment landing page (follow link → form pre-filled → change email → account created). The e2e invite pool is seeded with named fixtures. `loopJourney.spec.ts`'s Display Name expectations are updated, keeping the proof that the account takes the person's edits. `a11yJourneys.spec.ts` sends a named invite by keyboard. Side-switch tests cover a different invite, an expired one, a failed check, and a deliberately cleared Display Name.

UAT residue: the email greeting as rendered in a real inbox; the form reading naturally.

## Implementation Steps

1. Migration, schema, retention clearing, retention and privacy text, editorial legal version.
2. Shared paste parser; send and resend with names; email greeting; log fixes; redaction keys.
3. `GET /api/invite/registration`.
4. Admin Invites screen.
5. Create account form: order, derivation, pre-fill, hint.
6. Tests and the e2e journey; docs (the Manual's admin console chapter, member sign-up help, the accounts and admin subsystem docs, and the pinned editorial legal-version test); `/simplify`; one PR.

## Risks and Mitigations

- **A forwarded link shows the invitee's name and email.** Accepted under Q2: 1.
- **Pre-fill racing with typing.** Fields the user has touched are never overwritten (§7).
- **Old unnamed invites.** They keep working without names (Settled Decisions).

## Definition of Done

- Every Product Intent item can be exercised on the dev site.
- The Testing Plan passes in CI (Build, Test, Frontend Test, E2E Smoke).
- The migration has been applied.
- The Privacy Policy and the retention documents name the names.
- The PR body carries the oracle, the `## UAT` section and the post-merge verification.
