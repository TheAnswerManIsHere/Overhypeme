# Reel prompt builder — version 1 (prototype phase, #2235)

Short plan for a prototype's first version (`.agents/PLANS.md`): the four items are the whole plan. Scope agreed by David 2026-12-25 ("Yes, build it"), with length and timing added by him the same day.

## 1. The design question

Can David truly direct an Overhype Reel from this page, without drowning in details the engine handles better? He answers by directing real Reels in the dev app and answering `questions.json` in chat: did he feel he was directing, was the AI's first draft worth starting from, did a change produce the change he wanted, and which parts were missing or never used.

## 2. The hypothesis

The parts below are the right controls. An AI that drafts them as "clips from incredible action movies turned up to 11" gives him something worth editing. Changing one part changes mainly that part of the clip; Muse takes no seed, so a new take also varies by itself, and only the prototype can show how much.

## 3. The surface

**One admin page, "Reels", on the dev site.** David searches for a fact, any fact, active or not, and picks who stars: the example man, woman or pet. An AI drafts every part in about a minute or two. He edits any part, or asks for a new suggestion for that part alone: a new camera move leaves the jogger's reaction as it was.

**What the AI drafts.** A photoreal action scene from the fact itself, never from the fact's picture gags. It says what moves and what stays put or touching, shows the impossible act happening and never cuts over it, gives every bystander and animal something to do, moves the camera for a reason, turns the star's face to us at the moment that matters, and names the accent of any spoken line. Only words the fact itself quotes are spoken. These are suggestions; every word is his to change.

**The parts.**
- **Setup:** the place, time of day, weather and look, in broad strokes; and who else is there, animals included.
- **Outfit:** one of the outfits already designed for pictures (Issue #2281), which goes to Muse as a second picture, or his own words. A person gets the person outfits and a pet gets the pet ones. Changing the outfit leaves every other part as it was.
- **Turned up:** what is bigger than life, such as the star's build or shockwaves in the ground.
- **Three beats: the setup, the big moment, the reaction.** Each has three separate parts, in words: what happens, what each character does and says, and how the camera moves. A beat can continue the shot or cut to a new one.
- **Sound:** effects, and music.
- **Length and pace:** the whole length, 4 to 30 seconds, and for each beat quick, steady or linger. The page shows roughly how many seconds each beat gets. He never types a timestamp; the page works them out, spoken lines included.
- **Shape:** wide or tall.

**The prompt writes itself from the parts, by rule.** The finished prompt is shown and changes as he types. No AI rewrites it, so editing the lobby cannot quietly change the action. The rules carry what the bake-off taught: the star's face and hair come from the photo while the build follows "turned up"; a close crop of the face goes along when the face is small in the photo; beats are timed; a spoken line is tied to a second; no captions, no narrator, no invented speech. Music and camera are his: nothing forbids music or locks the camera.

**Before he pays.** Plain warnings, which never block: a line too long for its beat, a beat with nothing in it, no camera move anywhere, a named feeling instead of something visible. "Read it back to me" has an AI that sees only the prompt say what it pictures and what is unclear; an edit marks that reading as out of date. The render button shows the price for the chosen length, at the rate fal gives the app's own account. Checked with the app's own key on 2026-12-25: $0.04 a second, so $0.48 for 12 seconds and $1.20 for 30.

**Every take is a draft.** Muse makes one quality, 720p, so that is what every take is. The page finds the direction; it does not make the finished high-resolution Reel.

**Takes.** Rendering keeps going if he leaves the page. Every take keeps its parts, its exact prompt, the star, the length, the clip, his score from 1 to 5 and his notes. Takes of a fact are listed side by side, newest first, each naming the parts that changed since the take before and marking the changed words. "Start from this take" copies its parts back into the editor and leaves the take alone.

**Every paid click pays once.** A draft, a suggestion, a read-back and a render each send at most one paid request. A double press sends nothing more, and a request that gets no answer is never repeated by itself; he can ask again. A take is saved before anything is sent, fal's receipt is saved the moment it arrives, and an interrupted render is collected, not sent again. If the server stops between sending and the receipt, the take says it does not know whether fal has it, and nothing is resent by itself. A deliberate new take, even with the same words, is allowed.

**Dev site only, admins only.** On a published site every one of these addresses answers "not found" and the menu item is absent.

**Done when**, in automated checks: the same parts always give the same prompt, and editing one part changes only that part's words, or the times when it is the length or pace; every length from 4 to 30 gives beats that add up to it; the pushups direction David liked, its second bigger shockwave folded into the big moment, gives a prompt with its music, camera, build, ground contact and timing in it; a draft or a new suggestion for one part leaves the other parts untouched; no paid request is ever repeated by a double press or an interruption; a render that is interrupted after the receipt is collected without a second payment, and one interrupted before it is left unresolved; a published build refuses everything; a non-admin is refused; a chosen outfit is sent as its own picture beside the star's photo, its words name the right picture, and only the star wears it; the clip plays and can be skipped through; the page works at phone and computer widths. One scripted journey runs the whole experiment with pretend renders: an inactive fact, a draft, a read-back that goes out of date on an edit, a change of length whose times, sent length and price agree, two takes compared with scores and notes, and a fresh start from the older take, which stays as it was. Then on the dev site: one real draft, one read-back and one real 8-second render of the example woman in an outfit, so the photo, the outfit and the face close-up go together for the first time, about $0.50 in all, checked for sound and for the clip playing in the page.

## 4. What it leaves out

Two experiments come next, once David has clips he likes: comparing upscalers on them, and comparing swapping the star inside a locked clip with rendering again from the prompt. Also out: styles and how they bear on the camera; the narrator; approving a gag for a fact; moderation; anything members see; other engines; a member's own photo; new outfits, or uploading one; the lab's scoring of read-backs. No likeness check, no face recognition, and none of David's course text, as settled: the face close-up is a fixed crop of our own example photo. Left as ledger lines: an unfinished direction is kept in the browser it was typed in and not on the server; an unresolved take is settled by hand; a deleted fact's takes stay; the price is a number in the code.
