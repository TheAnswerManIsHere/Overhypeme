# Facts page hero card (prototype) — ledger of shortcuts

Prototype phase, `main` regime (`docs/ai-context/overlay-declarations.md`,
*Feature phases*; Issue #1673). One line per shortcut taken, added with the
code that takes it; the hardening PR at the flip reads this as its scope.
Version 7 (2026-12-07) replaced the pinned, blurring hero (versions 2–6) with a
list of hero-size cards that snap one per swipe; the lines below are current.

- `GET /api/facts/hero-pictures` is not in the OpenAPI spec; the page calls it with a plain `fetch` (`heroPictures.ts`), not the generated client, in batches of twelve for every loaded fact.
- The route reads gags once per fact without its own picture (`lib/heroPictures.ts`), one transaction each; no caching beyond the browser's 60-second query cache.
- The card's example is the first offered gag's male example, as the fact page shows first; no choice between a fact's gags.
- The placeholder is the logo on an orange gradient, standing in until every fact has its example (Q18).
- The swipe over the list is taken from the browser (`touchmove` cancelled, the page scrolled by the finger), so there is no native momentum and no pull-to-refresh over the list; on release, `swipeTarget` moves exactly one card (40 px of travel or 0.3 px/ms), and a critically damped spring (ω 13 rad/s) carries the finger's speed into the glide. A swipe that starts off the list (tabs, hashtags, top bar), a wheel or a keyboard scrolls natively and snaps to the nearest card after 140 ms still. Untested on iOS Safari itself (no WebKit in the test environment).
- Below the last card (Load more, the foot of the list) scrolling is free; an empty block gives the last card room to rest below the bar.
- The action row runs full width under the picture-and-text row, because it does not fit in half the card's width.
- The picture is on the right, fixed (David, version 1's answers).
- The build label comes from `git rev-parse --short HEAD` when Vite starts (`vite.config.ts`), so a dev server not restarted after a sync shows the older commit.
- `CompactFactCard.tsx` (the "More" expand-in-place card) is no longer rendered by the Facts page; kept until the flip decides.
- Accessibility beyond the existing controls is untried: reduced motion is not honoured by the glide, and the snap is not announced.
