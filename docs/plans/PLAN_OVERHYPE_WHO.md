# Plan — "Who are we Overhyping?", a better drawing screen, and the facts list's buttons

Workstream: #1356 (with #1360). Scope agreed by David 2026-11-28; oracle `.agents/reviews/overhype-who/oracle-overhype-who.md`.

## Summary for David

**Problem.** The Overhype Me page assumes the photo is you or your pet. It shows the name picker only when a picture has words in it, and the drawing screen is a single line of text. The facts list still offers only a small "Make a meme" button.

**What you get.**
- **"Who are we Overhyping?"** with **Me** (the default) and **Someone Else**.
  - Me works as today, without the "A photo of you or your pet…" line.
  - Someone Else asks "What name and pronoun should we use?", takes a newly uploaded photo, and asks you to tick a box every time:
    - for a person: "I have their permission, and they're 18 or older";
    - for a pet: "I have permission from their owner".
- **The name and pronouns are saved with the Overhype in full,** so "Mary Jane" stays "Mary Jane", and "Turn this into a meme" starts with them. Older Overhypes keep the name they were drawn with.
- **A friend's photo is used for that Overhype only.**
  - It never appears in your photos and can't be used for anything else, such as a profile picture or a meme of the raw photo.
  - Cleanup runs once the Overhype is ready, or 24 hours after upload. An Overhype already drawing may finish first.
  - Backup copies normally remain about a week, longer if newer backups fail. Every deletion on the site works this way.
- **The Terms, Guidelines and Privacy pages** allow friends' photos with permission. Today they forbid them.
- **A real drawing screen:** the chosen interpretation, an animated progress bar, the stages Queued → Drawing → Ready, a timer that survives leaving the page, and a "taking longer than usual" message.
- **"Overhype me" and "Make a meme" on every fact card** everywhere, as on the fact page.

**What it leaves out.** The pet re-test, which waits for #1357. Limiting friends' photos to the United States, which waits for launch (Q35).

**Questions for David** (answered at approval, 2026-11-28: "q32 no. We're pre-launch. This is all fake data. Stop asking until we get to seed. q33 yes. q34 now. q35 yes. approved").
- **Q32 — Re-accept the updated Terms?** If yes, every account must accept the new Terms before it can act again, signed-in members included. Recommendation: **yes**. It's a real rule change, and only test accounts are affected today.
- **Q33 — Can Someone Else be a friend's pet**, with the owner's-permission box? Recommendation: **yes**.
- **Q34 — Show a visible "Made with AI" label on Overhypes now,** or wait for launch? Recommendation: **now**. It's one of the friend's-photo promises you kept, and it's cheap.
- **Q35 — Can friends' photos work outside the United States until launch?** The US-only limit you kept would then be built with launch's geography work, before the feature is switched on. Recommendation: **yes**. Nothing is live, and it keeps geography out of this piece of work.

**How you'll check it.**
- Overhype a friend from a new photo, with their full name.
- Watch the drawing screen, including leaving the page and coming back.
- Turn the Overhype into a meme with the name carried over.
- See the two buttons on the fact cards.

**Costs and risks that are yours.**
- One credit for your UAT Overhype.
- A friend's photo is deleted on purpose and can't be recovered from the live site. That's the promise.

## Problem

The Overhype Me page assumes its photo is the member or the member's pet. It offers the name and pronoun picker only when a gag's bubble names the subject, and the drawing wait is one line of text. The facts list's cards carry a small "Make a meme" pill rather than the fact page's two actions.

## Direction

David's notes in the UAT run of PR #1349 — Overhypes, Phase 2 (screens) (run record on #1348), quoted in the oracle file:
- "Who are we Overhyping?" Me / Someone Else;
- the picker follows the member's intention, so the meme already has the name and pronouns;
- "a much better progress indicator while the image is rendering";
- the facts list's buttons "the same as on the fact detail page".

Q28 and Q30 are recorded on #1356, and Q26 on #1350.

## Product Intent

1. On the Overhype Me page, "Your photo" becomes **"Who are we Overhyping?"** with **Me** (the default) and **Someone Else**.
2. **Me** works as today, minus the line "A photo of you or your pet. The Overhype stars whoever is in it." That covers the member's photo or the member's pet, the pet line and the pet's name.
3. **Someone Else** shows **"What name and pronoun should we use?"** with the name and pronoun picker, and takes a photo of that person. A checkbox, ticked for every new Overhype, states that the member has the person's permission and that the person is 18 or older.
4. The picker shows because the member chose Someone Else, never because of a token in a gag. The `namedInImage` rule ("Name in the image") is deleted end to end.
5. The chosen name and pronouns are stored with the Overhype **in full** and seed "Turn this into a meme".
6. A much better progress indicator while the Overhype draws.
7. Every published fact card carries "Overhype me" as the main action and "Make a meme" as the second, in place of the pill, with Q26's not-ready behaviour. The fact page's own card is the exception: the page already carries both actions.

## Must Not Change

- Who can see an Overhype (the meme visibility rule).
- Credits and an Overhype's price: one credit, and a lost-response retry spends once.
- Photo uploads, and memes made from the member's own photos.
- Me: today's person and pet handling, the pet line ("Pet detected! So cute - Now tell us their name so we can Overhype them."), and the member's own photo library.
- The fact page's buttons and Q26's not-ready page, as PR #1353 shipped them.
- What older Overhypes say they show.

## Settled Decisions

- **A friend's photo** (`product-strategy.md`, *A friend's photo*, as amended by David on 2026-11-28, Q28 and Q30). Removed: private to the friend first, fixed gags only, styled looks by default, and adults-only as a rule. Kept:
  - permission confirmed each time, now also attesting 18 or older, and warranted in the Terms;
  - no face recognition or stored face templates, and source photos deleted soon after;
  - a visible AI label and a fast takedown route;
  - United States only at first;
  - never in Overhype.me's own marketing.
  
  This plan amends `product-strategy.md` and adds the `decisions.md` entry.
- ~~**Switched off at launch until counsel answers.**~~ *Superseded 2026-12-03: on at launch, US only, no counsel review, every protection that can reasonably be built (`decisions.md`, 2026-12-03, *No law firm before launch; counsel waits for real revenue; a friend's photo is on at launch*).* Pre-launch it is built and working on the development app, with no rollout flag. ~~"Friend's photo off until counsel" goes onto the launch checklist (`launch-definition.md`), with "US-only before it is on" if Q35 is yes.~~ The checklist now carries "on at launch, US only" (Q35: 1). The fast takedown route already exists: Phase 1's takedown, PR #1347. The AI label is Q34.
- **Backups.** The 2026-10-29 decision stands: deleted media stays in backups for about seven days, longer only where the latest complete restore point must be kept, as `privacyRetention.ts` publishes. A friend's photo gets no exception from it. The promise is removal from live storage and from the image engine's storage, and the Privacy page says so.
- **Q26: 1.** "Overhype me" shows on every fact. A fact with nothing drawable opens the not-ready page, which offers "Make a meme". PR #1353 shipped this on the fact page, and this plan reuses that destination.
- **Affected-surface inventory.** Three mechanical searches set the scope:
  - `git grep -n "namedInImage\|gagNamesSubjectInImage\|image_name_unavailable"` finds the token rule to delete.
  - `git grep -n "<FactCard"` finds the card consumers. On `origin/main` at `99a84e7` they are: Home (hero and feed), Top Facts, Search, FactDetail (its own `size="detail"` card and related facts), Library (liked facts) and SubmissionsPanel (published facts). Astra confirmed the list in round 1. The rule lives in `FactActionCluster`, one place.
  - `git grep -n "userOwnsUpload\|makeProfilePhoto"` finds every route that accepts a member's upload. That is the boundary a friend's photo must not cross.
- **Now:** intent items 1–7, plus the strategy, decisions record, retention table and legal pages. **Next:** the pet re-test after #1357. **Never:** friend-approves-first; limits on gags, styles or age beyond the checkbox.
- **Process:** production phase, full ceremony. The friend's-photo path is a sensitive area (legal-safety), so the specialist review is added.

## Proposed Design

### The subject choice, through the whole request (C1)

- **The command.** The command's `subject` gains a third kind, `someone`, carrying the name, pronouns and a `consent` attestation, beside `me` and `pet`.
  - A `someone` request is refused (422, `consent_required`) unless the attestation is present, and it must name a **friend's photo** (below).
  - `me` and `pet` stop accepting a separate image name.
  - The `imageName` input, `image_name_unavailable`, `gagNamesSubjectInImage` and the `namedInImage` options flag are removed.
  - Upload ownership is unchanged: Someone Else describes who is pictured, never access to another account's uploads.
- **The fingerprint.** The subject kind, name, pronouns and attestation are part of the request fingerprint.
  - A retry of the same request returns the same Overhype and spends once. That holds after its friend's photo has been deleted, because the existing request lookup comes before any photo read.
  - A changed body under a used request id keeps today's `request_reused` refusal.
  - The page drops the attestation whenever the subject or the photo changes, so a tick never carries over to another person.
- **A friend's pet (Q33).** On recommendation, a Someone Else photo that the existing check reads as a pet is drawn as a pet under the given name. Its attestation reads "I have permission from their owner to use this photo". A person keeps "I have their permission, and they're 18 or older". The page shows the wording that matches the check's verdict, and the server records which one was given. The person/pet mismatch refusal still applies to Me and to pet.
- **The attestation is recorded** on the attempt: which wording, who confirmed, and when. It is the durable record of the warranty the Terms rely on.

### Who was drawn, stored apart from captions (C2)

- New attempts store a **subject snapshot**, written by the server when the command is accepted, in a new column, `member_subject`: the full name and pronouns of who was drawn, and the subject kind (me, pet or someone). It holds:
  - the given name for Someone Else;
  - the member's display name for Me;
  - the pet's name for a pet.
  
  The prompt identity is derived from that same snapshot by today's first-word reduction, so drawing is unchanged.
- **Reads.** The Overhype read (`drawnAs`) and everything built on it — reopening, the fact text on the Overhype page, share copy, the preview card, and "Turn this into a meme" — use the subject snapshot where present. An older Overhype keeps its frozen prompt identity, today's behaviour.
- **The existing caption** (`memberCaption`) is untouched. It stays the meme caption a member may have set independently, and it is never read as who was drawn, nor backfilled into the snapshot.

### A friend's photo: used once, then gone (C3, C5)

- **Uploading.** Someone Else offers only **Upload a photo of them**: it never shows the member's library, and a library photo cannot be named as a friend's.
  - The upload row is created with a **friend-photo purpose** and a cleanup deadline 24 hours ahead. It gets the existing upload-time check.
  - It never appears under My photos, the meme builder's Photos tab or any library list.
- **Used only where it was meant (C5).** A friend-purpose upload is accepted only by the Someone Else check and the Someone Else command. The shared upload-eligibility check refuses it everywhere else:
  - Me and pet commands;
  - raw-photo meme save and preview;
  - profile-photo assignment, whose separate setter gains the same refusal.
  
  The finished Overhype is ordinary media and is used normally.
- **One tracked engine copy.** A friend's photo produces at most one reference copy for the image engine.
  - The copy is recorded on the upload row and reused by the check and every draw.
  - It is created with a vendor lifetime of three days, not the member-photo default of one year. Three days outlasts the longest permitted hold, 24 hours plus the two-hour picture deadline.
  - It is deleted from the vendor explicitly at cleanup, using fal's per-file deletion; deleting a request's payload does not remove its input files.
- **Closing, then cleanup.** A friend's photo is **closed to new uses**:
  - **the moment its Overhype is delivered**;
  - **or 24 hours after upload**, if no Overhype was ever delivered from it. That covers an abandoned page, a refused request and a failed draw.

  After closure, a new check or a new request naming the photo is refused; a replay of an existing request id still returns its original Overhype. Admission and cleanup coordinate through the upload row's lifecycle: a request is admitted only while the photo is open, and that admission is recorded on the row. So cleanup can never delete an admitted attempt's input, and preparation can never make a new engine copy after closure. An admitted attempt keeps its input until it settles, bounded by the existing two-hour picture deadline.

  A dedicated scheduled job does the cleanup. It does not inherit the content purger's account-deletion delay or restore-window semantics. It cleans a closed photo once no admitted attempt is still queued or drawing.

  Cleanup deletes the live file and the vendor copy, and records each step. A partial failure is retried on the next run, so a step that failed is never marked done. The counts (cleaned, waiting on an attempt, failed) appear on the queue-health page. Running cleanup twice is a no-op.
- **Retention table and legal pages.** `lib/db/src/privacyRetention.ts` gains the friend's-photo row (live storage: cleanup after delivery or 24 hours, once any drawing already underway has finished; backups: normally about a week, longer if newer backups fail), which generates the published retention table. Terms §4 (uploads), the Community Guidelines and the Privacy page are amended:
  - a member may upload a photo of another adult with their permission, or of a pet with its owner's;
  - the member warrants that permission and, for a person, their age;
  - the photo is used for that Overhype only and then deleted.
  
  Each page gets a new version, marked editorial so no account re-accepts (Q32 → 2: pre-launch, fake data).

### The drawing screen (C6, async-ui-status)

The screen shows only what the server reports. The member-picture state gives the attempt's status (queued, drawing, done or failed), its `createdAt`, and its gag, so the page can show that gag's example. It shows:
- the attempt's own interpretation example, and never the form's current selection;
- an animated, indeterminate progress bar;
- the stages **Queued → Drawing → Ready**, each ticked as it passes;
- an elapsed timer counted from the attempt's `createdAt`, so leaving and returning does not reset it;
- past 90 seconds, "Taking longer than usual — it'll keep going. You can leave; it will be in your Library."

A failed status read shows its own "Couldn't check — retrying" line. There is no percentage, no "usually under a minute" and no Finishing stage, because nothing measures them. Resume-on-return, the failure explanations and the credit-returned message are unchanged. Switching between two active attempts shows each one's own state.

### The AI label (Q34)

If David says now: the Overhype page, its share card and the meme builder show **"Made with AI"** beside every Overhype. This is a visible label, not baked into the image.

### The fact cards' buttons (C4)

`FactActionCluster`'s pill becomes the two actions:
- **"Overhype me"**, the primary, leading to the fact's Overhype page, which shows Q26's not-ready page where nothing is drawable;
- **"Make a meme"**, the second.

Every consumer in the inventory gets them, sized to the card. The `size="detail"` card keeps neither, as PR #1353 set it.

## Data Model and Migration Impact

One additive migration, hand-written with `IF NOT EXISTS`:
- uploads gain a nullable purpose, a nullable cleanup deadline, the tracked reference copy's location, and a cleaned-at time;
- attempts gain the nullable `member_subject` snapshot and the nullable attestation (wording, who, when).

Row states:

| Row | Reads as |
|---|---|
| Existing uploads | the member's own, today's behaviour; nothing is backfilled |
| Existing attempts | no snapshot and no attestation; they keep their prompt identity |
| A friend's photo mid-cleanup | not yet cleaned; the next run finishes it |

Nothing destructive touches existing rows.

## Security, Permissions, and Validation

- The attestation, the friend's-photo purpose and the photo's use-only-here rule are enforced on the server. The command refuses a `someone` request without the attestation, or with a photo that isn't a friend's. Every other upload route refuses a friend's photo.
- A friend's photo is the uploader's for that request only. No route lists it or serves it to anyone else.
- Cleanup runs on the server, retries partial failures, and does not depend on the page.
- The command's existing ownership, credit and refusal order is kept, and the new refusals come before any paid call.

## Testing Plan

- **API:**
  - a `someone` request without the attestation is refused, and with it succeeds;
  - a library photo cannot be used as a friend's photo;
  - a friend's photo is refused by Me, pet, meme save, meme preview and the profile-photo setter, while own photos still work on all of them;
  - a retry spends once and still answers after the photo's cleanup; a changed attestation or subject is a new request; a reused id with a changed body is refused;
  - a new Someone Else Overhype stores "Mary Jane" while its prompt identity reads "Mary";
  - an older attempt whose caption differs from who was drawn keeps showing who was drawn, on reopen, in share text and in the builder hand-off;
  - cleanup covers an upload never submitted, a failed draw, a delivered draw, an attempt admitted just before the deadline surviving past it, a fresh use refused after closure, admission racing cleanup, an interrupted cleanup and a second run;
  - the vendor copy is created once with the short lifetime and deleted at cleanup;
  - the token rule is gone: Me on a gag without tokens still draws.
- **Frontend:**
  - Me is the default, with no "A photo of you or your pet" line;
  - Someone Else shows the line, the picker, upload only and the right checkbox wording, and the box clears when the photo or subject changes;
  - the drawing screen shows its three stages, a timer from `createdAt` across a remount, the long-wait line, the status-read failure, and the attempt's own example;
  - the fact card's two actions appear on every consumer, and none on the detail card;
  - the AI label shows, if Q34 is "now".
- **E2E:** a Someone Else Overhype from a new upload with a two-word name, then "Turn this into a meme" with that full name on the caption, and the photo absent from My photos.
- **UAT (David):** how Someone Else reads, whether the drawing screen feels much better, and the buttons on the fact cards.

## Implementation Steps

One PR on branch `overhype-who`:
1. Migration and schema.
2. The command: subject, attestation and fingerprint.
3. The subject snapshot and its reads.
4. The friend's-photo purpose, its refusals and the tracked reference.
5. The cleanup job and its counts.
6. The retention table and legal pages.
7. The Overhype Me page: subject choice, drawing screen and the label if Q34 is "now".
8. `FactActionCluster`.
9. Strategy, decisions and launch checklist.
10. Tests.

## Risks and Mitigations

- **A cleanup step failing silently.** Each step is recorded and retried, and the counts sit on the queue-health page.
- **The legal wording.** It is drafted here and reviewed with the PR. It is not legal advice; counsel's review waits for real revenue, not the launch gate (superseded 2026-12-03, `decisions.md`, 2026-12-03, *No law firm before launch; counsel waits for real revenue; a friend's photo is on at launch*).

## Questions for David

Answered by David at approval, 2026-11-28, verbatim: "q32 no. We're pre-launch. This is all fake data. Stop asking until we get to seed. q33 yes. q34 now. q35 yes. approved". So: **Q32 → 2** (the legal pages change as editorial versions, with no re-acceptance; and no re-acceptance question is asked again before seed); **Q33 → 1**; **Q34 → 1**; **Q35 → 1**.


- **Q32 — Re-accept the updated Terms?** The friend's-photo change to the Terms, Guidelines and Privacy page is substantive, unlike the Privacy rename you waved through without re-acceptance (Q24).
  1. Yes: a new version. Every account must accept it before it can act again, including members already signed in.
  2. No: mark it editorial.
  
  Recommendation: **1**. It's an honest version change, and pre-launch it only reaches test accounts.
- **Q33 — Can Someone Else be a friend's pet?**
  1. Yes: a pet photo under Someone Else is drawn as a pet with the name given, and its box reads "I have permission from their owner to use this photo".
  2. No: Someone Else must be a person.
  
  Recommendation: **1**. It's what a member would expect, and the box covers the owner's permission.
- **Q34 — A visible "Made with AI" label: now or at launch?** It's one of the friend's-photo promises you kept.
  1. Now: on the Overhype page, its share card and the meme builder.
  2. At launch, with US-only, on the launch checklist.
  
  Recommendation: **1**. It's a small piece of work, and it makes the promise true from the first friend's Overhype.
- **Q35 — Can friends' photos work outside the United States until launch?** You kept "United States only at first". This plan builds the feature on the development app, but not a geography limit.
  1. Yes: the US-only limit goes onto the launch checklist, to be built before the feature is switched on.
  2. No: build the US-only limit in this piece of work.
  
  Recommendation: **1**. Nothing is live, so no one outside the US can reach it yet, and it keeps geography work, which launch needs anyway, out of this plan. Astra agrees.

## Definition of Done

- Intent items 1–7 are true on the development app and covered by the tests above.
- The strategy, decisions record, launch checklist, retention table and legal pages are amended.
- CI is green, the Codex review has returned, and both assessments have been posted.
- The PR body carries the UAT section.
- Post-merge verification checks the migration and the cleanup job's counts on the Repl, and checks real vendor deletion with the deployed credential, which fal says needs an `assets:write` permission.
