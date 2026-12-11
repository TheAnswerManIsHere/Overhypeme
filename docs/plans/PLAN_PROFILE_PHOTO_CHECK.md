# Plan — Profile photo: the Overhype photo check at upload time

Workstream: #1826

## Summary for David

**Problem.** Any photo can become your profile picture today. If it's one the Overhype check can't use (no clear face or pet, a child, a group), you only find out later, when you try to make an Overhype.

**What you get.**
- When you upload a profile photo (Profile's "Your picture" card, or the photo step when you first join), the button says "Checking your photo…" for a few seconds. A photo of one clear person or a pet becomes your picture. Any other photo is refused with the check's own reason, shown in the same place, and your current picture stays.
- Choosing an older photo from "Pick from your uploads" reads the answer that photo already got. A photo already found unusable is marked in the row and refused with its reason. Nothing new is paid for.
- If the check can't answer (AI paused, the vendor down, a spending refusal, or no answer within 30 seconds), the photo is accepted as it is today, and the Overhype step still guards. A refusal at upload that already exists, such as the safety scan during an AI pause, stays as it is.
- A refused photo stays in your Library, like every upload, so it can still be a meme background (Q5: 1), and the refusal says so.

**What it leaves out.** Existing profile photos and the Google picture copied in at sign-up (next: a prompt to replace one that won't work).

**What it says when it refuses** (your Q5 answer, my copy):
- A new upload: "Sorry, we can't use this as your profile picture: {reason}. We've saved it in your Library, so you can still use it in a meme. Try a photo with one clear face, or a pet."
- A photo that looks like a child: "Sorry, we can't use this as your profile picture: it looks like it shows a child, and we only make pictures from photos of adults (or pets). We've saved it in your Library. Try a photo of yourself."
- With no reason given: the first message without the reason.
- An older photo picked from your uploads: the same message, without the "saved it" sentence, because it's already in your Library.

The {reason} is the photo check's own short description of what it saw, for example "no clear subject" or "multiple subjects".

**How you'll check it.** Automated checks cover both upload screens and choosing saved photos: person, pet, refused, a slow or failed check, and your current picture kept. In UAT you upload a photo with no one in it on the dev site's Profile page and judge one thing: whether the "Checking your photo…" message and the refusal's wording make it clear what happened and what to do next.

**Costs and risks that are yours.** None. No new AI spend: the check already runs on every upload today, and UAT's one upload costs about $0.002.

## Problem

A member's profile photo is the identity source for "Me" Overhypes. Today an
uploaded profile photo gets the subject check in the background
(`userImageUpload.ts`, the fire-and-forget `requestSubjectCheck`), but nothing
reads the answer before the photo becomes the profile picture. The member meets
the refusal (`photo_unusable`) only on the Overhype page.

## Direction

Launch readiness: a member's photo should work for the product it exists for.
`docs/ai-context/product-strategy.md`: Overhypes are made about you or a
friend, and the profile photo is "you".

## Product Intent

1. Setting a profile photo by upload (Profile's photo card, and onboarding's
   photo step) waits for the same subject check the Overhype step uses
   (`verdictOf`, `lib/photoSubjectCheck.ts`). A photo the check finds unusable
   (no clear person or pet, a plain child, the stored reasons) is not set as
   the profile photo, and the member reads the check's own reason at that
   moment, in the place they chose the photo. A pet photo is accepted (Q1: 1).
2. While the check runs, the member sees that it is checking
   (`async-ui-status.md`), never a frozen button.
3. When the check cannot run (AI paused, the vendor failing, the member's
   spend gate refusing) or does not answer in a bounded time, the photo is
   accepted and set, and keeps today's behaviour: a later check, with the
   Overhype step still guarding (Q2: 1).
4. Choosing an older upload from "Pick from your uploads" applies the same rule
   using that photo's stored check result, with no new paid call. A photo
   already found unusable cannot be chosen and says why. A photo with no
   stored verdict is accepted, as in 3 (Q3: 1).

## Must Not Change

- No new AI spend: at most the one check per uploaded photo that is already
  paid today.
- The photo-confirmation requirement and its refusal stay as they are, and
  nothing is sent to an outside service without it.
- The Overhype step's own check and its refusals stay as they are.
- An existing profile photo is never removed or changed by this work, and a
  refused new photo leaves the current one in place.
- Google's picture copied in at sign-up is unchanged (Q4: 1).
- Remove my picture, GIF avatars and the crop editor keep working.

## Settled Decisions

- Q1: 1, Q2: 1, Q3: 1, Q4: 1 (David, 2026-12-11), as in Product Intent.
- Q5: 1 (David, 2026-12-11): a refused photo stays in the Library, and the
  refusal says so. His copy, which he left for me to rewrite: "Sorry, we can't
  use this as your profile picture because {reason} but we've saved it in your
  photo library for you." 
- The verdict is the existing person / pet / unusable one (`verdictOf`); no new
  criteria. A `failed` state, including `failed` with `lasting`, is not an
  unusable verdict: Q2 accepts it.
- Q2 governs the subject check only. Upload refusals that exist today stand,
  including an upload refused because its safety scan cannot run during an AI
  pause (`decisions.md`, 2026-12-02, *The AI pause*: "an upload that needs a
  safety check is refused, never let through").
- Affected-surface inventory. The class is "a member-chosen photo becomes the
  profile photo". Oracle: `git grep -n "profile-image" -- artifacts/overhype-me/src`
  returns `ProfilePhotoCard.tsx` (upload and pick) and `Onboard.tsx` (upload),
  all three through `POST /users/me/profile-image`. `git grep -n makeProfilePhoto -- artifacts`
  returns the endpoint and `providerPicture.ts` (Google's copy, out of scope
  per Q4). So the selection endpoint is the one place the rule is enforced,
  and the shared setter `makeProfilePhoto` is not changed.
- Now: intents 1–4. Next: a nudge for members whose current photo is
  unusable; checking Google's copied-in picture. Never (this work): new
  photo-quality criteria.
- Ceremony tier: production-phase product code, full loop. Not a sensitive
  subsystem (`overlay-declarations.md`): this reads the photo check's stored
  verdict and changes nothing in the visual pipeline.

## Proposed Design

**Admission finishes before the upload answers.** For the avatar variant only,
the upload pipeline awaits `requestSubjectCheck` (admission plus queueing:
database writes, never a vision call) before it returns the object path. So by
the time a client can name the photo to the selection endpoint, its check is
`pending`, or already has a verdict, or was not admitted. `requestSubjectCheck`
never throws, so the upload's success does not depend on it. The meme variant
keeps its fire-and-forget call.

**The selection endpoint enforces, from the stored check only.** In
`POST /users/me/profile-image`, after the existing ownership and confirmation
checks and before `makeProfilePhoto`:
- the photo already being the member's profile photo is today's no-op,
  unchecked (Q4);
- otherwise read the stored check (`readSubjectCheck`). While it reads
  `pending`, re-read it on a short interval for at most **30 seconds**
  (`PROFILE_PHOTO_CHECK_WAIT_MS`). The check runs on the fast job lane (2 s
  tick) and takes a few seconds, so 30 s covers it with room, and stays well
  inside a request the browser will wait for;
- `checked` unusable → refuse with 422, `{ error: <the profile refusal>, code: "photo_unusable" }`,
  and change nothing. The profile refusal is its own wording (Q5, the
  Summary's four messages), composed from the verdict's parts: the vision
  check's warnings as the reason, the child reading as its own sentence. It
  never reuses the Overhype step's sentence, whose copy is unchanged. Whether
  it says the photo was saved is decided by whether the photo was uploaded in
  this flow, which the client passes (`justUploaded`); the flag changes only
  the wording, never the decision;
- `checked` person or pet → set, as today;
- still `pending` at the bound, `failed`, or `unchecked` → set, as today
  (Q2, Q3).

The endpoint never admits or requests a check, so it cannot cause a paid call:
a picked older photo is read only (Q3), and a fresh upload's one check was
admitted at upload. The success body adds `subjectCheck` (`"passed"` or
`"not_checked"`), so a test, and a later nudge, can tell a pass from an
acceptance without a verdict. A verdict that lands after the bound changes
nothing already set: the setter is not involved in recording verdicts.

**The client.** The Profile photo card and onboarding's photo step show
"Checking your photo…" on their busy control while the selection call runs
after an upload (for a cropped photo that control is the crop editor's busy
label, today "Uploading…"; for a GIF and a picker choice, the card's own), and show a refusal's reason in the error slot they already
have (the crop dialog's error for Profile, `photoError` in onboarding). The
current picture stays. The picker reads `subjectCheck` from the uploads
listing it already fetches, and marks a thumbnail whose check is unusable (a
visible mark plus its reason as the title). Choosing it shows the server's
refusal in the card's error slot.

**After a refusal the photo lists are reconciled.** An upload that succeeded
but was refused as the profile photo still refreshes the picker and the
Library (today they refresh only on a successful selection, and the app turns
off refetch on window focus), so the refused photo appears there, marked. A
refused pick refreshes the picker too, so its thumbnail shows the verdict that
refused it. The current profile picture is unchanged either way.

## Admin/User UX Impact

- Profile's photo card: the "Checking your photo…" state; the refusal reason;
  an unusable mark on picker thumbnails.
- Onboarding's photo step: the same state and reason; the member can choose
  another photo or skip, as today.
- Copy: the four refusal messages in the Summary; the Overhype step's copy is unchanged.

## Security, Permissions, and Validation

There are no new routes and no new privileges. The guard runs after ownership
and confirmation, so a photo that is not the member's, or not confirmed, gets
today's refusal first. The wait is bounded per request and holds no lock or
transaction while it waits.

## Testing Plan

Invariants, each proved by an automated test:
- a person and a pet verdict are set;
- an unusable verdict is refused with its reason, and the previous profile
  photo is unchanged; each of the four messages is produced in its case;
- a pending check that resolves within the bound is honoured (both outcomes);
- a pending check still pending at the bound is accepted (with the bound
  injected short);
- `failed`, failed-lasting and unchecked are accepted;
- the selection endpoint makes no vision call, in any state;
- an avatar upload's response comes after admission: the stored check
  immediately after upload reads `pending` (or a verdict), never `unchecked`;
- re-selecting the current profile photo is a no-op whatever its verdict;
- Google's copy is unaffected;
- frontend: the checking state shows, and a refusal shows its reason and keeps
  the picture, on both surfaces; the picker marks an unusable thumbnail; after
  a refused upload the refused photo appears in the picker, marked (the
  connected upload-then-pick journey); crop, GIF and Remove my picture still
  work.

E2E: the existing profile-photo flows still pass, with the check stubbed to
`person`.

## Implementation Steps

One increment, one PR: the upload's awaited admission, the endpoint guard, the
two client surfaces and the picker mark, with their tests.

## Risks and Mitigations

- **A slow check holds the request for up to 30 s.** The control shows it is
  checking, and the bound accepts rather than fails.
- **Upload latency rises by the admission's database writes**, a few
  milliseconds.

## Definition of Done

Intents 1–4 hold on the dev site through both surfaces. The tests above pass in
CI. The PR carries its UAT section.
