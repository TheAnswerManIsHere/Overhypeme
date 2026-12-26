# Plan: how Overhype.me is changed, released, run and recovered on AWS

Acceptance lock: required

Workstream: #2386

Question IDs are this plan's own. An answer from the AWS plan is written
"AWS Q4", "AWS Q5", "AWS Q9".

## Summary for David

**Why this needs your approval:** planning found consequences you have not
seen (how a restored site may stay partly closed, who may delete a replaced
store, data kept past a promised date); it touches production, keys, payments
and members' data; and five questions in it are yours.

1. **Problem.** The AWS plan says how we move and what I may touch. It does
   not say how the product is changed, released, patched and rescued week
   after week. Today nothing stops you approving an untested version.

2. **What you get.**
   - You are asked to approve a version only when every test has passed on
     it and it has run on staging. The request says what is in it and
     whether we can go back from it.
   - A bad release is noticed and, where that is proven safe, taken back
     without you. That covers the app on AWS; a bad Cloudflare change needs
     your approval to undo, once that key is locked down. Otherwise I limit
     the harm, and your phone rings.
   - A damaged site is brought back with its database and pictures together.
     For anything a member deleted, made private or withdrew since, the safer
     choice wins; what cannot be proven stays blocked.
   - One register of every outside system and key, with warnings before
     anything expires.
   - A runbook for every task, one page that is only yours, and a copy that
     opens when GitHub, AWS or I am down.
   - Everything I cannot do, each with an owner.

3. **What it leaves out.** AI that repairs unattended beyond the fixed menu,
   gradual releases, a status page, a second region or cloud.

4. **Questions for David.**
   - **Q4: how long may recovery take, and how much recent work may be
     lost?** You asked for recommended targets: reasonable at Seed, tighter
     in production, and no expense before revenue. *Back within / work lost:*

     | What happens | Seed | Soft (real payments begin) | At revenue |
     |---|---|---|---|
     | A bad release, safe to undo | 15 min / none | 10 min / none | 5 min / none |
     | The database's machine fails | 1 hour / 10 min | 1 hour / 10 min | 5 min / none |
     | Data damaged or deleted | 4 hours / 90 min | 2 hours / 15 min | 1 hour / 10 min |
     | The whole Amazon account lost | 3 days / 1 day | 2 days / 1 day | 1 day / 4 hours |
     | Amazon's region down | we wait it out | we wait it out | we wait it out |

     Seed and Soft add nothing to the running bill; Soft's are won by
     building, not buying. *At revenue* buys a standby database and more
     frequent copies outside Amazon, about $75 a month together by my
     estimate. I ask you to switch it on in the first month real revenue
     passes $500; nothing starts by itself.

     These are targets: each is measured before its stage, and a missed one
     holds that stage until it is fixed or you change it. The clock starts at
     the alert and stops when a member can sign in, make an Overhype and see
     their own things. Some accounts, pictures or email can stay restricted
     longer, a few for good, where the damage destroyed what people had
     chosen; after losing the whole account that is the normal case.
   - **Q5: if you cannot be reached, should someone you trust hold sealed
     instructions for recovering your accounts?**
     1. *Yes.* They can help regain access. They cannot approve a release or
        a restore.
     2. *No.* What only you can do waits for you.

     Recommendation: 1.
   - **Q6: may I close the site without you when it is showing private data
     to the wrong people, or destroying data, and nothing gentler stops
     it?** Your AWS answer lets me do anything that does not take the site
     down, and this does.
     1. *Yes, for those two cases only.* You are alerted at once, and only
        you can reopen it.
     2. *No.* I alert you and wait. If you cannot be reached, the exposure
        or the damage goes on until you can.

     Recommendation: 1. Closing destroys nothing and can be undone; exposed
     or destroyed data cannot.

   - **Q7: may you, and only you, permanently delete a replaced database or
     picture store after a recovery?** Today nobody can.
     1. *Yes,* from your own sign-in, once the replacement is proven, the old
        store serves nobody, and everything we must keep is accounted for.
     2. *No.* I must find another way to dispose of it before recovery can be
        signed off.

     Recommendation: 1. Keeping it for ever would break our promises about
     deleted content. The live store stays protected from everybody.
   - **Q8: if a disaster destroys the record of whether somebody cancelled
     the deletion of their account, may we keep their data past the promised
     date while we find out?**
     1. *Yes.* Nobody can see it, you are told before the date, and each case
        ends with a recorded answer. A few may never be settled.
     2. *No.* Before Seed I design and prove a way to keep that evidence
        outside Amazon.

     Recommendation: 1, with a line saying so added to the Privacy page
     before Seed. Deleting an account someone chose to keep cannot be undone.

5. **Answered on my recommendation.**
   - *May an urgent fix skip tests?* No (your Q3). It takes about 40 minutes
     plus review and your approval; meanwhile we go back or pause.
   - *Do AWS, setting and key changes need every test?* No, unless they
     change which code runs. They are tried on staging and need your
     approval.
   - *May I limit member changes, or pause background work, alone?* Yes.
     Neither destroys anything and the site stays up, which is your test from
     AWS Q5. The first still lets people do things they must always be able
     to, such as unsubscribe or cancel. The second also stops the hourly
     backup and the automatic filing of child-safety reports, so your phone
     rings at once and hourly, and a report that falls due is filed by hand.

6. **How you'll check it.** You refuse one release and approve one. You
   follow your page through a pretend outage without me. **Two gates:** the
   release gate and every way back are practised before production moves to
   AWS. Before Seed you review and sign off the register, the runbooks, the
   results of the drills and your own responsibilities together.

7. **Costs and risks that are yours.**
   - *Your time:* about half a day of practice before Seed, then roughly 85
     minutes a month, plus releases and incidents. Practice will correct
     this.
   - *Money:* nothing beyond the AWS bill you already approved until there is
     revenue. That bill falls by about $50 a month until then, because the
     standby database waits too. Anything that would cost more comes to you
     first.
   - *Until the lockdown* right after a successful move, I hold a Cloudflare
     key that can change the live site and reach the backup kept there (AWS
     Q9).
   - *Losing the whole Amazon account* also loses the child-safety evidence,
     which by an earlier decision has one copy.

### What is yours

**On a schedule**

| When | What | How long |
|---|---|---|
| Each release | Read the request, press Approve or Reject | 5 minutes |
| Weekly | Type `/maintenance`; answer what it asks | 10 minutes |
| Monthly | Look at the bills page and enter the ones we cannot read | 15 minutes |
| Quarterly | Replace the keys only you can make that are due; look over who has access; one practice drill | 1 hour |
| Yearly | Check the domain and Apple's membership renewed (the copyright agent every third year); check the recovery copy opens and both sign-in devices work | 1 hour |

**When something happens**

| What happens | What you do |
|---|---|
| The phone alert rings | Open the session it names. If none started, follow your page. Allow 15 minutes |
| Going back is not safe, or data is damaged | Approve the restore, once you are shown what is lost and what stays blocked. Allow an hour within the 4 |
| A key leaks | Replace the ones only you can make, in the order given. About 10 minutes each |
| Members' data may have been seen, or a child-safety report is due | Decide what is said and to whom, and take legal advice; the runbook names the deadlines. Expect to give it the day |
| A vendor locks the account | You are the account holder: you appeal. An hour to start; the wait is theirs |

**Only you, always:** owning the accounts and their two-factor devices;
paying; legal, child-safety and copyright duties; the domain; approving a
release or a restore; judging whether the product feels right.

**If you cannot be reached,** the site keeps running. I can restart it, take
back a bad release where that is proven safe, make it read-only and pause
background work. New versions, restores over live data, Cloudflare changes
and vendor appeals wait for you, whatever Q5 says. So do legal deadlines: no
arrangement here covers a child-safety or data-exposure deadline that falls
while you are away. If safe running cannot be established, the part affected
stays closed.

## Problem

- **The release step does not enforce the release rule.**
  `deploy-and-rollback.md` step 4 asks for every suite green on the exact
  commit, and nothing checks it. Both production workflows
  (`aws-production.yml`, `cloudflare-production.yml`) ask for approval first
  and run afterwards. A green run is not proof either: `build.yml` skips the
  suites on a push, `acceptance.yml` can run one variant without its
  controls, and `review-gate.mjs` finishes green after recording that the
  locked tests failed, in an issue a later commit can close.
- **Going back is only half solved.** The operator goes back to whatever the
  release record names. Nothing says how a release earns that. The runbook
  records three releases older code must never follow: it would email people
  who unsubscribed, destroy child-safety evidence, and show held pictures.
- **Restored pictures have never been put back into service.**
  `media-backup-and-restore.md`, *In an incident*, step 5: "not tooled yet".
  And a backup knows nothing of what was deleted, held or withdrawn after it.
- **Nothing covers the rest of the year.** There is no route for changing a
  setting, a key or a vendor's console; no list of what expires; no patching
  of the container or the database; no incident procedure; and nothing for
  the day GitHub, Claude or David is unavailable.

## Direction

`PLAN_AWS_HOSTING.md` makes true that the product runs on infrastructure
declared in this repository. This plan makes true that every change to it,
every way back, and every duty around it has one written, enforced or
practised route with a named owner. It is a gate to going live (David,
2026-12-26).

## Product Intent

- PI-1 [increment 1]: David is asked to approve a version only when every
  suite has passed on that exact commit and staging has run that exact image;
  incomplete, failed, mismatched or missing evidence never reaches him as a
  request.
- PI-2 [increment 2]: every credential, setting and outside service the
  product, its workflows and its infrastructure use has one register entry
  naming its owner, what breaks without it, how it is replaced and when it
  runs out; David is warned before it does.
- PI-3 [increment 2]: David has one page of his own duties and one index of
  every runbook, generated from the register, with a copy he can open when
  GitHub, AWS or Claude is unavailable.
- PI-4 [increment 3]: a release that fails its checks after going live is
  taken back without David where going back is proven safe, and otherwise
  changes or background work are paused and he is alerted.
- PI-5 [increment 4]: a damaged production is brought back into service from
  a completed recovery point, database and pictures together, with who may
  see what unchanged and every deletion, hold, unsubscribe and withdrawn
  access made since still honoured; where those later decisions cannot be
  proven, whatever they could have changed stays blocked.
- PI-6 [increment 5]: Seed cannot be declared ready until each release,
  recovery and unavailability drill has a dated result and David has accepted
  the whole arrangement: the register, the runbooks' coverage, the drills'
  results and his duties.

## Must Not Change

- MNC-1 [increment 1]: David approves every production release. Claude holds
  no credential that can release without him, and none that can delete
  production data. One settled exception, AWS Q9: until the move to AWS has
  been seen working, the session's Cloudflare key can change the live site.
- MNC-2 [increment 1]: a pull request waits for `Build`, and for `Test` when
  `lib/db/` changes, and for no other suite (David, 2026-12-25).
- MNC-3 [increment 3]: nothing older than an approved release, and nothing
  that breaks a promise already made to a member, is ever put into service.
- MNC-4 [increment 1]: no production data, secret value or incident evidence
  reaches the public repository, its issues or its workflow logs.

Also unchanged, and read in review rather than tested: the AWS plan's
approved text, its Phase 0 and the meaning of its locked tests; the review
loop and the acceptance lock, which the AWS plan's own MNC-4 already tests.

## Settled Decisions

**With David.**

- Q5: 1, Q6: 1, Q7: 1 and Q8: 1 (2026-12-26). Someone he trusts holds sealed
  instructions for recovering his accounts and approves nothing; Claude may
  close the site for exposed private data or data being destroyed, and only
  David reopens; David alone may delete a replaced store; an uncertain
  deletion is held past its date, unseen and reported.
- Q3: 1 (2026-12-26): a version cannot be put up for approval until every
  test has passed on it. The gate is on the AWS release step. Replit's
  Publish button is not gated: it is being retired.
- Scope agreed 2026-12-26, as a companion plan in the same workstream.
  Astra agreed the boundary (`scope-0`).
- Child-safety evidence has one copy (the AWS plan, *Risks*). This plan does
  not add a second.
- AWS Q4 (Approve covers AWS releases and Cloudflare's production routing and
  Worker), AWS Q5 (unattended, anything that destroys nothing and does not
  take the site down) and AWS Q9 (the Cloudflare key is narrowed after
  cutover) stand.

**Technical choices, mine.**

- **Eligibility sits upstream of the approval.** It is a job the approval
  waits for, not a check inside the approved job or inside the AWS plan's
  controller. The AWS plan's locked MNC-3 test releases a staged commit on a
  simulated approval and supplies no suite evidence, so the controller's
  release operation keeps its meaning and this plan's tests prove the whole
  route.
- **No waiver exists,** for anyone. The quick way out of trouble is going
  back or pausing, which need no tests.
- **Whether an older version can run is shown, not declared.** The version now
  serving is run against the database as the candidate leaves it. A mark in a
  migration saying it "only adds" is not evidence: an added rule can break an
  old write, and a removal can be safe.
- **No separate log of later decisions.** One was designed and dropped
  (rounds 1 and 2): written to the second vendor, it could miss a decision
  made during that vendor's outage and leave no sign of it. The newest
  surviving copy of the database already holds every decision, so recovery
  compares against that; and where no such copy survives, no log could prove
  itself complete, so recovery does not pretend to know.
- **One register, several views.** The register is one structured file. The
  runbook index, David's page, the expiry warnings and the coverage check
  are read from it, so they cannot disagree.
- **It extends what is there:** the cost ledger's vendor inventory and its
  build check; Phase 15 increment 6, which already owns the one-off
  rotation before Seed; Phase 18's readiness page, which already owns
  the go/no-go; the existing runbooks, which are linked and corrected, not
  copied.
- **The gate catches mistakes and outsiders.** A session that merges a change
  to the release workflow itself could remove it. What bounds that is the
  review loop on that change, the check below that refuses an unlisted route
  to production, and the evidence shown on the approval request.

**Boundaries.** Now: the five increments. Next, after Seed: the AI responder
(Issue #1970), gradual releases, a status page. Never here: a second region
or cloud, certification. Ceremony: full, tier `sensitive`.

## Source-of-Truth Analysis

| Concept | Its one home | Read by |
|---|---|---|
| Whether a commit may be released | The eligibility check, computed each time from GitHub's records of the runs, never from an issue or a label alone | The release and Worker workflows; the Replit publish runbook until cutover |
| What is released, and what may be gone back to | The release record in the production account | The operator; the post-release check |
| What was decided since a backup | The newest surviving copy of the database; nothing else | Return to service |
| Which release is too old to run | The rollback floor, a file in the repository | Eligibility, when it writes the record |
| Every outside system, credential, setting and duty | The operational register | The index, David's page, expiry warnings, the coverage check |
| A setting's existence | The AWS plan's settings list in `infra/` | The register's coverage check |
| Vendor names and billing | The cost ledger's inventory | The register refers to it by id |
| Seed readiness | The table in `launch-definition.md` | Phase 18's readiness page |

## Proposed Design

### 1. Three kinds of production change

The kind follows from what a change does, not from what its workflow is
called. Every workflow that can reach the `production` environment is listed
with its kind, and a check in `Build` refuses one that is not.

| Kind | What puts a change here | Evidence before David is asked | Approval |
|---|---|---|---|
| **Release** | It brings new app or Worker code, changes which image is chosen, or applies a migration | Full eligibility (part 3) | David, every time |
| **Configuration** | Terraform, a setting, a secret's replacement, Cloudflare routing, the operator's own code | The exact change shown, what it destroys first; the same change already live and checked on staging; `Build` green on the commit | David, every time |
| **Recovery** | The operator's menu: restart, resize, go back, read-only, pause background work, diagnose, scratch restore | None: the menu bounds it | None (AWS Q5); each use recorded and reported |

- A change that is both owes the stronger evidence. A configuration change
  can deploy only code already approved, so it can never choose an image or
  a Worker bundle.
- **The exact change** is worked out against production's real state by a job
  that can read that state and change nothing. By rule no secret value is in
  the state, so the job can meet none; the full comparison stays in the
  production account and David sees a summary of names and actions. What is
  applied is the comparison he saw; if production moved meanwhile, it stops.
- **A secret** is practised with staging's own, then replaced in production
  and checked there. A production value never goes to staging.
- Settings the app already changes from its admin pages, such as Stripe's
  live mode, the removal brake and the incident switches, keep those guarded
  routes; the register lists them, and re-applying a commit does not undo
  them.
- A restore over live data is Configuration with its own runbook. A change
  made in a vendor's console has no workflow; its route is in part 5.

### 2. Before a release: pull request to staging

The AWS plan and the present rules already carry a change this far: branch,
the bare-minimum checks, review, merge, automatic staging, a test site by
label. This plan adds:

- **A pull request that changes infrastructure** shows a preliminary
  comparison made without any production credential. The exact one comes at
  approval (part 1).
- **A pull request that needs a new setting** declares it in the settings
  list with who supplies the production value. A version whose settings are
  not all present in production is not eligible. Missing values are asked of
  David before the release, one at a time, never discovered during it.
- **A pull request with a migration** keeps today's rule, that the version
  now serving survives it. The release proves it (part 3).
- **A merge that fails to reach staging** opens the same kind of issue as a
  failed complete run. It holds the next release and no merge.

### 3. The release

**Asking.** A session, or David himself, starts a release from the head of
`main`. That commit is the candidate, and every piece of evidence is for it.
The workflow starts any complete run that is missing and waits. Only then
does the approval request appear. If evidence is missing, or belongs to
another commit, it stops, says which part, and David is not asked. Merges
that land meanwhile do not disqualify the candidate; they wait for the next.

**Two verdicts, one inside the other.**

*Tested,* which needs nothing from AWS and works from the first increment:

- `Build` ran whole, on a schedule or on request, and every suite in it
  succeeded; none was skipped or cancelled. The list of suites comes from the
  workflow at that commit, so a new suite is required as soon as it exists.
- `Acceptance` ran with both databases and its negative controls, and
  `Rendering` in all three browser engines, and every job succeeded.
- The reconciliation run after `Build` finished, and the locked tests are all
  accounted for in that run's own results: the verdict itself, recomputed,
  not the colour of the job that reported it.
- No issue labelled `main-red`, `release-red` or
  `acceptance-lock: default branch` is open.

*Eligible,* which AWS always requires before David is asked, adds:

- The image built from this commit ran on staging and passed its checks, and
  the image offered is that one, by digest; the same for the Worker's bundle.
- Every production setting it needs has a value.
- Each pending migration has been tried in order against the version now
  serving production, which still reads and writes correctly after every
  step. A version that fails this is not eligible as an ordinary release
  (*A release that needs the site closed*, below).
- Its way back has been worked out (part 4).

A job that fails by chance is re-run and the later attempt counts, with the
number of attempts shown. Anything unreadable counts as missing.

**The request David sees** says, in plain English: what changed for members,
what changed underneath, the migrations and whether they remove anything,
whether we can go back afterwards, and links to the evidence. It carries no
production data.

**A request is a snapshot.** It holds only for the attempt of the workflow
that worked it out: re-running just the approval or the release asks for
nothing and starts again from eligibility. After he approves, the facts are
read once more before production is touched. If one no longer holds, such as
a new holding issue, the release refuses and he is told why.

**The boundary is GitHub's, so it is tried first.** Increment 1 begins by
showing, on an isolated protected environment, that failed, skipped and
out-of-date eligibility cannot put a request in front of David, a re-run of
the approval job alone included. `unable to verify: that re-run, until then;`
GitHub's re-run page says only that jobs left out keep their earlier results.
If the chosen structure cannot hold the boundary, the structure is changed
before any production release exists. The refusal after approval is a second
check and never stands in for the first. A request nobody answers ends by
itself after 30 days, GitHub's limit.

**Releasing.** One change to production at a time: a release, a configuration
change, a restore and a going-back exclude each other. The recorded way back
is cleared before the first migration that would make it unsafe. `migrate`
runs, then new `api`, `worker` and `web` replace the old.

**A release that needs the site closed.** From Seed the existing rule stands:
every migration leaves the version before it working, and one that does not
is split. Where today's rule already allows an exception, David approves the
closing with the release; every writer is stopped before the first unsafe
step, and the site opens again only when a compatible version is seen
working. This closing is his decision each time, and is not what Q6 is about.

- *A migration fails partway.* Those before it stay applied, because each
  commits alone. The database's own ledger is read and the serving version's
  core reads and writes are checked, not assumed. If they work, it keeps
  serving. If they do not, or it cannot be told, no incompatible version is
  started again merely because it was the last one approved: the harm is
  limited, David is alerted, and the way on is a forward fix or part 6.
- *New containers never become healthy, or only some parts are replaced.* The
  parts go back together to the previous combination, on the same proof.

**The Worker** is released the same way, from the same commit, tried first on
the staging host, with its production bindings and routes compared. Where a
release needs both, the request says which goes first and one approval covers
both. The present Cloudflare workflow, which publishes directly, is replaced.

**The record.** Each release leaves two. A private one in the production
account, which the operator obeys, names the whole combination: the image of
each part, the Worker's version, the configuration, how far the database is
migrated, the floor, and the previous combination it may go back to. A public
entry in the repository's deployment history has the commit, evidence,
approval, result and time. A refusal is recorded too.

**An urgent fix** is an ordinary release. Expected time: about 40 minutes of
tests, plus review and approval. The runbook's first step is therefore to
contain, not to fix.

**Until cutover,** the *tested* verdict answers for any commit, and the Replit
publish runbook's step 4 becomes "run it". It gives an answer there; it
cannot block Replit's button.

### 4. After a release, and going back

**Earning the right to go back.** A release records the previous approved
combination as its way back only when both hold:

- **It has been shown to work.** The previous version was run against the
  database after all of the candidate's migrations, and after the candidate
  itself had written to it, and its core reads and writes passed.
- **It keeps every promise.** It is not older than the **rollback floor**: the
  oldest release that still honours what members were promised. A pull
  request raises the floor when older code would break consent to email, a
  hold on content, child-safety evidence or a deletion. The three cases in
  today's runbook set its first value.

When either is unknown there is no way back, and the request David approved
says so. The way back must also fit the Worker now live: after the lockdown
going back without David covers AWS only, so where an older app needs an
older Worker, there is none.

**Watching.** For 30 minutes after each release a check, run by neither the
app nor a session, compares the site with how it was before: the health
endpoints, a fact page, sign-in, a picture, the error rate, the job queues,
the structure of the database. It fails on a named threshold, not on a
judgement. It is tied to that release, so a late verdict on one can never act
on the next.

**On failure** it asks the operator for one thing: to go back where there is a
way back; otherwise to pause what is doing the harm, changes or background
work. David's phone rings then, not only if it fails to help. It checks
whether it helped and reports that separately; it does nothing more by
itself.

**Two actions join the operator's menu,** both undone the same way:

- *Read-only on or off.* Limits what members and visitors change. By design
  it still lets through account recovery, cancelling a deletion or a
  subscription, email choices and legal reports, and it leaves admins,
  background work and payment webhooks running. It is a limit, not a freeze.
- *Pause background work, or resume it.* The worker is stopped and the queue
  waits in the database; the site and its webhooks carry on. This is what
  contains wrong emails, wrong charges for AI, or a job corrupting records.
  It also stops the hourly backup and the filing of child-safety reports, so
  it rings David at once, and again each hour, until it is resumed; a report
  falling due meanwhile is filed by hand, by its runbook.

A third, *close the site*, joins only if Q6 is answered 1, and only for its
two cases. It serves a plain page from AWS, clears Cloudflare's saved copies
everywhere and keeps them from filling again, because the Worker answers some
addresses from its own store without asking AWS. It does so with a key that
can clear and nothing more, which must be shown to work after the lockdown.
Only David reopens.

A true freeze, with nothing writing at all, exists only with the site closed
and background work stopped. Part 6 needs it.

**Choosing the way back.** One table opens the recovery runbook:

| What is wrong | First move | Then |
|---|---|---|
| New version misbehaves, way back recorded | Go back (operator, minutes) | Fix, ordinary release |
| New version misbehaves, no way back | Read-only or pause, whichever holds the harm (operator) | Urgent fix |
| Migration failed | Read the ledger; check the serving version really works | Works: fix the migration by its rules. Does not: pause, close per Q6, forward fix |
| Background work doing damage | Pause it (operator) | Fix; resume; check nothing is sent or charged twice |
| Pages failing for everyone | Go back or restart (operator) | Close with a plain page: David |
| Private data showing | Close: Q6 | The exposed-data runbook |
| Setting or infrastructure wrong | Previous configuration (David approves) | Correct it on staging first |
| Worker wrong | Previous Worker version (David approves; the session until the lockdown) | Ordinary release |
| Cloudflare routing or DNS wrong | Previous routing; a Worker rollback does not undo it | Same approval |
| Data damaged | Pause background work and changes | Return to service (part 6) |
| Key leaked | Revoke before anything else | Part 5 |
| A vendor is down | The register's row says what still works | Wait, or the row's switch-off; replay when it returns |
| AWS's region is down | Cloudflare shows a plain page by itself | Wait; check the site on its return |
| The AWS account is lost | Cloudflare's plain page | Rebuild from the repository and the second vendor (part 6) |

**The plain page.** When the origin does not answer, Cloudflare serves a
short static page instead of its own error. It appears and goes by itself.

### 5. The register, and everything outside the repository

**What an entry holds:** what the system does for us; test and live accounts;
where its settings live and who can change them; its credentials by name,
never value, each with who can replace it, how, and when it runs out; what
members see when it is down; what watches it; its runbook; the way out; and
which duties it puts on David.

**What it must cover.** The systems the scope lists, plus what the code cannot
show: the mailbox that receives `legal@`, `privacy@`, `copyright@` and
`support@`; the domain registrar; the phone alert; the scheduled task that
starts a session; the Claude and Codex subscriptions; GitHub's environments
and rules; the shared rules repository.

**How it stays true.** A check in `Build` fails when the app, the site, the
Worker, a workflow or the infrastructure reads a credential or setting with
no entry. It extends the cost inventory's check, whose stated limit remains:
a name put together while the program runs, or a subscription nothing in the
repository mentions, escapes it. So before Seed, and each quarter, the
register is also compared with the names actually set in each store, by Phase
15 increment 6's method. An entry that puts a duty on David with no runbook,
or a runbook with no owner, fails too.

**Running out.** A weekly job reads the dates and opens an issue 45 days
before, and alerts David's phone 14 days before. A date we cannot know is
written as unknown with who will find it, and stays on the weekly report.
A credential is marked as one of three: runs out on a date, known never to
run out, or unknown. An unknown on anything members, money or recovery depend
on prevents Seed. Certificates and the domain are entries like any other,
with what to do when a renewal fails.

**Changing a vendor's console.** The change is written on an issue first:
what, why, what it was. The test account goes first where there is one. It is
read back afterwards through the vendor's API where that exists, or by David
where it does not. Cloudflare's and GitHub's settings that can be read are
compared daily with what the repository says; a difference opens an issue.

**Replacing a key.** Make the second, put it in place, see it work, revoke the
first, record the date. Where a vendor allows one key at a time, the runbook
says what stops meanwhile. **A leak reverses the order: revoke first,**
accept what stops, then replace. The leak runbook gives the order across
systems, what each key could have reached, how to end every member's session,
and where the evidence is kept, privately. A secret, or a setting whose old value
is sensitive, is described on an issue and never quoted.

**Patching,** GitHub Actions included, is owned by the weekly pass unless said
otherwise. The container's base image is pinned and updated by pull request
like any dependency; the built image is scanned and a serious finding opens an
issue. The database's small updates run on staging a week before production. A
major version, of the database, Node or a vendor's API, is a planned change
with a date in the register. The weekly `/maintenance` pass reads all of it,
so its skill gains one section; it stays David's to start.

### 6. Bringing production back with its data

The AWS plan restores into scratch space. This finishes the job: a restored
copy becomes the site.

- **Choose** the newest completed recovery point before the damage. The
  database and pictures always come from the same one.
- **Stop every writer.** Cloudflare answers with a maintenance page and tells
  webhooks to retry; the workers drain and stop; the state is checked before
  anything is read.
- **Restore beside, never over.** A new database and a new picture bucket are
  filled, and the old ones are closed to everyone.
- **Child-safety evidence** is in no backup. It is carried from the live
  bucket under its existing rules and matched with the restored records.
- **The safer state wins** (below).
- **Make old access useless.** Every session and outstanding link is ended.
  An account whose password, email or connected sign-in changed since must
  prove itself again.
- **Nothing irreversible starts by itself.** Email, paid AI work, charges and
  the automatic deletion of accounts and files all start held. Each is let go
  only when it is known to be still wanted and not already done. Payments are
  compared with Stripe and replayed by the machinery that exists.
- **Check while closed:** structure, counts, a public picture, a private one
  refused to a stranger, a held item hidden, a deleted account absent.
- **David approves the switch,** seeing the recovery point, what is lost and
  what stays blocked. **His approval cannot lift a block:** only evidence can.
- **Prove it is really back:** an ordinary change by a member is saved, a
  background job runs, and the next backup completes on the new stores.
- **Record** three times: until ordinary service, the age of the recovered
  data, and until the last block is cleared. The clock starts at the alert;
  waiting for David is shown separately.

**The safer state wins.** Going back in time can give back a permission that
was taken away since: to *show* something, to *sign in*, to *send*, to *use*
something paid for, or to *destroy* something. So for each thing that carries
one of those five, the restored state is compared with the newest surviving
one, and the more careful of the two is kept. By the product's own rules that
means, for example:

| Permission | What wins |
|---|---|
| Show | Deleted, private, held or removed, over public, its preview and image included |
| Sign in | Suspended or closed; changed sign-in details; ended sessions |
| Send | Any block on an address, with or without an account behind it |
| Use | An admin's ending of a membership, which Stripe does not know of |
| Destroy | *Keep my account*, or any cancelled deletion, over a pending one |

It compares states and not dates, so a decision in flight when the backup was
taken cannot fall between. The existing visibility, deletion, email-block and
membership code applies it; no second system does.

**Which copy can be trusted.** The newest surviving one is the damaged
database, if it can be read, or that database restored to the last moment
AWS's continuous backup holds, which trails the present by some minutes. Being
recent is not the same as being right: a fault can overwrite a member's
choice and leave both copies agreeing on the wrong answer. So the first task
in a recovery is to say which records the damage could have reached, and from
when. For those, and for the minutes no copy covers:

- every restriction that survives in any copy is applied;
- what remains is *uncertain,* and uncertain means withheld, one permission at
  a time;
- where the reach of the damage cannot be bounded, the whole kind of
  permission is withheld, for everyone.

A missing record is never proof that nothing was decided.

**What lifts a restriction.** Each permission is decided by itself, by
evidence or by a fresh decision from whoever holds that authority in the
product today. One never clears another:

| Withheld | Lifted by |
|---|---|
| Showing a member's picture or Overhype | Its owner's fresh choice, **and** a moderator where a hold may have been lost |
| Signing in | Fresh proof of who they are, **and** an admin where a suspension may have been lost |
| Admin rights; a support viewing | David, afresh; the member, afresh. Being the owner of the account is not enough |
| List email and invitations to an address | The address's own fresh choice; an invitation to it waits too, account or not |
| Paid access an admin may have ended | An admin |
| Destroying an account or a file | Its owner's fresh request, or a deletion the surviving records prove was never taken back |

A fresh decision can lift only what the product already lets that person
lift. What is permanent today stays permanent: a child-safety removal, a
membership an admin ended (a new, separately given one is possible), a hard
bounce or a complaint against an address. Where the lost decision could have
been one of those, the permission stays withheld until evidence settles it.

Clearing many at once needs the same evidence for each. A restriction outlives
a restart and is in the next backup. Some may never be lifted.

**The first administrator.** Every account may start restricted, and only an
admin can lift some restrictions. So the approved recovery task itself, on
David's own sign-in, gives his account its admin right again. No other way in
is created.

**A deletion that may have been cancelled** (Q8). It is not carried out, the
account and its pictures stay out of everybody's sight, and it is listed apart
with its original date. David is alerted before that date and when it passes,
until an answer is recorded. If Q8 is answered 2, increment 4 brings him a
design that keeps the evidence outside AWS before anything is built.

**What was already done outside.** A restored record can say a thing is still
to do when it was done after the recovery point. Before any worker starts,
each such thing is checked with whoever received it. A child-safety report is
the sharpest case: without its number the worker, or its reconciler, would
file it again. Any case whose filing is uncertain is held from both, handled
by the existing by-hand procedure, and David is alerted at once with its
original deadline.

**The restricted opening.** When whole kinds are withheld, which is the
ordinary result of losing the AWS account, the site can open with facts a
moderator has confirmed, for reading and personalising, and nothing else that
is withheld. That is not *ordinary service*, and Q4's clock keeps running:
ordinary service means a member can sign in, make an Overhype and see their
own things.

**Rebuilding after the account is lost.** The nightly copy also carries the
release record, the approved image and the Worker's bundle. They are a day
old, so being approved then is not enough: the floor is read from the
repository as it is now, and the image must stand above it and be shown to
work on the restored database, or it is not started. If it is too old, a safe
version comes through the ordinary release gate and the site stays closed
until then. Settings and keys are made again at each provider, by the
register. Child-safety evidence is gone, as its one-copy decision accepts, and
the runbook says who must be told.

**Disposing of a replaced copy** (Q7). It holds things members were promised
would disappear, so it is kept for a set time no longer than those promises
allow (`privacyRetention.ts`), unless a legal hold says otherwise. First,
every surviving child-safety file is matched to its case. A case opened after
the recovery point leaves a file with no record, which nothing rebuilds by
itself: it stays protected and goes to the child-safety procedure, and the
old store is not deleted while one is unmatched. Then David, from his own
owner sign-in, may delete a store that is recorded as replaced and serves
nobody. Claude, the operator and an approved release stay refused. The
organisation's rule changes through an updated setup link he opens, after
Phase 0. The order of steps must leave every backup still owed, and the live
database's protection, in place; deleting a protected backup early is not
part of Q7 and stays impossible. If Q7 is answered 2, increment 4 brings him another way first.

### 7. When something goes wrong

**Three levels,** by what members lose, each with a first move and who is told:
*critical* (site down, private data exposed, money wrong, child safety):
David's phone at once, a session starts; *serious* (a main feature broken for
many): a session starts, David is told; *minor*: an issue.

**Every incident** leaves a short timeline. Evidence with production data
stays in the private store; the public issue has aggregates only. Within a
week its cause becomes a check, a runbook change or an accepted risk.

**What members are told** is David's to decide, from prepared wording: the
maintenance page, an email, or nothing. Exposed data and child-safety reports
have legal deadlines; the runbook names each with its source, and sends David
to a lawyer where the answer is legal advice.

### 8. When one of us is missing

| Missing | What still works | What to do |
|---|---|---|
| **Claude** | The site; alerts to the phone; automatic going back | David runs the operator from GitHub's *Run workflow* button, by his page. Codex can read the same runbooks and do repository work |
| **GitHub** | The site; the post-release watch | No releases. In an emergency David signs in to AWS and runs the operator there, by his page |
| **David** | Everything in *If you cannot be reached*, above | Nobody else approves or restores; Q5 settles only account recovery |
| **David's phone or sign-in** | The site | His second device or recovery codes, by the recovery copy |
| **AWS** | Cloudflare's plain page; the second vendor's backup | Wait. A lost account, unlike an outage, is a rebuild from the repository and that backup |

**The recovery copy** is one file David saves outside all of these, made again
whenever its source changes, with an issue asking him to replace the old one.
It holds his page, the emergency runbooks and where each account is
recovered. It holds no secret: those stay in his password manager, whose own
recovery is its first item.

### 9. What Claude cannot do, and who does

| Cannot | Who does |
|---|---|
| Approve a release, a restore or a production setting | David |
| Sign in with two factors, accept a vendor's terms, pay, appeal | David |
| Make or revoke keys in Stripe, Apple, Google, OpenAI, fal, Resend, Sentry, PostHog, Arachnid, NCMEC, Cloudflare, AWS's owner account and the Claude environment | David, from one-at-a-time steps |
| File legal and copyright registrations; decide a disclosure | David, with a lawyer where the runbook says |
| Judge taste, faces, jokes and generated pictures | David |
| Notice something while no session is running | The alarms, which start one; the outside monitor |
| Act when the subscription's limit is reached | David's page; Codex |
| Read a bill that has no API | David, monthly |
| Hold a production database login, a stored backup or the audit trail | Nobody, by design |

Each row is a register entry with a runbook. The list is complete when no
runbook step is without an owner, which the check in part 5 reads; whether a
*task* is missing altogether is what the drills and the quarterly review find.

### 10. The runbooks

One index, by the question being asked. Existing pages are corrected and
linked; a page is written only where none exists.

| Group | Runbooks |
|---|---|
| Change | Pull request to staging; release; urgent fix; migration; AWS change; setting or key; Cloudflare; vendor console; shared rules |
| Go back | The table in part 4; go back; read-only; return to service with data; Worker |
| Keep healthy | Weekly pass; patching; database upgrade; key replacement; costs; access review; backup check |
| Trouble | Site down; slow or erroring; jobs stuck; payments or webhooks failing; AI spending; leaked key; exposed data; child safety; takedown; vendor outage |
| Missing people | Claude, GitHub, David, David's phone, AWS |
| Once | Cutover; the Cloudflare lockdown; retiring Replit; Seed |

Every one has the same six parts: when to use it, who, before you start, the
steps, how we know it worked, last practised. `deploy-and-rollback.md` is
split into *release* and *go back*, and its Replit half goes at retirement.
The shared close-out rules change once, inside the change the AWS plan
already schedules with its increments 4 and 6.

### 11. Drills

Every way back in part 4's table has a row. "Closed production" is the AWS
production account while Replit still serves the public: real permissions,
real approval, no visitors.

| Drill | Where | Before |
|---|---|---|
| An unqualified version is refused; a qualified one is refused, then approved, by David; the approval alone is re-run and asks for nothing | Closed production | Cutover |
| A bad release is taken back by itself; one with no way back is paused; a healthy one is left alone | Staging | Cutover |
| The second of two migrations fails; a rollout stops halfway | Staging | Cutover |
| A bad setting, key and infrastructure change undone | Staging | Cutover |
| A pretend leak: revoked first, then replaced; a lost key replaced | Staging's keys | Cutover |
| The site closed for exposed data, a picture already saved at Cloudflare included, and reopened by David (if Q6 is 1) | Closed production | Cutover |
| A bad Worker, then bad routing, undone | Staging's hosts | Cutover |
| A vendor stops answering and returns; nothing is sent or charged twice | Staging, with stand-ins | Cutover |
| Return to service with data, timed: once with the damaged database unreadable, once with members' choices overwritten before anyone noticed | Staging | Cutover |
| A replaced copy disposed of, an unmatched evidence file (made up) stopping it first, the serving store refused | Closed production, where the organisation's rules apply | Cutover |
| AWS stops answering and returns: plain page, alert, check | Staging | Cutover |
| The whole account lost: rebuilt from the second vendor alone, opened restricted with no working admin, then cleared; a deletion date passes meanwhile; the floor raised after the copy was made, so its image is refused | A test account; extends the AWS plan's independent recovery | Cutover |
| David runs the operator without Claude, from GitHub and then from AWS | Closed production | Cutover |
| Return to service inside production's own account, closed to the public | Production's scratch space | Seed |
| A production key replaced by its runbook | Production | Seed |
| GitHub missing; David's phone missing; his password manager recovered | David, by the recovery copy | Seed |
| Cloudflare lockdown done right after cutover is seen working; refusals proven with every surviving credential, the session's Cloudflare connector included | Production | Seed |

A drill has a dated result: part 6's three times where they apply, whether it met Q4's
target, and what later change would make it void. A missed target holds its
gate until corrected or David changes the target. The quarterly review
practises the oldest.

**Seed's gate.** The launch readiness table gains row 14, *must* for Seed:
the drills above passed, each where the table puts it; the register complete,
with no blocking unknown; the rotation Phase 15 increment 6 owns done; and
David's recorded acceptance of the register, the runbooks, the drills' results
and his duties together. Phase 18's readiness page
compiles it like any other row.

## Data Model and Migration Impact

Whether the product's existing states can hold every independent restriction
above, across restarts and backups, is settled in increment 4. If they cannot,
one small table of recovery restrictions is added, by an ordinary expanding
migration; it is not a second permissions system. Return to service creates a second
database and bucket and moves the application between them; its states:

| State | Meaning | Next |
|---|---|---|
| Chosen | A completed recovery point named | Restore |
| Restoring | New copies filling; resumable; create-only | Verify |
| Verified | Structure, counts and access checks equal | Reconcile |
| Reconciled | The safer state applied; payments compared; losses and blocks listed | Approve |
| Live | The switch made; a change, a job and a backup proven | Damaged copies kept for their set time, then disposed of |
| Refused | Any check differs | Fixed and run again; the site stays closed |

The comparison can be run again at any point: it only ever moves something to
a more careful state, counts what it changed, left and could not decide, and
never sends, charges or destroys.

## Admin/User UX Impact

Visitors see two plain pages: maintenance, and the one Cloudflare serves when
the origin does not answer. Read-only mode looks as it does today. David sees
the approval request, his page and the alerts.

## Security, Permissions, and Validation

- The operator gains *read-only* and *pause background work*, and *close* if Q6
  is 1, through the gated change that already governs its code. The
  post-release watch may ask it for going back, read-only or pause, for its
  own release, and for nothing else.
- The eligibility check holds no production credential. From GitHub and
  staging it reads for itself; from production it gets one small answer, from
  the production side: which release serves, how far its database is
  migrated, whether each named setting is present, and whether the earlier
  version passed.
- Deleting a replaced store, if Q7 is 1, is the right of David's own sign-in
  and nobody else's (part 6).
- The repository is public: the register names systems and credentials, never
  values, account numbers, private addresses or where recovery codes are.
  Those are in David's password manager, and the register says only that they
  are.
- Workflow inputs are treated as untrusted, outside actions are pinned, and
  no workflow triggered by a fork reaches a credential.
- The return-to-service tool runs in production as an approved task. No
  Claude-held identity reads what it restores.

## Testing Plan

| Item | Increment | Locked test | Live evidence |
|---|---|---|---|
| PI-1 | 1 | The release workflow's own logic, run against a stand-in for GitHub: complete evidence produces a request; each of a skipped suite, one database variant, a failed lock verdict under a green job, another commit's run, a different image, an open holding issue, an earlier attempt's verdict and an unreadable answer produces none, re-running the approval alone included; evidence that goes bad after approval stops it. | The refused and approved drill, with the approval alone re-run. |
| MNC-1 | 1 | Every workflow naming the `production` environment is listed; one that could choose an image or a bundle without eligibility is refused; the operator refuses what is off its menu. | A session's attempt to release without approval, refused. |
| MNC-2 | 1 | A pull request changing the app starts `Build` and no suite; one changing `lib/db/` adds `Test` alone; both keep the review gate, and the lock stays switched on with its evidence due at release and read by *tested*. | One of each. |
| MNC-4 | 1 | A planted secret and a planted member's address in a planned change and in an incident never appear in the request, the summary or the log. | The first configuration change's public log, read. |
| PI-2 | 2 | A credential added to the app, a workflow or the infrastructure with no entry fails the check; a date inside the window raises the warning once; an unknown on a member-facing credential blocks readiness. | A real key replaced by its runbook. |
| PI-3 | 2 | David's page and the index list every duty and runbook in the register and no other; the recovery copy opens with no network. | David follows it without Claude. |
| PI-4 | 3 | A built image that starts and then errors is replaced by the recorded combination; with none recorded, the harm is paused and a fact is still served; a late verdict on one release does nothing to the next. | The staging drills. |
| MNC-3 | 3 | After the second of two migrations fails, only a version shown to work against that database serves, and none does where none can; a version below the floor, an unapproved one and a half-replaced rollout are never left serving. | The operator's refusal in closed production. |
| PI-5 | 4 | On a non-AWS S3 server, after a recovery point and with one decision in flight while it is taken: a picture deleted, another made private, an item held, an account suspended, an address blocked that has no account, a membership ended by an admin, a deletion cancelled, a payment taken. With the damaged database unreadable, and the recovery interrupted and resumed, all hold; nothing is sent, charged or purged twice or wrongly; a new change saves and the next backup completes. With a choice overwritten while the fault ran and both copies agreeing, it is withheld. An owner who proves who they are does not lift a moderator's hold or an admin's withdrawal, and the two agreeing do not lift a permanent one. A case filed after the recovery point is not filed again by the worker or its reconciler. A deletion whose cancellation may be lost passes its date undone, unseen and reported. An invitation to an address whose block may be lost is not sent. With only an older independent copy, all of this holds though David approved, and still does after a restart and the next backup. | The timed drills. |
| PI-6 | 5 | The readiness check refuses while a drill is missing, void or over its target, a way back has no drill, or David's acceptance of any part is absent. | Row 14 on the readiness page. |

Unit tests hold the finer cases. The locked tests need Docker and PostgreSQL
and no AWS, as the AWS plan's do, and run in the complete run, not on a pull
request.

**UAT** is David's judgement only: whether the approval request tells him
enough, whether his page works under pressure, and whether the duties are
ones he accepts.

## Implementation Steps

0. **Acceptance PR:** this plan, its manifest and the tests above.
1. **The release gate.** First, the three GitHub behaviours tried on an
   isolated environment. Then the kinds and their check; *tested*, useful at
   once for a Replit publish; *eligible*, whose AWS parts are filled in as
   staging arrives and count as missing until then; the request, the
   re-check and the public record. It must be merged before the AWS plan's
   increment 5 releases anything to production.
2. **The register, the runbooks and David's page.** Coverage check, expiry
   warnings, recovery copy, incident levels, the change routes, patching.
   Needs nothing from AWS. Runbooks for parts not yet built say so.
3. **Going back.** The floor, the previous-version proof, the combined record
   and its exclusion, the post-release watch, the operator's new actions, the
   plain page. After the AWS plan's increment 4 (staging exists).
4. **Return to service with data.** The comparison, the restricted opening,
   what lifts each restriction, the held queues, the disposal route, and the nightly copy's extra
   contents. After the AWS plan's increments 2 (S3 and the second vendor) and
   4.
5. **Drills and the lock-down.** The cutover drills gate the AWS plan's
   cutover. As soon as cutover is seen working: the Cloudflare lockdown (AWS Q9). Then
   the remaining drills, the key rotation Phase 15 increment 6 owns, row 14 and David's
   sign-off, before Seed.

**The two gates.** Before cutover: increments 1 to 4 merged and every
drill marked *Cutover* passed. Before Seed: increment 5 complete. A line on Issue
#2386 and on the cutover's checklist says so; the AWS plan's approved file is
not edited.

## Risks and Mitigations

- **The gate and the AWS plan's controller are built by two sessions.** The
  boundary is one interface: the controller releases what it is told is
  approved; eligibility decides whether David is asked. Increment 1 merges
  first.
- **Taking a release back by itself, wrongly.** Named thresholds, one action
  per release, a floor it cannot cross, a proof that the older version runs,
  and a drill of a healthy release that is left alone.
- **A register nobody reads.** It is read by checks, by the release and by
  the weekly pass; what is only prose is kept to a line.
- **A new kind of permission is added and the comparison misses it.** The
  five permissions are a list in one place, and a pull request adding a way
  to show, sign in, send, use or destroy adds its line; review asks for it,
  and the quarterly recovery drill is where a miss would show.
- **Too much ceremony for one person.** David's fixed duties total about 85
  minutes a month. Anything a check can do instead is not on his page.
- **Runbooks that rot.** Each names its last practice; the index shows the
  oldest first.
- **A complete run fails by chance and delays an urgent fix.** Re-running the
  failed part is allowed and counted; containment does not wait for it.
- **Phase 15 and 18 were written for Replit.** Where they name Replit's
  screens, increment 2 corrects the instruction and leaves what each proves.

## Questions for David

- **Q4: how long may recovery take, and how much recent work may be lost?**
  The targets are the table in the Summary. David, 2026-12-26: *"I'd like your
  recommendations on RPO and RTO. We should keep it reasonable at seed and
  tighten it once we're in production. If there are expenses, they should
  only kick in once we're at revenue."* Basis for each row:
  - *Bad release:* an older image served again in 171 seconds in the AWS
    proof's trial; the rest is noticing.
  - *Database machine:* without a standby, a restore (579 seconds for a
    throwaway database) plus moving to it. AWS ships the logs every five
    minutes. With a standby AWS documents failover of typically 60 to 120
    seconds and synchronous copying. The standby is in the AWS plan's
    production database; it is deferred to revenue by his instruction.
    Adding it later is supported in place; AWS warns of a performance cost
    while it happens, so it is done in a quiet hour.
  - *Damaged data:* pairs are hourly plus their own duration. Tightening it at
    Soft means matching pictures to any moment of the database's own
    continuous backup, from states the product already keeps for seven days.
    `unable to verify: that every needed state is kept, until increment 4's
    drill tries a moment between two pairs.` If it is not, Soft keeps Seed's
    figure or pairs are taken more often, whichever costs nothing.
  - *Whole account:* the copy outside is nightly, and an alarm at two nights
    does not promise one exists. Most of the time is making settings and keys
    again. More frequent copies are what costs.
  - *Prices are estimates:* a database with standby was researched at about
    $100 a month, so about half is the standby; the rest allows for copying.
    Both are priced again before he is asked.
- **Q5: should someone you trust hold sealed instructions for recovering your
  accounts?** Options and recommendation as in the Summary. AWS Q4 already
  settles that nobody else approves a release. Astra and I recommend 1.
- **Q6: may Claude close the site without you, for exposed private data or
  data being destroyed?** Options and recommendation as in the Summary. AWS
  Q5 stops at taking the site down, so it needs his words. Closing serves a
  plain page from AWS, touches no data, and only David reopens. Astra and I
  recommend 1.
- **Q7: may you, and only you, permanently delete a replaced store after a
  recovery?** Options and recommendation as in the Summary. The AWS plan's
  authority table gives deletion of production's database and buckets to
  nobody, and the organisation's rules enforce it, so this changes something
  you approved. Astra and I recommend 1.
- **Q8: may we keep data past a promised deletion date when a disaster has
  destroyed the record of whether the deletion was cancelled?** Options and
  recommendation as in the Summary. It bends a published promise
  (`privacyRetention.ts`: an account goes 14 days after it is asked for), in a
  case only a disaster can cause. Astra and I recommend 1, with the Privacy
  page saying so first, as an editorial version beside the AWS plan's own.

## Definition of Done

- An unqualified version cannot be put in front of David, shown on the live
  workflow; a qualified one was refused once and approved once.
- Every credential, setting and outside system has an entry, and nothing is
  past its date.
- David followed his page through an outage without Claude, and signed it
  off.
- Production has been brought back with its data inside its own account, with
  the time and the loss recorded against Q4's Seed targets.
- The Cloudflare lockdown is dated and its refusals proven.
- Row 14 is met on the readiness page, and no acceptance item is `pending`.
