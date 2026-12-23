# A HEIC photo picked on a PC gets the framing window too (Issue #2189)

Acceptance lock: required

## Summary for David

**Problem.** An iPhone photo picked on a PC uploads, but skips the window where you move and zoom it, so you can't choose what shows in the frame.

**What you get.**
- On Profile and in sign-up, that photo opens in the same framing window as any other photo.
- The usual photo question comes first, before the photo leaves your computer, and is asked once.
- Then there is a short wait, about two seconds for a big photo plus the time to send it, while we turn it into something your browser can show. It says "Getting your photo ready…" and you can cancel.
- After that it works like any other photo: one picture saved, the framed one, counting once against the day's uploads.
- Cancel the wait, or close the window before saving, and no picture is kept and no upload is used.

**What it leaves out.** The meme builder and the Overhype page, which have no framing window.

**Questions for David.** None.

**Answered on my recommendation.**
- What's kept if you close the window before saving? Nothing, as with any other photo. Today the whole photo lands in My Photos; it no longer will. A framed picture you saved that the photo check then refuses stays in My Photos, as today.
- Can somebody open these photos all day? No. Getting one ready has its own daily limit, 5 for a free member and 10 for a Legendary (David, 2026-12-23), so nobody can tie up the server. Past it, the page says to come back tomorrow or use a JPEG or PNG.
- What if getting it ready fails? It says so, your current picture stays, and you can try again or pick another photo.

**How you'll check it.** On your PC, pick an iPhone HEIC on Profile, move it in the frame, and save. Then pick one on your iPhone, which should open in the frame straight away, as now.

**Costs and risks that are yours.** None. It adds no paid service, and everything can be undone.

## Problem

Chrome, Edge and Firefox can't decode a HEIC, so `PhotoCropEditor` cannot open it. PR #2132 answered by uploading it whole and using it unframed (`uploadUnframed`), on both screens.

## Direction

Launch Phase 17, the UX polish pass ([`PLAN_GET_TO_LAUNCH.md`](PLAN_GET_TO_LAUNCH.md) section 3): every user journey feels finished. This gives every photo type but an animated GIF the same framing step.

## Product Intent

- PI-1 [increment 1]: On Profile, a HEIC the browser cannot open reaches the framing window; what the member frames there is what is saved as their picture.
- PI-2 [increment 1]: The same in sign-up's photo step.
- PI-3 [increment 1]: While the photo is being made ready the screen says so and can be left; after leaving, nothing opens, changes or advances by itself.
- PI-4 [increment 1]: One HEIC choice stores one photo, the framed one, and counts as one daily upload. The photo confirmation is asked once, before any of the photo is sent; declining it sends nothing. Cancelling the wait, or closing the window before saving, stores no picture and uses no daily upload.
- PI-5 [increment 1]: When the photo cannot be made ready, the screen says so, the current picture stays, and the member can try again or choose another photo.

## Must Not Change

- MNC-1 [increment 1]: A HEIC the browser can open (Safari) goes straight to the framing window, with no request first.
- MNC-2 [increment 1]: A framed photo the photo check refuses still says why, and offers a different photo; the refused picture stays in My Photos and the current profile picture stays in place.
- MNC-3 [increment 1]: JPEG, PNG and WebP photos are framed as now; a GIF is sent as it is on Profile and framed as a still in sign-up.
- MNC-4 [increment 1]: Sign-up's photo step can still be skipped, the wait included.
- MNC-5 [increment 1]: The meme builder and the Overhype page take a HEIC as now: the member's own is stored as a JPEG in My Photos, and a friend's new photo is used for that one Overhype and never listed there.

## Settled Decisions

- **Scope** is David's, 2026-12-23, on Issue #2189.
- **Convert without storing.** Uploading the whole photo first, then the framed one, would keep two photos, and spend two daily uploads for one picture (Astra's finding, scope exchange). Converting and handing the JPEG straight back to the member avoids all of it, and follows from the scope: the same as any other photo.
- **Not converted in the browser.** It would ship a large decoder to every such member and need the site's content policy loosened; the server already has a tested one.
- **The preparation limit is 5 a day free, 10 Legendary** (David, 2026-12-23, lowering the 40 and 400 drafted).
- **The converter itself is unchanged**: same decoder, worker, two slots, time limit and pixel cap.
- **Affected surface**, from `git grep -n "uploadUnframed\|canSendUnframed\|<PhotoCropEditor" -- artifacts/overhype-me/src`: `ProfilePhotoCard.tsx`, `Onboard.tsx`, `profilePhotoChoice.ts`. `uploadUnframed` goes: nothing sends a photo unframed any more.
- **Built after PR #2178 merges**, which changes the same screens; its kept-photo behaviour is preserved (see *Proposed Design*).
- **Now:** the above. **Never here:** the meme builder, the Overhype page, the server's stored-upload path. **Tier:** production phase, product.

## Proposed Design

When the framing window cannot open the picked file and it is a HEIC (or HEIF, or a file Windows gives no type), the page sends it to a new convert-only route and gives the returned JPEG to the same framing window. From there the photo is an ordinary JPEG: the same save, confirmation, check, limit and refusals.

- **Only a failure to open the picked file starts a conversion.** The framing window reports a failed save of an already framed picture the same way today; the two are told apart, so that failure never converts, sends or loses a framing.
- **The confirmation belongs to one choice.** It is asked by the existing question before the photo is sent, checked by the convert route, and carried with the framed upload, where it is checked and recorded as today. Another photo, and one reopened later, asks again.
- **The converted JPEG replaces the picked file as the photo being framed.** So a photo that today's upload limit refuses waits as that JPEG with its framing (PR #2178), and reopens without converting again; and a JPEG that fails to open takes the existing "Could not process that image" path, so a conversion can never loop.
- **Each wait belongs to one choice.** Cancelling, choosing another photo, skipping or leaving drops it: a late answer does nothing.
- **A photo kept from before this change** (a whole HEIC waiting after a limit refusal) reopens through the same conversion when the member asks for it, and never by itself.
- The size check before any of this is unchanged.

## Admin/User UX Impact

- **Waiting:** in the framing window's place, a spinner, "Getting your photo ready…", and Cancel (sign-up keeps its Skip for now).
- **Ready:** the framing window, as for any photo.
- **Failed:** "We couldn't get that photo ready. Try again, or pick a different one." The converter being busy uses the shared failure words. **Past the daily limit below:** "That's a lot of iPhone photos for one day. Try again tomorrow, or use a JPEG or PNG." It has its own code, never the upload limit's, so it brings no Legendary offer and keeps no photo waiting.
- **Site paused:** refused with the shared notice before anything is sent, as now.
- The help passage on profile photos is corrected if it says a HEIC is shown centred.

## Security, Permissions, and Validation

The convert-only route takes one photo's bytes and returns a JPEG of it to the same member.

- **The same people as an upload**: signed in, verified and adult, by listing the route beside the two upload routes in the existing gate, whose rules do not change; and refused while the site is read-only. The existing guards that list every photo intake route list this one too.
- **The current photo confirmation is required**, and a missing or outdated one is refused before anything else happens.
- **HEIC and HEIF only**, by the bytes and not the claim, through the same type, size, pixel-cap and minimum-size checks as an upload, before a converter slot is taken.
- **No photo content is stored, logged or sent to any outside service.** Only a count is written, for the limit. The answer is marked never to be cached, and its embedded data (location, camera) is cut as an upload's is.
- **It is not an upload, so the safety scans do not run here.** They still stand before any photo is stored, shown to anyone or used: the framed picture passes through the unchanged upload path. The current path also converts before it scans, so no step handles unscanned bytes that does not today.
- **Its own per-account daily limit**, 5 for a free member and 10 for a Legendary (David, 2026-12-23: "How many profile HEIC photos is anyone ever going to upload?"), admins uncapped as for uploads, on the shared limiter, counted once a converter slot is held, so a busy answer costs nothing. A photo got ready counts whether or not it is then saved. It does not touch the upload allowance.

## Testing Plan

- **Acceptance** (`e2e/acceptance/heicFraming.spec.ts`, on the `acceptance-purchase` stack, whose storage double and prepared accounts let a test see what was really kept and counted): the real `phone-photo.heic` fixture in Chromium on both screens, a blank-type file included: the window opens, the framing is changed, the saved picture matches it, one photo is listed, and an account with one upload left can cancel and then still save; the question is asked once, and declining sends no photo; cancel during a held conversion and after it; a failed conversion then a retry; a refusal by the photo check; skip during the wait; a failed save after framing, with no conversion; a limit refusal of a framed HEIC that comes back framed, with no second conversion (PR #2178); the other formats, the meme builder and both kinds of Overhype photo.
- **MNC-1** is proved by a HEIC-typed file the test browser can decode making no conversion request. That is the branch Safari takes, not Safari itself; Safari is a UAT step on David's iPhone.
- **Server:** the route's gates, limit, type, size and busy refusals, the upright result, no row and no stored object, no embedded data. The converter's own tests stand.
- **Existing:** `e2e/profilePhotoCrop.spec.ts` (job `screens-member`) expects an unframed HEIC today and is rewritten.
- **Runners:** `pnpm --filter @workspace/api-server test`, `pnpm --filter @workspace/overhype-me test`, `e2e:acceptance-purchase`, and the job holding `profilePhotoCrop.spec.ts`.
- **UAT:** his PC with an iPhone HEIC; his iPhone's Safari with the same.

## Implementation Steps

1. After PR #2178 merges: the acceptance PR (this plan, its manifest, the spec).
2. Increment 1: the route, both screens, help and subsystem docs.

## Risks and Mitigations

- **A big photo on a slow line waits longer.** The wait says what it is doing and can be cancelled; the photo's bytes had to be sent before, too.
- **Two conversions at once is the server's limit**, shared with uploads. A third is told to try again, as today.

## Questions for David

None.

## Definition of Done

- Every item above is `required` and passing; none is `pending`.
- An iPhone HEIC picked on a PC is framed and saved on Profile and in sign-up.
