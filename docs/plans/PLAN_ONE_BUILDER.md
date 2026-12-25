# One builder: every making path ends in a finished Overhype

Acceptance lock: required

Workstream: #2295

## Summary for David

1. **Problem.** A fact offers two parallel buttons, "Overhype me" and "Make a meme", and members cannot tell the two results apart. A paid AI picture lands on a page whose orange button says Share, although the bare picture carries no joke once it leaves the site.
2. **What you get.**
   - One orange "Overhype me" button on every fact card and on the fact's own page.
   - One builder. Its first step asks where the picture comes from: an AI Image for 1 Hy (the first one free, as today), already selected and showing the fact's example, or your own photo for free.
   - A drawn AI Image plays its reveal, then opens the caption step with the caption, shape and name already set and adjustable.
   - Public or private is asked once, for the finished Overhype, which starts public as today.
   - The orange button saves and opens the Overhype's page with the share window up. A private one opens with "Make it public to share".
   - The orange button stays in view in the builder, on the fact page and on both item pages. On an AI Image's page its maker's orange button is "Turn this into an Overhype".
   - An AI Image that has been made into an Overhype no longer shows on its maker's public page or in search. Its own link still opens.
   - These screens say "Overhype" and "AI Image", never "meme".
3. **What it leaves out.** The Library's reshaping and the word "meme" on every other screen (the other session), pinning on the remaining screens, and tile shapes.
4. **Questions for David.**
   - **Q6: When someone has drawn an AI Image but not yet saved an Overhype, who can see the picture?**
     1. Only its maker. A new AI Image starts private for everyone, free members included. Saving a public Overhype does not publish the picture under it. The maker can publish the picture itself from its page or the Library; making it private again after that still takes Legendary, and so does making the finished Overhype private.
     2. As today: public unless a Legendary member chose private before drawing, and a later "private" on the Overhype does not take the picture back.

     Recommendation: 1. Astra recommends 1 as well. It follows from treating the picture as an ingredient, and nothing is published before the member has finished. It changes part of the 2026-11-28 decision and gives free members a private picture, which until now was a Legendary benefit.
5. **Answered on my recommendation.**
   - Does "off the public page" (Q3: 1) include search? Yes: it means the picture is not discoverable, while its link still opens.
   - Does a used AI Image come back into public view if its Overhype is later deleted or made private? No.
   - What happens to the old meme-builder address? It opens the one builder on the photo choice.
6. **How you'll check it.** From a fact, make an Overhype each way and reach the share window; leave after drawing and finish later from the Library without paying again; look at your public page as a visitor.
7. **Costs and risks that are yours.** Earlier agreed requirements are retired by Q2, Q3 and Q5: that the fact page shows a separate "Make a meme" button, that signed-out visitors are offered both buttons, and that a finished drawing opens the picture's own page; and, only if you answer Q6: 1, that the drawing step asks public or private. Their locked tests are amended as each increment replaces them. No paid run reaches a stop. Q6: 1 is hard to take back for pictures drawn under it only in the sense that members will expect them to stay private.

## Problem

The fact card and the fact page present "Overhype me" and "Make a meme" as two alternatives. They are not alternatives: both end in a picture with the fact's caption on it, and differ only in where the picture comes from. A finished drawing lands on `/o/:slug`, where the maker's primary action is Share and the step to a captioned result is a secondary outline button, so the product's one loud signal points at sharing the less shareable thing. David, 2026-12-24: "the image of someone doing a fact without the text is going to be useless 99% of the time".

## Direction

Serves the product strategy's loop, personalize → render → share ([`product-strategy.md`](../ai-context/product-strategy.md)). This increment makes true that every making path ends in a finished Overhype, and that the primary button on each screen of the path is the next step toward sharing one.

## Product Intent

Vocabulary in these items: an **Overhype** is the finished thing, a picture with the fact's caption (stored in `memes`); an **AI Image** is the bare AI picture (stored as a `user_ai_images` row of `image_type = 'member_picture'`).

- PI-1 [increment 1]: when a member watches an AI Image finish drawing, after its reveal the caption step opens on that picture, with the caption (the fact's wording, the name and pronouns it was drawn with), the picture's own shape, the watermark default and the public default already set, and each still adjustable under the existing entitlements.
- PI-2 [increment 1]: saving a public Overhype lands on its page with the share window open, once; a reload or a later visit does not reopen it. The window opens only after the page's own read of the item confirms it is public.
- PI-3 [increment 1]: the making path asks public or private once, for the finished Overhype, in the caption step. The drawing step asks nothing about audience.
- PI-4 [increment 1]: a member who leaves after the AI Image is drawn finds it in their Library, and finishing an Overhype from it later costs no further Hy.
- PI-5 [increment 2]: the builder's first step is the picture source: an AI Image (showing its price, 1 Hy) or the member's own photo (showing that it is free). It opens with the AI Image selected and the fact's gag example as its preview. Both sources lead to the same caption step.
- PI-6 [increment 2]: a fact card and the fact's own page each carry one primary "Overhype me" button into the builder, and no "Make a meme" button.
- PI-7 [increment 2]: the old meme-builder address opens the one builder with the member's own photo selected.
- PI-8 [increment 3]: the primary button stays in view while the page scrolls on the fact page, the Overhype page and the AI Image page, on a phone and on a wide screen.
- PI-9 [increment 3]: on an AI Image's page its maker's primary button is "Turn this into an Overhype". The quiet step under it is Share when the picture is public and "Make it public to share" when it is private. A retained picture keeps today's restrictions.
- PI-10 [increment 3]: once an Overhype has been saved from an AI Image, that AI Image is absent from its maker's public page, from the counts and reactions shown there, and from search; its maker still finds it in their Library. This stays true after that Overhype is made private or deleted.
- PI-11 [increment 1]: a newly drawn AI Image is visible only to its maker (and to admins, as any private item is) until the maker makes it public from its page or the Library. Saving a public Overhype from it does not make it public. This item is the design under Q6: 1.
- PI-12 [increment 1]: the builder's product-written words, its dialogs and accessible names included, say "Overhype" for the finished thing and "AI Image" for the bare picture, and never "meme"; and the visibility help (`docs/manual/help/overhypes.md` and the page that shows it) states a new AI Image's audience as Q6 settles it.
- PI-13 [increment 2]: the same on the fact card and the whole fact page (its actions, gallery headings, empty states and privacy guidance).
- PI-14 [increment 3]: the same on the Overhype page and the AI Image page, the share window they open, and the visibility help they link to, in the new words.

## Must Not Change

- MNC-1 [increment 1]: an AI Image costs 1 Hy, charged and refunded exactly as today, the first free credit included; an Overhype on the member's own photo costs nothing.
- MNC-2 [increment 1]: the drawing step's consent, eligibility and friend-photo protections, and a Someone Else Overhype staying out of search engines.
- MNC-3 [increment 1]: the watermark rules, and who may remove it.
- MNC-4 [increment 1]: a failed, withheld or unavailable AI Image never becomes an editable background, and never opens the caption step.
- MNC-5 [increment 1]: the reveal and Continue's countdown play as today; only where Continue leads changes.
- MNC-6 [increment 1]: existing `/o/:slug` and `/m/:slug` links open for the same people as today, an AI Image hidden by PI-10 included.
- MNC-7 [increment 1]: the Legendary return of an AI Image, and Download and Delete on its page.
- MNC-8 [increment 2]: a fact with nothing to draw yet, a member with no Hy, and a member whom a check specific to AI drawing refuses can each still make an Overhype from their own photo. An account-wide restriction (the verified-account gate on saving and uploading) applies to the photo route as it does today.
- MNC-9 [increment 2]: every way into the making path that exists today still arrives with its context: a named gag, Someone Else, a followed attempt from a Library tile, the return from sign-up, the return from a purchase, an unfinished draft, the fact page's Mine shortcut.
- MNC-10 [increment 3]: what a visitor or a signed-out reader is offered on an item page ("Make your own", then Share), the private and retained cases, and Report.
- MNC-11 [increment 1]: the builder's primary button stays pinned in view through every step, with the line that explains a disabled button beside it.
- MNC-12 [increment 1]: saving a private Overhype lands on its page with "Make it public to share" as the primary action and no share window.

## Settled Decisions

- **Q2: 2** (David, 2026-12-24): a finished AI Image lands in the builder with defaults ready and adjustable; not on a ready-made Overhype, and not on its own page.
- **Q3: 1** (David, 2026-12-24): the bare AI Image leaves the public page once an Overhype is made from it. This reverses part of the 2026-11-28 decision (an Overhype, now AI Image, is public like a meme); `decisions.md` records it with the first increment.
- **Q5: 1** (David, 2026-12-24): one orange button per fact card and on the fact's own page (the agreed scope, item 5). It retires the earlier locked requirements that the fact page shows a separate "Make a meme" button and that a signed-out visitor is offered both.
- **Vocabulary** (David, 2026-12-24): members stop seeing "meme"; the finished thing is an Overhype (an Overhype Photo here; Overhype Reels are video, after launch); the bare picture is an "AI Image" (his "AI Images or something like that"). This reverses the 2026-11-28 line that member-facing copy never says "AI picture". The Library and the rest of the site are the other session's workstream; the glossary entry is theirs, and this plan's first increment must not merge before the glossary carries the two senses.
- **A private item is never shared** (David, 2026-12-24, the sharing decision): PI-2's private branch follows it and asks nothing new.
- **The first step opens on the AI Image** (Claude, reported to David 2026-12-24, not objected to): the paid choice is not left to compete unselected with a free one.
- **Stored names and addresses do not change**: `memes`, `user_ai_images`, `/m/`, `/o/` and the API's field names keep their words. The vocabulary is member-facing copy only. A rename of stored names would be a migration with no user-visible gain.
- **"Has been made into an Overhype" is a durable fact on the AI Image's row, not a lookup of surviving memes.** `contentPurger` removes a deleted meme's row, so a rule that reads `memes.image_source` alone would bring the picture back into public view (PI-10's last sentence). The fact is written in the same transaction that saves an Overhype whose source is that AI Image, and backfilled once from existing `memes.image_source` rows, deleted-but-unpurged ones included.
- **Public discovery and open-by-link stay two questions.** PI-10 changes only the listing rule the creator page, its counts and search share; `itemAccess` (who may open `/o/:slug`) is untouched (MNC-6).
- **Affected-surface inventory.** Class: every member-facing entry into either making address. Oracle, run at this revision: `git grep -n -E 'makingHref\(|makingPath\(|use-make|make\("(meme|overhype)"' -- artifacts/overhype-me/src ':!*.test.*'`; its hit list is the set PI-6, PI-7 and MNC-9 are drawn from, and increment 2's PR re-runs it and accounts for each hit. Class: every listing that shows other people an AI Image. Oracle: `git grep -n -E "overhypeListable|publiclyListable" -- artifacts/api-server/src ':!*.test.*'`; at this revision `overhypeListable()` (`lib/creators.ts`) serves the creator page's tiles, counts and reactions and global search, and `publiclyListable()` also serves Fact of the Day's picture and the activity feed. Increment 3's PR accounts for each hit.
- **Now / next / never.** Now: PI-1 to PI-14. Next: pinning on the remaining screens, tile shapes and a "made from" inset. Never: nothing named.
- **Ceremony tier.** Production-phase product feature: full loop, acceptance lock, UAT. Increment 1 and increment 3 touch who can see an item and add a column, so each takes the migration review and is written at the Opus tier.

## Source-of-Truth Analysis

- **Who may see an AI Image by link**: `itemAccess` in `lib/memeVisibility.ts`, unchanged.
- **Whether an AI Image is publicly listed**: `overhypeListable()`, shared by the creator page (tiles, counts, reactions received) and global search. PI-10 adds one condition to it; no second listing rule is written beside it. The broader `publiclyListable()` is not changed: it also picks the recipient's own picture for the Fact of the Day email (the 2026-12-10 decision), which Q3 does not touch.
- **Whether an AI Image has been used**: the new durable fact on its row. `memes.image_source` stays the record of which picture an Overhype is built on and is not read to answer this question after the backfill.
- **The audience of a new AI Image**: the attempt's `memberIsPublic`, stored when the drawing request is admitted and applied at settlement. Under Q6: 1 admission stores private for every new request, whatever it asks; settlement keeps reading the stored value.
- **The primary action of an item page**: `itemActions`, the one decision both pages render. PI-9 changes its matrix; no page decides for itself.

## Proposed Design

**One address, two sources.** The builder has one address per fact. The picture-source step is the existing meme builder's picture step, which already offers "your photos" and "your Overhypes"; it gains the choice to draw a new AI Image, and the drawing form (gag, who, look, consent) is that choice's body. What exists is kept: `MakingShell` and its pinned button, the picture hand-off the AI Image page already writes for "Turn this into a meme", the one meme renderer and save route. There is no second renderer, no combined draw-and-save request and no new stored kind.

**Drawing completion uses the existing hand-off.** When the reveal ends (Continue, or its countdown), the flow writes the same hand-off the AI Image page writes today and opens the caption step. A picture the page did not watch finish (a Library tile's followed attempt that already arrived) follows the same rule. MNC-4: the hand-off is written only for a delivered picture.

**The drawn picture reaches the editor without depending on browser storage.** A watched drawing passes its confirmed picture directly into the active editor; the existing hand-off supplies the shape of that information. Today's hand-off write silently does nothing when the browser refuses storage, and the builder then opens an unrelated draft or plain defaults. Where a transition between pages needs the hand-off (the AI Image page's "Turn this into an Overhype"), a failed write keeps the member on their picture with a way to retry, with no new drawing and no charge. An unrelated draft is never substituted for the picture the member came with.

**Two requests stay two requests.** Drawing charges and delivers an AI Image; saving writes an Overhype. A member who leaves between them owns a paid AI Image and no Overhype (PI-4), which is today's state after "Overhype me" and needs no new recovery.

**Attempts in flight at deploy.** Because the audience is frozen at admission and settlement reads what was stored, a request admitted before increment 1 with a public choice settles public, and one admitted after settles private, with no deployment timestamp and no new column. The request fingerprint includes the audience field today: a request whose response was lost before the change and is retried after it must still be recognised as the same request, and is not charged again.

**One builder, one active step.** An explicit picture hand-off, a followed attempt or a return to unfinished work opens that work. A named gag or a Someone Else request opens the drawing path. The old photo-builder address opens the photo path and restores its draft. A fresh ordinary visit opens on the offered AI example, or on the photo when drawing is unavailable. Switching sources keeps each unfinished piece separately, as the per-kind drafts do today. Only the drawing the member is currently following may advance the editor: a drawing that finishes while the member is working on a photo does not take the editor over.

**A delivered picture is not necessarily a usable one.** The attempt's status reads `done` for a restricted, deleted or purged picture too. Before the caption step opens on a picture, the server's owner read of that picture decides that it is the member's, belongs to this fact, is available for reuse and is not retained; its shape and the name it was drawn with come from that read. The rule is the same for a watched drawing and one that had already finished. A failed read offers a retry of the read and never starts another drawing (MNC-4; the 2026-12-14 retained-picture decision stands).

**The share window's "once".** Arrival from a save carries a one-use marker the page consumes; the address the member can copy or reload carries none. One place owns the navigation after a save (today both the picture step and the making page navigate), so the marker cannot be lost to a second navigation or leave an extra history entry.

**Sequencing.** Increment 1 changes where a finished drawing leads while both buttons still exist. Increment 2 removes the second button and merges the entrances. Increment 3 changes item pages and the listing rule. Each is usable alone. The other session's Library and naming sweep must not edit the surfaces PI-12 to PI-14 name; shared copy both touch (the share window, the visibility help) is this plan's to change, and where the two meet, this plan's increments merge first.

## Data Model and Migration Impact

One nullable timestamp on `user_ai_images`: when the picture was first used as an Overhype's source. Null means never.

| Row state | After the migration |
|---|---|
| AI Image with one or more memes naming it in `image_source`, any of them deleted or private | set, to the earliest such meme's creation time |
| AI Image with none | null |
| Not a `member_picture` | null, never read |
| Backfill run twice | no change (it sets only nulls) |
| Backfill interrupted, or a save by an older writer during the release overlap | a reconciliation, idempotent and re-runnable, sets every AI Image that a surviving `ai_picture` recipe names; the migration is complete only when its residual count is zero |

A null left on a used picture is a failure of PI-10, not a harmless state. Rollback is the listing change reverted in code; the marker is kept, because history lost to a purge cannot be rebuilt. Memes purged before the backfill are not reconstructed: these pictures are recent and the restore window is 30 days, so the backfill reads what survives. Observability: the migration logs how many rows it set. The write on save is in the save's own transaction, so an Overhype cannot exist without its source being marked. Migration by SQL file, never `drizzle-kit push`.

## Admin/User UX Impact

- **Picture-source step.** Two choices with price beside each. States: drawing unavailable for this fact (AI choice shown unavailable with the existing reason, photo selected); no Hy (the existing buy path, photo still offered); not eligible (the existing refusal, photo still offered).
- **Drawing.** Unchanged progress, reveal and countdown. Failure and withheld states are today's, with the photo route offered beside the existing retry.
- **Caption step after a drawing.** Opens complete; nothing must be filled in before the primary button works.
- **Item pages.** One primary, pinned; the maker's AI Image page leads with "Turn this into an Overhype".
- **Async status.** Unchanged: the drawing's per-attempt progress page and the Library tile are the status surfaces.
- **Moderation.** No change to what is checked or when. Fewer bare pictures become public, so fewer reach the submitter's activity feed and public reports.

## Security, Permissions, and Validation

- Q6: 1 is enforced at settlement on the server, not by the form omitting a field: a request that asks for a public new AI Image still settles private.
- The listing predicate is server-side; a hidden AI Image is absent from the creator and search responses, not filtered in the browser.
- The used-as-source write checks that the AI Image belongs to the member saving, as the save route checks today.
- No new route. No change to `itemAccess`.

## Testing Plan

Acceptance tests, one or more per PI and MNC item, drive the dev app as a member would, under `artifacts/overhype-me/e2e/acceptance/`, mapped in `.agents/acceptance/one-builder.json`. Invariants they prove, with negatives:

- A watched drawing ends in the caption step complete; a failed or withheld one never does.
- A public save opens the share window once; a private save never does.
- With a competing draft and a refused storage write, the drawn picture still opens in the editor, and the page-to-page hand-off fails onto the picture with a retry.
- The making path contains one audience control.
- Finishing later from the Library changes the Hy balance by nothing.
- Both sources reach the same caption step; a fact with nothing to draw, and a member with no Hy, reach it by photo.
- The screens of PI-12 to PI-14 show the right names and never "meme", plurals included, asserted on product-written wording so a fact's or a member's own text cannot fail or pass it.
- Of two public AI Images of one fact, using one hides that one from the creator page and search and leaves the other discoverable; the used one stays in its maker's Library and still opens by link. A private first save hides it as a public one does. An integration test purges the Overhype's row and finds the picture still hidden (a browser delete alone leaves the recipe and would pass a wrong design).
- A request admitted public before the change settles public; a new request asking for public settles private; a lost response retried across the change is recognised and not charged again.
- With a photo draft, a drawing in progress and a purchase return on one fact, each way back opens the work it names; a drawing that finishes while a photo is being edited does not replace the editor.
- Leaving straight after a drawing arrives, with the Library visited earlier, shows the new picture there without a wait.
- A new AI Image is not found by a stranger's link until its maker publishes it.

**The acceptance PR runs against today's product.** New behaviour enters as `pending`, with its failure inside the obligation step; a protection already true today (most MNC items) enters as `required`; each item has one starting state, shared by all its mapped tests. Where a protection already passes and new behaviour still fails, they are separate numbered items (as MNC-11 beside PI-8, and MNC-12 beside PI-2), or the existing locked coverage is kept for the protection and the new obligation tested separately. Each item's results are checked against its proposed state on the admission head and on every intermediate increment. Before admission the IDs `parsePlan` reads from this plan are checked against PI-1 to PI-14 and MNC-1 to MNC-12.

**Existing locked tests are amended in the increment that replaces what they assert, never earlier**, so required coverage passes on every intermediate head; each amendment is the exact change both assessors agree to. The acceptance PR carries the inventory: every locked item, spec and helper that names either fact button, a making address, the drawing step's Private control, Continue's destination, "Make my meme" or "Send meme", found by search and checked against the manifests in `.agents/acceptance/`. Known at this revision: `makingPages.spec.ts`, `makingPagesReal.spec.ts` and `makingPagesKit.ts`; `drawingShow.spec.ts`; `walkPageChanges.spec.ts`; `upgradeReturnMaking.spec.ts` and `upgradeReturnRoute.spec.ts`; `aiSpendKit.ts` and `aiSpendAlert.spec.ts`; `welcomeScreen.spec.ts`; `sharing.spec.ts` (whose manifest has an increment still pending, to be coordinated). The inventory sorts each into **superseded** (the four requirements named in the Summary, item 7) or **preserved with a changed journey or wording** (spending and maintenance checks, the return from a purchase to a real offer with the work unchanged, signed-out entry and its sign-up explanation, a private item never shared, the Mine shortcut).

Unit and component tests cover `itemActions`' matrix and the listing predicate. Runners: `pnpm --filter overhype-me test`, `pnpm --filter api-server test`, and the acceptance shard (`docs/tests/TESTING.md`).

UAT, judgement only: whether the picture-source step reads as one obvious choice, and whether arriving in the caption step after the reveal feels like a continuation.

## Implementation Steps

1. **Acceptance PR**: this plan, the manifest, the new tests (`pending` or `required` by what is true today), and the inventory of existing locked tests each increment will amend.
2. **Increment 1**: PI-1 to PI-4, PI-11, PI-12, MNC-1 to MNC-7, MNC-11, MNC-12.
3. **Increment 2**: PI-5 to PI-7, PI-13, MNC-8, MNC-9.
4. **Increment 3**: PI-8 to PI-10, PI-14, MNC-10, the migration.

## Risks and Mitigations

- **The paid choice loses to the free one beside it.** Mitigated by opening on the AI Image with the example as preview. Not measurable before launch; the choice is one default and is reversible.
- **Two sessions editing neighbouring copy.** Mitigated by the surface split in Settled Decisions and by this plan merging first where they meet.
- **A locked-test amendment is refused.** Each amendment states the protection it keeps; three refusals over one requirement go to David (`planning-contract.md`, section 9).
- **Members who relied on a bare picture being public by default.** Under Q6: 1 they publish it from its page; existing public ones are untouched until used.

## Questions for David

- **Q6: When someone has drawn an AI Image but not yet saved an Overhype, who can see the picture?** Options and recommendation as in the Summary. Supporting detail: today the form's choice is applied at settlement, and a public delivery can at once appear in search, on the creator page and in the fact submitter's activity; a later "private" on the Overhype cannot undo that. Under option 2, PI-11 is dropped, and PI-3 becomes "asked once, before the picture is chosen, and carried into the caption step as its adjustable default", on the photo path as on the drawing path.

## Definition of Done

- Every item in `.agents/acceptance/one-builder.json` is `required` and passing; none is `pending`.
- The intended behaviour can be exercised on the dev site from a fact, by both sources, to the share window.
- The migration has run on the dev database and its log line is in the PR's post-merge verification.
- `decisions.md` carries Q2, Q3, Q5, Q6 and the vocabulary reversal.
