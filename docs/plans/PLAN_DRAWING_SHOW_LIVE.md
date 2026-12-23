# The playful drawing animations go into the real drawing screen

Workstream: #2046
Acceptance lock: required

## Summary for David

1. **Problem.** While their picture is drawn, a member waits about a minute with an animation they can only watch.
2. **What you get.**
   - The five animations you approved in the lab (A, C, D, E, F), on the real drawing screen, in place of the eight there now. Nobody sees one twice until they have seen all five, including members who have already made pictures. Each member gets their own order of the five, which then repeats.
   - Each answers touch and tilt, has its own music and touch sounds, and vibrates where the phone allows it.
   - Sound is on from the start, with a mute that is remembered. Where the phone needs a tap first, a clear button asks for it. Everything fades out when the picture is ready.
   - The animation follows the real progress and opens into the member's own picture, in all three shapes. A pet's picture never shows a human figure.
   - A phone that can't keep up gets a lighter version, then a still image. A member with reduced motion turned on gets the still image.
   - The music comes from our own site as small files. A slow connection never holds up the animation or the picture.
   - The lab page, the unused lab code and the eight old animations are gone.
3. **What it leaves out.** The small in-progress tiles in the Library and the meme builder stay as they are.
4. **Questions for David.** None.
5. **Answered on my recommendation.**
   - Does a finger on the animation scroll the page? No, it plays; the page scrolls from anywhere outside it, as in the lab.
   - Does the still image have music? Yes, with the same mute, because sound is on from the start for everyone.
   - Where do the hidden-reward messages appear? On their own line, so the usual phrases are never covered.
   - What if the finished picture is slow to load? The animation holds until it arrives, and Continue appears at its usual time either way.
   - What about a member who muted it and is playing their own music? Nothing of ours starts, so their music isn't interrupted.
6. **How you'll check it.** On your iPhone, make pictures until you have met all five. Judge whether they still feel like the ones you approved, whether the music and touch sounds suit them, whether F rolls the right way, and whether the opening into your picture lands. You'll also try the tilt button, the tap vibration, and sound with the silent switch on.
7. **Costs and risks that are yours.** A handful of real pictures for your check, well under the paid-run stops. No recording goes into the public repository until we have checked and recorded the rights to use and distribute it that way. If one needs replacing, you'll hear the replacement before it ships.

## Problem

`DrawingProgress.tsx` deals one of eight 2D canvas animations (`show/animations.ts`). They take no input and make no sound. David chose five replacements over six lab versions (`show-lab/questions.json`), which only the dev server serves.

## Direction

David, session chat: "turn a 60 second waiting period into a fun, joyful experience that tells the story of progress while allowing interaction and playfulness." This increment makes that true for every member picture. `docs/ai-context/product-strategy.md`: Overhypes made about the member or a friend, on credits.

## Product Intent

- PI-1 [increment 1]: while a picture is drawn, the drawing screen shows one of the five approved animations, moving, and none of the eight old ones.
- PI-2 [increment 1]: any five consecutive pictures of a member show five different animations, wherever in their history the five start.
- PI-3 [increment 1]: each of the five answers a drag, a tap, and the phone being tilted on each axis, muted or not.
- PI-4 [increment 1]: with sound allowed, music plays from the start of the wait and a touch adds its sound; everything is silent once the picture is ready, and when the member leaves the screen.
- PI-5 [increment 1]: a mute control silences the show, and is still muted for the next picture and after a reload.
- PI-6 [increment 1]: where the browser needs a tap before sound or tilt, one clear button asks for it, and one tap on it starts whatever was waiting.
- PI-7 [increment 1]: on ready, the animation opens into the member's own finished picture, filling the frame in portrait, square and landscape.
- PI-8 [increment 1]: a picture of a pet never shows a human figure.
- PI-9 [increment 1]: a device that cannot keep up gets lighter versions in turn and then a still image, and a browser without WebGL gets the still image at once; the phrases, bar and finished picture still work.
- PI-14 [increment 1]: a member asking for reduced motion gets a still image, with the phrases, bar and finished picture still working.
- PI-10 [increment 1]: the music is served by our own site; when it is slow or fails, the animation, the picture and Continue are unaffected, and late music joins where it would have been.
- PI-11 [increment 1]: where the browser offers vibration, a touch on the show vibrates.
- PI-12 [increment 1]: play uncovers hidden rewards (a long press and a shake among them), shown beside the usual phrase, never in place of it, with no score.
- PI-13 [increment 1]: play never makes the picture look nearer: at the same moment of the wait, the bar and the animation's own sign of progress stand where they would have untouched.

The removal of the lab, the losing code and the old animations (scope, item 8) is not something a member can do, so it is in *Definition of Done*, checked mechanically.

## Must Not Change

- MNC-1 [increment 1]: Queued, Drawing and Ready are the server's states; only the server's `done` completes the bar, starts the reveal or shows Continue.
- MNC-2 [increment 1]: the guide text, "Usually takes" line, phrases, bar, "Taking longer than usual" and "Couldn't check, retrying" appear when and as they do today.
- MNC-3 [increment 1]: Continue appears after the reveal time and moves on by itself after its 10-second countdown.
- MNC-4 [increment 1]: leaving and returning, or switching between two pictures being drawn, shows each picture's own animation at its true point, and never another picture.
- MNC-5 [increment 1]: the phrase set a picture is dealt is the one it is dealt today.

How pictures are made, charged, moderated and stored, and the Library's and builder's in-progress tiles, are outside the diff: no server file and neither of those components changes.

## Settled Decisions

- **Five animations, their look, motion, touch, tilt, music and sounds as accepted** (David, Q48–Q50, and version 6 for F's tilt). `show-lab/questions.json` holds every answer; those answers say what must not drift. Its content moves into this section's *What the lab settled* so that it survives the lab's deletion.
- **Live WebGL, not video** (Q4: 1). **A toy with hidden rewards, no score** (Q7: 2). **Orange and gold, one cool accent, the reveal drifting to the picture's colours** (Q8). **Sound from the start, mute remembered** (Q10: 1). **Tilt invitation on iPhone** (Q12: 1). **A track per animation** (Q43).
- **One implementation increment.** Astra's scope exchange and mine agree: splitting by animation would mix old and new shows and complicate the deal.
- **The deal for animations becomes the member's first shuffle of five, repeated.** Card `order[ordinal mod 5]`, with `order` from the existing seed. Any five consecutive ordinals are then five different cards from any starting point, which a reshuffled cycle cannot promise a member whose next ordinal is mid-cycle (seed 0, ordinal 3 gives `C F C`: Astra's run of the current function). The cost is that the order repeats after five. A picture with no ordinal keeps today's rule, the last card. The phrase deal is untouched.
- **The audio ships as hashed build files of the web app, not object storage.** "Our own storage" in the scope means never the generator's links. A build file is on the same origin (the enforced policy's `connect-src` admits only `'self'` and named third parties, and decoding needs `fetch`), is cached for a year by the existing server, is identical in development, tests and production, and needs no bucket provisioning. The site serves these files publicly either way, so their presence in the repository discloses nothing further.
- **C's electricity stays independently responsive to touch; how its file ships waits on its rights.** The proposal is to pack it with C's music. ElevenLabs' terms (Exhibit 4, section 2, last updated 18 December 2026) allow use inside applications but not output made "available as isolated audio files or samples", and packing alone does not settle that. If the terms do not support that distribution through the site and a public repository, use a delivery they do permit, or replace the effect under the replacement rule. The approved interaction stays, and David hears any replacement before it ships.
- **Licence before commit.** Git history keeps a file for good, so no recording is committed until its terms are recorded in the PR body and `docs/ai-context/decisions.md` (six recordings: five Lyria tracks and one ElevenLabs effect, all made on fal). The record covers both uses: playing them in the product, and their files standing in a public repository. If only the second is a problem, the storage changes before an accepted track does. Read so far (2026-12-23): fal's FAQ says models with its "Commercial use" badge are available for commercial use, and both models carry it; no page read names a separate Lyria licence or reaches fal customers by name.
- **Class sweep.** `git grep -nE "ANIMATIONS|show/animations|data-animation"` outside `show-lab` returns `DrawingProgress.tsx`, `show/animations.ts` and two test files: the old animations have one production caller.
- **Ceremony:** production-phase feature. Not the visual pipeline the overlay marks sensitive (planner, compiler, render policy): this draws a waiting screen. No schema, route, permission or payment change.
- **Now:** everything above. **Next:** the same shows on the small tiles; more animations. **Never:** a score, or play that seems to make the picture faster.

### What the lab settled

- Tilt must be obvious on both axes yet slow; the ink in D and F never races, and F's core rolls to the lowered side.
- Sound is subtle and low: no high-pitched interaction sounds, touch sounds carry no notes, and only C's electricity may be bright, heard only while a finger is down.
- E's tap and drag are dramatic. C's electricity plays with its lightning. Shaking gives a surprise.
- A steady 30 frames a second is good enough to stay animated.
- Turning the phone never restarts the animation.
- Music plays through the iPhone's silent switch, as a video would.

## Source-of-Truth Analysis

Progress has one source: `at()` in `DrawingProgress`, from the server's clock and the stored pacing. A show receives it as read-only input each frame. The bar's value is passed as it is; the old canvas's `bar / 0.97` is dropped, because the shows were tuned to the bar itself. The show's own clock drives motion only.

The figure is the server's `figure` field, which covers a friend's pet.

## Proposed Design

**Shape.** The surviving lab modules become a `show/` runtime owned by React: one component mounts a show for one `attemptId` and disposes of everything on unmount. The show code and its music load on demand, only for the dealt show, so no other page pays for them. Until the code arrives the frame shows the still image, and a failed load leaves it there.

**The finished picture is a late arrival.** A show starts with no picture and is given one once: the loaded image and its five dominant colours, computed on our side from a small copy. Until then the reveal stays at zero, whatever the server's state. When `done` has arrived but the image has not, the show holds at full; when the image never loads, or there is none, it stays held. A late image never resets the existing completion clock (2.4 seconds, none under reduced motion, then the 10-second countdown), whether it lands mid-reveal, after Continue appears, or never. A show's code or image that arrives after a switch of attempt is dropped; the existing `key={attemptId}` is the boundary. Layout of a figure never depends on the picture's crop, and the crop is computed from the real picture's proportions, not the lab's fixed 540 by 960.

**All three shapes.** Each show is laid out for the frame it is given. D's figure and A's and E's vessels must read in landscape without being stretched or cut.

**Sound is an addition to a show, never a condition of it.** Each animation starts, runs, changes quality and accepts input without an audio context; sound attaches when it is available. Muting, unmuting and granting permission never restart the animation, and a sound system that fails or is missing leaves the animation and touch working. The lab's shows are not built this way (each builds its sound while starting), so this is a real change to all five. A show owns its sound connections until it is disposed of: the lab's shared Astra bus disconnects itself when its last note ends, which silences later taps in E and C, and that goes.

One audio context per mounted show.
- It is created only when not muted. A muted member's own music is never interrupted, because nothing of ours claims the phone's audio. Unmuting is a tap, so it can create it then.
- The member's tap on the button that ordered the picture often still counts as permission. The show tries to start; if the browser holds it, the invitation appears. Any touch on the show also starts it.
- Music position is a function of elapsed show time, so late music joins where it would have been and a return resumes mid-track.
- Ready fades everything to silence, and nothing starts after it: not a late recording, a permission answer, or a return from a hidden page. Unmount, a switch of attempt and a hidden page stop or suspend it. A load or permission answer that lands after unmount starts nothing.

**The invitation.** One button over the show, reading as a button (David's version 3 note). It appears only when sound or motion is waiting on a tap, asks for both in the same gesture, and goes away once answered, whatever the answer. A refusal leaves touch working. It does not come back for that show.

**Tilt.** Tilt listeners exist only while a show is mounted and animated, and reading motion never leaves the page.

**Vibration.** `navigator.vibrate` where it exists; on iPhone the switch-label surface from the lab, which ticks only on a real tap. The surface is hidden from assistive technology and unreachable by keyboard.

**Messages.** A hidden reward shows for about three seconds on its own reserved line, so nothing moves and no phrase is replaced. It is not announced by screen readers: the section is a live region for status, and a joke is not status.

**Stepping down.** The lab's ladder as it is: full, lighter, lightest, still. It steps only on a sustained rate below 20 frames a second. No WebGL, a lost context or a show that throws goes straight to the still image, on a fresh canvas. The still image shows progress and paints the finished picture at the end, as reduced motion does today.

**Touch and scrolling.** A touch that starts on the show belongs to it. The frame keeps today's sizes, so there is page to scroll beside, above and below it.

**The recordings.** Trimmed to the part that can be played, encoded at a rate chosen by ear and spectrum, at most 600 KB each. Levels are evened when the files are made, not on the member's phone. Loop points are measured again on the shipped file.

**Removed in the same PR.** `show-lab/` in full, `show/animations.ts` and its tests, and the lab's test hooks.

## Admin/User UX Impact

| State | The frame | Sound |
| --- | --- | --- |
| Code still loading, or failed to load | still image | none, then music if it loads |
| Queued or drawing | the dealt show | its music, touch sounds |
| Waiting on a tap | the show, with the invitation | none |
| Longer than usual | the show keeps building | loops |
| Ready, picture loaded | reveal into the picture | fades to silence |
| Ready, picture late or missing | the show holds; Continue as today | fades to silence |
| Reduced motion, no WebGL, too slow | still image, then the picture | music, same mute |

The mute control is a labelled button showing its state, reachable by keyboard, over the frame's corner. The canvas stays hidden from assistive technology; the phrases and stages carry the meaning, as today.

## Testing Plan

**Acceptance** (merges first, `e2e/acceptance/drawingShow.spec.ts`, registered in `e2e/lanes.json` under the dev stack's `acceptance` job): one or more tests per item above, driving the real route from fact page to Continue against typed API answers. What a browser cannot show directly is observed at the browser's own boundary, never through a hook in the product: pixels of the frame, loudness reaching the audio output, `navigator.vibrate` calls, dispatched device-orientation events, a stubbed motion-permission prompt, a missing WebGL, a controlled frame clock and random source, a held or failed audio request.

A test must be able to fail for the reason its item exists:

- **Touch and tilt (PI-3)**: two runs at the same progress, time and random seed, with and without the input, for each show and each axis. An animation that merely moves does not pass.
- **Sound (PI-4, PI-5)**: the touch sound is compared with an otherwise identical untouched interval, because music, or a show's own low roar, can sound by itself; C's electricity is checked with its recording available, and stops when the finger lifts; two taps far enough apart that the first has ended must both sound; the five shows ask for five different recordings; the fade ends in silence that lasts. A show that starts muted must animate, make no audio context, and sound once unmuted without restarting.
- **The pet (PI-8)**: the show that draws a figure, with the server's pet figure, a friend's pet included, against evidence that depends on shape, plus a capture.
- **The picture (PI-7)**: fixtures distinguishable by colour and quadrant, in all three shapes; an image arriving mid-reveal, after Continue, never, and after a switch.
- **Stepping down (PI-9)**: frame timings are driven on purpose. 30 frames a second stays animated; a sustained poor rate takes the lighter steps in turn; the still image stays still and still ends in the picture.
- **Rewards and honesty (PI-12, PI-13)**: a long press and a shake each bring a message while the phrase stays; the visual cue of progress is compared at matched progress with and without vigorous play.

**Unit**: the deal's five-in-a-row invariant over many seeds and every starting ordinal; the phrase deal unchanged against recorded values; the reveal never starting without both `done` and a picture; the ladder; the playhead; the invitation's states; the mute's memory, storage refused included. The existing tests that hold progress to the frame's own instant (Issue #1896) are kept and pointed at the new runtime.

**Enforced policy**: one check in the `csp` job that a show runs and its music loads under the site's real policy.

**Size**: a build check that the recordings are within their limit and that the show's code is not in the first page load.

**UAT**: only what a person can judge, as in Summary item 6, on David's iPhone, plus the iPhone-only behaviours no test browser has: the tap tick, the motion prompt and sound through the silent switch.

Commands: `docs/tests/TESTING.md`; `pnpm --filter @workspace/overhype-me run e2e:acceptance`.

## Implementation Steps

1. **Acceptance PR**: this plan, `.agents/acceptance/drawing-show-live.json`, the spec and its helper. Each item's starting state is what the acceptance run on today's product shows, not a guess. The lock gives one state to a whole item, so every test mapped to an item must satisfy the same state; guarantees with different starting states are separate items (PI-9 and PI-14 are split for this). In a combined journey, what exists today must succeed before the pending obligation begins.
2. **Licence record**, before any recording is committed. A replacement track, if needed, is made under the paid-run rule and heard by David before it ships.
3. **Implementation PR, increment 1**: the runtime, the five shows, the recordings, the deal, the drawing screen, the removals. `/simplify`, then the review loop.
4. **Close-out**: merge, sync the Repl, live check, David's UAT.

## Risks and Mitigations

- **A phone gets hot or slow.** The ladder, a capped pixel density, and no drawing while the page is hidden.
- **A show drifts from what David approved while being hardened.** The lab stays on `main` until the implementation PR, so each show is compared with its lab original at the same moments, and David's UAT is the last word.
- **The generator's links expire.** The originals are held in this session's workspace today and are fetched again and checked before the licence step; if one is lost it is replaced as a licence failure would be.
- **Going back.** Nothing is stored and no route changes, so there is no data to recover. The first answer to a fault is a corrective PR that keeps the lock. Reverting the whole implementation PR would also undo the promotion of its acceptance items, which is an amendment both assessors must agree to.

## Questions for David

None.

## Definition of Done

- Every acceptance item is `required` and passing on `main`.
- `git grep -n "show-lab"` finds no code, only history in `docs/`, and `show/animations.ts` is gone.
- No generator address is in the repository's code (`git grep -n "fal.media" artifacts/overhype-me/src` is empty).
- The six recordings' terms are recorded, with source and date.
- A member can exercise all of it on the dev site, and David's UAT has a verdict.
