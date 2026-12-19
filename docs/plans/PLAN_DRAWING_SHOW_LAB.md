# Drawing show lab — version 1 (prototype phase, #2046)

Short plan for a prototype's first version (`.agents/PLANS.md`): the four items are the whole plan. Scope agreed by David 2026-12-19.

## 1. The design question

Which look, story, sound and interaction style turns the ~60-second picture wait into a joyful toy that tells the story of progress, on a phone? Answered by David playing six samples blind and answering `show-lab/questions.json` in chat.

## 2. The hypothesis

Live GPU (WebGL) animations — luminous, organic, touch-reactive, in Overhype orange/gold with one cool accent — that answer tilt, touch, sound and vibration will make the wait more enjoyable than today's canvas-2D show, and a blind bake-off between two builders (Claude, Astra) shows which style he loves.

## 3. The surface

**One hidden lab page on the dev site**, a standalone Vite HTML entry inside `artifacts/overhype-me/src/components/ai-picture/show-lab/`, outside the app's router, accounts and drawing flow, and not part of the production build (both verified before David is asked). Its address is the dev site plus the entry's path, checked live before it is handed over.

**A shared harness (Claude builds; identical for every sample), so the comparison is fair:**
- *One simulated clock* using the real `barAt`/`isLongWait` from `show/pacing.ts` with explicit lab pacing `{ medianMs: 45 000, p90Ms: 90 000 }` (passed explicitly, since `isLongWait` stays silent without pacing). Buttons: **normal** (done at ~45 s), **slow** (done at ~120 s, past 90 s so "taking longer than usual" shows), **instant** (starts with the picture already complete and plays the sample's reveal immediately, no preceding wait). The bar, the stage line and the long-wait line are drawn by the harness, not the samples.
- *Progress is independent of play*: a sample receives `progress` and `reveal` (0–1) read-only from the clock. Touch and tilt reach it as inputs; nothing a sample does can move the clock or completion. The decisive transformation (burst, surfacing, clearing) is reserved for `reveal`. The slow wait keeps the sample lively past 90 s; instant goes straight to the reveal.
- *Inputs*: pointer/touch (multi-touch positions, velocity, long press), tilt (gravity vector from DeviceOrientation, smoothed), shake (from DeviceMotion where granted). On iPhone a "✨ Tilt your phone to play" invitation calls `DeviceOrientationEvent.requestPermission()` and resumes the AudioContext in the same tap; it disappears once answered; touch play continues if motion is declined.
- *Sound*: one shared AudioContext with a master gain and a mute button, the mute remembered in localStorage; sound starts with the show (the picker or wait-button tap is the unlocking gesture). Each sample builds its own sound graph from code on that context — no audio files.
- *Haptics*: `navigator.vibrate` where supported (Android). The iPhone switch-toggle haptic (Safari 18+, on a tapped `<input type="checkbox" switch>`) is tried as an experiment on the invitation and mute controls; what is actually felt is a question for David, and a failed workaround is a legitimate result.
- *Quality ladder*: start at full resolution (device pixel ratio capped at 1.5). When the sustained frame rate is genuinely unusable (well under 30 fps for several seconds), step down: render scale, then particle count or simulation resolution. A steady 30 fps stays animated — iPhone Low Power Mode caps animation at 30 fps — and the still image is used only when the lowest animated level is still unusably slow or WebGL cannot run. Reduced motion starts on the still image. Every level keeps a working reveal. The current level is shown in a small debug line.
- *Stand-in picture*: one generated in code (no image file), used for the reveal and its palette drift.
- *Blind labels*: the six samples are shuffled once for this version into letters A–F, a fixed mapping in the code (the same on every reload and device); the page shows only letters; builders are revealed in chat after David scores them.
- *Feedback*: `questions.json` beside the code, answered in chat; the page shows the build's short SHA.

**Six samples, three per builder, one per story** — each a module that implements one small interface (`init(gl/canvas, harness)`, `frame({progress, reveal, t, dt, input})`, `setPicture(img)`, `dispose()`) and owns its look, sound and hidden rewards:
1. *The hero forms*: luminous fluid or tendrils gather into the figure's silhouette as progress rises; at the reveal the picture surfaces through the fluid.
2. *The forge*: energy pours into a core that heats to white by the end; at the reveal it bursts open into the picture.
3. *The vessel fills*: luminous liquid rises like a meter you slosh by tilting (sloshing never fills it faster); at the reveal it clears to the picture.

Shared art direction for both builders: references David rated (ink fluid https://paveldogreat.github.io/WebGL-Fluid-Simulation/ 5, emergent tendrils 5, WebGL water https://madebyevan.com/webgl-water/ 4, Lusion 4; flow-field smoke 1); palette Overhype orange/gold on black (`hsl(24 100% 50%)`), one cool accent (cyan or violet) at the peaks; at the reveal the colours drift to the picture's; small hidden rewards (e.g. long-press burst, shake flurry, a one-line wink), no score; each sample its own sound character. No third-party libraries beyond what the repo has (plain WebGL2 with a WebGL1 fallback), so each sample stays tens of KB.

**How Astra builds its three:** `codex exec` on the `strongestCodex` tier with workspace-write confined to its three sample folders, given this plan, the harness interface and the art direction, with no sight of my samples (and I write mine without reading its). I wire its modules into the lab untouched in look; a defect that stops one running goes back to it.

**Verification (machine lanes, scaled):** `ci` — typecheck and a unit test that the clock's completion never depends on input and that the letter mapping is fixed; `scripted` — a Playwright run on the lab page (phone viewport) per sample: it animates (canvas pixels change), responds to a drag, normal/slow reach the reveal at the right times and instant starts its reveal immediately, all three ending on the same stand-in picture, the slow wait shows "taking longer", simulated frame timings show a steady 30 fps stays animated while unusable timings step down through each level to the still image, which still reveals; reduced motion starts on the still image; the mute is remembered across a reload; declining motion leaves touch play working; and the production build contains no lab file; `live` — after the merge's sync, the lab address answers on the dev site with the picker. Physical feel (tilt, haptics, sound, sustained enjoyment) is David's.

**Increment test.** Makes true: six playable blind samples on the dev site. Bounded by: the lab folder plus `vite.config.ts` only if the entry needs it; nothing in the live drawing screen. Complete when: the lanes above pass and the lab address works on the dev site.

## 4. What it leaves out

The real drawing screen and its pacing, deal and reveal into a member's picture (next, for the winner); real member pictures; sound files, video, paid AI runs; the feedback rail (answers come in chat); production hardening, cross-browser polish beyond iPhone Safari and Android Chrome, accessibility beyond reduced motion, and tests as a bar.
