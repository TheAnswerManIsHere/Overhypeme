# Server-side canvas: decode stored pictures through `loadBackgroundImage`

**The gotchas (PRs #1823, #1827).**
- `@napi-rs/canvas`'s `loadImage` refuses a valid GPT Image PNG whose C2PA
  manifest embeds an SVG icon (Sentry's "Invalid SVG image"). `loadBackgroundImage`
  (`artifacts/api-server/src/lib/overhypeGenerator.ts`) falls back to a sharp
  re-encode (#1357); any new server code that decodes a stored picture goes
  through it, never `loadImage` directly.
- `@napi-rs/canvas` aborts the **whole process** (a Rust panic, not a thrown
  error) on a NaN or zero canvas size. Guard sizes before `createCanvas`.
- napi and Chromium disagree on `textBaseline="middle"`. Server text that
  must match the site draws on an **alphabetic** baseline at an offset
  measured for its own font: 0.305 em for the cut-out label's Oswald 700
  (`LABEL_MIDDLE_TO_ALPHABETIC_EM`, `labelBaseline: "browser-matched"` in
  `@workspace/api-zod/faceCutout`), 0.42 em for Anton captions
  (`CAPTION_BASELINE_EM`, `lib/api-zod/src/overhypeCanvas.ts`). Measure a new
  font; never reuse another's number.
