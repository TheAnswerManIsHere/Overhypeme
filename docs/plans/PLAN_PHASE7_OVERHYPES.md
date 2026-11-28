# Plan — Phase 7 amendment: Overhypes (Issue #1345)

## Summary for David

**Problem.** The AI-picture screen you tested (PR #1340) sits inside the meme builder and asks too much. You want an AI picture, now called an **Overhype**, to be its own thing. You make it from the fact page, it gets its own page you can share, and you can turn it into a meme afterwards.

**What you get.**
- **Fact page.** A big **"Overhype me"** button with **"Make a meme"** beside it. "Overhype me" appears only on facts that have something to draw.
- **The Overhype page,** titled **"Overhype Me"**, with no Back link:
  - Every photo is checked once, when it's uploaded (your profile photo included), and the answer is kept. A saved photo shows its answer at once. A brand-new photo may still be checking, and a check that fails can be retried.
  - A pet photo says "Pet detected! So cute - Now tell us their name so we can Overhype them."
  - "Fact Visual Interpretations" shows only the male example, and is hidden when the fact has just one.
  - **"Name in the image"**, with pronouns, appears only when the picture has a speech or thought bubble that uses the name or pronouns. That name is what gets drawn.
  - "your pet" is capitalised at the start of a sentence.
- **After "Make it"** you land on the Overhype's own page:
  - the picture beside share buttons, at a short link like a meme's;
  - a public/private switch that works exactly like a meme's: making it private needs Legendary; a private one shows others a "This Overhype is private" page; you or an admin can still open it;
  - a **"Turn this into a meme"** button that opens the meme builder with the picture, its shape and its name.
- **The meme builder's picker** gets two tabs, **Photos** and **Overhypes**. The Overhypes tab shows the ones you made for this fact.
- **Wording.** "AI picture" disappears from member screens, the help pages and the Privacy page. The Privacy page's change is marked editorial, so nobody is asked to acknowledge it again (Q24: 2).
- **Moderation.** Only the male example is required; female and pet are optional, and new examples draw the male version.
- **Deleting.** A deleted Overhype disappears from its page at once. Like a deleted meme, a copy a social app already cached can linger up to a day (your Phase 5 answer 5(b)).

**What it leaves out.** Video. Using an Overhype on a different fact's meme. Other members reusing your Overhype.

**Questions for David.** None open. Your answers so far:
- **Q23: 1** — pictures made before this stay private until their owner makes them public.
- **Q24: 2, without re-acknowledgement** — the Privacy page says "Overhypes" now. We're not live, so nobody re-acknowledges.

**How you'll check it.** Make a pet Overhype from a fact, share its link, make it private, then turn it into a meme. Moderate a gag with only a male example and publish it. T1–T3 of PR #1340 run again on this build.

**Costs and risks that are yours.**
- A one-time photo check of every existing photo costs about $0.002 each. I measure the count first, and it stops for you if the run would reach $10.
- Share previews on social apps (the card a link shows) start working only after the next production publish. That publish is yours.

## Problem
In PR #1340 — Phase 7 amendment (screens): the AI picture flow, the builder button and hand-off, making an AI picture is a sub-flow of the meme builder. The result is a picture that lives only inside a meme and has no page of its own. At UAT T1 (2026-11-28) David asked for a redesign: the picture is the product, called an Overhype. It is made from the fact page, lands on its own shareable page, and becomes a meme only if the member chooses. He also asked for nine changes to the screen itself (Issue #1345, body).

## Direction
Launch Phase 7, the image offering (`docs/plans/PLAN_PHASE7_IMAGE_OFFERING.md`), under `docs/ai-context/product-strategy.md`. After this amendment, an AI picture of the member or their pet is a first-class, shareable Overhype with its own entry point, rather than a background inside the meme builder.

## Product Intent
David's notes, as given (Issue #1345):

1. From the fact page, a button "Overhype me" opens the Overhype builder, and a button "Make a meme" opens the meme builder.
2. In the meme builder, the image picker has two tabs, "Photos" and "Overhypes": one of your photos, or an Overhype you've already made.
3. No more "AI picture" wording anywhere: they are Overhypes.
4. The Overhype builder:
   1. No "Back to your meme" link.
   2. The page title is "Overhype Me".
   3. A pet photo says: "Pet detected! So cute - Now tell us their name so we can Overhype them."
   4. No live photo check on photos already uploaded: the check runs when a photo is uploaded, and its answer is stored. A photo uploaded on this screen is checked then.
   5. Where {NAME} becomes "your pet", it is capitalised at the start of a sentence.
   6. "Fact visualization options" becomes "Fact Visual Interpretations", and the section is hidden when there is only one.
   7. Only the male example of a gag is shown. On the moderation page the female and pet examples become optional, and from now on every example defaults to the male version.
   8. The name field shows only when the picture has a word or thought bubble with a token in it ({NAME}, {SUBJ} and so on), labelled "Name in the image", with the pronoun picker beside it.
   9. "Make it" leads to a finished Overhype page: the image beside the share options, like a finished meme, with a slug to share, and a "Turn this into a meme" button that opens the meme builder with this Overhype as the source.

David's answers: **Q21: 2** — an Overhype is public, with a public/private switch like a meme's. **Q22: 1** — "Overhype me" is the fact page's big button, with "Make a meme" beside it. **Q20: 1** — PR #1340's UAT is paused, and its T1–T3 re-run on this build.

## Must Not Change
- One credit per Overhype, returned on failure. The free first one stays.
- Memes from the member's own photos. An upload's new photo check never blocks, slows or refuses a photo meme.
- The meme share page (`/m/:slug`) and its share copy.
- How gags are moderated, apart from which examples are required.
- An Overhype is offered as a background only to its owner, and only on its own fact (`PLAN_PHASE7_IMAGE_OFFERING.md`, §2 and Must Not Change). Making it public grants nobody else reuse.

## Settled Decisions
- **Scope readings, stated to David and not corrected (#1345, first comment):**
  - The meme builder no longer opens the Overhype page; an empty Overhypes tab links to it.
  - "Overhype me" shows only on a fact with at least one gag that can be drawn.
  - Existing photos are checked once, by a one-time run, and the answer is stored.
  - "Overhype" replaces member-facing "AI picture" wording.
  - Signed-out and unverified visitors see today's sign-up and verify panels.
  - Stored female and pet examples are kept.
  - "Turn this into a meme" carries the picture, its shape and its name.
- **Parent decisions:** Q12: 1, its own flow; Q14: 1 and Q15: 1 on descriptions; Q18: 1.
- **Q21: 2 is read as "exactly like a meme".** It is public by default. Only a member entitled to private memes can make one private (`meme_private_visibility`, Legendary), and the owner can switch it later. A consequence of Q21, named in the Summary.
- **Affected-surface oracle for item 3.** Command: `git grep -n -i "AI picture" -- artifacts/overhype-me/src ':!*__tests__*' ':!*.test.*' ':!artifacts/overhype-me/src/generated'`, run 2026-11-28 on `b4a848f`. It found 7 member-facing strings, in `AiPictureFlow.tsx` (4), `MemberPicturesSection.tsx`, `Library.tsx` and `AiPictureSelector.tsx`, and 2 admin strings in `FactSheet.tsx`. Member-facing ones all change. The admin labels change too, for one word across the product. The legal and help **source documents** (`docs/legal/`, the help sources) sit outside that search. They are swept with the same pattern before regeneration: help text and the Privacy page change now (Q24: 2). Changing the Privacy text needs a new version (`generate-legal-content.ts`). David asked that nobody re-acknowledge, since the product is not live. So the legal version list gains an **editorial** mark: the version an account must hold an acceptance of is the latest non-editorial one, and this rename is the first editorial version. No acceptance row is invented, the page shows its true current version, and a later substantive version asks again as Phase 14 requires (`legalAcceptance.ts`).
- **Astra's scope exchange (round 0)** agreed the boundary. Its five scope points are this plan's C1–C5.
- **Now / next / never.**
  - **Now:** items 1–4.9.
  - **Next:** none.
  - **Never, here:** video; Overhypes across facts; other members reusing one.
- **Ceremony:** production phase, product tier, with migration review. Two increments: Phase 1, server; Phase 2, screens.

## Source-of-Truth Analysis
- **A photo's subject (person, pet, unusable)** is the analysis stored on the upload's metadata row (`upload_image_metadata.source_image_analysis`, versioned). Nothing else holds it. The member-picture command and the Overhype page read it, and neither computes it.
- **An Overhype** is the delivered `user_ai_images` row (`image_type = 'member_picture'`). Its permalink and visibility are added there. The generation attempt (`image_prompt_attempts`) stays the record of how it was made: the frozen render inputs, the credit and the outcome. No second record and no second copy of the image are created.
- **The name and pronouns in an Overhype** are the identity frozen into its render request. The caption name handed to the meme builder comes from that record, never from the member's current profile.

## Proposed Design

### Phase 1 — server

**1. The photo check moves to upload, and its answer is read, never recomputed (C2).**
- **Which photos:** every raw member photo the picker offers. That covers meme uploads, avatar uploads and imported profile pictures (the avatar variant, Google's copy included). The check is started after each successful ingestion. Neither the upload nor sign-in waits for it.
- The subject check runs in the background on the existing job queue. Upload, retry and backfill work for the same photo coalesce into one check, and the upload's response is never held for it, so photo memes are unaffected.
- **A `pending` that can't finish resolves.** A check whose job died (a restart, a lost write) is reported as `failed` once it is older than the queue's own timeout, which offers Check again. It is never retried automatically. A verdict counts as stored only when its write commits: the analyser's best-effort cache write is not the record.
- The check records a state on the upload, alongside the existing stored analysis:
  - `pending` — queued or running;
  - `checked` — a verdict exists: person, pet or unusable, with the unusable reason;
  - `failed` — the check could not run.
- **Reading the verdict and preparing the photo for drawing are separate operations.**
  - Choosing a saved photo, opening the Overhype page and submitting an Overhype only read the stored verdict. None of them starts a vision call.
  - Preparing the reference for the image engine happens only inside the paid command, as today.
- **A `failed` or never-checked photo** shows "We couldn't check this photo" with **Check again**. That runs the check once, on the member's press. Nothing retries automatically, and selection never runs a check.
- **A photo the check calls unusable** cannot make an Overhype. The reason is shown in words. It stays fully usable for a photo meme.
- **The budget gate** that protects the vision call applies at upload too. A refusal records `failed`, and the photo itself uploads normally.
- **Backfill.** A one-time, resumable run over the same population (live photos the picker offers, skipping deleted and quarantined ones) with no current-version verdict:
  - It checks each one once and skips any that already have a verdict.
  - It reports its counts: checked, pet, person, unusable, failed, skipped.
  - It runs on the Repl. First the count is measured; at about $0.002 a photo, a worst case of $10 or more stops for David (paid-run rule).

**2. An Overhype has a permalink and a visibility (C1, C3).**
- **New fields on `user_ai_images`:**
  - `permalink_slug` — the same alphabet and length as a meme's, unique wherever set;
  - `is_public` — not null, default `false`.
- **Slugs:**
  - Every member picture gets a slug on delivery.
  - Existing member pictures get one by backfill.
- **Visibility — what Phase 1 changes, and what waits for Phase 2 (C3):**
  - Phase 1 adds the columns, slugs and read paths only. The picture command is unchanged: every picture it delivers, including the old screen's, is private (`is_public` defaults false). Ordinary members keep making pictures, the free first one included, exactly as now.
  - Phase 2 ships the command's new `isPublic` input with the screen that sets it:
    - the requested visibility is frozen on the attempt and applied at delivery;
    - an explicitly supplied choice is part of the request's identity, so a retry of the same request spends no second credit;
    - a private request from a member without `meme_private_visibility` is refused, as for memes;
    - an omitted choice stays private for any client still sending none.
  - Existing pictures stay private (Q23: 1).
- **Public read path:**
  - an Overhype by slug: the image, its fact, the owner's display name and visibility;
  - its image, served publicly with edge caching when public, and owner-only when private;
  - its share copy, using the share-copy templates pattern with Overhype wording;
  - its social-preview shell.
- **Who can see what — the meme rules exactly (Q21: 2; `memeVisibility.ts`; decisions.md 2026-11-21):**
  - A public Overhype is open to everyone.
  - A live private one is open to its owner and to admins. Anyone else gets a "This Overhype is private" page, with sign-in when they are signed out, while its image and every other read stay concealed.
  - A deleted or taken-down one, or one whose fact is inactive, is not found.
- **Owner controls:** visibility can be switched (entitled members only for private) and the Overhype deleted. Deleting it follows today's soft-delete of a member picture.
- **Admins:** can take one down through the content takedown path, which gains the `overhype` kind with the same audit record and purge.
- **Social previews:** the social-preview worker recognises the Overhype permalink, as it does `/m/:slug`. It takes effect at the next production publish and worker deploy. Both are David's, and that sequence is named in the Risks.

**3. Male is the only required example (C4).**
- The example kinds stay `male | female | pet`. The required set becomes `male`.
- That change applies everywhere it is enforced:
  - the go-live check;
  - the database's example-set trigger, replaced by a migration;
  - the attention list;
  - the fact sheet's missing-kinds line.
- Content-matching ("outdated" examples), moderator approval, reviewed descriptions and the publish transaction are unchanged.
- A drawing request draws the male example only, unless the moderator asks for female or pet.
- The governing strategy and launch-readiness wording that require three examples are updated in the same PR, so nothing restores the old rule.

**4. The name in the image is what is drawn (C5).**
- **Per gag, a published fact's picture options carry `namedInImage`:** true when any of the gag's bubble texts contains a personalisation token (any token the template grammar accepts). It is computed from the published content on the server.
- **The identity that is drawn is the one already frozen in `renderControls.promptIdentity`**, which the worker consumes. Nothing else is used for it.
  - **For a person:** the member's account name and pronouns, as today. The new `imageName` input (Phase 2), when present, replaces them in that snapshot. It is accepted only for a gag whose `namedInImage` is true, and goes through the same prompt-name reduction and validation as a pet's name. Its default on screen is the account identity as stored, custom pronoun sets included, under the shared identity rules: never the old caption's simple-pair conversion.
  - **For a pet:** the pet's name and pronouns, which are always asked, are the name in the image. No second name field is shown.
- **The meme hand-off reads `promptIdentity`** for both old and new pictures. A historical `member_caption` is never treated as evidence of what was drawn. Its old picture's caption can differ from its frozen identity, and that is expected.
- **Old clients:** while one may still send the legacy `caption` input, it keeps its old meaning, recorded but not drawn. It is distinct from `imageName` and never reinterpreted. Phase 2's screen stops sending it.

### Phase 2 — screens

**5. The fact page.**
- **"Overhype me"** is the primary button. It opens `/facts/:id/overhype`.
- **"Make a meme"** sits beside it and opens the meme builder as today.
- "Overhype me" shows only when the fact can be Overhyped. That flag is part of the fact's **public** detail response, derived from the same offered-gag rule as the picture options, so a signed-out or unverified visitor still sees the button and reaches their sign-up or verify panel (C6). Credits and other account data stay on the authenticated options route. While the detail loads, the button is hidden rather than shown and then pulled away.

**6. The Overhype page** (`/facts/:id/overhype`, replacing the `/picture` page; the old address redirects).
- **Title and Back:** titled "Overhype Me", with no Back-to-meme link. Leaving returns to the fact page.
- **Photo:**
  - Choosing a photo shows its stored verdict at once.
  - A photo still `pending` shows "Checking your photo…" and updates when the check lands, per the async-status rule.
  - Uploading a photo here starts its check at upload.
- **Pet photo:** "Pet detected! So cute - Now tell us their name so we can Overhype them.", then the pet's name and pronouns. No question asks whether the picture is of the member or their pet.
- **"Fact Visual Interpretations":**
  - It shows each gag's male example and its description.
  - It is hidden when the fact has one gag, which is then the one drawn.
  - The large-view dialog stays for several gags. "Select this visualization option" becomes "Select this visual interpretation".
- **"Name in the image"** and its pronoun picker:
  - They show only for a person whose selected gag is `namedInImage`, and default to the member's account name and pronouns.
  - Switching to a gag without a token hides them and stops sending them.
  - Switching back restores what was typed.
- **"your pet":** where the description's {NAME} falls back to "your pet", it reads "Your pet" at the start of a sentence. That is a property of the shared fact renderer, which capitalises a fallback phrase in sentence-initial position, so it holds wherever a fallback name is rendered.
- **Shape and style:** the shape picker and "Stylize it" stay. The shape's line now says the shape the Overhype is drawn in. The meme-crop line goes, since there is no meme.
- **Visibility:** the same public/private control as the meme builder, with the same entitlement, defaulting to public.
- **"Make it":** keeps the idempotent request, the in-flight polling and the credit wording from PR #1340. When the picture finishes, it navigates to the Overhype's page. A failure stays on this page with its reason and the credit's return.

**7. The Overhype's page** (`/o/:slug`).
- **Layout:** the image beside share options, built from the meme page's layout and share components without changing the meme page.
- **The owner sees:**
  - the visibility switch;
  - Delete;
  - **"Turn this into a meme"**, which opens the meme builder for the Overhype's fact with the Overhype as background, in its shape, with its recorded name and pronouns as the caption name. That goes through the existing hand-off, applied to a fresh builder.
- **A visitor sees** the image and the share options, and nothing of the owner's.

**8. The meme builder's picker.**
- Two tabs, **Photos** (today's upload panel) and **Overhypes** (the member's finished Overhypes of this fact).
- An empty Overhypes tab says so and links to this fact's Overhype page.
- The builder's own "Make an AI picture" button, the return snapshot and the Back path from PR #1340 are removed. The hand-off is kept for "Turn this into a meme".

**9. Wording.** Every string the item-3 oracle found becomes Overhype wording, for example "Your Overhypes" in My content. Each Overhype there links to its page. The glossary gains **Overhype**, and the generated help and legal text is regenerated.

### Sequencing
- **Phase 1 merges first and changes nothing a member sees:**
  - the command's behaviour is unchanged, and every picture it delivers stays private;
  - the slug, visibility and read paths are additions, inert until a public Overhype exists;
  - so are `namedInImage`, the fact's can-be-Overhyped flag and the stored verdict;
  - the old screen's live photo check keeps working, reading the stored verdict when one exists;
  - male-only examples are a moderation change, with no member-visible effect.
- **Phase 2 ships the command's new inputs (`isPublic`, `imageName`) with the screens that send them.**
- **Phase 2 then replaces the screens.**
- **The two backfills run at Phase 1's close-out,** through its Post-merge verification: the photo check after its measured count, and the slugs, which are free.

## Data Model and Migration Impact
- **`upload_image_metadata`** gains a subject-check state (`pending | checked | failed`, null = never checked).
  - The verdict itself stays in `source_image_analysis` and its version.
  - **Row states:**
    - an old row with no analysis → null → backfilled;
    - an old row with a current-version analysis → `checked`, set without a vision call;
    - an old row with a stale version → backfilled;
    - a failed check → `failed`, retried only by a member's press or a re-run of the backfill;
    - a deleted or quarantined upload → skipped.
  - The backfill is idempotent (it selects only rows lacking a current verdict) and resumable, and it reports counts.
- **`user_ai_images`** gains `permalink_slug` (nullable, unique where not null) and `is_public` (not null, default false).
  - Migration: add the columns, then backfill slugs for `member_picture` rows with collision retry, idempotently.
  - Reference and other image types keep a null slug.
  - Rollback drops the two columns. No data outside them changes.
- **The example-set trigger** is replaced by one requiring the male example for approved content. Grandfathered gags are unchanged. Rollback restores the three-kind trigger, which would refuse to publish a male-only gag approved in the meantime; that is named in the Risks.
- **`image_prompt_attempts`** gains no identity column: the drawn identity is already `render_controls.promptIdentity`. Phase 2 adds the requested visibility, frozen on the attempt. Both new inputs enter the request fingerprint only when present, so a repeat of an old request keeps its fingerprint. `member_caption` keeps its old meaning and is never backfilled or reinterpreted.

## Admin/User UX Impact
- **Async states:**
  - a photo's check: checking, checked, couldn't check (Check again), unusable (reason);
  - the Overhype's drawing, as PR #1340;
  - the backfills report counts to the operator.
- **Empty states:** no photos (upload prompt); no Overhypes for this fact (link to the Overhype page); a fact with nothing to draw has no "Overhype me" button.
- **Moderation:** the gag panel's state line and buttons say male is required, and female and pet are optional.

## Security, Permissions, and Validation
- **A public Overhype is readable by anyone.** A private one is readable by its owner and admins, under the meme visibility rule. A deleted or taken-down one is readable by no one; its slug keeps not resolving and the purge removes the file. An edge-cached copy may linger up to a day, as for memes (Phase 5, answer 5(b)).
- **Its image route** serves a public Overhype publicly. It never widens the owner-only route that serves private pictures and reference photos.
- **A private Overhype's page** shows others "This Overhype is private", as a private meme's does; its image and data reads return nothing to them.
- **Server-side checks:** switching visibility is owner-only and entitlement-checked. A name in the image is validated server-side (simple pronoun pair, name length and reduction), and is accepted only where `namedInImage` is true for the requested gag.
- **The upload-time check** runs under the member's own budget gate, and its failure never fails the upload.
- **Takedown** of an Overhype is admin-only and audited like a meme's.

## Testing Plan
- **API:**
  - a picture request never triggers a vision call;
  - every upload path the picker offers (meme upload, avatar upload, Google profile copy) starts a check, and none waits for it;
  - a check whose job died resolves to `failed`, with no automatic paid retry;
  - an ordinary member's picture request during Phase 1 behaves as today and delivers privately;
  - in Phase 2: a chosen visibility is frozen and applied, and an unchanged retry spends no second credit;
  - the hand-off carries the frozen identity: an old picture whose caption differs, a new name in the image, and an unchanged custom-pronoun default;
  - the public fact detail's can-be-Overhyped flag, for anonymous and signed-in readers;
  - a selected or used photo reads the stored verdict, across pending, checked, failed and unusable;
  - an unusable photo still makes a photo meme;
  - omitted `isPublic` is private;
  - a private request without entitlement is refused;
  - public and private reads by owner, admin, stranger and anonymous user, for live, deleted and taken-down Overhypes (the private page for a stranger, concealed image);
  - `namedInImage` is true exactly when a bubble holds any grammar token;
  - a name in the image is refused for a gag without one;
  - the drawn identity is recorded and handed off;
  - a male-only gag publishes, and the trigger refuses an approved gag with no male example.
- **The backfill runs twice:** the second run is a no-op, with counts asserted. A run with slug collisions retries.
- **Legal versions:** an account accepted at the last non-editorial Privacy version passes after the editorial rename; a later non-editorial version still asks again; no acceptance row is written by the change.
- **Renderer:** a fallback name at sentence start is capitalised, mid-sentence it is not, and a real name is untouched.
- **Browser (E2E screens shard), against typed stubs:**
  - fact page → Overhype page → finished page → Turn this into a meme → builder, with picture, shape and name;
  - pet text, and no person-or-pet question;
  - one gag hides the interpretations;
  - the name field appears and disappears with the gag;
  - the picker's tabs and the empty Overhypes link;
  - a visitor's view of a public Overhype, and the private page for a private one;
  - anonymous and unverified visitors reach their panels from "Overhype me".
- **UAT (David, judgement only):** the Overhype page reads clearly (T1 re-run); the interpretations and their large view (T2 re-run); a real pet Overhype, its page, sharing and turning it into a meme (T3 re-run, one credit); the moderation panel with optional examples reads clearly.
- Runners: `pnpm --filter @workspace/api-server test`, `pnpm --filter @workspace/overhype-me test`, `pnpm --filter @workspace/og-router test`, and the e2e screens shard (`docs/tests/TESTING.md`).

## Implementation Steps
1. **Phase 1 PR, server:**
   - the stored photo check on every picker photo's ingestion, its read path, its recovery, and the backfill;
   - the Overhype permalink and visibility columns with their read routes, private page data, share copy, preview shell, worker route and takedown kind;
   - male-only examples, with the trigger migration, go-live check and moderation panel copy;
   - `namedInImage` and the fact's public can-be-Overhyped flag;
   - the strategy and launch-readiness wording.
2. **Phase 1 close-out:** sync, run the slug backfill, measure the photo backfill's count and cost, then run it (stopping for David at $10).
3. **Phase 2 PR, screens and the command's new inputs:** `isPublic` and `imageName` on the command; the legal versions' editorial mark and the Privacy page rename (accounts-auth: specialist review); the fact page buttons, the Overhype page, the Overhype's own page, the picker's tabs, the wording and glossary, removal of PR #1340's return path, and the renderer fix.
4. **Phase 2 close-out:** UAT, with T1–T3 of PR #1340 re-run here, which closes #1331's run.

## Risks and Mitigations
- **Social previews lag the dev build.** The worker deploys with production publishing, which is David's. Until then a shared Overhype link shows a generic card. Machine tests cover the worker's routing.
- **Rolling back the trigger after a male-only publish** would leave a published gag the old rule refuses. A rollback re-adds the trigger only for gags approved after it lands, and the migration review checks this.
- **Backfill cost.** It is measured before it runs, with the paid-run stop at $10.
- **Old screen between the phases.** Its command is untouched in Phase 1, so it keeps working, and every picture it delivers is private by the column default.

## Questions for David
None open.
- **Q23: 1** (David, 2026-11-28) — pictures made before this ship stay private until their owner publishes them.
- **Q24: 2, "but no re-acknowledgment. We're not live."** (David, 2026-11-28) — rename the Privacy page now, as an editorial version that requires no new acceptance.

## Definition of Done
- Both PRs are merged, with their machine lanes green and the backfills reported.
- The fact → Overhype → share → meme journey works in the dev app.
- A male-only gag publishes.
- The UAT, including the re-run of PR #1340's T1–T3, is accepted.
- #1331's run closes.
