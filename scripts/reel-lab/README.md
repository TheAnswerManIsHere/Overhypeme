# The Overhype Reel bake-off harness

Internal tooling for one experiment (Issue #2235): which video engine can perform
an impossible gag, for how much. Nothing here is part of the product, and no
product code imports it. Technique only, in our own words.

**Nothing is sent until David says go.** `go.json` holds his words and the date;
while they are empty, `send` refuses.

## The path of one clip

1. **Gag card and brief** (`gags.mjs`). The card is what David approved. The
   brief is the same gag as timed beats, engine-neutral, with the statements a
   clip is scored against.
2. **Compile** (`compile.mjs`, `engines.mjs`). One prompt per engine, from a
   profile of how it reads. The prompt rewriter is off wherever there is a
   setting for it. Seed and rewriter setting are recorded, including "this
   engine has none".
3. **Checks before paying** (`checks.mjs`, `coldread.mjs`). Timing against the
   narration, a prompt linter, and a cold reader who sees only the prompt. A
   second reader marks that account against the statements. Readings are kept in
   `readings/` under a hash of the words, so a changed prompt needs a new one.
4. **Send** (`ledger.mjs`). The ledger line is written before the send and holds
   the most the clip could cost. A clip with no known answer cannot be sent
   again. One retry at most, with a reason.
5. **Arrive** (`arrive.mjs`). Real frame rate, repeated frames, frozen end, cuts
   against the brief, and a contact sheet.
6. **Edit** (`edit.mjs`). Someone marks the beats from the contact sheet; the
   edit trims setup and never the payoff, places the narrator, and lowers the
   engine's own sound under the voice.
7. **View** (`page.mjs`). A blind page, clips lettered in a new order per gag
   and lined up by beat. The key is written outside the page's folder.
   `page <clips folder> <new folder>` builds it from real clips.

## Running it

`node scripts/reel-lab/cli.mjs check` prints every planned clip, its cost and its
findings. `node scripts/reel-lab/cli.mjs dry-run <new folder>` runs the whole path
on stand-in shapes with known faults, pays nothing, and writes both pages. It
needs `ffmpeg`. The other commands are listed at the top of `cli.mjs`.

fal is reached through the session's connector, which this code cannot call. So a
real send is: `send <clip>` (holds the money, prints the request), upload the
star's photo and put its address in place of `photo:…`, submit once through the
connector, then `settle <take> sent --id <request id>`. When it returns,
`settle <take> done --billed <dollars>`. If the bill is not known yet, leave
`--billed` out and give the same command again with it later; until then the
clip counts at its ceiling. If anything is unclear, read the status
at fal first; never submit again to find out. `ledger.jsonl` is committed with
the results, because the container it was written in does not last.

## What it does not catch

A wrong face, a voice the engine invented, words drawn on screen, or a joke that
does not land. Those are looked and listened for. There is no automated likeness
check, by David's decision of 2026-12-24.

The beats file for `edit` is
`{ "by": "eye", "proof": 2.4, "reaction": 6.1, "speech": 4.6 }`, in seconds in the
clip as it arrived, `speech` only where the star has a line.

## Round one

`round-one/` holds what the clips themselves cannot say: the beats marked by eye,
how long each clip took to come back, and the key to the letters. **Do not open or
quote `key.json` to David before he has scored the page.** The money is in
`ledger.jsonl`.

## The bake-off is closed

David chose Muse Video 2 on 2026-12-24 and ended all FLUX work the same evening:
"We're sticking with Muse. The bake-off is complete." `tuned.mjs` holds the
rewritten briefs and why each changed; `compare <clips folder> <new folder>`
builds the page that sets Muse's clips side by side with their prompts.
`tuning-one/` holds the beats and times of the clips sent after round one.

## David's direction for the prompts (2026-12-24)

The facts are "clips from incredible action movies turned up to 11". The first
test clips were too tame: no music, locked cameras, ordinary bodies. What he
directs: the setting in broad strokes, the three beats in words with no
timestamps, what every character and animal does in each beat, what is
exaggerated beyond normal, the sound and the music, and the camera's moves. An
AI suggests; he edits. `TURNED_UP` in `tuned.mjs` is the first clip made that
way.

## What we learned about prompting Muse

Each line rests on clips David scored, one take each, so it is a strong hint and
not a law.

- **Hands and feet stay where they belong.** Asking for daylight under the star's
  palms had Muse peel the lawn off the background (2 of 5). Say what stays in
  contact.
- **Give the physics, not the result.** David's rewrite of one direction went from a
  3 to a 5 (2026-12-25): force from the hands, cracks and a dent in the asphalt, a
  rebound, people left hanging by their inertia, and each hit starting from where the
  last one left things. Calling the ground "one solid mass" had made it a rigid slab.
- **Say what stays still and what moves in the frame,** for anything impossible.
- **Send a close crop of the face** when the star is small in the photo. With it 5
  and 5, without it 4 and 4, on the same two prompts.
- **Turn the star to the camera at the moment that matters.** The revolving door
  went from a back view to a 5.
- **One camera move a shot, with a reason.** Every first brief was locked off, and
  David called several dull. Lock it only when the ground itself has to be seen
  to move.
- **Give the bystander something to do,** and say it plainly: "hair on end" read as
  a glitch.
- **Write in American English and name the accent.**
- **Leave out anything that looks like a mistake,** such as the spilled coffee.
- **Show the change, do not cut over it.** The cut version of the fitted sheet lost.
- **Time each beat, and tie a spoken line to a second.** Muse cut within 0.06 s of
  the times written and said the line word for word in every clip.

## The tests of 2026-12-26: hiding the face, swapping the star, the announcer, captions

David asked how an approved video should hide its star's face, and whether a
member's Reel is best made from scratch or by editing the approved one. Three
clips: the pushups (fast, the face leaves the picture), the revolving door (the
face starts tiny), the man of the house (two faces, a spoken line). All on Muse
Video 2, its editing endpoint `meta/muse-video-2/video-to-video` where a clip is
edited, at $0.04 a second.

**What David decided after watching them:** every Reel is rendered again from the
words; the engine draws the oval; the announcer is Brian on ElevenLabs v4, laid
over the finished clip; we place the captions.

- **Swapping the star is out.** The new person's likeness was poor and the
  physics broke. Read off stills it had seemed to keep the performance, so judge
  an edit by watching it. A fresh performance each time is wanted: two friends'
  Reels should differ, and a member can ask for another take.
- **Small, distant faces swap late.** In the revolving door the star reads as the
  old one while tiny behind the glass.
- **A spoken line needs the new voice named.** Asked only for "a woman's voice",
  the swapped line kept some of the man's (162 Hz, against 92 before and 213 when
  rendered again). Told to remove his voice and given her sex and age, it came
  back at 195 Hz.
- **The engine can draw our oval.** Given a picture of it, two clips of three had
  the face covered in every frame. The third showed it for about a second as the
  head left the picture; naming that moment in the instruction fixed it.
- **Finding the face ourselves and drawing the oval** is exact and free, and
  is out: its size jumped about, and it moved to the bystander's face.
- **The announcer is better added afterwards:** the words and the name are exact,
  the voice is the same in every Reel, and the clip underneath is ducked.
- **Stress and waits can be written into the script.** `[strong emphasis] UP.`
  with `[long pause]` took UP from 15 dB under the reading's average to 1 dB over
  it. The same script read again gave 3 dB under, so a reading is listened to and
  asked for again when it misses.
- **Asked to speak our reading, the engine performs its own.** Given it as
  `@Audio1` it said every word, a second later on the last one, and its captions
  ran up to half a second off its voice. A reading laid over by us stays exact.
- **The engine can draw captions,** spelled right in three clips of three, but
  they cannot then be changed or switched off. Ours can, for nothing.
- **"One enormous pushup" made the star leap off his hands** in two clips of
  three. "His palms and toes touch the pavement in every single frame … it is the
  ground that moves" kept them down in both clips it was tried on.
