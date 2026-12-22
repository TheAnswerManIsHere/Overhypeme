# AI spending: alert early, stop one runaway account, pause everyone only in a disaster

Acceptance lock: required

Workstream: #2071. Tier: sensitive, production phase.

## Summary for David

This comes to you for approval because it adds to the database, changes how spending on AI is stopped, and adds one alert you didn't ask for: your phone also rings when an account hits its $10 stop.

1. **Problem.** A member can be refused AI work because of old spending measured against the Hy they were granted, while the site-wide safety pause trips at only $25 a day and misses one kind of runaway spending.
2. **What you get.**
   - Nobody is refused because of cost per Hy any more. That rule is gone.
   - Your phone rings when one account reaches $5 of uncovered AI spending in a day, and when the whole site passes $25. Uncovered means no purchase paid for it, including a failed picture whose Hy went back. Two accounts reaching $5 ring separately.
   - At $10 in a day, that one account's new AI work stops until the next day. It keeps its Hy and nobody else is affected. Your phone rings for that too. Admin accounts have no $5 warning or $10 stop, but their spending counts toward the site's figures.
   - At $100 in a day, AI pauses for everyone until you resume it, and the site goes into its existing read-only mode with the maintenance banner, so nobody thinks it's broken. Submitting facts, Max it, new photos, Overhypes and memes are grayed out and explain why. So is everything else that mode covers: likes, comments, new accounts and purchases, which also means nobody buys Hy they can't use. Browsing, sharing, signing in and canceling a membership keep working. Resuming AI brings it all back, unless you also turned read-only mode on yourself.
   - The Costs page shows both site figures and lists every account at $5 or more today, with a link to its member sheet. The $100 can be changed there; the $25 warning is fixed.
   - The member sheet's override becomes that account's own daily stop. Any value already saved takes on that meaning: Stacey's $5 becomes a $5 daily stop.
3. **What it leaves out.** Hy, prices, 20 Max it a month, daily limits, and vendor-side limits, which you set yourself.
4. **Questions for David.** None.
5. **Answered on my recommendation.**
   - When does a day end? Midnight UTC (5 PM Mountain in winter, 6 PM in summer), as the tripwire's day already does. A cost that arrives late still rings for the day it belongs to, through the end of the next day.
   - Does the $10 stop ring you as well as the $5 warning? Yes: a stopped member is something you would want to know.
   - What does an override of 0 mean? No AI work for that account. Blank means the usual $10.
   - Does stopping AI by hand also show the maintenance banner? Yes: members would otherwise meet the same broken-looking site.
   - Does the $10 stop on one account? No. Only that member is affected, and they get their own message.
   - Which AI work does the stop cover? All of it, including upload checks and writing helpers, because a loophole left open is the thing being closed.
6. **How you'll check it.** You look at the Costs page and the renamed setting on a member sheet on the dev site, without changing any data. Machine tests, on their own database, prove the warnings, stops and refusals. After publishing, two test alerts prove your phone rings twice.
7. **Costs and risks that are yours.** The stops act on spending we have recorded. Work already sent can finish, and many accounts spending at once can take the site past $100 before the pause takes effect. Account totals start partway through the first day. An alert is sent once and cannot be guaranteed to arrive if the alert service is down. Your separate protections are an enforced monthly limit at OpenAI and no unlimited automatic top-up at fal.

## Problem

`checkBudget` (`lib/budgetGate.ts`) refuses a member's paid call when all spending on record (13 months) plus the call exceeds $0.30 per Hy ever granted, and also refuses when it cannot calculate. A dev member with $1.03 of May spending and one Hy could not check a photo (#2070). Separately, the tripwire (`lib/costLedger/pause.ts`) pauses AI for everyone at $25 of a day's "unpaid" spending, and never counts a failed picture drawn on purchased Hy, whose Hy returns and can be spent again.

## Direction

Issue #2071, David, 2026-12-21: the limit is "a notification to me, not a block against the user", and the tripwires are "a disaster backstop during our seed and soft launch". This makes cost protection act on the one account causing it, and on the whole site only in a disaster.

## Product Intent

*Uncovered* spending is AI cost no purchase paid for: work on free or admin-granted Hy, every check, Max it, helpers, and a failed picture whose Hy was returned, purchased Hy included.

- PI-1 [increment 2]: an account whose recorded cost exceeds the old per-Hy allowance can still check a photo, make an Overhype through its output check, and use Max it.
- PI-2 [increment 1]: when a UTC day's uncovered spending passes $25, David's phone rings once for that day and AI keeps running.
- PI-3 [increment 1]: when it passes $100, AI pauses for everyone and his phone rings; both figures are shown on the Costs page, and the pause figure is settable there.
- PI-4 [increment 1]: a failed picture whose Hy was returned counts as uncovered, once, purchased Hy included.
- PI-10 [increment 1]: while AI is paused for the whole site, by the $100 figure or by hand, the site is in read-only mode: the maintenance banner shows, submitting a fact, Max it, adding a photo, making an Overhype and making a meme are unavailable and say why, and browsing still works; resuming AI ends it.
- PI-5 [increment 2]: when one account's uncovered spending reaches $5 in a day, whatever its override, David's phone rings once for that account and day, separately from any other account.
- PI-6 [increment 2]: at $10 (or the account's override) that account's new AI work is refused until the next UTC day, in words that say its Hy is untouched; the phone rings; other accounts continue; the next UTC day it works again.
- PI-7 [increment 2]: the Costs page lists accounts at $5 or more today with spending, stop figure, whether stopped, and a link that opens the member's sheet.
- PI-8 [increment 2]: the member sheet's override is that account's daily stop, named so; blank is $10, 0 is no AI work.
- PI-9 [increment 2]: a spending calculation that cannot run is logged and never refuses the member.

## Must Not Change

- MNC-1 [increment 1]: stopping and resuming AI by hand, and a re-armed day, control AI as today.
- MNC-9 [increment 1]: the read-only switch still works on its own; resuming AI never turns off a read-only mode an admin switched on, and what the mode allows and refuses is unchanged.
- MNC-10 [increment 2]: one account's stop never puts the site, or that member, in read-only mode.
- MNC-2 [increment 1]: the render of a successful picture on purchased Hy never counts as uncovered, a repaired cost record included. Its checks do count.
- MNC-3 [increment 2]: a picture refused by either stop takes no Hy, and one already admitted that cannot finish returns its Hy.
- MNC-4 [increment 2]: a safety check that cannot run still withholds the picture or upload.
- MNC-5 [increment 2]: the member sheet's other billing controls, 20 Max it a month, daily limits and three pictures at once are unchanged; admins have no per-account ring or stop.
- MNC-6 [increment 1]: Hy balances and prices are unchanged, and a member's cost history is still recorded and kept 13 months.
- MNC-7 [increment 2]: a suspended account and an uninvited account are still refused, with their own words.
- MNC-8 [increment 2]: a resent picture or Max it command still returns its earlier answer while the account is stopped.

## Settled Decisions

- David, 2026-12-21 ("agreed. q2 1"): the scope above, and the $10 per-account stop as a deliberate exception to "never a block".
- David, 2026-12-21, on the finished plan: when the site-wide limit triggers, the site "essentially" goes read-only with a maintenance banner. The existing mode is reused whole (Phase 16 design D; #1107, #1109), its wording his own, rather than a second, AI-only version: it covers everything he listed, memes included, and also stops sign-ups and purchases, which suits a signup-driven runaway.
- Supersedes the blocking part of the 2026-11-25 entries (the per-account cap; the backstop over 13 months) and the $25 pause of the 2026-12-02 AI pause entry. A `decisions.md` entry in increment 2 records it.
- `picture_return` (a failure) makes a cost uncovered. `picture_removed_return` (a decision removed a delivered picture) and a member's redo do not.
- Spending belongs to the UTC day its submission was sent. Each run also checks the day before for a warning not yet sent, so late costs, returns and repairs near midnight still ring, for their own day. Late spending never uses up the new day's allowance, and never stops an account or pauses the site after the fact.
- Existing cost records, their 13-month and 120-day lifetimes, and the platform ledger's anonymity are unchanged.
- Inventory: paid calls leave only through `ledgerFetch` and the recorded double (`lib/costLedger/fetch.ts`; the seam check in CI fails on another). `git grep -n "gateMemberCall("` finds the four old block sites: `command.ts`, `imagePromptJobs.ts`, `outputCheck.ts`, `enlargements/job.ts`.
- Now: the above. Next: tuning the figures on seed data. Never: a cost-per-Hy limit on members.

## Source-of-Truth Analysis

`ai_cost_records` stays the truth for what each submission cost and holds no person. `user_generation_costs` stays the member's cost history; it misses failed submissions and helpers, so it cannot answer "what did this account cause today". A new short-lived table attributes submissions to accounts, written in the same transaction as the ledger row, so the two cannot disagree on an amount.

## Proposed Design

**Attribution.** The ambient cost context gains the real account id and, for a member render, its picture attempt. The request middleware and stored job contexts carry them, as they already carry initiator and funding. A submission with an account writes an account row beside its ledger row, under the ledger's existing single accounting decision, so receipt repair and the live write never both count it. Admins are attributed too, because a returned picture of theirs is still site spending; they are excluded from the per-account ring, stop and list, not from the record. When the account is already gone, only the anonymous ledger row is written, as today.

**Funding is the lot's, on every writer.** Admission already fixes a render's funding from the lot it drew. Receipt repair today records everything unpaid, which would count a successful purchased picture. It recovers the funding instead, from the attempt's `picture_spend` through the same rule (`pictureFunding`, purchased redo lots included), and writes it to both rows. Where it cannot be established, unpaid stands. Checks and Max it are always unpaid, the output check included.

**Uncovered is computed when read, never rewritten.** An account row is uncovered when its funding is unpaid, or when its picture has a `picture_return` on the credit ledger. A cost that lands after the return is therefore counted without a second write.
- Account figure: the sum of its uncovered rows today.
- Site figure: today's unpaid ledger rows, plus today's paid account rows whose picture was returned, plus the anonymous subtotal below. The two sets cannot overlap, because the ledger row and its account row carry the same funding.

**Deleting an account never lowers the site figure.** Deletion removes both records that show a purchased picture was returned, and an admin can delete a runaway account at once, mid-incident. The purge therefore first adds that account's returned paid amounts to an anonymous per-day subtotal, in its own transaction and under the user-row lock that already orders it against cost writes. The site figure counts the subtotal once, and a re-armed day's figure does not move. It names no account or picture.

**Site ring and pause.** Each minute the site figure is compared with the fixed $25 warning and the stored pause figure, as two independent decisions: neither being paused nor being below the pause figure skips the warning, and one jump past both does both. The warning's once-a-day record is durable and shared by every server, in the same table as the account alerts. The pause figure uses a new configuration key with a default of 100, so a stored $25 is never read again and no data is edited.

A day re-armed by a resume before the deploy keeps the amount spent at that resume and adds the new figure, the rule David set on 2026-12-04 (#1572) for a changed level. The shown figure is the enforced one.

**Read-only while AI is paused.** The site is read-only when the switch is on or when AI is stored as paused, whichever the reason. It is derived where the mode is already decided (`isReadOnly`), so the gate, the public config the banner reads, sign-up and invites all follow with no second list of actions. Nothing writes the switch, so neither control can undo the other, and resuming AI ends it unless the switch is on.
- The Operations page shows the saved switch and the AI cause separately, so an admin can turn the switch on during an AI pause to keep maintenance on after the resume.
- Each half keeps its own rule when it cannot be read: the switch keeps its last confirmed value; an unreadable AI state refuses AI, as today, but does not by itself put the site in read-only mode. A stored state that is malformed counts as unreadable here. A pause confirmed before a failed read stays in force.
- Pages learn of it as they do now: on their next config read, about a minute, or at the first refused action, which keeps what was typed.
- The admin side says which cause applies. The Operations page's switch and the admin warning name the AI pause and link to the Costs page to resume. The Costs page's stop confirmation and pause text say the public site goes read-only.
- Admin routes, background jobs, payment webhooks and collecting work already sent continue as each mode already allows.

**Account stop.** Checked in two places:
- At the provider seam beside the AI pause, before anything is sent, so every path is covered, fallbacks and retries included. Collecting a request already sent is never refused.
- At admission of a picture, a Max it and an upload, after a resent command has found its earlier answer and before Hy or an allowance place is taken.

The refusal is a kind of the AI pause's refusal with its own reason, so existing handling applies: a picture ends and returns its Hy, a Max it returns its place, a safety check withholds, a job waits. A job waiting on an account stop is deferred to the next UTC day, not retried every minute. A Max it or picture that settles itself because of the stop stays terminal: the queue recognises every settled pause code, Max it's own included. The witness that lets the queue recognise a swallowed refusal carries the reason too. The site pause is checked first and its words win.

A photo check pending for more than five minutes is today treated as abandoned and offered again. A check deliberately deferred is recorded as such on the photo, and both the read and the admission path honour it until its due time: no "Check again", no second job. A deferred check keeps its generation. Abandonment is measured from the later of the original request and the deferred-until time, so a check becoming due gets the ordinary five minutes to run before it can be offered again, and a further deferral extends it. The page says the check is waiting for the account's reset, and stops polling as if a check were running.

A failed calculation logs and lets the call through. The site pause's own unreadable-state rule is unchanged.

**Account ring.** Each minute, accounts at $5 or more, and accounts at or past their stop, get one row per account, day and kind; only the insert that wins reports. The $5 warning does not depend on the override: in-flight work or a late return can take an account with a lower stop to $5, and it then rings. An override of 0 is a standing choice of David's, so it sends no daily stop alert. Each report has its own Sentry fingerprint (account, day, kind), so accounts are separate issues and one never hides another inside the five-minute throttle. It carries the account id and amounts, never a name or email. The guarantee is one reporting attempt per crossing, not delivery.

**The day before.** The warning step evaluates today and the preceding UTC day against the same daily alert records, so a crossing between the last run and midnight is still reported once. The day-before scan covers the two spending warnings only. The account-stop alert is claimed once per account and day by whichever comes first: the minute task finding the account at its stop today, or an actual refusal. So a refusal just before the reset still rings, and a cost found afterwards never implies a refusal that did not happen. Failing to record or send it changes nothing about the refusal. Enforcement and the resume rules read the current day only.

**Removed.** `checkBudget`, its errors, `gateMemberCall`, the per-Hy setting, the refusal words for new work, and the CI guards that protect only the old gate. `recordCost` and its guard stay. The stored failure code's wording stays, for pictures that already failed with it.

## Data Model and Migration Impact

Increment 1 adds three tables:
- **Account AI costs**: account (cascade on delete), UTC day, picture attempt (nullable), amount, funding, time sent. Indexed by account and day, and by day. Rows older than 35 days are purged by the lifecycle job; account deletion removes them.
- **AI spending alerts**: day, kind (site warning, account warning, account stop) and account (none for the site), unique together with the empty account counted as a value; same lifetime. Increment 1 writes only the site kind.
- **Returned spending of deleted accounts**: one anonymous amount per UTC day; purged after 35 days.

Deleting an account removes its alert rows as well as its cost rows. The account tables join the retention schedule and the Privacy page's retention table, whose "What your pictures cost us" entry is reworded to cover helpers and spending alerts: an editorial version, not re-accepted (David, 2026-11-28).

The photo's deferred-until time is a nullable column in increment 2's own additive migration.

No backfill: both start empty, so the day of the deploy is undercounted for accounts and exact for unpaid site spending. Old code ignores the tables; a rollback leaves them unused. The override column keeps its name, with its comment corrected. Row states: absent, unpaid, paid standing, paid returned, late after return, repaired, duplicate write (refused by the accounting decision).

## Admin/User UX Impact

- **Costs page:** today's uncovered figure against the fixed warning and the settable pause figure, and the account list, with loading, empty ("No account has reached $5 today"), error and retry states. The page's historical paid/unpaid split and the dashboard's spending label keep their figures and are worded as how the work was funded when it was sent, so they do not contradict today's uncovered figure. The dashboard's comparison with the pause figure uses the uncovered figure.
- **Member sheet:** "Daily AI stop (USD)", "Blank uses $10. 0 stops all AI work." with today's figure; the member history wording matches.
- **Everyone, while AI is paused:** the existing maintenance banner and the existing grayed-out explanation, word for word.
- **Member:** "Your account has used an unusual amount of AI today, so new AI work is paused until tomorrow. Your Hypium is untouched." An account whose override is 0 reads "AI work is turned off for your account. Contact support if you think that's a mistake." Shown wherever the AI pause is shown today: photo check, Overhype, Max it, upload. A photo check met by the stop stays waiting and offers no false "Check again".

## Security, Permissions, and Validation

The list and the figures are behind `requireAdmin`; the pause figure keeps its bounds and its entry in the cost change log. The override accepts 0 or more and is logged as today. The stop reads the real account, never a "view as" preview. The account id in a stored job context is treated as the enqueuer's record: an unreadable one attributes to nobody and still counts for the site.

## Testing Plan

Acceptance tests drive the browser against the acceptance launcher's server (recorded AI, its own fresh database). The acceptance PR adds what they need, all behind the launcher's existing test-database guard: a way to seed that database, to read captured alerts, to set the day and run the minute task, and recorded answers for both Max it engines. A missing recording fails in setup, so it can never pass for a spending refusal.

API tests prove the invariants:
- each kind of submission records the expected account, picture, funding and amount, asserted directly, never by a balancing sum;
- a returned picture moves both figures once, in either order of cost and return, and by repair; a repaired successful purchased picture moves neither;
- crossing, equality at $5, repeated observation, two servers at once, a jump past both site figures, day change, and two accounts in one minute;
- a deploy during a re-armed day: the enforced and shown figure, a later change, and the next day;
- read-only follows the AI pause for each reason and ends on resume; the switch and the pause overlap in either order without undoing each other; an unreadable AI state alone does not turn it on;
- a stopped account is refused on every member path while another is not, Hy and allowance are intact, and a resent command keeps its answer;
- a deferred photo check admits no second check while waiting, just after it falls due, or while running, and completes once; an abandoned one is still recovered;
- a crossing after the day's last run, a late return and a late repair each ring once for their own day;
- deleting an account with successful and returned purchased pictures clears its rows, leaves the site figure unchanged and the next crossing effective, a cost write racing the purge included;
- a refusal after the day's last run, a refusal racing the minute task, and a late return with no refusal: the stop alert is sent once, once and never, and the $5 warning is unaffected;
- the 35-day purge and account deletion clear both tables' account rows and keep the site warning;
- a failing calculation never refuses; a failing safety check always withholds.

UAT is the judgement residue: the wording, the Costs page, and the phone. Two synthetic account alerts are sent through the live production rule once after publish, touching no account or setting, to prove two pushes arrive.

Runners: `docs/tests/TESTING.md`.

## Implementation Steps

1. Acceptance PR: this plan, the manifest, one test or more per item, the acceptance-launcher stack in the acceptance job, and the test-only controls and recordings above.
2. Increment 1: migration, attribution, the uncovered calculation, the site ring and pause, read-only while AI is paused, the Costs and Operations page changes.
3. Increment 2: the account ring and stop, the account list, the override, removal of the per-Hy block, `decisions.md` and the subsystem docs. The block goes in the same PR as its replacement. Closes #2070.

## Risks and Mitigations

- **Overshoot.** The stops read recorded spending, so calls in flight finish. No total bound is claimed across accounts; David accepted the tripwire's delay on 2026-12-02, and the vendor limits are the hard stop.
- **An unattributed path.** It would escape the account stop but not the site figures. The per-kind attribution tests are held to the closed list of kinds, so a new kind without one fails.
- **Alert flood.** Many accounts at once ring many times; that is the signup burst David asked to hear about.

## Definition of Done

- Every item is `required` and passing; none is `pending`.
- The dev site's Costs page and member sheet show the new figures and wording, with no dev or production data changed to check it.
- `git grep` finds no use of the per-Hy ceiling outside migrations and history.
- The decision is recorded and #2070 closed.
