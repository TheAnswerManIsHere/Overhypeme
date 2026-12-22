# Plan — Screen-size copies of pictures (Issue #2017)

## Summary for David

1. **Problem.** The site sends pictures at the size they are stored, not the
   size they are shown. A meme made from a big phone photo, or a profile
   photo, can be a 6,000-pixel file drawn as a 40-pixel avatar or a small tile,
   so pages full of pictures load slowly and burn mobile data.

2. **What you get.**
   - Every avatar, tile, card, meme and Overhype page, picker and link preview
     (admin thumbnails included) loads a copy sized for where it is drawn: a
     320-pixel square for profile-photo avatars, about 160 px for tiny
     thumbnails (256 px for memes and Overhypes, so they stay traceable;
     Amendment 1), about 640 px for tiles and cards, about 1,600 px for a picture
     on its own page, up to 1,200 px for link previews. Memes and Overhypes are
     never cropped: every copy keeps exactly the marks its original has.
     A picture already smaller is never blown up.
   - Downloads and full-screen views give the same file they give today: a
     meme's saved file, a Library photo's upload, Max it's larger Overhype
     file.
   - Animated and transparent profile pictures stay animated and transparent.
   - Who can see a copy is decided exactly as for its original. A copy is
     hidden whenever its original is, kept under a report's hold exactly as
     the original is, and removed when the original is removed. Tracing a
     picture works for its copies as it does for the original.
   - Copies are made at save or upload, and once for every picture already
     stored, including Recently deleted ones, so restoring one needs nothing.
   - Links and addresses stay the same.
   - The meme builder still loads your selected photo at full size for its
     live preview (including when it picks your first photo for you), so what
     you see is exactly what gets saved.

3. **What it leaves out.** Newer formats (WebP/AVIF negotiation) and
   automatic per-screen sizing beyond the five sizes. Two gaps that exist
   today stay as they are and are filed as next: a Maxed Overhype opened from
   Recently deleted shows its regular-size file, and a re-upload of a
   reported picture can slip past exact matching when the upload strips its
   hidden tag.

4. **Questions for David.**
   - **Q4.** A meme's own page has no full-screen view today (an Overhype's
     page does: tap the picture). Should tapping a meme on its page open the
     full saved picture the same way? Recommendation: **yes**, unless the Max
     it for memes plan already adds it, in which case that plan owns it. If
     no, the maker can still download the full saved picture; other viewers
     get the screen-size picture on the page, with no full-screen control.
   - **Q5.** May the site show the original while a smaller picture is being
     made or repaired? Recommendation: **yes**, so a resizing failure cannot
     stop you saving a picture. Saving may wait briefly for the first
     attempt. If it takes longer or fails, opening the picture can use more
     data until the smaller file is ready, including while existing pictures
     are being converted. Failures are retried and any that can't be fixed
     automatically are reported. Choosing no means waiting for the smaller
     picture before showing it, so a slow or failed resize delays or fails
     the save.

5. **Delivery.** Two releases: avatars and Library photos first, then memes,
   Overhypes and link previews. The second depends on an early test that
   resized AI-marked pictures stay traceable; if they don't, it comes back to
   you before it ships.

6. **How you'll check it.** On your phone and a desktop: your avatar, Library
   tiles, a meme page, an Overhype page and a shared link's preview look as
   sharp as today. I check the rest by machine (file sizes before and after,
   downloads full size, privacy unchanged) and report the numbers.

7. **Costs and risks that are yours.** Q5: saving may wait briefly, and a
   picture whose copy is late or failing loads full size until it is fixed
   (never cached). Storage grows; I measure how much in the dry run and
   report it before the copies are written. No paid AI runs.

## Problem

Every public picture surface serves the stored file whatever its display size.
A baked meme follows its source photo up to 6,000 px on the longest side
(`MAX_PHOTO_RENDER_PX`, `lib/memeGenerator.ts:121`) and that file is what
`GET /memes/:slug/image` sends to pages, cards, Library tiles and link
previews. The profile photo is one stored object drawn by every avatar
(`UserAvatar.tsx`, 24–48 CSS px; Profile draws a 120 CSS px square); a Library
upload chosen as profile photo can be up to 6,000 px. Library and Overhype
tiles draw the stored files (`ImageCard`). No resized variant, `srcset` or
thumbnail exists anywhere.

## Direction

David, 2026-12-18 (Issue #1566 — Launch Phase 17 — UX polish pass): *"For
performance, I really do think we're going to need screen size proxies of
images."* And: *"if someone Maxes their profile photo, we don't want to use a
6000px image in the upper right corner of the screen."* Product strategy
(2026-11-11): quality at the size shown over raw resolution. This increment
makes every member-picture surface receive a file sized for its display.

## Product Intent

Every picture the site shows is sent at about the size it is displayed, not
at the size it is stored. A page, a grid of tiles, an avatar or a link preview
never downloads a file many times larger than it draws (save Q5's brief
window, if David accepts it). Scope (Q1: 1): memes, Library photos, profile
photos and avatars, Overhypes, and link previews, in one plan, avatars and
Library/grid tiles first.

## Must Not Change

1. A meme's Download and any full-screen view give the full saved file, as
   today (Q2: 1). Max it's larger file (`/overhypes/:slug/full`) keeps serving
   downloads and the full-screen view.
2. Private and deleted pictures are never stored in shared caches (no-store
   stays no-store; the edge cache stores only what the origin declares public;
   David's 2026-11-30 five-minute edge ceiling holds).
3. A meme's saved file is never re-rendered; the smaller copies are derived
   from it.
4. Every stored copy has its own provenance record, chained to its source.
5. Page and share links stay the same.
6. A picture shown at its displayed size looks no worse than today.

## Settled Decisions

- **Copies are made and stored by our server, not resized at Cloudflare on
  request** (Claude's recommendation, reported to David 2026-12-18 as an FYI):
  private and deleted pictures are never edge-cached, so an edge resizer could
  not serve them smaller; the edge keeps a copy five minutes, so it would
  re-fetch the full file repeatedly; and every stored file needs a provenance
  record, which an unstored transform cannot have.
- **Copies are made at save/upload, with a one-time pass over pictures
  already stored.**
- **A closed set of five named sizes.** `avatar`: a 320×320 square crop with
  the same centre framing the avatar's `object-cover` shows (Profile draws a
  120 CSS px square; a long- or short-side bound alone leaves either a soft
  crop or a large wide file), **for member uploads only**. `thumb`: whole
  picture, long side 160 px (40 px search suggestions, 56 px admin
  thumbnails); **256 px for memes and Overhypes** (Amendment 1). `tile`: whole picture, long side 640 px (grid
  tiles, cards and pickers at 2× of their widest ~320 CSS px column).
  `screen`: whole picture, long side 1,600 px (a picture on its own page at 2×
  of an ~800 CSS px column; 3× phones at 390 CSS px need 1,170). `og`: whole
  picture fitting inside 1,200×1,200 (the Open Graph large-card width; a
  portrait is bounded by its height). Sizes are names, never free pixel counts,
  so no request can make the server produce or cache an arbitrary variant.
  The fact hero assignment and final dimensions are measured during
  implementation inside this set; no responsive breakpoints are added.
- **Applicable sizes per kind, one table** used by generation, serving,
  backfill and repair: member uploads `avatar`, `thumb`, `tile` (no `screen`: a photo's own
  views — the modal and the builder preview — deliberately use the original);
  meme bakes `thumb`, `tile`, `screen`, `og`; Overhype served files `thumb`,
  `tile`, `og` (their `screen` is the file itself). **Memes and Overhypes are
  never cropped**: their compulsory "Made with AI" label sits near the
  bottom-left corner (`madeWithAiGeometry`, `lib/api-zod/src/memeCanvas.ts:648–668`),
  so a square crop would cut it (David, 2026-11-30, Q39–Q41). A size not
  applicable to a kind, or one the source is already within, is never
  outstanding work: it is answered with the source as a plain response, not a
  fallback, and never triggers repair. Whether a source exceeds a bound is
  read from the stored file or its provenance record, never from the upload
  row's dimension columns (zero for profile uploads, `userImageUpload.ts:635–644`).
- **Every copy keeps its source's visible marks.** Overhypes and memes made
  from them keep "Made with AI"; a photo meme, which has none
  (`lib/madeWithAi.ts`, `lib/memeBake.ts:54`), gains none.
- **Each release generates and repairs only its own source kinds**, through
  every producer including read-triggered repair: Phase 1 member uploads
  only (meme and Overhype thumbnails, admin's included, keep today's
  behaviour until Phase 2); Phase 2 memes and Overhypes. Each population's
  automatic conversion starts only after its dry-run report, and marked
  representations also wait on the tracing experiment.
- **Next (recorded, reported to David, not built):** a restorable Maxed
  Overhype opened from Recently deleted shows its marked file, not the
  published enlargement (`Library.tsx:771–777`, `lib/objectAccess.ts:151–179`;
  today's behaviour, unchanged here); exact matching on the bytes an upload
  *received* as well as those stored, since a stamped JPEG's metadata is
  stripped before storage (`userImageUpload.ts:654–664`) and the scan hash
  can be absent (today's behaviour for every stamped picture; copies are
  covered exactly as their sources are).
- **Never upscaled.** A source within a size's bound has no copy at that size;
  the size serves the source.
- **A copy keeps its source's format family**: JPEG from JPEG; PNG, WebP and
  GIF sources keep their transparency and animation (sharp 0.35.6 resizes
  animated images); orientation is applied. Profile uploads may be JPEG, PNG,
  WebP or GIF (`lib/userImageUpload.ts:83–89`), and Google pictures imported
  as uploads follow the same rule.
- **A URL is sized only where it is drawn.** Every Download, every full-screen
  open, and every value stored or posted back — a profile-photo choice, the
  builder's selected photo and its preview (#870 preview-to-save fidelity), an
  admin takedown — keeps the canonical unsized URL. Canonical addresses and
  content identifiers never change. `AdminMediaInfoForUrl` takes the stored
  width and height instead of loading the original to measure it.
- **Not copied:** a friend's photo for one Overhype (deleted within 24 hours,
  never in the Library; `myContent.ts`); anything quarantined or refused by
  child-safety; the owner-only unmarked Overhype original
  (`/memes/ai-picture/:id/original`, #1399); gag examples, style samples,
  email images and evaluation images.
- **Preflight — affected-surface inventory.** The class is "a member
  picture's bytes reach a browser or crawler". Oracles, run at 8565bb0:
  server byte routes `git grep -n 'router.get("/\(memes\|overhypes\|storage\)' artifacts/api-server/src/routes`
  gives `/memes/:slug/image`, `/memes/ai-picture/:id/original`,
  `/memes/ai-user/image`, `/overhypes/:slug/image`, `/overhypes/:slug/full`,
  `/storage/objects/*`, `/storage/public-objects/*`, plus the admin member
  content route (`routes/adminMemberSupport.ts:77–101`; a sized thumbnail
  there selects an Overhype's `servedPathOf`, not the unmarked original that
  `originalPaths` lists first, `lib/objectAccess.ts:147–153`); the client draws
  pictures at 47 `<img>`/`backgroundImage` sites (`git grep -n -E
  "<img|backgroundImage" -- artifacts/overhype-me/src`, excluding tests and
  generated files) plus imperative loads (`new Image`, canvas draws such as
  `DrawingProgress.tsx:214–220`, blob fetches). The builder re-runs all three
  and classifies every hit (sized / deliberately full / not a member picture)
  in the PR body. Surfaces the classification must reach: avatars everywhere
  including admin; Library photos, memes, Overhypes and Recently deleted
  tiles (`Library.tsx:510,774`); the Overhype picker
  (`AiPictureSelector.tsx:95–107`); the member's own fact hero
  (`lib/heroPictures.ts:57–58`); fact galleries and hero cards; creator pages;
  search suggestions and results; builder pickers; the finished-picture
  reveal; the meme and Overhype pages; admin member-content thumbnails
  (`ContentTab.tsx:65`); link previews. Admin inspection and evidence views
  stay full size.
- **Preflight — path-keyed readers inventory.** The class is "code that reads,
  holds, matches or removes a member picture by its stored path". Oracle at
  8565bb0: `git grep -n -E "destroy(Stored)?Files\(|queueStoredFileDeletions\(|quarantineImage\(|deleteObject\(|childSafetyRefusesPath\(|protectedPaths\(|objectPaths"
  -- artifacts/api-server/src ':!**/*.test.ts'`, plus the file-gathering
  paths `contentPurger.ts`, `accountDeletion.ts`, `reports/targets.ts`,
  `reports/copyMatching.ts`, `routes/adminProvenance.ts` and media backup
  retention. The copy invariants below are enforced at the choke points these
  pass through; the builder classifies each hit in the PR body.
- Now: the four surfaces, the backfill, serving and client changes. Next
  (recorded, not built): `srcset` breakpoints beyond the five sizes, WebP/AVIF
  negotiation, a CDN image service. Never in this plan: the Max it for memes
  plan or its session's work; what a download gives.
- Ceremony: production-phase product code, full ceremony; plan-review tier
  `sensitive` because the change reaches privacy (who may read a copy) and
  legal-safety (report holds, quarantine and destruction of copies).

## Source-of-Truth Analysis

- **The source file stays the one truth for its picture.** A copy is derived
  data: it can be deleted and rebuilt from its source, and nothing reads a copy
  to decide anything about the picture.
- **A copy is a representation of its parent item, never a member object of
  its own.** Its storage path is never separately readable: every access,
  privacy, deletion, takedown, report-hold and child-safety decision about it
  is the source's, reached by resolving the copy to its source.
- **Which copies exist is one table**, `picture_copies`, keyed by the source's
  object path and size. No path naming convention is relied on to find a copy
  or its source.

## Proposed Design

### Serving

Each byte route that serves a member picture for display accepts an optional
`size` query parameter (`avatar | thumb | tile | screen | og`): `/memes/:slug/image`,
`/overhypes/:slug/image`, `/memes/ai-user/image` (after
`ownedAiImageServedPath` resolves ownership and the served file; still
owner-only and not edge-routed), `/storage/objects/*`, and the admin
member-content image route (behind its existing admin check). With no `size`,
every route behaves exactly as today, byte for byte — this keeps downloads,
full-screen views and existing links unchanged. An unknown `size` is a 400.
`/overhypes/:slug/full` and `/memes/ai-picture/:id/original` take no size.

With a `size`, the route first runs **its existing decision on the source,
unchanged** — privacy, deletion, takedown, ACL, `childSafetyRefusesPath`, the
no-index rule, the no-store rule — and then selects the representation: the
**ready** copy for (source path, size), or the source when none is ready or
the source is within the size's bound. A sized request for a baked meme reads
the stored bake and never takes the live-render branch
(`routes/memes.ts:517–548`); a missing bake is a 404 for sized requests and is
counted by the backfill. The validator is the served representation's own
content hash, and conditional requests are answered after the selection.
Cache: a ready copy gets the cache decision the source would get (public →
`setPublicCache`, private/deleted → no-store). A **fallback** (source served
because an applicable copy is not ready although the source exceeds the bound)
is sent with `setNoStore` (`lib/cacheHeaders.ts:50–54`, which also withdraws
any public intent), so no cache, the browser's included, holds the large file
once the copy exists; serving a fallback ensures the copy's work is queued. A
ready row whose object is confirmed missing on an authorised read queues
repair of that representation (on private routes too); a transient storage
error does not retire it. A failure reading a copy falls back to the
source only before any byte is sent; once bytes have begun, the response
ends as `sendStorageBody` ends it today.

The edge Worker keys on the full URL (`edgePaths.ts` keeps the query), so
`?size=` variants are distinct edge entries; the meme route's `rv` applies to
them unchanged; it still stores only what the origin declares public.

### A copy is never addressable on its own

`/storage/objects/*` refuses a request for a copy's own object path as if it
did not exist. Every path-keyed reader in the inventory resolves a copy path
to its source path through `picture_copies` before deciding:
`childSafetyRefusesPath` and the preservation lookups answer for a copy what
they answer for its source, so a report hold on the source governs its
copies; Image Trace (`routes/adminProvenance.ts`) refuses to stream a
`screen_copy` record whose source is refused and otherwise links to the
source's record rather than previewing the copy separately; an absent or
unresolved association grants nothing.

### Reports and copy matching

Report targeting (`reports/targets.ts`) includes the hashes of the target's
ready copies, mapped back to the parent item, and freezes them with the
report's other hashes, so an exact re-upload of a copy is caught at the
existing copy-matching boundary (`reports/copyMatching.ts`) and keeps working
after the source and copies are removed. Copies are not separate report
targets and are not added to `material.objectPaths`, so `handlingCopies.ts`
makes no evidence copies of resizes. #1635's exact-byte rule is unchanged:
a reported copy matches an upload of its own exact bytes; two different
parent pictures are never linked because copies generated from them happen to
coincide (two photos can share a centre crop), and similar pictures are not
matched.

**Holds, confirmation and disposal** (David's #1636 disposal decision): a held
or refused source immediately prevents ordinary access to its copies and the
publication of further copies. Existing copies follow the source's
preservation claim through confirmation. Dismissal restores access subject to
the remaining restrictions. Authorised disposal removes the copies with the
source, keeping disposal's one-file-at-a-time deletion and its existing
failure and retry behaviour.

### Making copies

A copy is made from the exact stored source bytes — never a live render —
by sharp, to its size's rule, in its source's format family. It is marked as
its source is: a stamped, watermarked source (a meme bake, an Overhype's
marked copy) gives a copy stamped and watermarked with the copy's own id, and
AI-labelled where the source is; a member's upload, never stamped, gives a
copy that is not. The watermark is skipped at `avatar`, where it cannot be
read back. Whether a second watermark over resized marked pixels reads back
reliably, and whether `lib/provenance/trace.ts` traces a metadata-stripped
copy to its own record without reporting tampering, is the first experiment
of Phase 1, on real resized marked memes and Overhypes. If it fails, no copy
of a marked source ships, and the technique goes back to David as a new
question with the evidence (it would touch his 2026-11-10 tracing decision
and 2026-11-30 Q42) before Phase 2's marked representations.

**Write order** (the Max it precedent, `lib/enlargements/job.ts:260–296`):

1. In one transaction, under the source's row lock, check the source is
   eligible (exists, not purge-pending, not quarantined, not held, not
   refused) and insert a **pending attempt** naming a path unique to this
   attempt, with a durable cleanup obligation that does not depend on the
   source still existing.
2. Resize and `finishAndStore` the copy (record committed, bytes stored at
   that path), outside every boundary.
3. Publish: enter the existing copy-matching boundary in admission mode
   (`reports/copyMatching.ts`), then the preservation boundary and the source
   lock; inside that transaction re-check eligibility — report restrictions
   and owner deletion included — and that this attempt is still the current
   one; then mark it **ready** and discharge its cleanup obligation. A report
   therefore either discovers the published copy (`reports/intake.ts`
   records its hash) or prevents its publication.
4. Any attempt that does not publish — a failure, an ineligible source, a
   superseded attempt, or a worker that stopped without running its failure
   handler — is reconciled by recovery: its path is queued on the stored-file
   deletion queue (new reason `copy_unpublished`) only once its upload has
   settled or can no longer land (as `lib/enlargements/job.ts:263–295` waits),
   because the queue counts an absent object as removed. A lost worker's
   lease shows loss of ownership, not that its write finished, so an
   abandoned attempt keeps its identity while a late object is possible and
   its path is reconciled against a storage listing before the obligation is
   discharged. Cleanup checks the exact attempt and its publication outcome,
   so it never removes a published file or a later attempt's file, and a retry
   never overwrites an earlier attempt's record.

Source destruction takes the same lock and covers pending attempts as well as
ready copies. Only ready copies are served.

**Triggers** sit at the real commit points, outside their transactions, so a
resize failure can never fail a save: after `createMemeRecord` inserts the
meme row; after `deliverMemberPicture` commits an Overhype's delivery; after
an upload row commits. Each makes exactly the sizes the applicability table
gives its kind. Each trigger first tries to
make the copies inline within a short time budget, then hands whatever is
missing to an idempotent per-source job on the existing job machinery. A lost
enqueue is caught by the backfill sweep (below), which re-runs hourly over
sources missing ready copies.

A source with no provenance record (from before tracing) gets a copy whose own
record has a null `sourceProvenanceId` and a snapshot naming the source's path
and sha256: a record of the new copy that reconstructs nothing about the
original, inside the 2026-11-10 tracing decision.

### Destruction, quarantine and soft delete

**No copy outlives its source.** `destroyFiles` / `destroyStoredFiles`
(`lib/reports/preservation.ts`), the stored-file sweep, `contentPurger`,
account purge and every purge reach copies through one expansion: a source
path brings its copies' paths (pending and ready) and their rows go. The
expansion runs after `protectedPaths`, so a preservation claim on a source
keeps its copies too, through confirmation; authorised disposal and purge
remove them with the source (*Holds, confirmation and disposal*, above).
Copies are never quarantined or made into evidence; a source quarantined by
`quarantineImage` takes its copies' fate with it under the same rule. **Soft delete
destroys nothing**: a Recently deleted picture keeps its copies, served
owner-only as the source is, so restoring it needs no catch-up.

### Client

One helper builds a picture's display URL for a named size. Every hit in the
surface inventory is classified and sized as Settled Decisions lists.
`PictureModal`, every Download and every stored or posted value use the
canonical URL; `ImageCard`'s large view fetches the canonical URL when opened
rather than reusing the tile's loaded copy. If Q4 is yes, the meme page passes
`onOpen` to `ItemPageFrame` and opens the full saved file in `PictureModal`,
as the Overhype page does. Link previews (`routes/og.ts`) point `og:image` at
the `og` size and state the served representation's stored width and height
(replacing today's nominal aspect-ratio dimensions, `og.ts:119–127`). The
preview HTML is cached apart from the image (`og.ts:247–257,285–298`), so
while the `og` representation is provisional (a fallback) the preview omits
`og:image:width`/`height` and its HTML is not cached; dimensions appear once
the copy is ready.

### Sequencing with other plans

The Max it for memes plan (Issue #1566 — Launch Phase 17 — UX polish pass) is
drafted in another session and untouched here. If it adds a larger meme file,
that file is a download and full-view file like `/overhypes/:slug/full`, and
this plan's copies stay derived from the screen bake. If it adds a meme
full-screen view, Q4 is moot and this plan leaves the meme page's tap alone.
If it lets a maxed picture become a profile photo, the avatar copy comes from
whatever file becomes the profile photo, through the upload trigger.

## Data Model and Migration Impact

- New table `picture_copies`: `source_object_path`, `size` (check-constrained
  to the five names), `object_path` (unique), `state` (`pending | ready`),
  `job_token`, `provenance_id`, `sha256`, `width`, `height`, `created_at`;
  unique on (`source_object_path`, `size`). A ready row is never edited; a copy
  is replaced only by destroying it and making it again.
- Attempts: a `picture_copy_attempts` table (or the copy row's own attempt
  columns; the builder's choice) holds each attempt's unique path, state
  (`pending | published | abandoned`), owner token and cleanup obligation.
- `image_provenance.kind` check constraint gains `screen_copy`;
  `stored_file_deletions` reason gains `copy_unpublished`.
- All additive. **Recovery** is forward-compatible: revert generation and
  sized client requests, keep the schema, the provenance kind, the access
  protections and the cleanup expansion; drain or stop copy jobs; retire
  stored copies through the stored-file deletion queue, keeping their
  provenance records (provenance survives content deletion, 2026-11-10); drop
  the table only in a later migration once cleanup is verified and no code
  depends on it.
- **Backfill.** A dry-run mode first reports, per kind (meme bakes, legacy
  memes via `memeObjectPaths`, member uploads, Overhype served files via
  `servedPathOf` whether marked or not), how many sources already have ready
  copies, are within every bound, are eligible, have a missing file, and have
  no provenance record, and the bytes the copies would add. Then one
  idempotent pass makes the missing copies through the write order above,
  over live and soft-deleted (restorable) sources. Row states: *new*, *no-op*,
  *skipped* (missing, quarantined, refused, purge-pending), *failed* (counted,
  retried), *partial* (completed by re-running). The same sweep re-runs hourly
  over sources missing applicable ready copies and over abandoned attempts,
  reporting counts on Queue Health — and automatic conversion of the existing
  population starts only after the dry-run report has been given; a source
  still failing after its retries is listed there, never silently left to fall
  back.

## Admin/User UX Impact

No new screens or copy. Every member picture surface looks the same and loads
less. If Q4 is yes, a meme's page gains the Overhype page's behaviour: a tap
or Enter on the picture opens it whole in the site's modal, with its large X
and Close button. Queue Health shows outstanding and failed copy work beside
the existing queues.

## Security, Permissions, and Validation

- `size` is validated against the closed set; anything else is a 400 before
  any read.
- No new route and no new permission: access is the source's, decided by the
  code that decides it today, before a representation is chosen.
- A copy's own object path is refused by `/storage/objects/*`, and every
  path-keyed safety reader resolves it to its source.
- Child-safety: a quarantined, held or refused source refuses every size;
  Image Trace never streams a copy whose source is refused; held copies
  follow the source's claim, and authorised disposal removes them with it.

## Testing Plan

Runner commands per `docs/tests/TESTING.md` (`pnpm test`, the frontend tests,
the E2E smoke shards). Invariants, each with negative cases:

1. **Access parity**: for every sized route and every size, status and
   shared-cache eligibility equal the unsized request's (the one stated
   exception: a fallback is stricter, `no-store`) across public, private, deleted (owner
   and non-owner), taken-down, held and child-safety-refused sources; a copy's
   own object path is always refused.
2. **No size, no change**: an unsized request returns the same bytes and
   headers as before.
3. **Copy shape**: within its size's rule, never larger than its source,
   oriented, format family, transparency and animation kept; its record's
   sha256 matches the stored bytes and chains to the source's record.
4. **Lifecycle**: every destruction choke point removes pending and ready
   copies of what it removes and keeps those a claim keeps; soft delete and
   restore keep them; a worker stopped after upload but before publication,
   an upload that lands after a purge already deleted its absent path, worker
   loss followed by an empty first cleanup and then a late upload, and an
   attempt racing deletion or a hold, each leave no undiscoverable file, no
   copy of a removed source, and no published file removed by cleanup.
5. **Reports**: publication and report intake in both orders (the copy is
   either in the report's hashes or unpublished); a pending hold,
   confirmation, dismissal and authorised disposal (including a failure part
   way through) govern the source's copies, Image Trace included; an upload of a
   copy's stored bytes is matched exactly as its source's are, before and
   after removal; two different parents with coinciding crops are not linked;
   a similar picture is not matched.
6. **Backfill**: dry-run counts are right on fixtures; a second pass makes
   nothing; restored and partial rows complete.
7. **Traceability**: resized watermarked memes and marked Overhypes trace to
   their copy's record from the final file and from a metadata-stripped
   version, without a tampering report, at every marked size including the
   256 px `thumb` of a marked kind (Amendment 1); every copy carries exactly its source's visible marks.
8. **Validators and previews**: a replaced copy gets a new ETag; a fallback
   is `no-store`; an inapplicable or already-small size is a plain source
   response; `og:image` dimensions equal the delivered file's, portrait
   included, and a provisional preview carries none and is not cached.
10. **Fallback frequency**: induced timeout, failed-job and lost-enqueue cases
    are tested apart from ordinary transfer; the save delay and how often a
    first visit gets the original are measured and reported.
9. **Transfer**: browser network assertions on large fixtures, on each
   representative surface (authenticated grids included, and the first visit
   right after saving), show the sized file arriving and no hidden original;
   opening the modal or choosing Download fetches the full file.

UAT (judgement only, David): the pictures look as sharp as today at phone and
desktop width — caption clarity, framing, animation and the visible AI marks.
Measured transfer savings, added storage and backfill outcomes are captured by
Claude and reported.

## Implementation Steps

Phase 1 — the copy machinery, avatars and photo tiles:
1. Migration: `picture_copies`, the `screen_copy` kind, the
   `copy_unpublished` reason.
2. The tracing read-back experiment on real resized marked files (its result
   decides whether marked-source copies ship; see *Making copies*).
3. The copy maker, attempts and write order, recovery, path resolution for
   every path-keyed reader, destruction expansion, report-hash inclusion and
   publication ordering, Image Trace rule.
4. `size` on `/storage/objects/*` and the admin member-content route; the
   upload trigger; avatars, Library photo tiles, pickers and admin thumbnails
   use their sizes; `AdminMediaInfoForUrl` uses stored dimensions.
5. Dry run (reported), then the backfill for member uploads, with the hourly
   sweep.

Phase 2 — memes, Overhypes and link previews:
6. Triggers after meme creation and Overhype delivery; `size` on
   `/memes/:slug/image`, `/overhypes/:slug/image` and `/memes/ai-user/image`.
7. Meme and Overhype tiles, pickers, cards, heroes, pages and the reveal use
   their sizes; `og:image` uses `og` with real dimensions; Q4's meme tap if
   approved.
8. Dry run (reported), then the backfill for memes and Overhypes.

Each phase is one PR in the standard loop.

## Risks and Mitigations

- **A copy readable when its source is not.** Mitigated by construction: a
  copy has no access decision of its own and every path-keyed reader resolves
  it to its source; tests 1 and 5.
- **A copy surviving a removal, or a file left behind.** Reserved paths,
  locked publication and the destruction expansion; test 4.
- **Copies look worse, or lose a mark.** Sizes carry margin; quality measured;
  watermark read-back verified (test 7); David judges at UAT.
- **Q5's window.** Inline attempt first, fallback `no-store`, repair queued,
  frequency measured (test 10).
- **Storage growth.** Measured in the dry run and reported before writing.

## Questions for David

Q1: 1, Q2: 1 and Q3: 1 (2026-12-18) settled scope, downloads and
must-not-change.

**Q4.** A meme's page has no full-screen view: `MemePage.tsx:219` passes the
picture to `ItemPageFrame` without `onOpen`, while the Overhype page opens
`PictureModal`. Q2 assumed one exists. Should tapping a meme on its page open
the full saved picture? Recommendation (Claude and Astra agree): yes, through
the existing modal, unless the Max it for memes plan already adds it — then
that plan owns it and this one leaves the meme page's tap alone. If no, the
meme page's main picture is still sized `screen`; the maker can still
download the full file (Download is the maker's only, `itemActions.ts:49–54`),
and other viewers have no way to see a meme full size on the site.

**Q5.** May the site show the original while a smaller picture is being
made or repaired? Recommendation (Claude and Astra agree): yes, so a resizing
failure cannot prevent saving a picture. Saving may wait briefly for the
first inline attempt (its delay is measured). If it takes longer or fails,
opening the picture can use more data until the smaller file is ready,
including during the conversion of existing pictures. The fallback is
`no-store`, failures are retried, and any that cannot be fixed automatically
are reported on Queue Health. If no, the site waits for the smaller picture
before showing it, and a failed resize delays or fails the save.

## Definition of Done

- Every hit in both inventories is classified in the PR body, with the oracles
  re-run on the PR's head.
- The tests in the Testing Plan pass; CI is green.
- Dry-run and backfill counts, and added storage, are reported from the dev
  site after the sync.
- On the dev site, an avatar, a Library tile, a meme page, an Overhype page
  and a link preview each deliver the sized file (checked by response size and
  dimensions), and a meme's Download gives the full file.
- UAT passed by David.

## Amendment 1 — a 256 px thumbnail for memes and Overhypes (David, 2026-12-17, Q1: 1)

The `thumb` copy of an AI-marked picture, a meme bake or an Overhype's served
file, fits inside **256×256**, not 160×160. Member uploads keep the 160 px
`thumb` (Phase 1, unchanged). Every other size is unchanged.

Why: in Phase 1's tracing experiment (Implementation Step 2, Issue #2017) a
re-marked copy traced to its own record, with no tampering report, for 10 of
17 real memes and Overhypes at 160 px and for 17 of 17 at 256 px; `tile`,
`og` and `screen` traced 51 of 51. The seven 160 px failures, all with a
short side of 89–90 px, read no watermark at all once metadata was stripped.
Under *Making copies*, no marked copy ships at a size that does not trace,
so the choice went to David, who chose 256 px for marked kinds.

The size rule therefore depends on the source's kind for `thumb` alone; the
size's name, the closed set and the applicability table are unchanged.
