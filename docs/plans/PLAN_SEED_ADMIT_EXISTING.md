# Plan — Seed: admit an account registered before the invite gate

Issue #1828, workstream #1705 (Launch Phase 18, Seed). Production phase, accounts and auth (sensitive).

## Summary for David

1. **Problem.** An account made before the invite gate went on can read the site but can't take part, and Admin → Invites turns its address away as "already a member". So there's no way to let that person in and keep their account.
2. **What you get.**
   - Admin → Invites gets a second box, **Admit an existing account**. You type the account's email address and press Admit. The account then counts as invited at once, even in a session it already has open. It can take part as soon as it meets the usual requirements. No email goes out.
   - The Invites list shows the admission as a joined invite. The screen says **Admitted — invite #N**, so you can add that number to the Seed roster if you want it counted.
   - The member's History in Admin → Users records who admitted them and when.
   - Admit is turned down, with a plain reason, for: an address with no account (or with more than one), an account that already has an invite recorded, an admin account, and an account being deleted. Two admins admitting the same account at once ends in one admission.
   - The admission changes nothing else about the account. It still has to verify its email, finish setting up and accept the terms, as before.
3. **What it leaves out.** Undoing an admission (next), and members admitting themselves (never).
4. **Questions for David.** None.
5. **How you'll check it.** On the dev site, in Admin → Invites, you admit one of your test accounts that isn't invited. You judge whether Send and Admit are clearly different, and whether the success line, the refusals and the "Sent or admitted" labels read well. Tests prove the rest: the admitted account can take part, the refusals, admin-only access, two admins racing, the address changing mid-admission, no email sent, and the History record.
6. **Costs and risks that are yours.** No email and nothing paid. **There's no Undo yet (that's next).** An admitted account can contribute straight away if it meets the other requirements, and removing the admission later wouldn't take back what it already posted. So check the address before you press Admit. The Invites list and the dashboard's Seed tile count an admission like a sent-and-joined invite, which is why their label becomes **Sent or admitted**.

## Problem

Since PR #1804, an account takes part only when a seed invite names it as `joined_user_id`, or when it holds the admin tick (`invitedExpr`, `lib/seedParticipation.ts`). Accounts registered before the gate have neither and read as `uninvited`. `sendSeedInvite` and `resendSeedInvite` both refuse an address with an account (`already_member` / `ALREADY_MEMBER`), and an invite is consumed only when an account is created (`admitBySeedInvite`, called only by the two sign-up routes). No path exists to admit an existing account. David hit this on 2026-12-11 on the dev site; one account was fixed by hand with an inserted joined row.

## Direction

Issue #1828 — an admin-side action that records a joined invite against the existing account, the same row a real invited sign-up leaves behind (the issue's first option, chosen by David at the start of this lane, 2026-12-12).

## Product Intent

- In Admin → Invites, an admin enters the email address of an existing, uninvited account and admits it.
- From then on the account takes part like any invited member.
- Admission leaves the same record a real invited sign-up leaves: a joined seed invite naming the account. The Invites list shows it as joined.
- No email is sent.
- Refused, each with a plain reason on the Invites screen: an address with no account; an account already invited; an admin account; an account being deleted.

## Must Not Change

- Sign-up still requires an invite.
- Sending, resending and revoking invites behave as today.
- No member-facing screen changes (Launch Phase 17, #1566, owns them).
- "Invited" stays derived from the invite record at read time: no new stored flag, and no change to `seed_invites` or `users` columns (settled in `PLAN_PHASE18_SEED.md`).
- Eligibility's other states (suspension, age, deletion, verification, onboarding, legal acceptance) are untouched by an admission.

## Settled Decisions

- **Seed's count toward 50:** an admitted account counts only if David adds its invite id to the Seed roster, as today. The report (`lib/seedProgress.ts`) is unchanged.
- **Participation follows `seed_invites.joined_user_id`** (`PLAN_PHASE18_SEED.md`).
- **The account is identified by its current address, and its standing is judged by account id** (Astra scope S1). Whether it is already in is `invitedExpr` for that account id, never "is there an invite to this address": an invite to another address may have brought it in (Phase 13 Q11, whoever holds the link), and a live invite to this address may never have been used.
- **An outstanding invite to the same address is left untouched.** It is an unrelated link (S1). If it is later followed by someone signing up, that is a new account and the ordinary rules apply.
- **The member audit trail records the admission** (`recordMemberAction`, the settled *History recording* rule in `PLAN_ADMIN_USERS_SUPPORT.md`; S2). The joined row cannot by itself be told apart from an emailed invite followed by sign-up, so the history row is what says it was an admission.
- **Reporting keeps its counts and changes its words** (S3, my recommendation, which agrees with Astra's): the Invites list's **Sent** column header and the Seed tile's **Sent** label become **Sent or admitted**. The member's account tab in Admin → Users, which presents the invite as how they joined, says **Admitted by an admin** for an admitted account, read from the history row. No stored flag.
- **Affected-surface inventory.** Class: readers and writers of a joined seed invite. Oracle `git grep -n -E "joinedUserId|joined_user_id" -- artifacts/api-server/src ':!*.test.ts'`, run 2026-12-12, outside `lib/seedInvites.ts`: `seedParticipation.ts` (participation, works unchanged), `seedProgress.ts` (roster, unchanged), `adminMemberSupport.ts` `inviteFor` (the account tab, gains the admitted wording), and the test helper `__tests__/helpers/seedInvite.ts`. Inside `lib/seedInvites.ts`: consume (the writer today), list, summary, retention. Retention treats an admitted row like any joined row (the address is cleared once the account is deleted), which is correct.
- **Now / next / never:** now, the admit action and its reporting; next, undoing an admission; never, members admitting themselves by following an invite while signed in (Seed plan Q39, option 2).
- **Ceremony:** production phase, accounts and auth: full plan, Astra plan review, David's approval, specialist review, UAT section in the PR.

## Proposed Design

**One operation, one transaction.** `admitExistingAccount(adminId, rawAddress)` in `lib/seedInvites.ts`:

1. Normalise the address with the convention `sendSeedInvite` uses (`normalizeAddress`, shape and length checks). An invalid address is refused as `invalid`, with no lookup.
2. **Find and lock in one statement**: `SELECT … FROM users WHERE lower(email) = $address FOR UPDATE`. None → `no_account`. `users.email` is unique case-sensitively, so more than one case-variant match is possible in principle. That is refused as `ambiguous` ("More than one account uses this address. Find the right one in Admin → Users.") with a log line, because admitting the wrong one of two is worse than admitting neither.
3. **Then re-read in a fresh statement, after the lock is held** (Astra round 1, C1). Under Read Committed, the locking query's snapshot can predate a commit it waited on, and a later statement sees that commit (the pattern `lib/reactions.ts:65–73` uses). The fresh read takes the locked id and returns: whether its `lower(email)` still equals the address entered; the admin tick (`isRealAdminRow`); the account leaving (`userLeaving()`, the one "being deleted" predicate); and `invitedExpr`. The address no longer matching → `no_account`: an email change (admin editor, or the owner's confirmation) that committed while this waited never admits the wrong account. Admin → `admin`. Leaving → `leaving`. Already invited → `already_in`. The row lock is what makes two concurrent admissions produce one row and one `already_in`. The partial unique index guards only live invites by address, and nothing in the schema stops two joined rows for one account. Lock order: the deletion engine takes the population lock, then the owner-content lock, then this row. Admission takes only this row's lock, so the two cannot deadlock, and an acceptance that commits first is seen as `leaving`.
4. Insert one `seed_invites` row: `status = 'joined'`, `email` = the account's address normalised, `joinedUserId` = the account, `sentBy` = the admin, `sentAt = joinedAt = expiresAt = now()`, a fresh random `tokenHash` that is never returned or sent, and a fresh `blockToken`. The table's checks are satisfied (`joined` ⇔ `joined_at`; a non-live row may hold its address). The token is never usable: consume and open both refuse a `joined` row.
5. `recordMemberAction(tx, { memberId, actorId: adminId, action: "member_admitted", detail: { inviteId } })` in the same transaction, so the admission never commits without its record, and a record failure rolls the admission back.
6. No email is queued. The function never calls `queueInviteEmail` or `sendEmail`.

Returns `{ outcome, inviteId? }`.

**Route.** `POST /admin/invites/admit`, `requireAdmin`, `bounded` body `{ address }` (one address, `ADDRESS_MAX`), outcome → status: `admitted` 200 with `inviteId`; `invalid` 400; `no_account` 404; `ambiguous`, `admin`, `already_in`, `leaving` 409; each with a `code` and the plain message the screen shows. It sits beside the existing invite routes and shares their admin-only guard. It has its own per-admin limit through `checkSharedRateLimit` with an Admit-specific counter (Astra round 1, C7), so admitting never spends Send's allowance. The router has no general per-admin write limiter: Send and Resend share one, and Revoke has none. One `logger.info` line, like its siblings.

**Vocabulary.** `member_admitted` joins `ADMIN_ACTION_VALUES` in `lib/api-zod/src/adminActions.ts`, the hand-written vocabulary file (re-exported by codegen's allowlist, not generated), in the same change that records it, as its header requires. The member History view (`historyWords.ts`) renders it as "Admitted to take part (invite #N)".

**Admin → Invites.** A second card under **Send invites**, titled **Admit an existing account**, with one address field and an **Admit** button. A line of help says what it is for: someone who made an account before invites, and who should keep it. On success it shows **Admitted — invite #N** and refreshes the list. On refusal it shows the reason:
- `no_account`: "No account uses this address. Send an invite instead."
- `already_in`: "This account already has an invite recorded."
- `ambiguous`: as in step 2.
- `admin`: "This is an admin account. It doesn't need an invite."
- `leaving`: "This account is being deleted."
- `invalid`: "Not a valid email address."

A lost connection says the outcome is unknown and to refresh the list or check the member's History, never that nothing changed, because the admission may have committed before its answer was lost (Astra round 2). The words live in `invitesModel.ts` beside the other outcomes. The existing **Already a member, nothing sent** outcome of Send gains the hint "If they can't take part, use Admit below." The wording is judged at UAT.

**Reporting.** As in Settled Decisions: the column and tile label become **Sent or admitted**. The account tab's invite block reads the member's `member_admitted` history row when one names the invite, and says **Admitted by <admin>** on that date in place of "sent / opened".

## Data Model and Migration Impact

None. No column, no migration, no backfill. The admission writes one `seed_invites` row and one `admin_actions` row through existing columns. The one hand-fixed dev row from 2026-12-11 (seed invite 4) stays as it is. It has no history row, so it reads as an ordinary joined invite.

## Security, Permissions, and Validation

- Admin-only, enforced server-side by `requireAdmin` on the route. The client hides nothing that the server allows.
- The operation reads and returns no secret. The token hash it writes comes from a fresh random token that is discarded.
- An admission can never grant admin, lift a suspension, or skip verification, onboarding, age or terms. It writes only the row `invitedExpr` reads, and `eligibilityOf`'s other states are computed as before.
- The route accepts one address, bounded in length, with the body schema strict.

## Testing Plan

Integration tests against the test database (`phase18.admitExisting.test.ts`):
- An uninvited account is admitted. Afterwards a write it was refused (`INVITE_REQUIRED`) succeeds **in the same session**, and the Invites list shows the row as joined with the account's address.
- Each refusal (`invalid`, `no_account`, `admin`, `already_in` — including an account brought in by an invite to another address — and `leaving`) writes no `seed_invites` row and no history row.
- Admission leaves another state intact: an unverified uninvited account admitted is still refused with the verification code.
- Concurrency: two admissions of one account at once yield exactly one joined row, one `admitted` and one `already_in`.
- After an admission, the real member Account and History endpoints (not mocks) name it as an admission, with its invite id and the admitting admin (Astra round 2).
- Atomicity: a failure forced on the member History insert alone, as `adminMemberBilling.test.ts:456–484` does, leaves no `seed_invites` row.
- **No email**: observed with the offline producer-test approach `emailSuspension.test.ts:300–319` uses, with an ordinary Send in the same test as the positive control that the observation sees a send. Not an empty test outbox or job queue: `insertUnderTestKey: false` leaves those empty for a real send too (Astra scope note; round 1, C6).
- Address change while waiting: an email change committed while an admission waits on the row lock ends in `no_account`, with no row written.
- `ambiguous`: two accounts differing only in case both refused, with no row written.
- Non-admin and signed-out callers are refused by the route.
- An outstanding invite to the same address stays live and usable after the admission.
- The existing sign-up, send, resend, revoke and participation suites pass unchanged.

Frontend (Astra round 1, C5):
- Unit tests for the new outcome words in `invitesModel.test.ts`.
- An interaction test of the Invites page: Admit posts the single address to its own endpoint, shows the returned invite id, and refreshes the list to show the joined row. Each refusal reaches the screen in its plain words.
- A member-sheet test in the `supportTabs.test.tsx` pattern: the account tab and History tell an admission apart from an invited sign-up, naming the right admin and invite id.
- The existing render guard covers the admin page at computer sizes.

**UAT (David's judgement only):** whether Send and Admit are clearly told apart, and the wording of the success line, the refusals and the "Sent or admitted" labels, on the dev site. He admits one uninvited test account to see it. Whether the account can then take part is machine evidence, not his step. The E2E seed gives its journey accounts joined invites (`seed-e2e-test-accounts.ts:117–128`), so the UAT setup names or creates an uninvited test account first.

## Implementation Steps

One increment, one PR:
1. `admitExistingAccount` and its route, with the tests above.
2. `member_admitted` in the action vocabulary, and the History rendering.
3. The Admit card, its words, the Send hint and the label changes.
4. The account tab's admitted wording.
5. The PR body's Post-merge verification and `## UAT` sections.

## Risks and Mitigations

- **A test account admitted by mistake** is not reversible in the product until "undo" (next). Mitigation: it is visible in the list and History. Removing it by hand on the dev database is the same fix as 2026-12-11.
- **Case-variant duplicate addresses** are refused rather than guessed at (step 2).

## Definition of Done

- The machine evidence above, including the admitted account taking part in the same session, passes in CI, on a reviewed head, with the specialist accounts-and-auth review done.
- David has judged the wording at UAT on the dev site.
- No member-facing screen changed.
