# Plan — Someone Else from your stored photos, and "Made with AI" drawn into the picture

Workstream: #1367. Amends `PLAN_OVERHYPE_WHO.md` (approved 2026-11-28, built in PR #1363). Scope agreed by David on 2026-11-30 ("Approved. q40 1"); oracle at `.agents/reviews/overhype-who-2/oracle-overhype-who-2.md`.

## Summary for David

**Problem.** Today Someone Else only accepts a new upload, so a photo of your friend that's already in your photos can't be reused. And an Overhype carries no visible mark once it is saved or shared off the site: "Made with AI" appears only beside the picture on our own pages.

**What you get.**
- **Someone Else shows your stored photos, plus "Upload a new photo".**
  - Your profile photo is left out of that list, and nothing is pre-selected for someone else.
  - A stored photo you use stays in your photos. A new upload is still used once and then deleted, as today.
  - Each Overhype still asks for the permission and 18+ tick.
  - The copy of a stored photo sent to the image engine is tracked and deleted once the Overhype is ready or has failed. It expires on its own after 3 days in any case.
- **Every Overhype picture has two marks drawn into it:**
  - "overhype.me" in the corner memes use;
  - a very small sparkle with "Made with AI" in the lower-left corner.

  They appear everywhere the picture is shown, downloaded or shared, including link previews. The labels beside the picture stay.
- **A meme made from an Overhype carries both marks too** (Q40), each once, however you crop it. "Made with AI" always stays in the lower-left, and the caption makes room for it. A meme from your own photo keeps only "overhype.me", laid out as today.
- **Members and visitors only ever receive the marked picture.** The untouched original stays private, used for drawing memes on the server and for admin provenance inspection. So the meme builder's preview of an Overhype meme is drawn by the server, and it can take a moment longer to update than a photo meme.
- **The Terms and Privacy pages** say that your photos may include someone who agreed, and that their stored photo stays until you delete it. This ships as an editorial version: nobody re-accepts.

**One correction to what I told you.** Removing "overhype.me" isn't built yet. The checkbox you approved on 2026-11-25 ("Include Overhype.me watermark", which a free account can't uncheck) belongs to Launch Phase 7's membership increment, and nothing has shipped. Q41 asks whether to build it here.

**What it leaves out.**
- #1365: an engine copy that outlives an account purge or takedown until it expires, both a fresh friend's photo's 3-day copy and the year-long copies of your own photo for Me.
- Re-marking pictures made before this ships. Overhypes and memes already saved keep the file they were made as. They're test data, and they're rebuilt at the seed.

**Questions for David** (answered at approval, 2026-11-30: "q41 1. q42 1. approved").
- **Q41 — Build "Remove the overhype.me watermark" for Legendary now, in this PR?**
  1. **Yes:** the 2026-11-25 checkbox ships now, both on the Overhype page and in the meme builder. It is ticked every time and a free account can't untick it. The server refuses an unticked request from anyone without Legendary. "Made with AI" is never affected.
  2. **No:** every Overhype and meme carries "overhype.me" until Phase 7's membership increment builds the checkbox.

  Recommendation: **1**. You described it as how things work, the design is already decided, and an Overhype's marks are drawn when it is made, so the choice has to be on the Overhype page anyway.
- **Q42 — Is it enough that we keep the engine's untouched original?** Drawing the marks changes the pixels. The engine's C2PA content credential is tied to the exact original pixels, so it no longer verifies on the marked picture people see and download. We keep the untouched original privately, and our own provenance record and invisible watermark trace the marked copy back to it. SynthID is woven into the pixels and is designed to survive edits like a small corner mark, but I can't test that here.
  1. **Yes, keep the original and our trail.** The marked copy carries our provenance but not a verifiable engine credential.
  2. **No, the marked copy must carry a verifiable credential.** That means adding C2PA signing of our own, a larger piece of work. This plan would come back to you revised before anything ships.

  Recommendation: **1**. Memes already redraw the engine's pixels, so they have never carried its credential. The visible mark is what people actually see.

**How you'll check it.**
- Overhype someone using a photo from your photos: it's offered, your profile photo isn't, and the photo is still there afterwards.
- Look at the finished Overhype, save it to your device, and look at both marks. They should be small, readable and in the right corners.
- Turn it into a meme and see each mark exactly once.

**Costs and risks that are yours.** One credit for your test Overhype.

## Problem

Someone Else (PR #1363) draws only from a photo uploaded fresh for it. Its picker hides the member's photo library, so a photo of the friend the member already keeps can't be used. An Overhype picture leaves the site unmarked. "Made with AI" exists only as a label on our pages, and the invisible C2PA and SynthID marks are invisible to the people the label is for.

## Direction

David's words, quoted in the oracle file: the UAT note on #1367 (T1 of PR #1363), Q37, Q39 and Q40.

## Product Intent

1. **Someone Else offers the member's stored photos and a new upload.**
   - The stored list excludes the profile photo.
   - Nothing is auto-selected under Someone Else.
   - Choosing a stored photo reads its stored check, as Me does. The check's person or pet picks the confirmation wording, as today.
2. **A stored photo used for Someone Else stays in the library** (Q37). Only a fresh upload made under Someone Else is a friend's photo, used once and deleted, unchanged.
3. **The engine copy of a stored photo drawn as Someone Else** is made on a 3-day vendor lifetime, recorded, and deleted from the vendor once its Overhype is delivered or has failed for good. The cleanup is the same kind of retrying, idempotent cleanup that friend's photos get.
4. **Every Overhype picture people see carries two drawn marks**:
   - "overhype.me", drawn exactly as the meme watermark is drawn;
   - a smaller sparkle with "Made with AI" in the lower-left corner, light fill and dark outline, at a size that still reads on a phone.

   The marks appear wherever the picture is shown to anyone, downloaded or shared, link previews included, its owner's screens too. Members and visitors receive only the marked picture. The untouched original stays private, for server rendering and for administrator provenance inspection. The labels beside it stay.
5. **A meme whose picture is an Overhype carries both marks, each once,** whatever its crop, shape or caption position, with "Made with AI" in the lower-left.
   - The meme's own drawing adds both marks to the clean picture on the server, and its preview is drawn there too.
   - The preview, the save and the download match.
   - A meme on any other picture carries only "overhype.me".
6. **No setting, tier or request removes "Made with AI."** Whether "overhype.me" becomes removable for Legendary in this PR is Q41.
7. **Terms and Privacy** are updated as editorial versions:
   - your photos may include someone who agreed;
   - such a photo stays in your photos until you delete it;
   - the engine's copy is deleted after use.

## Must Not Change

- Me: its picker, the profile photo as default, its person and pet handling.
- The permission and 18+ confirmation for every Someone Else Overhype.
- A fresh Someone Else upload: used once, kept out of the library, closed and deleted as PR #1363 built it.
- Memes made from the member's own photo: today's watermark only, drawn exactly as today.
- The invisible provenance watermark and the C2PA and SynthID marks the engine adds.
- Credits and prices; who can see an Overhype.

## Settled Decisions

- Q28, Q30 (the friend's-photo guardrails); Q37: 1; Q39; Q40: 1.
- **No re-acceptance before the seed:** a legal change ships as an editorial version (David, 2026-11-28; `decisions.md`).
- **The 2026-11-25 watermark rule** (`decisions.md`): "overhype.me" is on by default for everyone, and a member may turn it off per meme with a checkbox that a free account cannot uncheck. The server decides, through an entitlement key read as `meme_private_visibility` is. A saved picture stays the file it was made as. None of it is built yet (`FEATURE_KEYS` has no such key, and the server renderer always draws the mark). Q41 asks whether it ships here. If it does, it applies to an Overhype too, chosen on the Overhype page when it is made.
- **Affected-surface inventory.** These searches set the scope:
  - `git grep -n "storagePath"` over `user_ai_images` reads, which serve or compose an Overhype's picture;
  - `git grep -n "drawMeme\|MEME_WATERMARK_TEXT"`, the one meme renderer, shared by the preview and the server;
  - `git grep -n "subject.kind === \"someone\"\|friendPhotoState\|friendReferenceUrl"`, where Someone Else's photo is admitted.
- **Now:** intent items 1–7, plus the watermark checkbox if Q41 is 1. **Next:** #1365, and the checkbox if Q41 is 2. **Never:** a removable "Made with AI".
- **Process:** production phase, full ceremony. Legal pages and the friend's-photo path are in the legal-safety area, which adds the specialist review.

## Proposed Design

### Someone Else's photo: a stored one or a fresh one

- **The command accepts a `someone` subject on either kind of photo:**
  - an open friend's photo, as today;
  - or a library photo the member owns (`userOwnsUpload`), which is never a friend's photo.

  The consent rules are unchanged: the consent is required and must match the photo's check. Admission and closure stay friend-only. A library photo is never stamped, closed or cleaned.
- **The library photo's engine copy for a Someone Else attempt** comes from `uploadMemberReference(uploadKey, FRIEND_REFERENCE_UPLOAD_LIFECYCLE)`:
  - It is recorded on the attempt in new nullable columns: the reference URL, cleaned-at and cleanup error.
  - It is written with the attempt before the job is enqueued, so no copy exists unrecorded once a request is admitted.
  - A copy made for a request that is then refused or deduplicated before the attempt row exists is deleted at once, best effort. The 3-day expiry backs it up.
- **The cleanup job** (`runFriendPhotoCleanup`, every 5 minutes) gains a second pass, under the same rules: held rows filtered before the limit, failing rows rotated, each step recorded and retried. It deletes the vendor copy of every settled Someone Else library attempt, delivered or errored, and stamps cleaned-at. It never touches the library file.
- **The client:**
  - Under Someone Else, the picker shows the library tab without the profile photo and without auto-select. The row's existing `isProfile` filters the photo out before display and before any default pick.
  - Its upload tab is `FriendPhotoUpload`, so a fresh upload still goes up as a friend's photo.
  - Switching between Me and Someone Else clears the chosen photo and the confirmation.
- **A replay** of an admitted request answers from its attempt, as today, before any photo or reference work, so a retry makes no second engine copy. A repeat Someone Else Overhype from the same stored photo is a new request: a new confirmation, a new tracked copy, and a new cleanup.
- **The original is never part of the friend lifecycle.** A library photo has `purpose` null and is never stamped, closed or deleted by it. Only its per-attempt engine copy is tracked. A working copy of the bytes was the alternative, and it was rejected: it would duplicate stored files for no gain.

### The marks

- **One drawing, shared.** `lib/api-zod/src/memeCanvas.ts` gains the "Made with AI" mark beside the existing watermark:
  - The mark is a sparkle glyph drawn as a path, not a font emoji, plus the text in the watermark face.
  - It sits lower-left at about three quarters of the watermark's size, with the same fill, outline and margin.
  - "Made with AI" always stays in the lower-left. On an AI-backed picture, the caption layout and the "overhype.me" placement both treat its footprint, plus a margin, as reserved space, so neither can cover it. A caption is kept clear of it the way captions already keep clear of the edges. Photo memes have no reserved space and are laid out exactly as today.
  - A `madeWithAi` input switches the mark on. A `watermark` input stays as today, the hook Phase 7's checkbox will use. The renderer has no input that hides the AI mark while `madeWithAi` is true.
- **The Overhype picture.**
  - At delivery, the worker composes a marked copy of the clean picture through the same shared drawing (both marks, no caption), stores it beside the clean picture, and records its path on the `user_ai_images` row in a new nullable column, in the same delivery transaction.
  - Every read that shows the picture to a person serves the marked copy: the Overhype page and image route, the Library, the picker in the meme builder, the drawing screen's result, and link previews.
  - The clean picture is read only by the meme renderer and by admin provenance and moderation screens.
  - A row with no marked copy (made before this ships) serves the clean picture. That is accepted, since pre-seed data is rebuilt.
- **A meme on an Overhype** sets `madeWithAi` from the background source (`imageSource.type === "ai_picture"`), on the server. It is derived, never taken from the request, and the clean picture is the background, so each mark is drawn once.
- *(Superseded for the owner's builder by Issue #1399, `decisions.md` 2026-11-30: the builder previews an Overhype locally from its unmarked original, with the marks as canvas overlays until the save burns them in.)*
- **The clean picture never reaches a browser.** Today the builder downloads the Overhype (`AiPictureSelector` → `Step2Image` → `LivePreview`) and draws the preview locally.
  - The thumbnail and the selected tile now show the marked copy.
  - An AI-backed meme's live preview is drawn by the existing `POST /render-preview`, from the clean picture on the server. Requests are debounced and the latest one wins, so a slow answer never overwrites a newer one. A "Drawing preview…" state shows while one is pending.
  - Preview requests coalesce edits and are paced below the recorded render limit (`docs/cloudflare-rate-limits.md`: 10 preview or download requests per 10 seconds per IP), leaving room for downloads. A rate-limit response, which may be plain text or HTML with `Retry-After`, keeps the draft, waits the retry delay, and recovers using the latest state. A failed or stale preview is shown as such, never as the current result.
  - Photo memes keep the local preview, unchanged.
  - The route that serves a member's own AI picture (`/api/memes/ai-user/image`) serves the marked copy.
- **Provenance, and keeping the original untouched.**
  - A member Overhype's engine bytes are stored verbatim as the private clean picture. Its provenance record keeps their hash and the engine name, but no metadata is spliced into this file, because a splice changes the bytes and breaks the engine's own credential. The trace screen finds it by exact hash. This narrows the 2026-11-10 tracing decision ("AI renders carry the id and the engine name in metadata") for this one private file, and the `decisions.md` entry says so.
  - The marked copy gets its own record, chained to the original's, plus our metadata stamp and the invisible watermark, applied after the visible marks.
  - The engine's C2PA credential does not verify on the marked copy, which is Q42. SynthID survival through the whole finishing step (drawing, re-encoding and the invisible watermark) is untested.
- **If Q41 is 1:**
  - A new entitlement key, `remove_watermark`, is added to `FEATURE_KEYS` and the grid (Legendary on).
  - A `watermark` boolean on the meme render, save and download requests and on the Overhype command defaults to true.
  - A false value from a principal without the key is refused, as a private save is.
  - The meme builder and the Overhype page show the "Include Overhype.me watermark" checkbox. It is ticked each time, and for a free account it is locked with a gold lock and a tooltip.
  - The Overhype's choice is frozen on the attempt and drawn into its marked copy, and a replay keeps it. A meme on that Overhype makes its own choice.
  - Tests: a `watermark: false` request from an account without the key is refused for the Overhype command, preview, download and save. An authorised one removes only "overhype.me".

## Data Model and Migration Impact

Migration 0180, additive, all columns nullable, with `IF NOT EXISTS`:
- `image_prompt_attempts`: the Someone Else library reference URL, its cleaned-at and its cleanup error, plus a partial index for the cleanup pass;
- `user_ai_images`: the marked copy's path.

There is no backfill. Account deletion and purge clear and delete the marked copy with the picture. The marked copy is added to the privacy retention table beside the picture.

The privacy retention table (`lib/db/src/privacyRetention.ts`, published on the Privacy page) gains a row for "A photo of someone else from your photos": it stays in your photos until you delete it, and the copy given to fal.ai is deleted once the Overhype is ready or has failed, and expires after 3 days in any case. The existing row for a fresh upload is unchanged. If Q41 is 1, the attempt also gains `member_watermark` (boolean, nullable).

## Security, Permissions, and Validation

- **Someone Else on a library photo** requires the member to own it (`userOwnsUpload`), and it is refused for a friend's photo that isn't open. The confirmation is required and must match the photo's check, as today.
- **`madeWithAi` is computed by the server from the stored source.** No request field controls it.
- **The marked copy is served under the same access rules** as the picture: visibility, takedown and private caching.

## Testing Plan

- **Server (`phase7.memberPictures`):**
  - Someone Else from a library photo is admitted with the right confirmation and refused with the wrong one or none.
  - The library photo is untouched and still listed afterwards.
  - The engine copy is recorded, deleted after delivery and after failure, retried on a failed delete, and never deleted while the attempt is unsettled.
  - The profile photo works as a Me photo.
  - A fresh friend's upload behaves as before.
- **Renderer (`memeCanvas` unit tests, on pixels):**
  - The AI mark is drawn in the lower-left when `madeWithAi` is set, whatever `watermark` says.
  - Neither mark overlaps the other.
  - A bottom caption positioned over the lower-left on an AI-backed picture is laid out clear of the mark's footprint.
  - A photo meme's layout is byte-identical to today's.
- **Delivery:**
  - A delivered Overhype has a marked copy. The image route, the owner's AI-picture route, the Library and the OG image serve it, and no member or public route returns the clean bytes. Only the admin provenance screen does.
  - The clean file's bytes equal the engine's response.
- **The builder's real path (browser test):** select an Overhype in the builder, pan and crop it, switch the shape, and move the caption. The preview's bytes come from `/render-preview`, and the preview, the save and the download each show one "Made with AI" in the lower-left and one "overhype.me". A meme on a photo shows no AI mark. Repeated quick edits and a non-JSON 429 response recover to the latest composition.
- **Frontend (`AiPictureFlow.test`):** Someone Else shows the library without the profile photo and with no pre-selection, the upload tab sends a friend's photo, and switching clears the photo and the confirmation.
- **E2E:** the Someone Else journey from a stored photo.
- **Legal:** the editorial-version test for the changed pages.
- **David's UAT:** whether the marks look small, readable and placed right, on his phone and in a saved file.

## Implementation Steps

1. Migration and schema.
2. Command, the reference record and the cleanup pass, with server tests.
3. The shared marks in `memeCanvas`, plus the delivery-time marked copy and the read routes, with renderer and delivery tests.
4. The client picker under Someone Else.
5. Legal pages (editorial), `product-strategy.md` (*A friend's photo*: stored photos), and the `decisions.md` entry for Q37, Q39 and Q40.
6. The PR, with a UAT section.

## Risks and Mitigations

- **A read path left serving the clean picture.** The inventory search above, plus a test per route.
- **The marks unreadable on small pictures.** A minimum pixel size, checked on a 512-pixel picture, and David's UAT on a phone.
- **Delivery slowed by composing.** It is one sharp and canvas pass on one image, inside the job and before the transaction's write. Composing runs before the transaction opens, so the transaction holds no lock while it draws.

## Questions for David

Q41: 1 and Q42: 1 (David, 2026-11-30, "q41 1. q42 1. approved"), as written in the Summary. Q37, Q39 and Q40 were answered before the plan.

## Definition of Done

Intent items 1–7 hold at the merged head, CI is green, the review loop is closed, the post-merge checks pass, and David's UAT is accepted.
