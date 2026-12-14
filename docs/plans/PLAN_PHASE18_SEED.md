# Launch Phase 18 — Seed

Workstream: Issue #1705 (sub-issue of #628). Draft v3, approved 2026-12-07; amendment 1 (order only), 2026-12-10; amendment 2 (the pause on production, Issue #1803), 2026-12-14.

## Summary for David

1. **Problem.** Seed is the first time people other than you use Overhype.me. Today anyone can still sign up, and nothing yet proves the readiness table is met on the build they will use.
2. **What you get.**
   - **Only someone holding an invite can create an account.** An account that came in without one can still read the site, manage itself and ask for help, but cannot submit, comment, react or make memes. Admins are not affected.
   - **The invite email carries your ask:** three facts, one shared meme, and anything odd. You send it in two waves from the Invites screen.
   - **Admin → Operations keeps a record of every time the site turned unhealthy** and which part failed. When the database itself is the failure, that record goes to Sentry instead.
   - **A check after every publish** says whether production's structure, the child-safety guards included, is intact.
   - **Every fault the afternoon needs can be triggered on purpose**, including spend that could not be recorded.
   - **The afternoon also trips the spending tripwire and presses the stop on the live site**, each shown to refuse a member's picture with the credit untouched, and each resumed.
   - **Before anyone is invited, and again after the afternoon, I list what testing left on production** and bring it to you. Nothing is deleted without your word.
   - **One readiness page:** every "must" row with its evidence on the exact build invited people will use, including the four open row-7 items. You read it at the end of the fault-injection afternoon and say go or no-go.
   - **During Seed, a count toward the 50:** only facts from people on the Seed invite list count, never yours or a test account's. If there are fewer than 25 after three weeks, I check in.
   - **Order, as you decided on 10 December (Q6: 2):** the invite gate and Seed's checks and tools (increments 1–3) are built and merged before the freeze, so the final security review covers them as part of the frozen build. The invite gate still gets its specialist review, and I confirm your account has the admin tick before it merges. The census, readiness page, fault-injection afternoon, go/no-go and running Seed stay after the freeze. Everything else is as approved.
3. **What it leaves out.** Live payments, the wider invite list and the real-data pass (Soft launch). Lessons that do not block Seed wait for Soft.
4. **Questions for David.**
   - **Q38 — which admin grants stay on production?** Admin rights come from three places: the admin tick on an account; a list of account ids in the server settings; and one email address written into the code, which makes any account holding it an admin without checking it. Recommendation: **1, keep the tick only.** The other two go, once I have confirmed on production that your account is ticked. What stays either way, for a signed-in admin: the console, marking an email verified by hand, no budget limit on your own renders, viewing a member's account with their Allow, and the crash drill.
   - **Q39 — accounts already on production when the gate goes on.** Recommendation: **1, they stay read-only.** Anyone you want in under the same address needs their old account deleted, with your approval each time, and then joins by invite. Option 2 adds a way to attach an invite to an existing account, so it keeps its history.
5. **How you'll check it.** At UAT, on the dev site, you judge the words: the refusal screen, the sign-up page's invite-only note and the invite email. Whether sign-ups are let in or refused is proven by tests. The afternoon is your check of the alerts.
6. **Costs and risks that are yours.**
   - **Seed cannot open before 1 January 2027:** fal's 30-day check on generated pictures (row 7) cannot be done earlier, and a "must" row is never waived.
   - The afternoon pauses the live site for a few minutes, pauses paid AI work for about ten more, and costs two or three renders, a few cents.
   - Deleting leftover test data or an old account is irreversible, and is asked of you each time.

## Problem

Seed (launch stage one, `docs/ai-context/launch-definition.md`) admits a small trusted group to production. Four things stand between today and that:

- **The invite gate is recorded, not enforced.** `artifacts/api-server/src/lib/seedInvites.ts` (header): "Until launch Phase 18 a sign-up without an invite still succeeds: the consume result is recorded and not enforced." Both account-creation paths call `consumeSeedInvite` inside the account transaction and ignore its result: `routes/localAuth.ts` (`POST /auth/register`) and `routes/auth.ts` (`POST /auth/pending-identity/create`, Google and Apple). Participation is not tied to an invite at all: `lib/eligibility.ts` derives eligibility from suspension, age, deletion, verification, onboarding and legal acceptance only.
- **Row 8 is unproven.** The fault-injection afternoon was carried here from Phase 16 (Q33: 1). Its run sheet (Issue #1029 comment, 2026-11-20 22:10Z) is a draft from before the spend-recording alert existed, and its "spend not recorded" row is blank.
- **Row 4 is half proven.** It asks for "the tripwire and the stop exercised on the deployed site". The only exercise on record is the UAT of PR #1486 on 2026-12-03, on the dev site (run record on Issue #1427: "Commit under test: `bf0f2fa5` (the Repl's checked-out commit"). The draft run sheet names neither (Issue #1803; amendment 2).
- **No go/no-go exists.** Row 10 asks for a runbook with a go/no-go that reads the table. Nothing compiles the rows' evidence against one build.

## Direction

`docs/ai-context/launch-definition.md` (the four stages, the readiness table, "the full readiness bar holds before Seed") and `docs/plans/PLAN_GET_TO_LAUNCH.md`, *Phase 18 — Seed*. This phase makes it true that strangers can arrive safely and only by invitation, on a build shown to meet every Seed "must" row.

## Product Intent

A small trusted group submits facts and makes memes on production, behind an invite gate, with David moderating every fact — and nobody arrives until every "must" row of the readiness table is shown met on the exact build they will use.

David's answers (2026-12-07):

- **Q34: 1** — two waves: about 5 people first, then 15 to 20 more after two or three clean days.
- **Q35: 1** — the invite carries a plain ask: submit at least three facts, make and share at least one meme, tell us about anything odd.
- **Q36: 1** — one readiness page, every "must" row with its evidence; David reads it and says go in words, in the same sitting as the fault-injection afternoon; a "must" row not met is a no-go with no waiver.
- **Q37: 1** — Seed ends at 50 approved facts, each rendered and with one meme made, however long that takes; a check-in if fewer than 25 after three weeks.

## Must Not Change

- Public meme pages, fact pages and their previews stay public and shareable, signed out included.
- An invite stays single-use, consumed with the account in one transaction, by whoever holds the link (Phase 13 Q11: 1).
- The child-safety boundary: no admin viewer for quarantined evidence, ever.
- Stripe stays in test mode, test purchases limited to accounts an admin allows (#1604).
- Every route open to a non-eligible state today stays open to it: recovery, support, legal reports, counter-notices, unsubscribe, support access (`GATE_EXCEPTIONS`).
- The dev-admin login stays impossible in production (`isDevAdminLoginEnabled()`).
- David's 2026-11-27 decision that production's app logs in as the database owner (Phase 15, 5c): `boundaryEnforced: false` is not new damage.

## Settled Decisions

- **Every scope item is in this phase** (the scope gate, 2026-12-07): enforced gate; the invite email's ask; the production census; the readiness page; the afternoon; the two carried checks; the admin-override ruling; running Seed to 50.
- **Never:** CSV seeding; a fact of David's counting toward the 50; a waived "must" row; real payments during Seed.
- **Order (amended 2026-12-10, David, Q6: 2; Issue #1705's comment of that date):** increments 1–3 are built and merged now, before the freeze, as ordinary production-phase PRs; increment 1, being accounts and sign-in, also gets the specialist review. Because they merge before the freeze, they are code already in the frozen head, so Phase 15 Block B's `/security-review` on that head covers them and the freeze rule's delta security review does not apply to them. Then the freeze, Block B's fixes, the final publish, the census, the afternoon on that build, the go/no-go, wave one. Increments 4–6 are unchanged and still follow the freeze. (Replaces v3's "the build waits for the freeze; increments 1–3 merge after it, each under the freeze rule's delta security review".)
- **Participation follows the joined account**, `seed_invites.joined_user_id`. It never follows the invited address, a cookie, a membership or a test-purchase allowance. A really-admin account (`isRealAdminRow`, `lib/adminIdentity.ts`) is exempt.
- **"Uninvited" is one more eligibility state**, derived at read time in `eligibilityOf` like every other state. It is not a stored flag, and not a second gate. The verified-actor gate already refuses every state-changing request from a non-eligible account except its exception table, so the new state inherits the inventory of writing routes and GETs that write, and the precedence rule, with no new route list.
- **Its place in the precedence is last**, after `terms_unaccepted`. An uninvited account that is also unverified is told to verify first, because the fix for "uninvited" is not in the account's hands. Onboarding needs no exception: an account not yet set up is `unonboarded`, which precedes it.
- **An uninvited account keeps every write that is about keeping or leaving the account**: the `terms_unaccepted` set (recovery, support, unsubscribe, support access, legal acceptance, deletion, Stripe portal and cancel). It loses everything that contributes: facts, comments, reactions, memes, uploads, pictures, shares, reports beyond the legal intake, ratings. The exact table is drawn from the gate's route inventory at build time, and the build reports it.
- **Refusal at sign-up happens before anything is kept.** A sign-up with no working invite commits no account and consumes nothing. The pending Google or Apple identity is left to expire as it does today.
- **The gate is code, not a setting.** It holds through Seed and Soft launch, and Phase 20 (Full US) removes it in a pull request. There is no admin switch: a switch that opens registration is not an incident lever (amendment v9's rule), and the no-rollout-flag rule applies.
- **The admin-override ruling is Q38.** Already settled, so not asked: the dev-admin login is refused in production; `ADMIN_API_KEY` is gone (#455); the crash drill stays as a standing admin control (Issue #1029 FYI, 2026-11-20). If Q38 removes grants, a read-only lookup on production confirms David's account holds the tick **before that change merges**, not at the census.
- **The counted population is the Seed roster.** The roster is the invite ids sent in waves one and two, written on the workstream issue as they are sent, minus any David marks as his or a test. "Joined by invite" alone is not enough: David or a test account can join by invite too.
- **The structure check reuses `structure()` in `lib/productionAdopt.ts`**, which compares trigger firing modes. It never uses the destructive adopt or reset paths, and it runs in a read-only transaction.
- **fal's 30-day check is checkable only from 2027-01-01** (Phase 14 close-out, Issue #1030). With no waiver (Q36), Seed's go is no earlier than that date.
- **Affected-surface inventory.** Class one is the places an account is created. Oracle: `git grep -n "insert(usersTable)" -- artifacts/api-server/src`, run when the build starts; every hit is either a sign-up path that consumes an invite or named as not a sign-up. At drafting, the two sign-up paths above are known. Class two is the writes the gate governs: the existing `GATE_EXCEPTIONS` and `MUTATING_GETS` inventory, which the gate test already diffs against its own copy.
- **Now / next / never:** as above. **Ceremony:** full feature. Increment 1 is accounts-auth (sensitive): specialist review, Opus builds. Increments 2–3 are internal tooling. Increments 4–6 are operations, not pull requests.

## Proposed Design

### Increment 1 — the invite gate (sensitive: accounts and auth)

**Admission.** `consumeSeedInvite` decides inside the account transaction. A sign-up whose consume does not succeed aborts the transaction, so the account and the invite roll back together. The response is one refusal code (`INVITE_REQUIRED`) and one message. Both creation paths share the decision, and no third path creates an account.

**Participation.** `eligibilityOf` gains `uninvited`. The row it reads gains an `invited` boolean, loaded with the rest of the row wherever eligibility is computed: true when a `seed_invites` row names this account as `joined_user_id`, or when the account is really-admin. A caller that does not load it reads it as absent, and absent is not invited, failing closed like `legalAccepted`.

`uninvited` is carried everywhere an eligibility state is: the API's schema for the signed-in user, every eligibility loader, and the browser's handling of a refusal code. The gate refuses with `INVITE_REQUIRED`, and the app answers it with one screen. The screen is plain: the site is invite-only for now, and you can ask on the support page. It never says the account did anything wrong. **It does not trap the account:** browsing, the account's own pages, support, sign-out and deletion stay reachable from it.

**Reads are unaffected.** An uninvited account reads as itself, like a `terms_unaccepted` one.

**Q39, option 2 only:** a signed-in, non-admin, uninvited account that follows a working invite consumes it against itself. The invite records the account as `joined_user_id`, single-use as before, and nothing else changes. The whole journey opens for that case: the Invites screen can send and resend to an address whose account is uninvited (never to an invited or admin one), and following the link (`POST /invite/open`) and redeeming it are allowed to an uninvited account. Not built under option 1.

**The invite email** (`buildSeedInviteEmail`) gains the Q35 ask in David's words, approved at UAT. Two waves need no new mechanism: the Invites screen sends up to 50 at a time already.

**Sign-up surfaces.** The sign-up page, for a browser without a followed invite, says up front that joining is by invite. It still allows the attempt, because the server is the gate. A visitor holding a followed invite sees the ordinary form.

**Q38, option 1:** `ADMIN_USER_IDS` and `BOOTSTRAP_ADMIN_EMAIL` are removed from every admin predicate (`authUser.ts`, `adminIdentity.ts`, `supportViewing.ts`, `adminLockoutGuard.ts`). The lockout guard then protects the last ticked admin alone.

### Increment 2 — the carried checks (internal)

**The post-publish structure check.** A read-only command compares production's live structure against the code-built reference, using `structure()`: tables, columns, constraints, indexes, triggers and their firing modes, the child-safety guard function. It reports any difference by name, plus the audit-boundary state as context. It runs through the Replit connector after every production publish from Phase 18 on, and the close-out skill's post-publish list gains it. A difference is a stop until explained.

**The health-transition record.** Every change of the overall health verdict (to unhealthy or unjudgeable, and back) is recorded by the evaluation that saw it, so a failure lasting one evaluation is kept. The record holds the time, the verdict, and each failed or unjudgeable part with its reason. It is written to a table that Admin → Operations lists for the last 30 days, pruned by the retention-windows job.

**When that write fails**, the same diagnosis goes through the database-independent reporting path (`operationalAlerts.ts`: "No database write is on this path"), as one Sentry event carrying the full diagnosis. Operations says that a transition could not be stored and points to Sentry. Neither path changes the verdict, blocks the alert, or throws.

### Increment 3 — what the afternoon and Seed need (internal)

**The spend-recording drill.** An admin-only Operations drill exercises the real detector deterministically: one dedicated stream (`writer: drill`, `provider: drill`) goes through the recorder's own failure accounting, `noteWriteResult`. The drill produces three failed writes in a row, which crosses the run arm ("a run of three failures with no success in it"), then one successful write, which re-arms it.

- **No paid call.** The writes are the drill's own, never a provider submission.
- **Nothing in the spend record.** The success leaves no row counted toward any budget, spend report or comparison with providers' bills; the builder chooses how and reports it.
- **One server.** The detector is in process memory, so all four writes run in the one process that answered the request.
- **Bounded like the crash drill:** admin only, an explicit confirm, a rate limit.

The drill's answer reports whether the alert fired. The run sheet records the push's arrival separately.

**The Seed progress report.** A read-only report, run through the connector and shown on the readiness page, counts qualifying facts. A fact qualifies when it is approved, was submitted by an account that joined through a roster invite, has the male example of every offered gag approved, and has at least one completed meme. The report lists distinct fact ids with their submitters. The roster lives on the workstream issue, never in the database, and is passed to the report as input.

### Increment 4 — the census and the readiness page (operation)

**Census**, after the final publish and again after the afternoon, before wave one: read-only counts and lists of facts, memes, Overhypes, comments, reports and non-admin accounts on production. The second run reports what the afternoon added. It also runs row 11's grandfathered-gag count. David decides each removal. A removal is an admin-console action or a reviewed script, never the Phase 3 reset, and an account removal goes through the deletion engine with its retention rules.

**The readiness page** is one Markdown document on the workstream issue, compiled for one named candidate build (the production deployment's commit). For each Seed cell of every row, the qualified ones included, it gives:

- the evidence, typed as code check, production observation or external confirmation;
- its source;
- met or not met.

The qualified cells are row 3's test-mode proof with purchases limited to allowed accounts, row 6's dispositions, and row 10's go/no-go itself. Row 7's inputs include #1522 (NCMEC's answers on reports filed by hand), the copyright agent registration, the `safety@overhype.me` forwarding, and fal's 30-day check. A change to the build after compilation marks every row it could affect as needing re-check. Nothing inherits a green.

### Increment 5 — the afternoon and the go/no-go (operation)

The run sheet is rewritten against the candidate build, keeping the original's three records per fault: whether David was told and how fast, how the product degraded, and whether recovery needed a human. It also keeps the original's "one ring per error" cooldown note. Changes from the draft:

- **The spend row** uses increment 3's drill and records the detector crossing its threshold, the push and the recovery.
- **Read-only mode gets the full scripted pass:** browse and personalise; a public write refused; an admin action and a payment webhook still processed; switch off.
- **Each fault ends with its recovery** and its alert re-armed (the Sentry error marked resolved, the incident cleared) before the next begins.
- **The worker-kill row's republish is the same candidate commit**, and is followed by the structure check.
- **The Republish-page look** is recorded during the pause.
- **The health-transition record is read at the end:** every unhealthy turn it shows is matched to a fault, and any unmatched turn is a finding.
- **The pause gets two rows, after the two render rows** (row 4; Issue #1803; amendment 2), set out below. They need a second, ordinary member account on production holding its one free credit, joined by invite before the afternoon: row 4's paid paths are never shown with an admin account alone (`launch-definition.md`).

**The pause rows (amendment 2).** The controls are on Admin → Costs (`routes/adminCosts.ts`, `lib/costLedger/pause.ts`).

*Before:* Claude reads, read-only, that paid AI work is running, and records the tripwire level found (expected 25) and today's unpaid figure. No open tripwire error sits in Sentry, so the alert can ring (the "one ring per error" note). As the member, David opens a fact's Overhype screen with a photo that has already passed its check chosen, and sees **Make it** enabled and one credit: a photo cannot be uploaded or checked once the pause is on. He uses that photo for every attempt below.

*Row A, the tripwire.*

1. David, on Admin → Costs, reads today's unpaid figure. It must be above one cent: the tripwire trips only when spending is strictly above the day's figure. The render rows normally supply it, since admin work counts as unpaid. If it is not (a new UTC day began), he makes one admin render first.
2. He sets the tripwire level to 0.01 and saves, then reads the page's line "Unpaid AI spending today: $X of $Y". X must be above Y. No new paid call is needed then: a level cut below what is already spent trips within the minute. If X is not above Y (paid AI work was already resumed once that day, which raises Y), one admin render is made and the line read again.
3. Within about two minutes the phone rings "Paid AI work paused: the day's unpaid AI spending passed its level", and the page reads "Paid AI work: paused by the tripwire".
4. After half a minute (each server re-reads the state about that often), as the member, he presses **Make it**. Expected: a message beginning "AI pictures are paused for a moment. Nothing was taken from your credits.", and the credit count, read again afterwards, unchanged.
5. He presses **Resume paid AI work**, then sets the level back to the figure found. The page reads running.

If the page has not turned to paused, or the phone has not rung, five minutes after step 2, the row is recorded as failed and stays outstanding: he resumes if paused, sets the level back to the figure found, and row 4 is not met.

*Row B, the stop.*

1. He presses **Stop paid AI work…** and confirms. The page reads "stopped", which also shows the tripwire's pause was lifted: a stop pressed during a pause keeps that pause's reason.
2. After half a minute, as the member, he presses **Make it**: refused with the same message, the credit count unchanged. He then tries to upload a new Profile photo: it is refused and no photo is added. The upload's words are recorded as seen, separately from the picture's.
3. He presses **Resume paid AI work**. After half a minute, as the member, he presses **Make it**: the picture completes and takes the one credit.

*Recorded for each row:* when the push arrived (row A only; the stop rings nothing), the words the member saw at each refusal, the credit count before and after each one, and the page's state after the resume.

*Left as found:* Claude reads back that paid AI work is running and the level is the figure found; the tripwire error is marked resolved in Sentry; any background job that waited during the pause has run. Two things stay, and the readiness page names them: until midnight UTC the tripwire's figure for that day is the day's unpaid spending at the resume plus one level; and the member account, its picture and the Costs change-log entries, which census two lists for David's decision.

The page is completed with the afternoon's rows, and David says go or no-go in words.

### Increment 6 — running Seed (operation)

**The waves.** Wave one goes out about 5 strong. Wave two, 15 to 20, follows after two or three days with no stop-the-site problem. Each wave's invite ids are added to the roster as they are sent.

**The count.** Claude runs the progress report at least weekly. At three weeks after wave one, under 25 qualifying facts triggers a check-in. Seed ends when the report shows 50.

**The lessons list.** Every problem reported or seen goes on a lessons list on the workstream issue. Each item is dispositioned: fixed now, because it blocks Seed (bugfix loop), or carried to Soft. The moderation stress test is David moderating every submission through the full pipeline, and his observations are lessons.

## Data Model and Migration Impact

- **One new table, the health-transition record:** id, time, verdict, failed parts as JSON. It is append-only and pruned by the retention-windows job (it joins `retention-schedule`). The migration is additive, with no backfill, and its rollback is a drop. Empty is the correct starting state.
- **No change to `seed_invites` or `users`.** `invited` is derived. Q39 option 2 reuses `joined_user_id`.
- **Production data removals (census) are David's decisions**, executed as listed. Each is counted before and after, and none touches child-safety evidence or legally retained records.

## Security, Permissions, and Validation

- **The admission decision is server-side**, in the account transaction. The sign-up page's notice is presentation only.
- **The participation gate is the existing verified-actor gate**, so a route added later inherits it by default. The gate test's copy of the exception table gains the `uninvited` row, and the diff catches drift.
- **An existing session of an uninvited account is refused at its next write:** eligibility is computed per request from the row.
- **The really-admin exemption uses `isRealAdminRow`**, the canonical predicate, so "view as user" cannot turn it off. Q38 narrows what really-admin means.
- **The drills and the reports are admin-only.** The structure check and the census are read-only transactions run through the connector.

## Testing Plan

Runner commands per `docs/tests/TESTING.md`.

- **Admission invariant:** for each creation path (password; Google and Apple through pending identity):
  - a sign-up with no invite, an expired, revoked or consumed invite, or a garbage cookie creates no user row, leaves the invite's state unchanged, and returns `INVITE_REQUIRED`;
  - a working invite creates the account and consumes it once;
  - the existing race and rollback tests stay green.
- **Participation invariant:** for an uninvited account eligible in every other way, every route in the gate's write inventory outside the `uninvited` exception row is refused, and every route inside it is allowed. An invited account and a really-admin account are unaffected. A session created before the gate was on is refused at its next write.
- **Reads:** an uninvited account's reads equal an invited account's.
- **Browser:** an uninvited account that hits the refusal screen can still browse, open its account pages, reach support, sign out and start deletion. A browser test covers this.
- **Public pages:** signed-out meme, fact and Overhype pages and their previews are unchanged (existing tests).
- **Q38 option 1:** an account holding the former coded address, or listed in the former id list, is not an admin. The lockout guard still refuses removing the last ticked admin.
- **Health record:**
  - a verdict that turns unhealthy for one evaluation leaves exactly one record naming the part, and the recovery leaves one more;
  - with the table write forced to fail, the health answer is unchanged and the diagnosis is reported on the database-independent path.
- **Structure check:** against the test database built from code it reports no difference. With a trigger disabled or dropped, it names it.
- **Spend drill:**
  - the three failures ring the alert once and the success re-arms it;
  - no paid call is made;
  - nothing it does appears in spend totals or the bill comparison.
- **Progress report:** fixtures prove that none of these counts:
  - a fact by an admin;
  - a fact by an uninvited account;
  - a fact by an invited account not on the roster;
  - a fact without its example;
  - a fact without a meme.
- **UAT (David's judgement only):** the refusal screen's words; the sign-up page's invite-only note; the invite email with the ask; the Operations record's readability.

## Implementation Steps

1. Increment 1 (one PR; Opus; specialist review). Under Q38: 1, the read-only production lookup that David's account holds the admin tick, before it merges.
2. Increment 2 (one PR).
3. Increment 3 (one PR).
4. The freeze lands (Phases 6–14, 16, 17 done, and increments 1–3 merged); Phase 15 Block B begins on the frozen head, its `/security-review` covering increments 1–3.
5. Block B's fixes; the final publish (David).
6. Census one, with David's removals; the readiness page compiled.
7. The afternoon; census two; the go/no-go.
8. Waves one and two; Seed running to 50; lessons dispositioned; Phase 18 closes.

## Risks and Mitigations

- **A forgotten account-creation path stays open.** Mitigated by the class-one oracle, run at build, and by both paths sharing one admission decision.
- **An exception row too narrow locks a member out of their own account.** Mitigated by inheriting `terms_unaccepted`'s set, which already covers leaving, help and stopping payment, and by testing every route in the table both ways, plus the browser test.
- **Lockout after Q38.** Removing two grants could leave production without an admin. The removal merges only after a production lookup shows David's account holds the tick, and the lockout guard stays.
- **The afternoon leaves the site in a bad state.** Each fault ends with recovery confirmed before the next, and the day ends with the health record read back to green and census two. Paid AI work left paused, or the tripwire level left at one cent, is caught by the read-back that ends the two pause rows.
- **A late fix after the readiness page.** Rows it could affect are re-checked, never inherited.

## Questions for David

- **Q38 — which admin grants stay on production?** Admin rights come from three places (`lib/adminIdentity.ts`): the account's `is_admin` tick; `ADMIN_USER_IDS`, a list of account ids in the server's settings; and `BOOTSTRAP_ADMIN_EMAIL`, an address written into the code that makes whichever account holds it an admin (`lib/authUser.ts:55`, with no check that the address is verified).
  1. **Keep the tick only.** The id list and the coded address are removed, after a production lookup confirms David's account is ticked. *Recommended: two fewer ways to become an admin, each invisible on the Users screen, and the coded address is a fixed string anyone can read in this public repository.*
  2. Keep all three as today.
  3. Keep the tick and the id list; remove the coded address.

  **What stays under every option, for a signed-in admin:** the console; marking an email verified by hand; no budget limit on the admin's own renders; viewing a member's account with their Allow; the crash drill. **Settled, not asked:** the dev-admin login (refused in production) and `ADMIN_API_KEY` (deleted).
- **Q39 — accounts already on production when the gate goes on.** An invite cannot be sent to an address that already has an account (`sendSeedInvite`: `already_member`), and an invite is consumed only when an account is created.
  1. **They stay, read-only.** For an owner to take part under the same address, David approves deleting the old account (its pictures and uploads go with it; the deletion engine's retention rules hold), and they then join by invite. *Recommended: no new mechanism, and the census will show how many such accounts there are, likely only test ones.*
  2. **Attach an invite to an existing account:** a signed-in, uninvited account that follows a working invite consumes it against itself and keeps its history. A small addition to increment 1, inside the accounts-auth review.

## Definition of Done

- Increments 1–3 merged, reviewed and live in the final publish. Their UAT judgement steps are accepted.
- The structure check reported clean after the final publish and after the afternoon's republish.
- The tripwire and the stop were each exercised on production, refused a member's picture with the credit untouched, and were resumed (row 4).
- Both census runs done; David's removals executed and counted.
- The readiness page shows every Seed cell met on the candidate build, and David's go is recorded in his words.
- Both waves sent, and the roster recorded.
- The progress report shows 50 qualifying facts.
- The lessons list has every item dispositioned.
- The intended behaviour can be exercised in the product: an invited person joins and takes part; an uninvited sign-up is refused.
