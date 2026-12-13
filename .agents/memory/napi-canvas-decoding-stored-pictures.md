# Server-side canvas: decode stored pictures through `loadBackgroundImage`

**The gotchas (PRs #1823, #1827).**
- `@napi-rs/canvas`'s `loadImage` refuses a valid GPT Image PNG whose C2PA
  manifest embeds an SVG icon (Sentry's "Invalid SVG image"). `loadBackgroundImage`
  (`artifacts/api-server/src/lib/memeGenerator.ts`) falls back to a sharp
  re-encode (#1357); any new server code that decodes a stored picture goes
  through it, never `loadImage` directly.
- `@napi-rs/canvas` aborts the **whole process** (a Rust panic, not a thrown
  error) on a NaN or zero canvas size. Guard sizes before `createCanvas`.
- napi and Chromium disagree on `textBaseline="middle"` (napi sits about
  0.44 em above alphabetic, Chromium 0.305 em). Server text that must match
  the site draws on an alphabetic baseline at 0.305 em (`labelBaseline:
  "browser-matched"` in `@workspace/api-zod/faceCutout`); `memeCanvas.ts`'s
  caption note is the same class.
