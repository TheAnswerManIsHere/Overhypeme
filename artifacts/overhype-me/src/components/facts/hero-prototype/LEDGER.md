# Facts page hero card (prototype) — ledger of shortcuts

Prototype phase, `main` regime (`docs/ai-context/overlay-declarations.md`,
*Feature phases*; Issue #1673). One line per shortcut taken, added with the
code that takes it; the hardening PR at the flip reads this as its scope.

- `GET /api/facts/hero-pictures` is not in the OpenAPI spec; the page calls it with a plain `fetch` (`heroPictures.ts`), not the generated client.
- The route reads gags once per fact without its own picture (`lib/heroPictures.ts`), one transaction each, up to 12 facts per call; no caching beyond the browser's 60-second query cache.
- The hero's example is the first offered gag's male example, as the fact page shows first; no choice between a fact's gags.
- The placeholder is the logo on an orange gradient, standing in until every fact has its example (Q18).
- Snapping is JavaScript on `scroll` with a 140 ms rest timer, not CSS scroll-snap; untested on iOS momentum scrolling and on very long facts that overflow the hero's text column (the column scrolls).
- The action row runs full width under the picture-and-text row, not inside the text column, because it does not fit in half the card's width.
- The picture side is kept in `localStorage` (`overhype.heroPictureSide`), per browser.
- The build label comes from `git rev-parse --short HEAD` when Vite starts (`vite.config.ts`), so a dev server not restarted after a sync shows the older commit.
- `CompactFactCard.tsx` (the "More" expand-in-place card) is no longer rendered by the Facts page; kept until the flip decides.
- Accessibility beyond the existing controls is untried: the hero change is not announced, and the settle animation is the only cue.
