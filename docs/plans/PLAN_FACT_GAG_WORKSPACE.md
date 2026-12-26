# One workspace for a fact's picture gags and video gags — version 1 (#2235)

Short plan: the four items are the whole plan. The scope is David's message of 2026-12-25. Fable, Astra and Claude each designed the screen separately; where they agreed it is below, and where they differed the choice is named.

**It covers more than the Reels prototype:** it replaces the picture-gag editor in Facts and Moderation too, on the published site as well, where only administrators see it.

## 1. The design question

When an admin opens a fact, from Facts or from Moderation, can they always see what they are working on and what it produced, without hunting or scrolling back and forth? David answers by taking real facts through it on his computer, tablet and phone, and answering `questions.json` in chat.

## 2. The hypothesis

Work on a gag is one loop: change the words, make the result, look, change the words again. So the result stays in view while the words scroll, one gag is on screen at a time, and the buttons never move. Picture gags and video gags are the same loop, so they share one screen.

## 3. The surface

**Full screen, from both places.** Opening a fact in Facts or a review in Moderation fills the whole screen; the window, its dimmed border and the side menu are gone while it is open. Closing returns to the same place in the list. The address names the fact and the gag, so a refresh or a shared link comes back to it. The whole fact stays one tap away when it is too long for the top line. The Reels page and its menu entry go; its old address leads to the fact in Facts, or to its review when it is still in Moderation.

**The gags screen.** It replaces Moderation's *Gags and renders* step, and the fact's *Gags* and *Renders* tabs become one *Gags* tab. Both use the same screen.

- **On a computer, three columns.** Left, a short list: *Pictures 1, 2, 3* and *Videos 1, 2, 3*, each with its first words, its state (being edited, drawing, approved, what is missing) and an Add button. Middle, the words of the chosen gag. Right, the result: the picture or clip, as large as fits, never scrolled away.
- **On a tablet held sideways,** the list becomes one row across the top, with words and result side by side.
- **On a phone or an upright tablet,** the list is a row, the result is pinned under it, and the words scroll below. While he types, the result shrinks to a small preview; a tap opens it full screen.
- **Two things scroll at most:** the words, and the details under the result. Text boxes grow with their text, so nothing scrolls inside a box.
- **One fixed bar at the bottom** holds the actions: Save, then Draw, or Render with its length and price, then Approve or Choose, and the fact's own next step.

**The words.** A picture gag shows its scene, bubbles and description. A video gag shows all its parts on one page with links that jump to each: who stars, Setup, Outfit, Turned up, the three beats, Sound, Length and shape. Each part keeps its own "New suggestion", and the warnings stay. All parts stay open, because David's best take came from keeping them consistent. The AI's ideas or draft are what an empty gag offers first, and fold away once there are words. Instructions, name tokens, the exact prompt and technical records move behind small buttons.

**The result.** For a picture, three small tiles above it pick the male, female or pet star and show which are approved. The result says which picture it is: the one being worked on, the one members see, or the one waiting to replace it. For a video, "Read it back to me" sits beside Render and answers under the clip, and goes out of date on an edit. When the words have changed since the result was made, the result says so plainly.

**Versions.** One strip of thumbnails under the result holds every render or take of this gag, newest first. A tap shows one. "Compare" starts with the newest and lets either side be changed, with the changed words marked. "Use these words" brings its words back and pays for nothing. Looking at an old one never approves it. The full record of a render, deleting one, and removed gags stay where they can be reached. No scores and no notes; what David already wrote is kept in the database.

**The picture tools all stay.** The face cut-out beside the approved male picture, drawing the missing female and pet pictures together, descriptions and their approval, publish and discard: each keeps what it does.

**Switching is safe.** Moving to another gag keeps unfinished words and work in progress. An AI answer that arrives later goes to the gag that asked for it, and never replaces newer typing silently. A save that fails or clashes keeps the words and says what happened. A render whose reply was lost is looked for, not bought again.

**A chosen clip.** Fable's and Astra's designs both asked for this, Claude agrees, and David did not ask for it: each video gag can have one chosen take, picked by him, so coming back shows the right clip. Nothing requires it. A new take never replaces it. Choosing publishes nothing and blocks nothing.

**Video gags are saved with the fact.** Up to three a fact, saved as he types and not in one browser. One new table holds them, and each take belongs to one. Existing takes move to *Video 1* of their fact, unchanged, with its words from the newest take. A different unfinished direction still held in a browser is offered back, never applied by itself. Rejecting or deleting a fact works as it does today.

**Everything else in the two screens** keeps what it does and gains the room: Triage, Analysis, *Approved Renders* (the final check, with hashtags and face cut-outs), Overview, Analysis and taxonomy, History. Reject opens its reason from a button on the bar instead of sitting under every step. The note to the member stays available for approving as well, and one typed while rejecting is not sent on an approval. Previous and Next stay.

**The drafts.** The AI's new instructions ship with this: physics as cause and effect, one consistent story, bystanders' short shouts.

**What must not change:** the rules for what lets a fact go live, and the server that enforces them; what members see; the moderation keys; the question before unsaved picture edits are lost; nothing paid starting by itself or paying twice; the video half existing on the dev site only.

**Done when,** in automated checks: a fact opened from either place fills the screen at computer, tablet and phone sizes, with no sideways scrolling; with a long fact, six gags and the longest direction, the field being typed in, a useful preview and the main button are on screen together at every size, and at the height a phone's keyboard leaves; the same holds for a picture gag from scene to description, drawing and approving; the moderation keys act on the gag on screen, and never buy a video or approve a picture that is not showing; unsaved picture edits still ask before leaving, and switching between gags loses nothing; a video gag typed on one browser is there in another; two windows editing the same video gag cannot silently overwrite each other; a fourth video gag is refused; an existing take is found under its fact after the move; every existing picture tool named above works from the new screen; a take rendered, a lost reply followed by switching away and back, a deliberate second one with the same words, a compare and "Use these words" work end to end with pretend renders; the published site shows picture gags in the new screen and nothing about video; the existing moderation, gag and publishing tests still pass, changed only where they name the old layout. Then on the dev site: David's three takes are under fact 32, and one real draft from the new instructions reads well.

## 4. What it leaves out

Requiring a video gag before a fact goes live; showing a clip to members; upscaling; swapping the star in a finished clip; styles; the narrator; a member's own photo. The look of the Facts and Moderation lists. New picture-gag features: this changes how the flow is laid out, not what a picture gag is. "Play this beat", from Astra's design, waits for a version 2.
