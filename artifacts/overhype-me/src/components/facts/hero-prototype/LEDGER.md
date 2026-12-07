# Facts page hero card (prototype) — ledger of shortcuts

Prototype phase, `main` regime (`docs/ai-context/overlay-declarations.md`,
*Feature phases*; Issue #1673). One line per shortcut taken, added with the
code that takes it; the hardening PR at the flip reads this as its scope.

- `GET /api/facts/hero-pictures` is not in the OpenAPI spec; the page calls it with a plain `fetch` (`heroPictures.ts`), not the generated client.
- The route reads gags once per fact without its own picture (`lib/heroPictures.ts`), one transaction each, up to 12 facts per call; no caching beyond the browser's 60-second query cache.
- The hero's example is the first offered gag's male example, as the fact page shows first; no choice between a fact's gags.
- The placeholder is the logo on an orange gradient, standing in until every fact has its example (Q18).
- Version 2: the hero is pinned with CSS `position: sticky`; which fact it is and its blur are worked out from card positions on every animation frame while scrolling, and the blur is a CSS `filter` (cost untested on low-end phones; untested on iOS momentum scrolling). A tap's quick scroll (420 ms) and the release's settle (240 ms) are hand-rolled animations; "released" is 120 ms with no scroll and no finger down, so a slow momentum tail may settle early. Version 4 adds a 0.7 s safety net that settles a hero left blurred even if a release was missed; holding a finger still mid-crossing that long also settles under it.
- Version 5 takes the swipe over the list away from the browser (`touchmove` is cancelled, the page is scrolled by the finger's movement) so there is no native momentum; the release rule is `releaseTarget` (one fact on, two on a flick of 1.4 px/ms or more, settle below 0.3 px/ms). Untested on iOS Safari itself; a swipe that starts outside the list (tabs, hashtags, top bar) is still the browser's, with its momentum. Pull-to-refresh is off over the list.
- Version 6: the arrival unblur is driven by `requestAnimationFrame`, not a CSS transition, and the pin keeps `will-change: filter` with its filter always a `blur()` (never `none`), after David saw the hero stuck blurred on an iPhone (2026-12-07). Which of the two (a transition Safari did not run, or a layer it did not repaint) caused it is unverified: no WebKit browser in the test environment.
- The version 3 "flash" was not reproduced in a headless phone browser; its likely cause, measured there, was the blur's 0.15 s fade carrying on after release, which version 4 removes. Unverified on a real phone. A very long fact overflows the hero's text column, which scrolls.
- The action row runs full width under the picture-and-text row, not inside the text column, because it does not fit in half the card's width.
- The picture is on the right, fixed (David, version 1's answers); the left/right switch is gone.
- A fact that has crossed the hero is hidden with `visibility`, but the seen list may already count it from when it was on screen as a compact card; the hero records its own.
- An empty block below the list gives the last fact room to cross the hero.
- The build label comes from `git rev-parse --short HEAD` when Vite starts (`vite.config.ts`), so a dev server not restarted after a sync shows the older commit.
- `CompactFactCard.tsx` (the "More" expand-in-place card) is no longer rendered by the Facts page; kept until the flip decides.
- Accessibility beyond the existing controls is untried: the hero change is not announced, the blur is the only cue, and reduced-motion is not yet honoured by the tap's scroll or the blur.
