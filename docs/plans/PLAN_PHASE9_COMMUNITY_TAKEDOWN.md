# Launch Phase 9 — Community and takedown

Workstream: Issue #1488 (parent #628). Tier: sensitive.

## Summary for David

1. **Problem.** Every comment waits for you, nobody can report anything, and the removal promises in the published Copyright policy, Terms and Guidelines have no machinery behind them.

2. **What you get.**
   - **Comments:** a member's first 3 comments wait for you; after 3 approved, a comment posts at once unless the AI screen holds it. If the AI screen is unavailable, the comment waits for review and its author is told. A member can post at most 5 comments in 10 minutes and 30 a day. Your review shows the AI's suggested verdict and reason. Members delete their own comments.
   - **Reports:** a Report button on every fact, meme, Overhype and comment with your seven categories; a Reports page in admin where you dismiss, hide, restore, record a copyright strike or suspend. Intimate-image and involves-a-minor reports hide the item at once and alert your phone; a comment hides itself after 3 different members report it.
   - **Copyright:** a notice form, a counter-notice form, restoration 10 to 14 business days after a counter-notice, strikes, and a prompt for you to end the account at three strikes in twelve months (never automatic). You can enter a notice that came by email or post.
   - **Pages:** Terms, Guidelines and Copyright describe the buttons, and the Terms state 48 hours for intimate images.

3. **What it leaves out.** Mentions, editing a comment, replies, comments on memes, a status page for reporters, the admin redesign (Phase 13).

4. **Questions for David.**
   - **Q8 — A hidden item: what does its owner see?** (1) It stays in their library marked "Hidden while we review a report", and they cannot open, share or reuse it. (2) It disappears from their library too. *Recommendation: 1 — they need to know what a counter-notice or reply is about.*
   - **Q10 — Is the reporter told the outcome?** (1) Yes for legal categories where they left an address (received, and removed or not); ordinary member reports get a thank-you on screen only. (2) Every reporter is emailed the outcome. *Recommendation: 1.*
   - **Q11 — Members who commented before this ships: do their old comments count toward the 3?** Until now, any comment older than an hour was approved automatically at each restart, so "approved" does not mean you approved it. (1) Old comments stay visible; only ones with a record of your approval count, so some existing members start again at 3 held. (2) Every old approved comment counts. *Recommendation: 1 — option 2 hands trust to accounts nobody ever looked at.*
   - **Q12 — A report that something sexualises a minor: how does it reach NCMEC?** Automatic filing today handles only scanner matches. (1) You open the reported item once, deliberately and on the record, to judge it. If you confirm, the evidence is preserved as a child-safety case that goes straight to manual handling, and you file it on NCMEC's form and record it. A reported fact or comment (text, no image) is removed and filed by hand the same way. (2) Extend automatic filing to cases you confirm; this adds work to Phase 14 and Phase 9's reports wait for it. *Recommendation: 1 — these should be very rare, and it keeps Phase 14's filing untouched. Astra's view: a manual route is acceptable only if disclosed to you, as here.*
   - **Q13 — How long things are kept.** (1) A legal reporter's contact details: 3 years after the matter closes (the time limit for a copyright claim). A copy of the reported item kept for handling: destroyed 30 days after an intimate-image or picture-of-me matter closes, and 12 months after a copyright removal, unless another open matter still needs it. These go on the Privacy page. (2) Tell me other periods. *Recommendation: 1.*

5. **How you'll check it.** Post as a new member and as a trusted one, with the AI screen switched off once; report each kind of item signed in and signed out; work a report through the Reports page; file a copyright notice and a counter-notice and watch the restoration date; receive a phone alert for an intimate-image report.

6. **Costs and risks that are yours.** An intimate-image report can arrive on a weekend, and your check of it and of its known copies must be finished within 48 hours. Confirming a report hides the item without destroying it. Its owner can still delete it, and lifting a restriction cannot recover content already deleted. Separate copies kept for handling expire on the Q13 schedule, unless another open matter still needs them; child-safety evidence follows its existing retention rules. Anyone can hide any picture for a short time by filing a false intimate-image report; you restore it in one press. Counsel has not reviewed the forms.

## Problem

Comments all land pending and email every admin (`facts.ts`); there is no rate limit; `moderateComment` has no caller and would mutate counts unsafely if it had one; an author cannot delete a comment. A startup step approves every pending, unflagged comment older than an hour on each boot (`seed.ts:72`), so today's `approved` is not evidence of a human decision. No report, copyright-notice, counter-notice or strike workflow exists. The Guidelines say "Until reporting buttons are added to the site, write to us". The only takedown operation (`contentTakedown.ts`) sets `purgeAfter` to now, so what it removes is destroyed within the hour and cannot be restored.

## Direction

`docs/plans/PLAN_GET_TO_LAUNCH.md`, Phase 9: "comments cost David time only when reported or new; anyone can report anything; the platform defence's machinery exists." Launch inventory C6 and C9; readiness row 7. Phase 14's plan hands Phase 9 "the report button, reports queue, DMCA notice and counter-notice handling, repeat-infringer counter and the intimate-image removal lane with its 48-hour clock". This plan makes those true.

## Product Intent

1. **Comments stop needing David for every post.** A member's first 3 comments are held for his approval (Q1: 2); after 3 approved, a comment appears at once unless the AI pre-screen holds it. A per-account rate limit applies. The pre-screen holds; it never rejects. AI assists David's review of held and reported comments with a suggested verdict and its reason. When the screen is unavailable a trusted member's comment is held and the member is told (Q7: 1).
2. **A member can delete their own comment.**
3. **A report button with categories on every fact, meme, Overhype and comment** (Q2: 1): Spam; Harassment or hate; Sexual or violent content; Involves a minor; It's a picture of me, or about me, without my permission (with an "intimate or sexual" tick); Copyright; Something else.
4. **Who can report (Q4: 2):** anyone, signed in or not, for the legal categories (picture of me, copyright, involves a minor), behind the bot check; members only for the others.
5. **What a report hides before review (Q5: 1):** only intimate-image and involves-a-minor reports hide the item at once; a comment hides itself once 3 different members report it; everything else stays up until David acts.
6. **An admin Reports queue** with dismiss, hide, restore, record a strike, suspend; urgent categories reach David's phone.
7. **The copyright machinery the published policy promises:** notice form with the statutory elements; removal on a valid notice; the poster told; counter-notice form; the counter-notice sent to the complainant; restoration between 10 and 14 business days after the counter-notice was *received* unless a court action is reported; a strike per removal unless a counter-notice restores it; three strikes in any twelve months surfaced as "end this account"; notices by email or post entered by David with their true receipt date.
8. **The picture-of-me lane:** non-members can report; intimate-image reports carry a 48-hour clock, in clock hours, visible in the queue (Q3: 1, Q6: 1); everything else says "promptly".
9. **Likeness-consent attestation at upload** is verified to cover every path a photo of a person enters by, using the existing confirmation records.
10. **Terms, Guidelines and Copyright pages updated**, as editorial versions.
11. **People are told what happened:** the poster on hide, removal, strike and restoration; the reporter per Q10.
12. **A report's restriction is reversible and separate.** Removing one restriction cannot override another restriction, restore owner-deleted content, change privacy or activate an unapproved fact. Content needed for an unresolved takedown is not destroyed by purge jobs. "At once" is subject to the accepted edge-cache delay of up to five minutes.
13. **The intimate-image request is the complete legal request** (signature, locator, good-faith statement, contact; a representative may file), and removal covers known identical copies hosted here, found through existing upload hashes and media lineage.
14. **Legal intake and legal notices survive account restrictions**, and disclose nothing about a private item.
15. **An involves-a-minor report has a named route into child safety**; a raw report never creates a case or filing by itself.
16. **The AI screen never undoes a human decision**; trust counts distinct human-approved comments, existing approvals included.

## Must Not Change

- The fact moderation pipeline and its queue; a report never activates or re-enriches a fact.
- Child-safety quarantine, the preserved case, the Safety screen, and Phase 14's filing and its activation.
- What suspension means; how account deletion treats comments ("Former member").
- The published promises: three strikes in twelve months; restoration 10 to 14 business days; intimate images first.
- The verified-email gate, the Terms-acceptance gate and 18+ on ordinary writes.
- Reactions on comments as Phase 6 defines them.
- Private memes stay invisible to those who may not view them, including through a report.
- Owner deletion and Recently deleted behave as today for content no report touches.

## Settled Decisions

- C6 and C9 (launch inventory); David's Q1–Q7 answers of 2026-12-03 on Issue #1488, quoted in Product Intent.
- Operator, agent address, `copyright@` and `legal@` (Phase 14, Q4 and Q9). Legal page changes before Seed are editorial versions nobody re-accepts (David, 2026-11-28).
- ~~Someone Else photos stay switched off at launch until counsel answers.~~ Superseded 2026-12-03: on at launch, US only; its US limit and protections are built by their own workstream (`decisions.md`, 2026-12-03, *No law firm before launch; counsel waits for real revenue; a friend's photo is on at launch*).
- Child-safety filing is Phase 14's, automated with a manual fallback (David, 2026-12-02).
- **Rate limit: 5 comments in 10 minutes and 30 in 24 hours per account** — my recommendation, changeable in code; admins exempt.
- **Affected-surface inventory, run 2026-12-03 on `origin/main` 22edc61.** Class: every path that serves, lists, shares, reuses or mutates a meme, Overhype, uploaded photo, fact or comment. `git grep -n -c -E "liveContent\(|canViewMeme\(" -- artifacts/api-server/src ':!*test*'` finds 20 files and 37 call sites, **and that search does not establish the class**: Astra's assessment 1 found paths that bypass or deliberately invert the predicate (`ownedAiImageServedPath` in `routes/memes.ts:406`; the owner byte helpers at `contentVisibility.ts:128` and `memeVisibility.ts:110`, which serve non-live content to its owner for Recently deleted), and the same predicate selects rows for owner deletion and `takeDownContent`. So the class cannot be mechanized by one search. The scope is drawn instead from the Phase 6 surface matrix (`__tests__/phase6.privacyRule.test.ts`), extended in increment 2 with the restricted states and the owner-only routes that matrix excludes; the matrix, not a grep, is the inventory, and a path missing from it is the residual risk named under Risks. Comments: the visible-comment condition is written out at 6 sites (`facts.ts:407,413,517`, `mySubmissions.ts:53`, `accountDeletion.ts:627`, `admin.ts:1236`), found by `git grep -n -E "status.*approved" | grep -i comment`; increment 1 replaces them with one predicate.
- **Deletion paths that can destroy reported content** (Astra, assessments 1 and 2; each read at 22edc61): the hourly purger (`contentPurger.ts:89`, selection precedes a locked recheck); account deletion (`accountDeletion.ts:571`, files before rows; admin removal also deletes comments); the `user_ai_images` account cascade (`userAiImages.ts:13`); friend-photo cleanup (`friendPhoto.ts:142`); the admin comment-delete route.
- **Q9 is answered by the scope** (intent 7 and the "never" list): the third strike is surfaced for David to act on; nothing ends an account automatically.
- **Open uncertainty, not a claim:** whether a hidden-on-report picture counts as "removed" under the TAKE IT DOWN Act is unable to verify; counsel would settle it. The plan therefore treats David's confirmation inside 48 hours as required, not the hide alone.
- **Now / next / never** as the scope gate set them (Summary item 3; never: AI-decided removal, strike or account ending; automatic hiding on a copyright claim). **Tier:** sensitive.

## Source-of-Truth Analysis

- **Whether an item is restricted** is derived from the restriction records and passed explicitly into each access decision; it is not folded into `liveContent`, whose meaning (not owner-deleted) also drives Recently deleted, owner deletion and takedown eligibility. For comments, visibility is one new predicate replacing six copies; for facts it is `is_active` AND not restricted.
- **A restriction** is one row per (target, cause), owned by the reports subsystem. An item is restricted while any of its restriction rows is active. No boolean "hidden" column is written onto content tables as a second truth; a derived cache column is acceptable only if written in the same transaction as the restriction row and proven equal by a `ci` invariant.
- **A comment's lifecycle** has one transition function. Human approval, AI hold, report-threshold hide, admin removal and author deletion all go through it, and it alone adjusts `facts.comment_count`.
- **Trust** is derived (count of the member's distinct human-approved comments), never stored.
- **Strikes** are rows tied to a copyright removal; "three in twelve months" is computed from active strike rows at read time.

## Proposed Design

**Restrictions.** A restriction row names its target (kind and id), its cause (a report, a copyright notice, a member-report threshold), who or what placed it, and when it was lifted and by whom. Lifting one row never touches another. Lifting the last row makes the item visible again only if every other condition already allows it: not owner-deleted, not past its purge date, privacy unchanged, a fact still active.

**Access under a restriction.** A report restriction denies ordinary page, listing, search, image, download, share-preview, share and reuse access, **including the owner's**; reactions and comment hearts on it are refused. Ordinary owner-deleted content keeps its existing Recently deleted access. The owner sees the item's marker (Q8) and may still delete it; the deletion is recorded and takes its normal course. Admin handling reads through a separate authorised path. Facts: a restricted fact is excluded wherever `is_active` gates a public read; the restriction neither clears `is_active` nor touches enrichment.

**Preservation starts at intake, by a claim, and ends in a handling copy.** When a legal report or notice arrives about existing material (copyright, picture of me, intimate image, involves a minor), intake places a durable preservation claim on the target before anything else, whether or not the report hides it; a copyright notice awaiting David's validation is claimed while the item stays public. Every path that destroys content (the purger, account deletion, the account cascade, friend-photo cleanup, admin comment deletion) checks claims through one shared boundary: a claimed object's bytes or text are not destroyed while the claim is unsatisfied. Those paths otherwise keep their public outcomes (the item leaves the site, the account is deleted); only the destruction of the claimed material waits. For copyright, picture-of-me and intimate-image matters the claim is satisfied once a durable handling copy exists, with a snapshot of who owned the item; ordinary deletion of the original then proceeds. A copy that fails to be made leaves the claim in force and the report visibly "preservation pending", with a re-alert. Material is recorded as unavailable only when it is verifiably gone at intake; being selected by a purge run is not that, because the purger rechecks under lock and can skip or fail. **An involves-a-minor report makes no handling copy:** the claim holds the original in place, restricted, for David's assessment, and is released only by his decision (below). Restoration after a counter-notice lifts the restriction on the original where it still exists; lifting a restriction cannot recover content its owner has since deleted, and the notice records that. Handling copies are readable only by the admin handling path and expire on the Q13 schedule unless another open matter still needs them.

**Nothing in the report workflow destroys content.** Confirming an intimate-image, picture-of-me or copyright removal keeps the item and its confirmed copies unavailable through their restrictions. The existing destructive `takeDownContent` is not offered on the Reports page.

**Reports.** One intake for all four target kinds. Ordinary categories pass the normal eligibility gate. Legal categories are a separate intake that is independent of account eligibility (anonymous, unverified, suspended and terms-unaccepted callers alike), behind Turnstile and an address-and-network rate limit. A legal report about something the caller may not view is accepted with the same response as any other and reveals nothing; the acknowledgement identifies the submission only. A member can report a given item once per category. Immediate restriction applies only to intimate-image and involves-a-minor reports; the comment threshold counts distinct eligible member accounts.

**Urgent alerts.** Intimate-image and involves-a-minor reports raise a phone alert through the existing operator alert path, and re-alert while unresolved as the deadline approaches (at 24 and 40 hours). The queue shows the deadline in clock hours from receipt.

**The intimate-image request** collects the elements in Product Intent 13 and refuses submission without them. On receipt the reported item is restricted; known copies are found from upload hashes and the provenance hashes and source links (`imageProvenance.ts`): exact copies of the reported picture, and memes or Overhypes that embed it. Pictures that merely share a source photo with it are not copies and are left alone. The copies are listed on the report and restricted when David confirms; both the 48 hours and the re-alerts cover them.

**Involves a minor (Q12).** The report restricts the item and alerts David. In the queue the item is not previewed. David may open it once through an audited "view to assess" action that shows it as it was publicly shown; he then chooses "not a child-safety matter" (lift, or handle under another category) or "confirm". Confirming a reported picture hands its stored media to the quarantine entry point with a new, human-confirmed source, which preserves the evidence as a child-safety case placed directly in manual handling (Phase 14's A4 state): automatic filing never attempts it, because the filing mapper has an incident type only for scanner matches (`ncmecXml.ts`, `ncmecIncidentTypeFor`) and that stays as it is. David files on NCMEC's form and records the filing on the Safety screen, as the fallback already works. Confirming a reported fact or comment removes the text through its own lifecycle and records, on the report, that David is filing by hand; there is no evidence file. A repeated confirm on the same item links to the one existing case. If the hand-off fails, the report stays restricted and claimed and shows "awaiting hand-off" with a re-alert. **Once child safety accepts the hand-off, its disposition governs the original and any handling copy an earlier report made of the same item:** no ordinary dismissal, lift or restoration can release them; the Reports page, report previews and admin image tracing (`adminProvenance.ts`) refuse them; the evidence is reachable only through the existing safety-handling mechanisms, and there is no view of it. Choosing "not a child-safety matter" releases the claim. The human-confirmed source and the manual-handling disposition survive the missing-case recovery path (`safetyCases.ts`), which today maps every non-scanner source to `classifier`. The new source value, the direct-to-manual entry and that recovery mapping are the only changes in Phase 14's code, agreed with the Phase 14 session before increment 2 is built.

**Copyright.** A notice (form, or entered by David with the true receipt date) is checked by David for the statutory elements; accepting it restricts the item (its material was claimed and copied at receipt), notifies the poster with the counter-notice route, and records a strike. A counter-notice (available to a suspended or otherwise restricted member, by a link in the notice mail that needs no working session) is checked by David, forwarded to the complainant, and schedules restoration: not before 10 and not after 14 business days from its receipt, on a US federal business-day calendar. David can record "court action reported", which cancels the restoration. Restoration lifts that notice's restriction and voids its strike. The scheduled restoration is a recurring task, so it survives restarts and shows on Operations when overdue. Three active strikes within any twelve months puts "third strike" on the account in the queue (Q9).

**Mail.** Hide, removal, strike, restoration and counter-notice mail goes through the durable email queue as a kind that is delivered to suspended accounts, and each send is recorded on the report or notice.

**Comments.** Creation runs: eligibility gate, rate limit, then the transition function. A member with fewer than 3 distinct human-approved comments is held. **Startup no longer approves anything:** the two `seed.ts` steps (`comments.status` and its backfill) are removed in increment 1, so a held comment stays held across restarts and the column drop cannot be undone by boot. A trusted member's comment is screened before the response returns, within a short time budget; a hold verdict, a timeout, a malformed result or an outage all produce a hold with the "waiting for review" state, and nothing else. Screening returns an assessment and writes nothing itself. A screening result that arrives after a human or the author has acted is discarded. The same assessment-only call supplies the suggested verdict and reason for a new member's held comment and for a reported comment, when David opens them; it writes nothing, and shows "AI unavailable" when it has no answer. Admin mail per comment is replaced by the queue; held comments do not page. Author deletion removes the comment for everyone, through the transition function, and is not reversible by the member.

**AI cost.** Screening is a paid AI call on a member action; it is recorded at the Phase 11 seam with its kind, and it is refused while the Phase 11 stop is on, which produces the same hold as an outage.

## Data Model and Migration Impact

New tables: reports; restrictions; copyright notices and counter-notices; strikes. Comments gain what the transition function needs (who approved, deleted-by-author) and lose the dead `flagged`/`status` combinations.

- **Retention (Q13).** A report or notice outlives the content and the accounts it names: foreign keys to content and users are `SET NULL` with a snapshot of what was reported, following the `ncmec_reports` pattern; the handling copy holds the content itself. Reporter contact details on legal reports are cleared 3 years after the matter closes; handling copies are destroyed 30 days after an intimate-image or picture-of-me matter closes and 12 months after a copyright removal, by the data lifecycle job, never while another matter on the item is open. The Privacy page's retention table gains the rows (editorial version).
- **Account deletion.** Deleting an account does not delete reports about its content, restrictions, notices or strikes; it nulls the attribution. A member's own ordinary reports have their reporter attribution nulled.
- **Comment backfill (Q11).** Human approval is evidenced only by a `comment_approved` activity entry (a best-effort write, so its absence proves nothing; the schema records no approver). The migration reports, before changing anything, how many approved comments have that evidence and how many do not. Row-state matrix: `approved`/not flagged with evidence → visible, human-approved, counts toward trust; `approved`/not flagged without evidence → visible, recorded as approved-unattributed, does not count (Q11: 1); `pending` → held; `rejected` → removed by admin; `approved`+`flagged` (unreachable today; the migration counts them and fails if any exist rather than guess). `facts.comment_count` is recomputed from the new predicate and the migration reports rows changed. Idempotent; re-running changes nothing.
- **Order.** The first migration takes the next free number at build time; before numbering, the build session reads `origin/main` and the open PRs of Issue #1030 and Issue #1439 for claimed numbers. All changes are additive in increments 1 and 2; the comment column drop is a separate, later migration after one publish.

## Admin/User UX Impact

- **Comment box:** states posted, held ("waiting for review" with the reason class: new member, or being checked), rate-limited (says when to try again), failed. A member's own held comments are visible to them, marked.
- **Report control:** on each of the four kinds; signed-out visitors see only the legal categories with the fuller form; success, already-reported, rate-limited and failed states.
- **Admin → Reports:** list with category, age, deadline where one applies, target preview (never for an involves-a-minor report: no preview, only the hand-off), report history of the item and of the account; actions with confirmation for anything destructive; empty, loading and error states; an aggregate count in the admin nav. The comment panel in Moderation shows held comments with the AI's suggested verdict and reason, and "AI unavailable" where there was none.
- **Owner:** hidden marker in the library (Q8); notice mail with the reason category and the counter-notice or reply route.
- **Copy** for every form states the perjury and good-faith statements in the published policy's words.

## Security, Permissions, and Validation

- Legal intake is the only write that bypasses account eligibility; it can create a report and, for the two urgent categories, a restriction — nothing else. Its abuse bounds: Turnstile, per-address and per-network limits, one active urgent restriction per item per reporter address, and a visible false-report count per address in the queue.
- No intake path returns different responses for existing, private, deleted or absent targets.
- Every admin action on a report, restriction, notice or strike is `requireAdmin`, audited with actor and reason, and reversible; the Reports page has no destructive action.
- The counter-notice link is a single-purpose signed token bound to one notice; it grants nothing else.
- The child-safety hand-off shows no media to the admin and writes to the safety audit log.
- Validation schemas are generated from the API spec as elsewhere (`overlay-declarations.md`).

## Testing Plan

`ci` invariants, each with negative cases (runner: `pnpm test` in `artifacts/api-server`, the frontend suite, and the browser smoke shards; `docs/tests/TESTING.md`):

- The Phase 6 surface matrix, extended with restricted states and the owner-only routes: a restricted item is refused on every surface to every viewer including its owner, and served again after its last restriction lifts — unless owner-deleted, private or inactive, in which case it stays as that state dictates. A restricted item can still be deleted by its owner.
- Preservation across every deletion path in Settled Decisions: an involves-a-minor report followed by owner or account deletion before David decides still has its material; a copyright notice awaiting validation keeps its material while the item stays public; deletion overlapping copy creation never removes the last copy, including a purge that selected the item and then skipped or failed; a failed copy leaves the claim in force and the report pending; material verifiably gone at intake is recorded as unavailable.
- After an accepted child-safety hand-off, the original, another report's handling copy and admin image tracing all refuse access, and an ordinary restore on any report about the item releases nothing; the human-confirmed source survives missing-case recovery.
- An aged held comment is unchanged by a restart. Historical fixtures: an evidenced human approval counts toward trust; an automatic approval does not; both stay visible.
- Known-copy discovery finds a hosted exact copy and an embedding meme, and leaves an unrelated generation from the same source photo alone.
- A new member's held comment and a reported comment each show a suggested verdict, or "AI unavailable".
- The child-safety hand-off: one case per item across repeated confirms; the case is in manual handling and automatic filing never attempts it; a failed hand-off leaves the report restricted and awaiting.
- Lifting one restriction never changes another; nothing on the Reports page destroys content.
- Trust: exactly 3 distinct human approvals unlock; AI-published comments and repeat approvals do not count.
- Every screening failure mode yields a hold; a late result changes nothing after a human or author action.
- `facts.comment_count` equals the count of visible comments after every transition.
- Legal intake works for anonymous, unverified, suspended and terms-unaccepted callers; ordinary intake refuses the same callers; responses are identical across existing, private and absent targets.
- The comment threshold fires once at 3 distinct members.
- Restoration date arithmetic across weekends and federal holidays, counted from receipt, including a notice entered late; court action cancels; restoration voids the strike.
- Strike window: three within twelve months flags; an older or voided strike does not.
- Notice mail is delivered to a suspended account and survives a delivery retry.
- Deadline in clock hours across a weekend; re-alerts fire.

`scripted`: report → queue → action → notice for each category; notice → counter-notice → scheduled restoration. `live` after publish: a phone alert received for a test intimate-image report on a synthetic item. David's UAT is the judgement residue: the wording of the forms and notices, and whether the Reports page is workable on his phone.

## Implementation Steps

1. **Increment 1 — Comments.** The transition function and single visibility predicate; trust gate; rate limit; screening as an assessment with the hold-on-failure rule; author delete; the Moderation comment panel; migration and backfill. Ships alone; no dependency on Phase 6.
2. **Increment 2 — Reports and restrictions.** Restrictions passed into every access decision on the extended surface matrix; preservation claims and handling copies; both intakes; the Reports queue; urgent alerts and the clock; the intimate-image request and known-copy handling; the child-safety hand-off; poster and reporter mail. Starts after Issue #1482 has merged; the hand-off's shape is agreed with Phase 14 first.
3. **Increment 3 — Copyright and pages.** Notice and counter-notice forms and admin entry; scheduled restoration; strikes and the third-strike prompt; the attestation coverage check with any repair; Terms, Guidelines, Copyright and Privacy editorial versions; the comment column drop.

Each increment ships its own admin and member surface and its own UAT section.

## Risks and Mitigations

- **False urgent reports hide content.** Bounded by the intake limits; one-press restore; false-report count shown. Accepted by David (Q5: 1); Summary item 6.
- **The 48-hour clock over a weekend.** Immediate hide, phone alert, re-alerts; Summary item 6.
- **A serving path missing from the surface matrix leaks a restricted item.** The matrix is the inventory and is extended first, before the restriction is wired; the class is not mechanizable by search, so this stays a named residual risk that review of increment 2 is asked to attack.
- **Report-originated child-safety cases are filed by hand** (Q12: 1), unlike scanner matches.
- **Screening latency on the comment path.** Time budget with hold on timeout.
- **Collision with Phase 6's changes to the same pages.** Sequenced after Issue #1482.
- **Forms not reviewed by counsel.** They follow the published policy's words. ~~The counsel package (Phase 14, increment 8) includes them.~~ Superseded 2026-12-03: no law firm before launch, so they go on the list deferred to counsel after revenue (`launch-definition.md`, *Deferred to counsel, after revenue*).

## Questions for David

- **Q8 — A hidden item: what does its owner see?** (1) It stays in their library marked "Hidden while we review a report"; no opening, sharing or reuse. (2) It disappears from their library too. Recommendation: 1.
- **Q10 — Is the reporter told the outcome?** (1) Legal categories with an address get received and outcome mail; ordinary reports get an on-screen thank-you only. (2) Every reporter is emailed the outcome. Recommendation: 1.
- **Q11 — Do pre-existing comments count toward trust?** (1) Only those with a recorded human approval. (2) Every approved one. Recommendation: 1. The migration's report gives the two counts before anything changes.
- **Q12 — Report-originated child-safety matters.** (1) An audited single view to assess; confirmed cases preserved straight into manual handling and filed by hand; text reports removed and filed by hand. (2) Extend automated filing to human-confirmed cases (a Phase 14 addition; increment 2 waits). Recommendation: 1.
- **Q13 — Retention.** (1) Reporter contact details 3 years after closure; handling copies 30 days after an intimate-image or picture-of-me matter closes and 12 months after a copyright removal, unless another open matter needs them. (2) Other periods. Recommendation: 1.

## Definition of Done

- The Testing Plan's `ci` invariants pass on each increment's PR; the `scripted` journeys are recorded.
- A new member, a trusted member, a signed-out visitor, a suspended member and an admin can each exercise their part in the product on the Repl.
- The Guidelines no longer say "Until reporting buttons are added".
- The phone alert is received in the `live` check.
- David's UAT of each increment is accepted.
