# Launch Phase 17 — "Max it" for memes

Workstream: Issue #1566. Follows `PLAN_PHASE17_LOOKS_MAXIT.md` (PR #1990,
Launch Phase 17, Plan 3, Increment 3: "Max it"), whose machinery this reuses.
Drafted against `main` at `8151eed`. Scope approved by David 2026-12-18.

## Summary for David

1. **Problem.** "Max it" works on an Overhype but not on a meme. Your design:
   enlarge the picture the meme was made from, then redraw the meme's words
   on it.
2. **What you get.**
   - A meme page has one "Max it" button (your own meme, Legendary). It
     enlarges the meme's source: your Overhype, or your uploaded photo (your
     profile photo counts as one). The meme is then redrawn with the same
     words, framing and marks, from the larger source.
   - A source already about 3,000 px on its shorter side gets "not needed",
     with an override; at 24 MP or more, no override. Nothing is ever made
     above 36 MP.
   - Maxing a source improves every meme made from it, past and future
     (except Q2's older ones), for free; maxing a meme of an Overhype maxes
     the Overhype itself. It costs one of your 20 a month, spends no Hy, and can't be undone.
     "Maxed" then replaces the button; until the larger meme is ready the
     page says it is being prepared.
   - Maxing never makes a small picture bigger: pages, cards, link previews
     and your header avatar keep today's picture, and the larger one is only
     in the full-screen view and the download (pictures already too big
     today get screen-size copies in their own session, Q4). Your originals are kept.
   - Every larger file is traceable like the original: its own record and
     fingerprint, linked back, and memes carry a new invisible watermark.
   - Everyone else sees the button greyed with the single Legendary offer,
     which says you can only max your own memes.
3. **What it leaves out.** Maxing from the builder or Library, a bigger
   download of a photo itself, merch, undo.
4. **Questions for David.**
   - Answered 2026-12-18: **Q1: 1** (today's meme rules plus the safety
     check on the result); **Q2: 1** (older memes greyed, never redrawn);
     **Q4**: screen-size copies of pictures are needed, in their own session
     (next, not here); **Q3** became Q5.
   - **Q5: 2**: the smallest photo is 512 px on its shorter side. Here, Max
     it greys the button below that ("This picture is too small to max");
     refusing small uploads everywhere else is its own workstream, in
     another session.
5. **How you'll check it.** On a meme of a small photo: Max it, watch it
   work, see "Maxed", open full screen and download the larger meme; open
   another meme of that photo, already larger. A meme of a large photo shows
   "not needed". A free member sees it greyed with the offer.
6. **Costs and risks that are yours.**
   - The upscaler can slightly change a real face; the original is kept, the
     result is checked, and the confirmation says so.
   - A photo the main upscaler refuses falls back to the backup only if it
     is between 256 px a side and 16.8 MP; otherwise that run fails and the
     place is given back. A run costs us about 4 cents at most, or up to 16
     cents when the backup makes a picture over 24 MP.
   - The Privacy page gains one line: your uploaded photo may be sent to fal
     to enlarge it (editorial version, before the Seed).

## Problem

"Max it" (PR #1990) enlarges a member's Overhype. A meme cannot be maxed: its
page has no control, its source picture (an Overhype or an uploaded photo) has
no enlarged form a meme can use, and a meme is one stored file served
everywhere at one size.

## Direction

`PLAN_PHASE17_LOOKS_MAXIT.md` *Settled Decisions*, Next: "maxing a meme or a
meme made from a maxed Overhype". David, 2026-12-17: "If a user is on a meme
and asks to 'Max it', what you should do is not upscale the finished meme,
but rather upscale the image the meme was made from and re-apply the wording
to it."

## Product Intent

1. A meme page carries one "Max it" button. It enlarges the meme's source
   picture, never the finished meme, and redraws the meme from the larger
   source with its own words, framing, aspect ratio and marks.
2. The source decides: shorter side at least 3,000 px → "not needed" with an
   override; 24 MP or more → "not needed", no override; otherwise maxed.
   Every enlargement on any path produces at most 36 MP (Q108: 1).
3. A meme of the member's own Overhype maxes that Overhype exactly as the
   Overhype's own "Max it" does. A meme of an uploaded photo (including the
   profile photo an "identity" meme was made from) maxes that photo.
4. A maxed source improves every eligible meme made from it, earlier and
   later, for free; one enlargement takes one place of the 20 a month,
   whichever surface started it.
5. Once the source is maxed, "Maxed" shows in place of the button.
6. Legendary only, on the member's own meme; otherwise greyed out with the
   single Legendary offer of PR #1996 (Overhype page: one Legendary offer,
   with Max it and Return greyed out).
7. Small where small is shown, large only in the full-screen view and the
   download (David, at scope approval).

## Must Not Change

- The Overhype "Max it" as built: its run, recipe, allowance, label, serving
  rule (Q81 as amended) and the finality of a done run (Q85: 1), except the
  36 MP ceiling Q108: 1 applies to it (D3).
- A meme's words, framing, aspect ratio, marks and permalink; the file every
  page, card, list and link preview shows for it today.
- The member's original upload and profile photo: stored and untouched; no
  picture shown small gets larger than today.
- Ownership, photo confirmation, restriction, takedown, report preservation,
  deletion and purge, the AI pause and the spending checks; a run keeps its
  allowance place after its source is purged.
- No Hy is spent.

## Settled Decisions

- Q101: 1, Q102, Q103: 1, Q104, Q105: 1, Q106: 1, Q107: 1 (Issue #1566,
  "Max it for memes: pre-plan answers", 2026-12-17); Q108: 1 (Issue #1566,
  2026-12-18); Legendary only on the member's own meme with PR #1996's
  greyed pattern. These carry the old numbering; this plan's own questions
  start at Q1 (per-session numbering, PR #1998).
- **At scope approval (David, 2026-12-18):** the smaller picture is kept;
  a maxed file stays as identifiable as its source ("How does this work with
  our ability to fingerprint and later identify content?"); the screen-size
  version is served wherever a picture is shown small ("if someone Maxes
  their profile photo, we don't want to use a 6000px image in the upper right
  corner of the screen").
- **Q1: 1, Q2: 1, Q4 (David, 2026-12-18):** an uploaded photo needs today's
  meme rules plus the output check, not the Overhype photo check; memes
  without a recorded watermark choice are greyed and never redrawn; screen-size
  copies of pictures are a separate workstream in its own session.
- **Q103: 1 and Q105: 1 together answer "does maxing a photo improve every
  meme made from it":** Q103 maxes the photo itself, "like an Overhype", and
  Q105 is what maxing an Overhype does to its memes. So yes, past and future,
  free, within Q2's exclusion. Not asked again.
- **Losing Bria's fallback outside its limits** is a consequence of Q108: 1
  (David chose the ceiling and the override knowing Bria's 16.8 MP input
  limit, which that comment quotes); it is stated in the Summary's risks for
  his acceptance at approval, not asked separately.
- **"Identity" memes** (open question 1 of the scope): an identity source is
  resolved at save to the profile photo's upload key
  (`createMemeRecord.ts`, `imageSource = { type: "upload", uploadKey }`), so
  no stored meme is "identity". It is an upload meme whose upload is (or was)
  the profile photo, and is maxed as one. Changing the profile photo later
  does not change which photo the meme was made from.
- **Measured (2026-12-18):** SeedVR2 at factor 2, JPEG output, enlarged a
  3,000 × 3,000 pattern picture to 6,000 × 6,000 (fal request
  `01a2868b-3ce5-7933-9395-fc71b72e0db8`). The production recipe asks for
  PNG; a 36 MP PNG through storage, watermarking and tracing is verified at
  build (D7). Bria Exact's published limits are a 16.8 MP input and 256 px a
  side (Astra, reading fal's page, 2026-12-18); unable to verify beyond the
  published page.
- **Which Overhypes the 36 MP ceiling affects.** New Overhypes target about
  one megapixel (`imageRequestBuilder.ts`): at 3× at most 9,437,184 px
  (Astra's reading of the engines' size options, round 1). Only a picture
  over 4 MP would get less than 3×; such pictures were made by an older
  engine option, and only pictures with a marked copy can be maxed at all
  (`enlargements/start.ts`, `pictureRefusal`). Unable to verify the dev
  site's population from here; a read-only count by stored size through the
  Replit connector at build start settles it and is recorded on Issue #1566.
  Either result follows Q108: 1; the Seed starts on an empty database.
- **Fingerprinting today** (read at `8151eed`): every stored picture has an
  immutable `image_provenance` record with the stored bytes' sha256 and a
  chain to its source's record (`lib/provenance/records.ts`); marked pictures
  and memes also carry the record id as an invisible watermark
  (`provenance/watermark.ts`) and in metadata; uploads also have Arachnid's
  hashes on `upload_image_metadata`. Copy matching is exact only
  (`reports/targets.ts`, `hashesOfPaths`); no perceptual hash exists, a
  boundary David's 2026-11-10 tracing decision already set. D7 keeps every
  new file inside those mechanisms.
- **Inventory oracle, a meme's stored files** (run on `8151eed`):
  `git grep -n -l -E "memeObjectPaths|memeKey\(|memeSlugOfObjectPath" -- artifacts/api-server/src ':!*.test.*' ':!*__tests__*'`
  printed `jobs/contentPurger.ts`, `lib/accountDeletion.ts`,
  `lib/memeBake.ts`, `lib/objectAccess.ts`, `lib/reports/targets.ts`,
  `lib/storageKeys.ts`, `routes/memes.ts` and three `testing/legacyFixture/`
  files. These are where D5's larger meme file must be handled; re-run at
  build start.
- **Inventory oracle, an upload's stored file** (run on `8151eed`):
  `git grep -n -l -E "upload_image_metadata|uploadImageMetadataTable" -- artifacts/api-server/src ':!*.test.*' ':!*__tests__*'`
  printed 29 files: the purger, account deletion, takedown, visibility,
  ownership, the profile photo, vendor cleanup, the photo checks, six under
  `lib/reports/`, two routes, the seed and fixtures. The class is "code that
  finds or handles an uploaded photo's stored file"; each hit is read at
  build start and either handles D4's enlarged photo or is recorded as not
  touching files.
- **Inventory, where a meme's file is offered for download or full view:**
  `MemePage.tsx` and the shared `OwnerItemTile.tsx` (Library and Fact Detail);
  re-read at build start.
- Now: everything in *Product Intent*. Next: Max it from the builder, the
  Library or an Overhype's meme list; a larger download of an uploaded photo
  itself; screen-size copies of every picture (Q4, its own session); merch; undo; an Activity
  entry. Never here: the #1995 fix, the paused Max it UAT, #1993, the factor
  or the allowance size, a perceptual hash.
- Ceremony: sensitive (entitlements, the visual pipeline, an unpaid AI call
  on photos of real people, file lifecycle, schema). Full feature ceremony,
  production phase, migration review.

## Source-of-Truth Analysis

- **Whether a source is maxed:** its one done enlargement run
  (`picture_enlargements`). Nothing else records it.
- **A source's size:** the picture as the meme renderer decodes it
  (orientation applied, first frame), read once per run and stored on it
  (D3). Upload metadata and provenance sizes are hints, not the answer.
- **What a meme says and looks like:** the meme row (text options, framing,
  aspect ratio, source) plus the caption runs frozen in its bake's provenance
  snapshot (`memeSnapshot`), plus its watermark choice (D6). A redraw never
  reads today's fact text or the creator's current name.
- **Which file a request gets:** the server decides, per route, as for
  Overhypes (`/full`); the client never picks a file.

## Proposed Design

### D1. One enlargement run per source

- `picture_enlargements` gains a source kind, fixed at insert and never
  changed: an Overhype (today's runs) or an uploaded photo, identified by its
  stored object path. A new reservation names exactly one existing source of
  its kind. The reference may later disappear through purge (today's
  `image_id` is set null on purge, migration 0239) without changing the
  run's outcome or its allowance place; existing detached runs stay Overhype
  runs.
- A done Overhype run has its two files, as today; a done photo run has its
  one private enlarged original.
- The at-most-one-queued-running-or-done rule (Q85: 1) holds per photo path
  as per picture. A re-uploaded copy is a new path, so a new source (Q104).
- Everything else about a run is the existing machinery, unchanged:
  reservation, recording before sending, receipt and collection, settlement,
  vendor cleanup, the cost kind, the AI pause, and the 20 a month counting
  every run whatever its source.
- A meme of an Overhype starts exactly the Overhype's run (same refusals,
  Q84's Someone Else gate included), so the two surfaces can never make two
  runs for one picture.

### D2. Who may start, from a meme

The meme's owner, holding `max_it`, on their own live, unrestricted meme
with a recorded watermark choice (D6), whose source is still live, theirs and
unrestricted; for a photo, a plain upload (never a friend photo) carrying the
member's confirmation, plus Q1's answer. Checked on the server in the start
transaction; no permission is inferred from an earlier use of the photo. The
client reads one answer (D8).

### D3. Size

- **The source's size** is the picture as the meme renderer decodes it:
  orientation applied, an animated picture's first frame. It is read from the
  stored file before eligibility is decided or a place reserved, when no
  trustworthy stored size exists (an avatar records 0 × 0; Overhypes have no
  size columns). It is stored on the run, and submission, validation,
  recovery and cost repair all use it. A run reserved by the previous release
  without a size gets it when its original is first read.
- **Eligibility:** shorter side < 512 px → `too_small` (Q5: greyed, "This
  picture is too small to max"); shorter side ≥ 3,000 px → `not_needed`
  (overridable); ≥ 24,000,000 px → `not_needed` (final). At 512 px the
  enlarged source's shorter side is at least 1,536 px, above every side of
  every meme canvas (largest 1,280 px, `MEME_CANVAS_DIMS`), so a larger meme
  is always bigger than the existing one; and it clears Bria's 256 px
  floor. An Overhype is about 1,024 px a side, so it is never `too_small`.
- **The intended output** is fixed at start and stored: the source's aspect
  ratio, at most 3× each side, at most 36,000,000 px. The factor sent is
  derived from it. A result is accepted only within today's two-pixel
  tolerance *and* at most 36,000,000 px by its actual size; a schema check
  refuses a done run above it. An exact 6,000 × 6,000 result is valid.
- The Overhype path uses the same rule (Q108: 1); Settled Decisions record
  which Overhypes it can affect.
- **Bria's fallback** is used only for an input within its published limits
  (16.8 MP, at least 256 px a side); otherwise a SeedVR2 refusal fails the
  run and releases the place.
- **Price follows size.** Each submission is priced from its endpoint and
  intended output size, including Bria's tier ($0.08 up to 24 MP of output,
  $0.16 above, per fal's page read by Astra 2026-12-18; today's recipe
  assumes a flat $0.08, `enlargements/recipe.ts`). The same price feeds the
  account spending check before submission, the member's recorded spend, the
  platform cost and repair of a missing cost record; a cached flat rate never
  overrides the size tier.

### D4. A maxed photo

- The enlarged photo is stored privately as a new object beside the
  original, never replacing it; the original and the profile photo (if it is
  one) are untouched, so every avatar keeps today's file.
- It passes the same output check a maxed Overhype passes, attributed to the
  same unpaid cost kind.
- It follows its photo's lifecycle: restricted, taken down, deleted, purged
  and preserved with the photo; account deletion removes it. A deleted or
  restricted photo cannot start or feed new work. Memes already redrawn from
  it keep their own files (memes are files from the moment they are saved,
  S14).
- What reaches fal: the stored original at full size (not the 1,024 px
  reference copy), cleaned up on the run's lifetime as for Overhypes.

### D5. The larger meme

- Each eligible meme of a maxed source gets one **larger file**, a new
  object beside its existing one. The existing file is never rewritten
  (stored files are write-once) and stays what every page, card, list, link
  preview and email shows. The larger file is what the full-screen view and
  the download get (Intent 7), for whoever may see and download the meme
  today, with today's audience, search-exclusion and cache rules and its own
  cache identity.
- **Drawn from:** the source's enlarged original (for an Overhype, the run's
  larger unmarked original, never its marked copy), with the meme's stored
  text options, framing and aspect ratio, the caption runs frozen in the
  meme's bake record, and its recorded watermark choice (D6).
- **Its size:** the same layout and crop as the existing file, scaled to the
  visible part of the larger source, at most 36,000,000 px; never smaller
  than the existing file (Q5's minimum makes it bigger).
- **Every eligible meme gets one, durably.** A live, eligible meme with a
  done source run and no published larger file is discoverable as owed a
  free redraw. Source completion and meme save both schedule the work in
  their own transactions; a bounded reconciliation pass covers what either
  missed (simultaneous commits), a meme restored from Recently deleted, a
  lifted restriction and an interrupted job. One larger file per meme and
  source run.
- **Publication:** a redraw rechecks the meme and source before publishing;
  a worker that lost its job cannot publish; storage and rendering happen
  outside short database transactions; a file named but never published is
  queued for deletion (`storedFileDeletions.ts`), as Max it does.
- A failed or abandoned redraw reaches a recoverable state, retries free,
  and never changes the source run, spends a place or spends Hy.
- The larger file follows the meme's lifecycle: restriction, takedown,
  deletion, purge, report matching and preservation, account deletion.

### D6. The watermark choice is recorded

A meme's "include the Overhype.me watermark" choice is stored on the meme
from this release on. A meme without it recorded is never redrawn, manually
or automatically, and shows the button greyed with "made before Max it for
memes" (Q2: 1); under Q2: 2 it becomes eligible only once its choice is
recovered by replaying its recorded bake against the stored file's hash,
never guessed.

### D7. Identifiable and preserved like the original

- The enlarged photo gets its own provenance record (its sha256, its source
  photo's record and the generation request that made it), as Max it's
  larger Overhype original does. Its path resolves back to the original
  photo for report matching, so the original's scan hashes and the enlarged
  file's own hash are both discoverable.
- The larger meme is finished like every meme (`finishMeme`): its own record
  and sha256, a new invisible watermark id and the metadata stamp, chained to
  the enlarged source's record.
- Publication of either file is coordinated with report intake's
  preservation boundary in its existing lock order: a report taken during a
  redraw or photo run records the version actually served at intake, and
  files reserved for cleanup are distinguished from versions served.
- `reports/representation.ts`'s recorded versions extend to memes, with
  the rule Max it already uses for Overhypes: the versions served at intake
  are preserved; the assessment shows both, labelled, when both existed; the
  single-file child-safety handoff and the admin preview take the larger
  version recorded at intake when there is one, otherwise the recorded page
  version. A later publication, an unpublished file or another version never
  stands in for an unavailable recorded file; a report taken before
  publication keeps the earlier version.
- At build: a near-36 MP PNG is put through storage, the watermark, tracing
  and the admin trace (today limited to 30 MB, `adminProvenance.ts`); any
  file that path cannot trace is fixed or the limit raised before release.

### D8. Allowance and status

One place per source run; redraws take none. The meme page's owner answer
reports, from both steps: idle; not needed (with or without override); greyed
(not Legendary, not the owner, or Q2); working (source run); "Maxed —
preparing your larger meme" (source done, file not published); done
("Maxed", larger file available); source failed (Plan 1's failure copy, try
again); redraw failed (try again, free); over the limit; paused. It promises a
larger download only once the file is published.

### D9. The screen

- The meme page: "Max it" beside Download for the owner. Pressed: a
  confirmation that the full-screen view and the download get larger for
  everyone who can see this meme and every meme from that source, that it
  uses one of the 20 a month, that a face may change slightly, and that
  there is no way back; then a per-item status that survives leaving and
  returning. "Not needed": a notice and, where allowed, "Max it anyway".
  Done: "Maxed" in place of the button.
- **Who sees what.** On a visible, unmaxed meme an eligible Legendary owner
  can start it. Everyone else (signed out, another member, a Legendary
  member on someone else's meme, a non-Legendary owner) sees the control
  greyed with PR #1996's single Legendary offer, which says members can max
  only their own memes; no owner status or allowance is exposed to them.
  Once the source is maxed, "Maxed" shows (Q107). The control does not sit
  only beside the owner-only Download (`ItemActionsPanel.tsx`). Viewing and
  download permissions are unchanged.
- **The confirmation** says: every eligible meme from this source gets a
  larger full-screen view and download for everyone who can see it; a meme
  of an Overhype maxes the Overhype itself; it uses one of the 20 a month; a
  face may change slightly; there is no way back. It promises no result before one exists.
- The meme page's full-screen view, the owner's Recently deleted picture
  view, and every download of a meme (the meme page and `OwnerItemTile`) use
  the larger file once published, with today's access and cache rules;
  inline pictures and thumbnails keep the existing file. A deleted meme is
  owed no redraw.
- If the source disappears before the larger meme is published, the page
  leaves "preparing" and says why; a published larger meme survives on its
  own; a restored eligible source resumes the free work.

### D10. Copy and Privacy

Pricing, offers and help say "Max it" works on memes in the release that
makes it work. `docs/legal/privacy.md`'s fal row and model paragraph gain the
uploaded photo sent for enlarging, its cleanup and retention, and the
generated retention wording (`privacyRetention.ts`) is updated with the
retention schedule's new entries; editorial version before the Seed.

### D11. Release and rollback

- Readers, workers and lifecycle handling that understand photo runs and
  larger memes ship before anything can create one: an older worker can
  claim a pending job on a known queue (`asyncJobs.ts`), and today's
  enlargement worker reads a missing picture as a disappeared one. Photo
  runs are refused by the server until the release that handles them is the
  only one running; the client control ships with or after it.
- Once enlarged photos or larger memes exist, a release that ignores them
  cannot purge them: rollback past this is a forward repair, named before the
  first run.

## Data Model and Migration Impact

- `picture_enlargements`: a source-kind column (existing rows: Overhype),
  immutable; a nullable photo object-path column; a check that a new row of
  each kind names its source at insert (purge may null it afterwards); a
  partial unique index on the photo path for queued/running/done; source and
  intended output width and height, nullable until first read; the done
  check made per kind (two files for an Overhype run, one for a photo run)
  plus output at most 36,000,000 px.
- Row states: done Overhype run → kind Overhype, sizes as recorded; detached
  run (picture purged) → kind Overhype, unchanged, still counted; queued or
  early-failed run without sizes → sizes null, filled on first read if work
  remains; a run written by the previous release during deploy → handled
  the same; re-run → no change. Before the ceiling check is applied, the
  build's read-only census also counts done runs' output sizes (detached runs
  included) and outstanding previous-release work; a done run above 36 MP is
  never rewritten, and the check is reconciled with Q85: 1 before release.
- `memes`: a nullable watermark-choice boolean, written on every save from
  this release; existing rows stay null (Q2).
- A record per larger meme file (meme, source run, state, path, attempts,
  failure, timestamps), one active-or-done per meme and source run, its path
  named before upload.
- Grid unchanged (`max_it` exists).

## Admin/User UX Impact

Meme page states as D8; the meme page and Library tile show "Maxed". No admin
screen changes beyond reports showing a meme's two versions (D7); the Costs
page shows photo enlargements under the existing kind.

## Security, Permissions, and Validation

- Entitlement through `can(…, "max_it")`, ownership and every source check on
  the server; no client value chooses a source, a size or a file.
- Enlarged photos and larger memes are private objects reached only through
  the routes that already govern the source and the meme.
- A photo is sent to a vendor only after ownership, confirmation,
  restriction and Q1's checks pass, under the AI pause and spending checks.

## Testing Plan

- Starting from a meme: each refusal (not owner, not entitled, meme or
  source restricted or deleted, friend photo, unconfirmed photo, no recorded
  watermark choice, someone-else Overhype without availability, Q1's check)
  makes no vendor call; a meme's button and the Overhype's own button make
  one run between them under concurrent presses.
- Migration and replay: detached, queued, early-failed and done old runs; a
  run written by the previous release during deploy; permanent deletion of
  each source kind keeps the place spent.
- Size: threshold edges (511/512 and 2,999/3,000 px shorter side, 24 MP); override
  allowed and refused; intended and accepted output never above 36 MP for
  any aspect and source size; an exact 6,000 × 6,000 result accepted; an
  avatar upload (0 × 0 recorded), a rotated phone JPEG and an animated
  profile picture sized as the renderer draws them; Bria skipped outside its
  limits; a 512 × 512 photo's square, landscape and portrait memes each larger than
  their canvas; a 6,000 × 3,375 photo's meme (larger than 6,000 px wide).
- Redraw: same caption runs, framing, aspect and watermark choice as the
  original bake after the fact text and creator name change; earlier and
  later memes both get larger files, including under simultaneous commit,
  restoration from Recently deleted and an interrupted job; deletion or
  restriction during a redraw publishes nothing; a failed redraw retries
  free; no place or Hy spent; a meme without a recorded choice is never
  redrawn.
- Serving: page, cards, link previews and avatar unchanged byte for byte
; full-screen, Recently deleted's
  picture view and every download get the larger file; cache identity
  changes when published and a stale cache revalidates; private and
  search-excluded memes keep their rules.
- Who sees what: signed out, another member, a Legendary member on someone
  else's meme, a non-Legendary owner and an eligible owner, each at phone and
  desktop width, automated; one Legendary offer on the page.
- Price: both sides of Bria's 24 MP output tier; insufficient spending
  headroom refuses before submission; fresh and unavailable price data;
  receipt recovery prices by size.
- Reports: before and after publication, through the assessment, the
  handoff and the admin preview, including an unreadable recorded file.
- The picture sent: a rotated JPEG and an animated photo reach the upscaler
  in the renderer's orientation and first frame, not only with its sizes.
- Lifecycle and identification: every place in both inventory oracles
  handles the new files (an enumerating test, as Max it's); photo deletion
  leaves redrawn memes; meme purge removes its larger file; a report and a
  later identical upload are matched; preservation survives a temporary copy
  failure and account purge; a report before publication keeps its version;
  provenance chains and the watermark read back on the larger meme after the
  source is deleted.
- Browser steps for the meme page's states at phone and desktop width;
  Acceptance recordings for the photo run; `pnpm test`, the frontend suite
  and the E2E smoke (`docs/tests/TESTING.md`).
- UAT: Summary item 5.

## Implementation Steps

1. Migration and schema; D1, D3 in start and the job; D4; the D11 order.
2. D5, D6, D7: the redraw job, its triggers and reconciliation; serving;
   reports.
3. D8, D9, D10: the owner answer, the meme page, downloads, copy and
   Privacy.

## Risks and Mitigations

- **A redraw differs from the original.** Frozen caption runs and the
  recorded watermark choice; a test changes the fact and name first.
- **Unpaid spend on large photos.** At most about $0.036 per SeedVR2 run at
  36 MP, $0.08 for Bria up to 24 MP of output and $0.16 above; one place
  each; the spending check priced by size (D3).
- **An upscaler alters a real face.** Stated in the confirmation; output
  check; originals kept.
- **Large files strain workers.** D7's build check; bounded concurrency.

## Questions for David

- Answered 2026-12-18 (David): Q1: 1; Q2: 1; Q4: "For performance, I really
  do think we're going to need screen size proxies of images. This is
  probably a bigger discussion so let's break that out into another
  session." (next, its own session); Q3: "Why can't it get bigger? We already
  reject photos that are below a certain size, no? If not, we should have a
  minimum photo size to ensure the AI model can work with it. Please propose
  an appropriate minimum size." Nothing refuses a small photo today (a search
  of the upload code for a minimum found none; `LOW_RES_THRESHOLD_PX` only
  flags), so Q5 proposes one.
- **Q5: 2** (David, 2026-12-18): "q5 2 but open the work to reject small
  images elsewhere in another session." This plan enforces the 512 px
  minimum at Max it (D3); refusing uploads under 512 px elsewhere is a
  separate workstream.

## Definition of Done

- A Legendary member maxes a meme of a small Overhype and of a small photo,
  sees "Maxed", and gets the larger meme full screen and in every download;
  another meme of that source is larger too; a large source shows "not
  needed"; a non-member sees the greyed offer.
- Pages, cards, previews and the avatar are no larger than today; originals kept; no new file above 36 MP exists; new
  files are traceable and preserved.
- The Testing Plan passes; Pricing, help and Privacy say only what works.
