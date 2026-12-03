# Plan — A friend's photo goes live at launch: the protections

Workstream: Issue #1521 (parent #628). Tier: sensitive (legal-safety). Scope agreed by David 2026-12-03 through his answers to Q43–Q50; oracle `.agents/reviews/friend-photo-protections/oracle-friend-photo-protections.md`.

## Summary for David

1. **Problem.** Someone Else has no off switch and no United States limit, and it already works on the published site. Nothing looks at apparent age, nothing in the picture's instructions forbids a sexual depiction of a real person, a friend's Overhype can be found by search engines, removing a picture does not remove the engine's copies, and the record of who confirmed permission stores no wording version and is kept unevenly: erased in one place at account deletion, kept indefinitely in another.

2. **What you get.**
   - **A switch, shipped first and off on the published site.** While off, nobody sees or can use Someone Else. When on, it works in the United States only, with a plain message elsewhere (Q52 asks about Puerto Rico and the other territories).
   - **Safer pictures.** A fixed rule against sexual, nude or degrading depiction in every friend's picture, on both engines; each engine's own safety control as strict as that engine allows; and the friend's name passes the name screen. A photo that plainly shows a child is refused, for Me too.
   - **The tick-box** reads "I know them personally, I have their permission, and they're 18 or older", and each tick is kept for exactly 3 years in one place, even after the account, the picture or the fact is deleted, and nowhere else.
   - **Friends' Overhypes, and memes made from them, stay out of search engines.** Sharing by link is unchanged.
   - **Cleanup that reaches the engine.** Every copy of a member's photo we send to the engine, and every request made with it, is tracked and deleted when its use ends, on account deletion and on takedown, and retried until done. This covers the files and request records we control at the engine, not every log the vendor keeps.
   - **"That's me" reports.** One hides a friend's Overhype and its memes at once (within the five minutes Phase 9 already accepts for cached copies), until you review. Upholding it switches Someone Else off for that uploader until you restore it, and their admin profile says clearly that it was turned off for abuse.
   - **Terms and Privacy** say all of this, including a section for a person who finds themselves in a picture.

3. **What it leaves out.** Printed cards and merch, insurance, our own signed content credential, and any face recognition.

4. **Questions for David.**
   - **Q51 — When you uphold a "that's me" complaint, how far does removal reach?** Either way, that photo file is refused for Someone Else from then on. (1) Every Overhype and meme that uploader made from the same photo file is removed. (2) Only the reported picture and memes made from it. *Recommendation: 1. Astra recommends 1 as well. This follows the same file, never recognition of the person across different photos.*
   - **Q52 — Does "United States only" include the territories?** (1) No: the 50 states and DC at first; Puerto Rico, Guam and the others are refused. (2) Yes: territories are included from the start. *Recommendation: 1, the narrower start; widening later is a small change. Astra agrees.*

5. **How you'll check it.** Automated tests and a recorded check against the real engine prove the switch, the location rule, the search-engine signal, the kept tick and the cleanup; you receive that evidence. You judge what a machine can't: how the unavailable messages and the new tick read, whether the admin profile's abuse indication and its restore are clear, how reporting and upholding feel, and whether friends' pictures still look good under the stricter rule.

6. **Costs and risks that are yours.**
   - **Illinois is not excluded (Q43: 2), over my recommendation.** A pictured person there could sue under its biometric law; only a lawyer could say whether they would win.
   - Some young-looking adults will have a photo refused, and the stricter safety setting will refuse some pictures (credit returned). If more than 2 of 20 test pictures across both engines are refused, I bring you the numbers before it ships.
   - Anyone can hide a friend's Overhype briefly with a false report; you restore it in one press.
   - Copies of test photos already at the engine that we cannot trace expire on their own, within a year at most.
   - Someone Else comes on only after Phase 9's reports are live and you have accepted this plan's UAT; you turn the switch on yourself.

## Problem

`PLAN_OVERHYPE_WHO.md:85` built Someone Else "with no rollout flag", and no country check sits on `routes/memberPictures.ts` or `memberPictures/command.ts`; David's 2026-12-03 publish made it reachable on the published site. The risk inventory (Issue #1521, first comment, with Astra's corrections in the second) lists the gaps this plan closes.

## Direction

David, 2026-12-03, verbatim: "q5 2. A friend's photo is the heart of the product so if it turns out to be illegal, the whole product is useless. We must have it but make sure we're putting in whatever protections we can reasonably have to protect users." No law firm before launch (same day; `decisions.md`, recorded by PR #1520). `product-strategy.md`, *A friend's photo*: United States only at first (Q35: 1). This plan makes true: Someone Else can be on at launch, with every reasonable protection built and proven.

## Product Intent

1. **The switch.** Someone Else is off unless an administrator has turned it on; off means the choice is not offered anywhere and the server refuses it. It ships first and is off on the published site (Q50: 1).
2. **United States only.** When on, a Someone Else request is admitted only when the request's network location is the United States.
3. **The picture is harder to misuse.** Every Someone Else picture carries a fixed rule against sexual, nude or degrading depiction of the person, on every path that can draw it; each engine's own safety control is at the strictest setting that engine offers, and never weaker than today's; the friend's name passes the existing name screen.
4. **An obvious child's photo is refused** (Q44: 1) for Someone Else and for Me, new uploads and stored photos alike, before any picture is drawn.
5. **The tick** (Q49: 1): the person wording becomes "I know them personally, I have their permission, and they're 18 or older"; the pet-owner wording is unchanged. The wording is versioned, and the version the page actually showed is what is recorded.
6. **The permission event is kept 3 years** from the day the Overhype is made (Q47: 1): account id, time, wording version, picture id; never the photo. It survives deletion of the account, the picture and the fact, and after 3 years no live stored copy of it remains anywhere.
7. **Out of search engines** (Q48: 1): a Someone Else Overhype's page and picture, and any meme embedding it, tell search engines not to index them. Link previews and sharing are unchanged.
8. **Engine cleanup** (Issue #1365, both items, and Astra's C2): every engine copy of a member's photo is recorded when made and deleted when its use settles, and at account purge and takedown; every generation request made with a member's photo, delivered or not, has its payload and generated files deleted at the vendor once nothing of ours still needs them. The promise is the input files, request payloads and generated files we can control.
9. **"That's me" reports on a Someone Else Overhype** (Q45: 1, Q46: 1): the report restricts the Overhype and memes embedding it at once, reversibly, through Phase 9's restrictions. Upholding it switches Someone Else off for the uploader until David restores it, and the account's admin profile shows clearly that the feature was turned off for abuse, with the date and the report. Nothing ends an account automatically. How far an upheld removal reaches is Q51.
10. **A repeat is refused:** after an upheld removal, the same photo file is refused for Someone Else from any account, whichever way Q51 is answered. A dismissed report blocks nothing.
11. **Terms, Guidelines and Privacy** say what is true, as editorial versions: the new tick, the child refusal, the 3-year permission record, search exclusion, what is deleted at the engine and what the engines' terms allow, the United States limit, a sharper warranty and indemnity naming another person's photo and likeness, and a section "If you're in a picture".
12. **Activation.** Someone Else is turned on for production by David, after every increment here is live, Phase 9 increment 2 is live, and this plan's UAT is accepted.

## Must Not Change

- Me: its picker, default, person and pet handling; the only change a member of Me sees is the child refusal (intent 4).
- Credits and prices. Who can see an Overhype, except intent 7 and 9.
- No face recognition and no stored face templates. A new friend's photo is used once and deleted (ready, or 24 hours).
- "Made with AI" drawn into every Overhype and every meme from one.
- The permission and 18+ confirmation on every Someone Else Overhype; the separate upload confirmation and its wording.
- Blind moderation, the child-safety quarantine and the NCMEC path. A refused child photo is an ordinary refusal, never a child-safety case.
- Phase 9's intake, queue, restrictions, preservation claims and 48-hour lane as approved; this plan adds causes and consequences to them and builds no second reporting system.
- The 2026-11-19 geography decision: deliberate circumvention of a country rule is accepted before Full US launch.

## Settled Decisions

- **David's answers, 2026-12-03**, verbatim: "q43 2. q44 1. q45 1. q46 1. Their account profile in the admin section has to have a clear indication that that feature was turned off for abuse. q47 1. q48 1. q49 1. q50 1".
- **Q43: 2 is an override.** Claude recommended excluding Illinois: 740 ILCS 14 gives the pictured person a private right of action ($1,000 or $5,000) and requires that person's written release; no court has ruled on an image-to-image model, and suits pleading the theory were filed against Gemini (March 2026) and Grok (October 2026). David chose to serve Illinois. Recorded in `decisions.md` with the dissent. **Risk accepted by David's decision; only counsel could say more.**
- **Texas and Washington are not excluded.** Texas Bus. & Com. Code §503.001: attorney-general enforcement only, and (e)(2) carves out AI systems unless "used or deployed for the purpose of uniquely identifying a specific individual". Washington RCW 19.375: "does not include a physical or digital photograph … or data generated therefrom", attorney-general only.
- **Not re-proposed** (Q28, 2026-11-28): the friend sees it first, fixed gags only, styled looks by default.
- **We behave as a covered platform under the TAKE IT DOWN Act** whether or not we are one (unable to verify: counsel, or an FTC statement, would settle it). Phase 9 carries the 48-hour lane.
- **"United States" is read from the country code** Cloudflare reports. Territories with their own codes are refused at first (Q52: 1).
- **A missing location is refused on the published app** and admitted in development and tests, where no edge supplies one. Taken on my recommendation (Astra, C3).
- **The child refusal refuses only a photo that plainly shows a child;** where that line sits is set in code, not here (`legal-safety-moderation.md`). It builds no template and identifies no one; it is the existing person-or-pet check answering one more question.
- **The permission event holds an account id, not an email.** Tying the id to a person after deletion goes through the picture-tracing provenance record, which already survives deletion under its published policy (`privacyRetention.ts:196`). Historical Overhypes get no manufactured wording version.
- **Where consent lives today (Astra, assessment 1; read at `cec4891`).** `attemptLineage()` (`imagePromptJobs.ts:293`) copies the attempt, `memberConsent` included, into the picture's provenance snapshot, which is kept indefinitely; and the attempt is not a durable home, because its fact foreign key cascades (`schema/imagePromptAttempts.ts:34`) and a deactivated fact can be deleted (`factLifecycle.ts:205`). So the attempt can lose the event early and provenance keeps it for ever: neither matches Q47.
- **fal's terms, read 2026-12-03.** API Services §2.4: "Company will not use Client Content to create, train, develop (directly or indirectly) Company's products or services. This restriction applies to all third-party APIs, except for APIs marked as 'Pending Enterprise Ready'". §2.3: for a third-party model, "Client Content will be transferred to such a third party". Terms of Service (2026-09-08): anonymised or aggregated "Usage Data … derived from Customer Input" may be used for its models. The DPA is incorporated in the agreement; no separate acceptance is established as needed. Astra's dated observation (2026-12-03): the two member-picture endpoints' catalogue pages name their providers, show "Partner", and do not show "Pending Enterprise Ready". None of this establishes zero retention at the vendor or its partners, or any account-specific term.
- **The engines' safety controls differ** (Astra, C6): each is set as strictly as that engine allows for a someone attempt, never weaker than today, and the plan claims nothing stronger than the engine offers. The per-engine settings are recorded in code beside the logic, not here.
- **Detection specifics stay out of this plan, issues and PR bodies** (`legal-safety-moderation.md`).
- **Affected-surface inventory, run 2026-12-03 on `origin/main` `cec4891`.**
  - *Where a Someone Else subject is admitted:* `git grep -n -E '"someone"' -- artifacts/api-server/src lib ':!*test*'` finds the command (`memberPictures/command.ts:100,207`) and its route (`routes/memberPictures.ts:61,285`); the other hits are types and stored snapshots. The photo check (`POST /api/member-pictures/photo-check`) and the friend upload (`?purpose=friend`) carry no subject and are admitted separately, so the switch and the location rule are checked at all three: this is drawn from reading the routes, not from the search.
  - *Where a member's photo goes to the engine:* `git grep -n -E "uploadMemberReference\(|uploadReferenceBytes\(" -- artifacts/api-server/src ':!*test*'` finds `command.ts:267`, `command.ts:443`, `friendPhoto.ts:93`, `reference.ts:15` and the default-face resolver (`defaultReferenceResolver.ts:175`, not a member's photo). The upload safety check's own short-lived copy is a separate upload and is unchanged.
  - *What deletes a vendor file today:* `git grep -n -E "deleteVendorFile|deleteFalFile"` finds only the friend-photo paths.
  - *What destroys content rows:* Phase 9's list, read at `22edc61` (purger, account deletion, the `user_ai_images` cascade, friend-photo cleanup).
  - *Search-engine exclusion today:* `git grep -n -i -E "noindex|x-robots"` finds three static pages and nothing on Overhype or meme pages.
  - **Not mechanisable:** "every surface that shows a Someone Else Overhype or a meme embedding it" has no single signature; the scope is Phase 9's surface matrix (`__tests__/phase6.privacyRule.test.ts`, as increment 2 of Phase 9 extends it), and a path missing from it is a residual risk.
- **Now:** intent 1–12. **Next:** printed cards and merch; insurance; our own C2PA signing. **Never:** face recognition or a face database; friend-approves-first.
- **Ceremony:** production phase, full ceremony, sensitive tier; migrations take the migration review; Opus builds.

## Source-of-Truth Analysis

- **Whether Someone Else is available to a request** is one server decision with three inputs: the switch, the request's location, and the account's own restriction (intent 9). The page reads that decision from the server; it never computes it.
- **Whether a picture is a Someone Else picture** is the attempt's stored subject kind, already written at admission. Search exclusion, the report consequence and the engine-safety choice all read it; a meme inherits it through the existing media lineage, never from a request field.
- **The cleanup record** is the single source for vendor cleanup, covering uploaded inputs and submitted generation requests. It must not live only on a row that purge or takedown deletes (today's defect); cleanup state outlives the content it describes. The existing `image_generation_requests` records are the foundation for the request half.
- **The permission event** has one home: a dedicated record whose account and picture identifiers are plain values, not cascading foreign keys. The attempt keeps what it needs to draw and to answer a replay; the provenance snapshot stops carrying consent. The upload confirmation (`legal_acceptances`) stays what it is.
- **A restriction** stays Phase 9's row per (target, cause). The uploader's loss of Someone Else is an account-level restriction with its own cause and lift, not a boolean on the user.

## Proposed Design

**The switch (intent 1).** An incident lever, default off, changed by an administrator and audited. Off: the server refuses the friend upload purpose, a photo check made for someone else, and the Someone Else command, each before any external call or credit; the page offers no Someone Else choice, and a link that asks for it (Fact of the Day's) lands on Me. An attempt already admitted finishes. A stored photo is unaffected.

**Location (intent 2).** The same three admissions refuse a request whose country is not US. The country comes from the edge's header, which only the edge sets on the published app. The refusal is its own reason with its own message ("Overhyping someone else is available in the United States only for now"), distinct from "switched off" on the server and identical to it in what the page offers.

**The prompt rule and engine safety (intent 3).** The rule is a fixed line owned by the compiler layer, applied whenever the attempt's subject is someone, on the first request and on every retry and fallback path that can draw it (Astra). On the same condition each engine's safety control is set as the settled decision above describes, on the photoreal fallback path too. The measurement before shipping: 20 Someone Else pictures across approved gags on the development app, covering both engines and the fallback path; more than 2 refused brings the numbers to David rather than a quiet loosening. The friend's name goes through the existing personal-name screen before admission.

**The child refusal (intent 4).** The source-image check returns one more reading. A new upload is checked as today; a stored photo whose stored check predates the reading is checked again at its next use for an Overhype. The refusal is an ordinary "we can't use this photo" with its reason, costs no credit, and is not a child-safety event.

**The tick and the permission event (intent 5, 6).** The tick wording moves into the versioned-wording module beside the upload confirmation, with the same digest test. The page sends the version it displayed; the server records that version and refuses one that is not current, so an old page never acquires today's wording silently. The request fingerprint includes it. At admission the server writes the permission event to its dedicated record. New provenance snapshots omit consent; a migration removes the consent field from existing snapshots, leaving every other provenance field and its policy untouched. The data-lifecycle job deletes a permission event 3 years after its creation. Account purge clears the attempt's consent, name and pronouns as today; the event is unaffected by purge, content deletion or fact deletion.

**Search exclusion (intent 7).** A response for a Someone Else Overhype's page, picture and preview card, and for a meme whose background lineage is such an Overhype, carries the no-index signal, on the app and at the edge worker.

**Engine cleanup (intent 8).**
- *The class:* member-photo engine copies — a new friend's upload, a stored photo used for Someone Else, Me, a pet, the copy a photo check makes before any picture exists, a failed or refused attempt, and work in progress when deletion arrives.
- *The principle (Astra, assessment 1):* cleanup tracks uploaded inputs and every submitted generation request independently of content rows. Successful work becomes eligible after its delivery commits, not when the first file is stored, because a failure between storing and committing recovers by collecting the vendor result again (`imagePromptJobs.ts:573`). Unsuccessful, refused, superseded or abandoned work becomes eligible once no recovery consumer needs its result. In-flight vendor work stays tracked until terminal. Failures are kept and retried; a partial failure inside a successful response is a failure for the files it names.
- *No unrecorded copy:* an input's vendor address is recorded durably before its bytes are sent (the SDK obtains the address first), so a crash between upload and record leaves nothing untracked. Me and pet copies move from the one-year lifetime to the short one and are recorded like the others.
- *Recovery:* `recoverLostReceipt()` (`renderRequestRecovery.ts:242`) searches request history from a request's creation onward with no upper cutoff, and the history reader (`renderFalTransport.ts:102`) rejects entries lacking inputs. So waiting cannot protect another request's recovery from a cleaned one. Recovery must recognise our deliberately cleaned request ids and skip them, without treating any other missing payload as explained. The increment's first task is the live probe: read history after a payload deletion, and run a recovery with another cleaned request present. Actual vendor deletion and post-deletion history behaviour are unverified until then. If the probe cannot show cleanup with recovery intact, the design is reconsidered before activation; expiry is never quietly substituted for deletion.
- *Public access never waits on the vendor:* removal from our surfaces and vendor cleanup are independent.
- *Older copies:* the increment inventories what can still be located (the two reference columns, the reference addresses frozen in render controls, and generation-request records, which is where earlier Me references are) and cleans it; what cannot be located expires at the vendor within its original lifetime. The count goes in the merge report.

**Reports (intent 9, 10), on Phase 9 increment 2.**
- A picture-of-me report whose target is a Someone Else Overhype, or a meme embedding one, places Phase 9's immediate restriction on the Overhype and on every meme embedding it, found through the same lineage Phase 9 uses for known copies. Lifting follows Phase 9.
- Upholding the report, in the same admin action: places the account-level Someone Else restriction on the uploader; restricts what Q51 decides; records the source photo's file identity as refused (the stored file hash, never an upload path, so a second upload of the same file and a stored-photo use are the same photo); starts vendor cleanup for the affected attempts. Dismissing does none of these. Work on an affected photo that completes after the decision is restricted on arrival.
- The account's admin profile shows "Someone Else turned off for abuse", the date, who, and the report, with a restore action that is audited. The member sees that Someone Else is unavailable on their account and how to reach us. Other features are untouched.
- Preservation: Phase 9's claims and handling copies govern local material; vendor cleanup does not wait for the report's resolution (Astra, C1).
- *Needs from Phase 9 increment 2, agreed with that session before this increment starts:* a restriction cause for this case, the lineage search as a callable, and a hook on "uphold". Nothing here edits Phase 9's tables' meaning.

**Legal pages and the vendor statement (intent 11).** The dated observations above are re-read at build time for every endpoint then in use; the Privacy page then says: content is not used for training by fal except derived, anonymised or aggregated usage data; which third parties receive a reference photo; what we delete and when. Each page ships with the increment that makes its sentence true.

**Metadata.** The marked copy's metadata gains the standard "AI-generated" source-type field beside the existing provenance stamp.

## Data Model and Migration Impact

Additive migrations, numbered at build time after reading `origin/main` and open PRs.

- **Cleanup records:** uploaded inputs and submitted requests, with what they are, when recorded, when due, cleaned-at and last error; no foreign key that a purge cascades through. Existing `friend_reference_url` and `member_reference_url` values, reference addresses in frozen render controls, and member-picture generation requests are backfilled into it; the old columns stay until one publish later. Row states: recorded and due; recorded, in use; cleaned; failed, retrying; backfilled-already-expired (marked cleaned on a not-found from the vendor). Idempotent; counts on the queue-health page.
- **Permission events:** a new table; account id and picture id as plain values, no cascade; created-at drives the 3-year delete. No backfill of older Overhypes. **Provenance snapshots:** a migration removes the consent field from existing snapshots and reports the count changed; idempotent; no other field touched.
- **Account restriction:** Phase 9's restrictions gain an account target for this cause, or a sibling row beside them — decided with the Phase 9 session; either way one row per cause with placed and lifted, by whom.
- **Refused photo hashes:** hash, when, the report; no image.
- **Upload check:** the stored verdict gains the new reading; a missing reading means "check again at next use".
- **Retention table:** rows for the permission event (3 years), engine copies (deleted after use), refused hashes (kept while the removal stands). `retentionSchedule` and the data-lifecycle job gain the 3-year clear.
- Account purge: clears as today; the permission event and cleanup records are outside it, and a cleanup record ends only by being cleaned.

## Admin/User UX Impact

- **Overhype Me page:** Someone Else absent when unavailable, with the reason when it is location or the account's restriction; the new tick wording; the child refusal message. Loading, refused and failed states as today.
- **Admin:** the switch with its state and last change; the account profile's abuse indication and restore; queue-health counts for engine cleanup (cleaned, waiting, failed).
- **Reports page (Phase 9's):** on a qualifying report, what upholding will do is stated before the press.
- **Public:** nothing visible changes on a friend's Overhype page except Phase 9's Report button.

## Security, Permissions, and Validation

- The switch, the location rule, the account restriction, the child refusal and the name screen are enforced on the server at every admission; the page only mirrors them.
- The location header is trusted only as the published app receives it; the accepted limits are the 2026-11-19 decision's.
- Whether a picture is Someone Else is never taken from a request.
- Switch changes, restriction placement and restoration are `requireAdmin` and audited.
- No intake or refusal reveals whether a photo's hash is on the refused list beyond "we can't use this photo".

## Testing Plan

Invariants, each with its negative case (`docs/tests/TESTING.md` runners: the API suite, the frontend suite, the browser shards):
- With the switch off, no admission path accepts Someone Else and no page offers it; with it on and a non-US or missing location on the published configuration, the same; Me is unaffected in all three.
- Every drawing path for a someone attempt carries the rule and the stricter setting, retries and fallbacks included; no Me or pet attempt does.
- A plainly-a-child reading refuses Me and Someone Else, new and stored; a refusal spends no credit and creates no safety case.
- Every new Someone Else Overhype has a permission event with the version the page sent; a stale version is refused. The event survives account purge, content deletion and fact deletion, and after 3 years no live stored copy of the consent exists in the event record, the attempt or provenance; not before.
- Every Someone Else Overhype surface and every embedding meme surface in the matrix carries the no-index signal; no Me surface does.
- No input or request exists at the vendor without a record, a crash between record and upload included; delivered, failed, refused, superseded and abandoned work, purge, takedown and in-flight completion each end in a cleaned record; nothing is cleaned before delivery commits; a vendor failure is retried and never marked done; an interrupted submission still recovers with other cleaned requests present.
- **Live evidence (`live` lane, post-merge):** with the deployed credential and disposable material, a real input file, a real request payload and its generated output files are deleted at the vendor and each read back as gone.
- A qualifying report restricts the Overhype and embedding memes at once; uphold places the account restriction, the file refusal (across a second upload of the same file and a stored-photo use) and Q51's reach, including work that completes afterwards; dismiss places none; restore returns Someone Else and nothing else.
- Legal pages: the editorial-version test.
- **UAT (David):** the judgement residue only (`uat-doc-format.md`, *Lanes*): the wording of the unavailable states and the tick, the clarity of the admin indication and restore, how reporting and upholding feel, and picture quality under the stricter rule. Screen facts are assertions in the PRs.

## Implementation Steps

Four increments, one PR each, merged in order; each ships its own legal-page sentences.
1. **The switch and the United States limit** (intent 1, 2): off on the published site at merge. Records Q43's override in `decisions.md`.
2. **The picture and the record** (intent 3–7, metadata): prompt rule, engine setting and its measurement, name screen, child refusal, tick wording and version, permission event, search exclusion.
3. **Engine cleanup** (intent 8): the history investigation first, then the records, cleanup, backfill and counts. Closes Issue #1365.
4. **Reports and activation** (intent 9–12): after Phase 9 increment 2 is merged. Ends with the activation checklist; David turns the switch on.

Increments 2 and 3 are independent of each other and of Phase 9; 4 waits on Phase 9 increment 2. `product-strategy.md`, the launch definition and the glossary are swept after PR #1520 has merged, so the two do not collide.

## Risks and Mitigations

- **Illinois (accepted, Q43: 2).** The permission record, the retention statement and the absence of any template are what we have; they do not answer the statute's written-release requirement.
- **The stricter setting refuses too much.** Measured before shipping; the threshold above brings it to David.
- **A surface missed by the matrix** shows a restricted or indexable friend's picture. The matrix is the inventory; a miss is a bug fixed forward.
- **Vendor deletion breaks recovery.** Probed first, with another cleaned request present; recovery skips our own cleaned ids by design.
- **Phase 9 increment 2 changes shape.** The three needs are agreed with that session before increment 4 starts; increments 1–3 do not depend on it.
- **False reports.** Reversible in one press; Phase 9's per-address limits and false-report count apply.

## Questions for David

Answered by David at approval, 2026-12-03, verbatim: "q51 1. q52 1. approved". So **Q51 → 1** (every Overhype and meme that uploader made from the same photo file is removed, and the file is refused from then on) and **Q52 → 1** (the 50 states and DC at first; territories refused).

- **Q51 — When you uphold a "that's me" complaint, how far does removal reach?**
  Either way the photo file is refused for Someone Else from then on (intent 10).
  1. Every Overhype and meme that uploader made from the same photo file is removed.
  2. Only the reported picture and memes made from it.

  Recommendation: **1**. A person who objects to one picture from a photo objects to the rest, and should not have to find each. "The same photo" is the stored file identity, including a one-time upload already deleted. Astra recommends 1 as well: other pictures that uploader made from the file would otherwise stay up after the complaint is upheld. Phase 9's rule for intimate images (identical copies and embedding memes only) is unchanged either way.

- **Q52 — Does "United States only" include the territories?**
  1. No: the 50 states and DC at first; a request located in Puerto Rico, Guam, the US Virgin Islands, American Samoa or the Northern Marianas is refused.
  2. Yes: territories are admitted from the start.

  Recommendation: **1**, the narrower start; widening is a small change. Astra agrees, and raised that this is David's boundary to set, not a constant of mine.

## Definition of Done

- Each increment's invariants pass in CI and its PR's UAT is accepted.
- Issue #1365 is closed by increment 3.
- The activation checklist is complete: increments 1–4 live on the published site, Phase 9 increment 2 live, the legal pages published, David's UAT accepted. Then David turns the switch on, and a Someone Else Overhype can be made from the United States on the published site.
