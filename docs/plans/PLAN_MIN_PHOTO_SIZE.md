# Plan: Minimum photo size — refuse photos too small for the AI (workstream #2018)

## Summary for David

1. **Problem.** Members can upload a photo of any size. A tiny photo gives the
   AI too few pixels to draw a recognisable person, so the Overhype comes out
   poor, and the AI check on it is a paid call that achieves nothing.
2. **What you get.**
   - A photo under 512 px on its shorter side is refused before it uploads,
     wherever a photo is uploaded: meme and library photos, friend photos for
     Someone Else, profile photos (before the crop editor opens, at onboarding
     too), and the Google picture offered at sign-in, where we check the
     picture Google actually sends us.
     The message is: "This photo is too small. Choose one at least 512 pixels
     on its shorter side."
   - The profile-photo crop editor stops zooming in once the square would
     hold fewer than 512 px of the original photo, and what it saves is never
     smaller than that.
   - In the Overhype flow, a small photo already in your library is shown
     greyed out with the same message and can't be chosen, and the flow never
     picks one for you. It still works for a plain meme.
   - We fill in the missing measurements on older profile photos, without
     changing the pictures or anyone's profile choice. Until a photo is
     measured it can't be picked for an Overhype; if it can't be measured, you
     see a "try again" message, never "too small".
   - Photos from 512 to 1,500 px upload as today, with today's low-resolution
     warning.
3. **What it leaves out.** Max it for memes (its own plan); admin tools;
   upscaling small photos; deleting any stored photo.
4. **Questions for David.**
   - **Q3: Can a small photo already in your library still be picked as your
     profile photo?** 1. No: every new profile photo is at least 512 px, as
     with an upload. 2. Yes: picking a stored photo stays as today, because
     the AI never sees that step. My view is 1, because Q1: 2 was about the
     profile photo itself, and a small one picked from the library would be
     the one profile photo still under 512 px. Astra's view is 2, reading
     Q2: 1 ("refused only when chosen for AI work") as covering it. What 1
     costs: a member who replaces a small profile photo can't pick it back
     again. Recommendation: 1.
   - **Q4: May I fill in the missing sizes on older photos in the dev site's
     database at close-out?** It writes only a width and height on rows that
     have none, and changes no picture or profile choice. A dry run reports
     how many rows it would touch first. 1. Yes; I'll show you the dry-run
     counts and ask again immediately before writing. 2. No: older photos then get
     measured one at a time as they come up in the Overhype picker, and can't
     be picked until measured. Recommendation: 1. (Production gets the same
     step, with its own go-ahead, when it is next published.)
5. **How you'll check it.** On the dev site you upload a small photo (refused,
   with the message), a medium one (accepted, with the warning), and a small
   profile photo (refused). You zoom the crop editor to its limit. You open an
   Overhype with a small photo already in your library (greyed out) and make a
   plain meme from that same photo (works).
6. **Costs and risks that are yours.** A Google picture under 512 px is now
   refused when the member accepts the offer, so they start without a profile
   photo. That follows from your Q1: 2. The test photo the automated journeys
   use is itself under 512 px. Replacing it means re-recording a few AI
   answers once, which is a small paid run; if its worst case reaches $10, I
   stop and ask first. Q4's database write is the one irreversible step, and
   it waits for your answer.

## Problem

Nothing refuses a small photo. `artifacts/api-server/src/lib/userImageUpload.ts`
only flags `isLowRes` (`longestEdge < LOW_RES_THRESHOLD_PX`, 1,500 px). Every
upload, small or not, is stored and given an AI subject check (paid) the moment
it lands (`requestSubjectCheck(objectPath, …)`, line 731), and a stored photo of
any size can be chosen for an Overhype, sent to the image engine as a reference
and checked again. A photo with too few pixels gives the engines nothing to work
with.

## Direction

Product strategy: Overhypes are AI pictures made about a member or a friend from
their photo (`docs/ai-context/product-strategy.md`). This increment makes it true
that no photo too small for the AI enters the product, and no small photo already
stored reaches the AI. It is the "elsewhere" half of David's #1566 Q5: 2; the
Max it half is `PLAN_PHASE17_MEME_MAXIT.md` (branch `claude/phase17-meme-maxit`).

## Product Intent

- A new meme, library or friend photo under 512 px on its shorter side is refused
  before it uploads, and the server refuses it too. The same holds for the Google
  picture offered at sign-in, which passes through the same pipeline.
- A new profile photo under 512 px is refused before the crop editor opens, and
  the server refuses it too. The editor stops zooming in at the 512 px limit.
  Choosing a stored photo under 512 px as the profile photo follows Q3.
- A small photo already stored can't be picked for an Overhype; the picker shows
  it greyed out with the message. It still works for a plain meme.
- Message: "This photo is too small. Choose one at least 512 pixels on its
  shorter side."

## Must Not Change

- Photos from 512 to 1,500 px are accepted and keep the low-resolution warning they
  show today.
- Profile photos already saved stay exactly as they are, as profile photos.
- Plain memes from any stored photo, small or not, work as today.
- The Max it for memes plan isn't touched.
- The size is always measured on the original photo, never on the screen-size
  copies of #2017.

## Settled Decisions

- **512 px on the shorter side, everywhere** (David: #1566 planning Q5: 2;
  this session Q1: 2 profile photos included; Q2: 1 stored small photos refused
  only when chosen for AI work).
- **Exactly 512 passes; 511 is refused.**
- **Preparing a photo in the browser never takes an eligible photo under the
  minimum.** Today's 6,000 px longest-edge cap would turn 8,000 × 512 into
  6,000 × 384. The cap now stops where the shorter side would drop under 512,
  and the server's own pixel limit still applies.
- **A photo whose size can't be read is never called "too small".** It gets a
  distinct, retryable refusal ("We couldn't read this photo's size. Try
  again.").
- **An Overhype request admitted before this change replays as it was.** The
  size refusal applies to new requests.
- **A Google picture under 512 px is refused at the offer's confirm** and the
  member stays photo-less, told why in words. Q1: 2 covers it. The check is on
  the bytes Google sends back; the app asks for `s1024-c`
  (`lib/providerPicture.ts:25`), and nothing here assumes what Google returns
  for a smaller original.
- **A photo's size, when unknown, is never treated as eligible for AI work.**
  It is measured first; while unmeasured it can't be chosen for an Overhype.
- **An animated GIF profile photo is measured by its canvas**, which every frame
  shares, so there is no frame to choose.
- **Admin tools are out of scope.** The admin source-image analyzer and render
  review take admin-supplied images, not member photos.
- **Affected-surface inventory (run at `main` df54b0f):**
  - Every upload passes `processAndStoreUserUpload` (`lib/userImageUpload.ts:569`).
    Its only callers are `routes/storage.ts` (avatar, meme, and `?purpose=friend`,
    which is the meme variant) and `lib/providerPicture.ts`. Found with
    `git grep -n "processAndStoreUserUpload\|from \"./userImageUpload\"\|from \"../lib/userImageUpload\""`.
  - A stored photo reaches the AI only through these paths:
    `uploadMemberReference` (`memberPictures/command.ts:339, 526`;
    `friendPhoto.ts:103`); `analyzeMemberPhoto` (`command.ts:506`, under
    `checkMemberPhoto` and the `/member-pictures/photo-check` route); and
    `requestSubjectCheck` (`userImageUpload.ts:731` at upload, and
    `routes/users.ts:839` for a stored photo). Found with
    `git grep -n "uploadMemberReference(\|friendReferenceUrl(\|requestSubjectCheck(\|uploadedObjectPath"`.
    The remaining `uploadedObjectPath` hits are admin render review
    (`imagePrompt/resolveRenderReviewInput.ts`, `imagePromptJobs.ts`) and the
    analysis library itself.
  - The browser has two upload paths. `uploadUserImage`
    (`artifacts/overhype-me/src/lib/image-upload.ts`) serves `FriendPhotoUpload`,
    the profile card (cropped photos, and GIFs sent unchanged) and onboarding.
    `useUploadModeration` posts to `/api/storage/upload-meme` itself, for the
    meme builder, the Library and the Overhype picker's own upload. It sends a
    JPEG without preparation and reads every 422 as a moderation refusal.
    Onboarding (`Onboard.tsx`) opens its own crop editor before uploading.
    Found with `git grep -n "uploadUserImage\|/api/storage/upload"` over
    `artifacts/overhype-me/src`. A HEIC file the browser can't decode, and any
    file whose conversion fails, is sent unchanged (`image-types.ts:45–57`).
  - Stored photos are offered for both plain memes and Overhypes by one picker,
    `MyImagePicker`, whose default choice comes from `useAutoSelectDefault`.
    Found with `git grep -ln "MyImagePicker"`.
  - Profile photos have been recorded as `0 × 0`: at upload
    (`userImageUpload.ts:644`) and by migration `0055` for older ones. Those
    rows stay in the library after another photo becomes the profile photo.
- **Sequencing with #2017:** its planned pass over existing pictures may
  measure them too. Whichever lands second finds those rows already measured
  and skips them.
- **Sequencing with Max it:** both plans use the same 512 px shorter-side
  threshold. Whichever merges second reuses the first's constant, so the product
  has one minimum.
- **Now:** the upload refusals, the crop editor's zoom limit, the profile-photo
  pick refusal, the Overhype picker and server refusing small stored photos,
  and recording profile photos' real size. **Next:** none. **Never:** upscaling
  small photos to pass; deleting stored photos.
- **Ceremony:** production phase, full loop; the backfill takes the migration
  review, and applying it to a shared database is Q4.

## Source-of-Truth Analysis

- **The minimum** is one server constant, the authority. The browser's copy is
  advisory: it refuses early, and the server decides. If Max it merges first, its
  constant is this one.
- **A photo's size** is the `width`/`height` recorded in `upload_image_metadata`,
  measured from the stored original. #2017's screen-size copies are derived from
  the original and are never measured for this.

## Proposed Design

**Measuring.** The shorter side is `min(width, height)` of the decoded image as
stored. A JPEG converted from HEIC/PNG/WebP is the same size. An animated GIF or
WebP uses its canvas: sharp's `pageHeight` when there are several frames, since
its `height` stacks the frames (`userImageUpload.ts:184`). That alone would make a
small animated GIF read as tall.

**Uploads (server).** `screenUpload`, inside `processAndStoreUserUpload`,
refuses a photo whose shorter side is under the minimum, from the dimensions it
already reads before the converter or the allowance (`userImageUpload.ts:200–212`;
sharp reads a HEIC's size too). It answers 422 with
its own code, `photo_too_small`, so no generic 422 handling hides the message.
It stores nothing, queues no subject check, starts no conversion or moderation,
and uses none of the daily allowance, as the screening comment at line 594 lays
out for the free checks. That covers memes, library photos, friend photos,
avatars and the Google picture in one place. The probe of the stored JPEG
checks again. Avatars stop recording `0 × 0`: their
real size is recorded, while `is_low_res` stays `false` for avatars, so no
warning appears where none does today.

**Uploads (browser).** One shared size check runs on the picked file before
any conversion, crop editor or request, on both upload paths: `uploadUserImage`
and `useUploadModeration`. The profile card and onboarding run it before
opening their crop editors; Profile's GIF, sent as it is, is measured the same
way. A file the browser can't decode (HEIC) is measured from the size in its
header. If the size can't be read at all, the member gets the retryable size
message and nothing is sent. A size refusal is never caught by the conversion
fallback that sends a file unchanged. Preparation, both the first resize and
any later compression pass, keeps the shorter side at or above 512. Both paths
tell `photo_too_small` apart from a moderation refusal and show the agreed
message. So does the Google offer's confirm, in words rather than a silent
failure (#1315). The HEIC header reading is checked under the site's content
security policy with an eligible and an undersized phone photo.

**Crop editor** (Profile and onboarding share it). Every zoom control is
limited to `min(MAX_ZOOM, originalShortSide / 512)` in the shared crop
calculation, so a 512 px photo frames with no zoom-in at all. The saved square
holds at least 512 px of the original. The preview snapshot is limited by area
as well as by shorter side (`photo-crop.ts`, `MAX_SNAPSHOT_PIXELS`), so a
12,000 × 2,000 panorama at its allowed zoom would export only 428 × 428 from
the snapshot. Whenever the snapshot holds fewer than 512 px for the framed
square, the export draws the same region, same still frame and orientation,
from the original instead. A deficient snapshot is never enlarged.

**Choosing a stored photo.**
- Profile photo, if Q3 is 1: `POST /users/me/profile-image` refuses a photo
  under the minimum with `photo_too_small`, and the profile card's "pick one of
  your uploads" shows small photos greyed out with the message. A photo that is
  already the profile photo stays displayed whatever its size. If Q3 is 2, this
  bullet is dropped.
- Overhype: the server refuses a small photo with `photo_too_small` at each AI
  path in the inventory, before anything is copied, checked or paid for. In the
  member-picture command that means beside the confirmation check
  (`command.ts:281`), ahead of the stored-photo engine copy at line 339, and
  again at `analyzeMemberPhoto`, the boundary every later send passes, as the
  confirmation is. `POST /users/me/uploads/subject-check` and the photo-check
  route refuse the same way rather than queueing a check. A request already
  admitted replays unchanged.
- The picker, `MyImagePicker`, takes a "for AI work" eligibility mode, used only
  by the Overhype flow. In that mode only photos known to meet the minimum can be
  selected or chosen by default. Small ones are greyed out with the message. For
  Me, the default is the first eligible photo. Someone Else keeps its current
  rules: no default, and the profile photo is not offered. In plain-meme mode
  nothing changes. The paged uploads response already carries each photo's size
  (`myContent.ts:140–190`).
- A photo whose recorded size is still `0 × 0` (Q4 not run, or a backfill miss)
  is measured from the stored original by the backfill's routine, provenance
  first, for the page the picker lists. The size is returned **without writing
  from the listing request**: `GET /users/me/uploads` is a verified read that
  support staff may open with look-only access (`middlewares/supportGate.ts:23`;
  rule 3 of `PLAN_ADMIN_USERS_SUPPORT.md` forbids even incidental writes). It is
  recorded, conditional on the row still being `0 × 0`, by the backfill or by an
  eligible member operation using that photo. While unmeasured it is not
  selectable. If measuring fails it shows the retryable
  size message. If it measures under 512, it shows the small-photo message.
- A size refusal returned to Check again or Make it is shown against the photo
  on screen. It is not folded into the existing retry prompt
  (`AiPictureFlow.tsx:237–254`).
- Plain memes and `render.ts` are untouched.

## Data Model and Migration Impact

No schema change. One idempotent backfill script records the real
`width`/`height` of `upload_image_metadata` rows stored as `0 × 0`, which are
profile photos uploaded before this change or inserted by migration `0055`. It
takes each size from the upload's provenance record where one holds it
(`provenance/records.ts`), and otherwise measures the stored object. It leaves
`is_low_res` as it is and touches no other column.

| Row state | Outcome |
|---|---|
| `0 × 0`, object readable | measured and written (new) |
| already has a size | not selected (no-op) |
| object missing or unreadable | skipped, counted, left `0 × 0`; measured at use |
| run interrupted | re-run picks up the rest (partial is safe) |

Each write is conditional on the row still being `0 × 0`, so a size recorded
meanwhile (measure-at-use, or #2017's pass) is kept. A dry run reports the
counts of selected, would-write and unreadable rows. It writes nothing. The
apply step reports selected, written, skipped and failed, and is a mutating
operational step under `test-run-contract.md`. It runs at close-out only with
David's Q4 answer and his permission again at the moment of the write, after he
has seen the dry-run counts. The count check afterwards is read-only. Nothing needs
rolling back, since it only replaces a known-wrong `0` with a measurement, but
it is still a shared-database write, hence Q4.

## Admin/User UX Impact

- One message everywhere: "This photo is too small. Choose one at least 512
  pixels on its shorter side." It is shown where each surface already shows an
  upload or choice error.
- A greyed-out photo in a picker keeps its thumbnail, can't be selected, and
  shows the message, not a silent disabled state (#1315).
- The crop editor's zoom control stops at its new ceiling.
- No moderation change: a refused photo never reaches the scans.

## Security, Permissions, and Validation

The server is the authority on every path: the upload pipeline, the profile-photo
route, the subject-check route, the photo-check route, and the member-picture
command together with `analyzeMemberPhoto`. A client that skips the browser
check gets the same refusal. No new route; no permission change.

## Testing Plan

- **The general invariant:** no photo under 512 px on its shorter side is stored
  by an upload or reaches the subject check or the image engine, and none becomes
  a profile photo by upload (by a library pick too, if Q3 is 1). Each server path in the inventory is tested at 511 and 512 px on the
  shorter side, in landscape and portrait, including an animated GIF whose stacked
  height is over 512 while its canvas is under. A refusal stores nothing, queues no
  check, and uses none of the daily allowance.
- A stored small photo still makes a plain meme (`render.ts`).
- An avatar upload records its real size with `is_low_res` false. A photo
  recorded `0 × 0` is measured at use.
- Crop: the zoom ceiling holds for every control. The exported JPEG, not just
  the preview, holds at least 512 original pixels, including for the 12,000 ×
  2,000 panorama whose snapshot is area-limited. A 512 px photo saves with no
  zoom-in. Onboarding's crop behaves the same.
- Browser: no upload request is sent and no crop editor opens for a small
  photo, on both upload paths. A size refusal is never swallowed by the
  conversion fallback, and a 422 `photo_too_small` is not shown as a moderation
  refusal.
- The warning is unchanged: eligible photos with longest edges of 1,499 and
  1,500 px, and a long narrow eligible photo, carry the same flag as today.
- AI-mode picker: unknown-size photos are never selectable or picked by default
  until measured. Listing uploads under support look-only access returns the
  measured size and writes nothing (`supportViewing.test.ts`, extended with a
  measurable `0 × 0` upload).
- The profile-photo pick follows David's Q3: with 1, a small stored photo is
  refused by `POST /users/me/profile-image` and greyed out in Profile's picker;
  with 2, both behave as today. A current profile photo stays displayed either
  way. A size refusal from Check again or Make it shows against the
  displayed photo.
- The backfill: every row state in the table, the dry run writes nothing, a
  row measured meanwhile is not overwritten, and a second run is a no-op.
- The picker in AI mode never selects a small photo by default, and plain-meme
  mode is unchanged. An admitted request replays after the change.
- **Fixtures under the minimum are replaced.** The journeys' photo,
  `scripts/fixtures/ai-baseline/photo.jpg`, is 480 × 640, and its hash keys the
  recorded AI answers for acceptance journey 7 and `photoUpload.spec.ts`. It is
  replaced by an eligible photo, and the recordings are refreshed by the top-up
  procedure (`TESTING.md`, *Topping up*), whose worst case is stated before it
  runs under the paid-run rule. The replacement keeps the acceptance driver's
  byte-equality check. Smaller success fixtures are raised: the crop test's
  150 px export, the one-pixel friend upload in `aiPictureFlow.spec.ts`, and
  the animated GIF and avatar re-encoding fixtures.
- Browser: each upload surface shows the message before sending; pickers grey
  small photos out with the message.
- Runners: `pnpm --filter @workspace/api-server test`, the frontend `vitest`
  suite, and the profile-photo crop E2E (`e2e/profilePhotoCrop.spec.ts`),
  extended (`docs/tests/TESTING.md`).
- **UAT, the judgement residue:** the message reads well where it appears; the
  crop editor's limit feels right; the greyed-out photo in the Overhype flow is
  clear.

## Implementation Steps

1. The shared minimum and the shorter-side measurement (canvas for animations).
2. The server upload refusal, and recording avatar sizes.
3. Server refusals on the subject-check and photo-check routes and the
   member-picture command (and on the profile-photo route if Q3 is 1), plus
   measure-at-use for unknown sizes, read-only on the listing.
4. Browser: the shared size check on both upload paths and before both crop
   editors, the crop ceiling and export, and the AI-mode picker.
5. The backfill script (dry run and apply) and its Post-merge verification
   entry, the apply gated on Q4.
6. Replace the under-size fixtures and top up the recordings.

One PR.

## Risks and Mitigations

- **A path the inventory missed sends a small photo to the AI.** The refusal at
  `analyzeMemberPhoto`, the boundary every later send passes, backs up the
  per-route refusals.
- **Animated GIF misread as tall:** the canvas rule and its test.
- **Browser and server disagree** (EXIF orientation, a downscaled snapshot): the
  shorter side doesn't depend on orientation, the crop ceiling uses the
  original's size, and the server decides.
- **Max it ships its own constant first:** this plan reuses it (Settled
  Decisions).

## Questions for David

- **Q3: Can a small photo already in your library still be picked as your
  profile photo?** 1. No: refused like an upload, and greyed out in the profile
  picker; a member who replaces a small profile photo can't pick it back. 2. Yes:
  unchanged. Mine: 1. Q1: 2 set a floor on the profile photo itself, and the
  library pick is the only way left to get a profile photo under 512 px. Astra's:
  2, reading Q2: 1's "refused only when chosen for AI work" as covering this
  step, which reads an existing check and starts no AI work
  (`profilePhotoCheck.ts`). Recommendation: 1. Concern C5.
- **Q4: May the backfill be applied to the dev site's database at close-out?**
  It is a shared-database write (irreversible list). It writes only width and
  height on rows still `0 × 0`, after a dry run reports the counts. 1. Yes,
  with the dry-run counts shown and permission asked again at the moment of the
  write (`agent-working-rules.md`: agreeing to an irreversible step in a plan is
  not permission when it runs).
  2. No: measure-at-use alone, so unmeasured older photos stay out of the
  Overhype picker until listed and measured. Recommendation: 1. Concern C8.

## Definition of Done

- Every invariant in the Testing Plan passes, and CI is green.
- On the dev site, a small upload is refused with the message on each upload
  surface, a 512 to 1,500 px photo uploads with today's warning, the crop editor
  stops at its limit, and a small stored photo is greyed out in the Overhype flow
  while still making a plain meme.
- With Q4: 1, the backfill's dry run and apply have run on the dev database,
  with both sets of counts in the close-out report.
